import {createSession, IdentityError} from '@waitron-cloud/identity';
import {PairingError} from './pairing-proof.ts';
import type {SetupPairingRequest,SetupPairingSignIn} from './setup-pairing.ts';
import {transaction} from './transaction.ts';
import {consumeAccountRecoveryCode} from './account-recovery-codes.ts';
import {createHash, randomBytes, randomInt} from 'node:crypto';
import type {Pool, PoolClient} from 'pg';
import type {AccountLocale, AccountSignInCheck} from './account-input.ts';
import type {EmailDeliveryContext, EmailDeliveryReceipt} from './email-delivery.ts';
import type {EmailOutbox} from './email-outbox.ts';

export interface SignInCheckMailer {
  sendSignInCheck(message: AccountSignInCheck, context?: EmailDeliveryContext): Promise<void | EmailDeliveryReceipt>;
}
export class SignInCheckError extends Error {
  readonly code: 'credentials_invalid' | 'temporarily_unavailable';
  constructor(code: SignInCheckError['code'] = 'credentials_invalid') {super(code); this.name = 'SignInCheckError'; this.code = code;}
}
export type EmailSignInChallenge = {kind: 'email'; challengeToken: string; expiresAt: string; rememberBrowserAllowed?: true};
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
// Bind the code digest to the opaque browser challenge, rather than a six-digit value alone.
export const signInCodeHash = (token: string, code: string) => digest(JSON.stringify(['cloud-email-sign-in-v1',token,code]));

export type RememberedCredentials = import('@waitron-cloud/identity').SessionCredentials & {browserToken?: string};
export async function rememberBrowser(client: PoolClient, accountId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await client.query('DELETE FROM cloud_recognised_browsers WHERE account_id=$1 AND expires_at<=clock_timestamp()',[accountId]);
  await client.query(`INSERT INTO cloud_recognised_browsers(token_hash,account_id,created_at,expires_at)
    VALUES($1,$2,statement_timestamp(),statement_timestamp()+interval '30 days')`,[digest(token),accountId]);
  return token;
}
export async function recognisedBrowser(client: PoolClient, accountId: string, token?: string): Promise<boolean> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  return !!(await client.query(`SELECT 1 FROM cloud_recognised_browsers
    WHERE token_hash=$1 AND account_id=$2 AND expires_at>clock_timestamp()`,[digest(token),accountId])).rowCount;
}

export async function issueSignInCheck(client: PoolClient, outbox: EmailOutbox | undefined,
  policy: {challengeAttempts: number} | null, input: {accountId: string; email: string; passwordFingerprint: string; locale?: AccountLocale; rememberBrowserAllowed?: boolean}): Promise<EmailSignInChallenge> {
  if (!outbox || !policy || !Number.isSafeInteger(policy.challengeAttempts) || policy.challengeAttempts < 1 || policy.challengeAttempts > 2147483647)
    throw new SignInCheckError('temporarily_unavailable');
  const token = randomBytes(32).toString('base64url'), code = randomInt(1_000_000).toString().padStart(6,'0');
  const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
  const expiresAt = new Date(now.getTime() + 300_000).toISOString();
  await client.query(`INSERT INTO cloud_sign_in_checks(token_hash,account_id,email_hash,password_fingerprint,code_hash,created_at,expires_at,attempt_limit)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [digest(token),input.accountId,digest(input.email),input.passwordFingerprint,signInCodeHash(token,code),now,expiresAt,policy.challengeAttempts]);
  await outbox.enqueue(client,'sign_in_check',{email:input.email,token,code,expiresAt,locale:input.locale});
  if ((await client.query('SELECT clock_timestamp() >= $1::timestamptz AS expired',[expiresAt])).rows[0].expired) throw new SignInCheckError();
  return {kind:'email',challengeToken:token,expiresAt,...(input.rememberBrowserAllowed?{rememberBrowserAllowed:true as const}:{})};
}

interface OpenCheck {account_id: string; email_hash: string; password_fingerprint: string; code_hash: string; expires_at: Date; attempt_limit: number}
/** Answers one check. A refusal undoes the effects and keeps the spent attempt. */
async function answerCheck<T>(pool: Pool, token: string, admits: (check: OpenCheck) => boolean, effects: (client: PoolClient, check: OpenCheck) => Promise<T>): Promise<T> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new SignInCheckError();
  const result = await transaction(pool,async client => {
    const tokenHash = digest(token);
    const candidate = (await client.query('SELECT account_id FROM cloud_sign_in_checks WHERE token_hash=$1',[tokenHash])).rows[0];
    if (!candidate) return new SignInCheckError();
    // Match password/reset authority before locking its challenge row.
    const account = await client.query('SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR UPDATE',[candidate.account_id]);
    if (!account.rowCount) return new SignInCheckError();
    const credential = (await client.query('SELECT email,password_hash FROM cloud_credentials WHERE account_id=$1 FOR UPDATE',[candidate.account_id])).rows[0];
    const factor = (await client.query('SELECT secret_envelope FROM cloud_authenticator_factors WHERE account_id=$1 FOR UPDATE',[candidate.account_id])).rows[0];
    const check = (await client.query('SELECT * FROM cloud_sign_in_checks WHERE token_hash=$1 FOR UPDATE',[tokenHash])).rows[0];
    const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
    if (factor?.secret_envelope || !check || check.action_session_token_hash || check.consumed_at || check.expires_at <= now || check.attempts >= check.attempt_limit
      || !credential?.password_hash || digest(credential.email) !== check.email_hash || digest(credential.password_hash) !== check.password_fingerprint) return new SignInCheckError();
    await client.query('UPDATE cloud_sign_in_checks SET attempts=attempts+1 WHERE token_hash=$1',[tokenHash]);
    if (!admits(check)) return new SignInCheckError();
    // Refused late effects roll back while the spent proof attempt remains committed.
    await client.query('SAVEPOINT email_sign_in_effects');
    try {
      const done = await effects(client,check);
      await client.query('UPDATE cloud_sign_in_checks SET consumed_at=clock_timestamp() WHERE token_hash=$1',[tokenHash]);
      if ((await client.query('SELECT clock_timestamp() >= $1::timestamptz AS expired',[check.expires_at])).rows[0].expired) throw new SignInCheckError();
      return done;
    } catch (error) {
      if (!(error instanceof SignInCheckError) && !(error instanceof IdentityError) && !(error instanceof PairingError)) throw error;
      await client.query('ROLLBACK TO SAVEPOINT email_sign_in_effects');
      return error instanceof PairingError ? error : new SignInCheckError();
    }
  });
  if (result instanceof Error) throw result;
  return result;
}
const answersEmail = (token: string, code: string) => (check: OpenCheck) =>
  typeof code === 'string' && /^[0-9]{6}$/.test(code) && signInCodeHash(token,code) === check.code_hash;
async function rememberWithoutPasskey(client: PoolClient, accountId: string, remember: boolean) {
  const passkeys=remember?await client.query('SELECT 1 FROM cloud_passkeys WHERE account_id=$1 LIMIT 1',[accountId]):undefined;
  return remember&&!passkeys?.rowCount?{browserToken:await rememberBrowser(client,accountId)}:{};
}

export function completeSignInCheck(pool: Pool, token: string, code: string, remember = false, method:'email'|'recovery' = 'email', setupSignIn?:SetupPairingSignIn): Promise<RememberedCredentials> {
  return answerCheck(pool,token,method==='email'?answersEmail(token,code):check=>!setupSignIn||check.code_hash===recoveryStepHash(token),async (client,check)=>{
    if(method==='recovery'&&!await consumeAccountRecoveryCode(client,check.account_id,code,check.expires_at))throw new SignInCheckError();
    const credentials = await createSession(client,check.account_id);
    if (method === 'recovery') await setupSignIn?.(client, credentials);
    return {...credentials,...await rememberWithoutPasskey(client,check.account_id,method==='email'&&remember)};
  });
}

// No emailed code can match this value: it marks a check that an emailed code has already opened.
const recoveryStepHash = (token: string) => digest(JSON.stringify(['cloud-recovery-step-v1',token]));
export type RecoveryStep = {kind: 'recovery'; challengeToken: string; expiresAt: string};
export type SetupCredentials = RememberedCredentials & {setupTied: boolean};
/** The emailed code while a box connects. It stands in for a lost passkey, together with a recovery code if any is unused. */
export function connectWithSignInCheck(pool: Pool, token: string, code: string, remember: boolean, setup: SetupPairingRequest): Promise<SetupCredentials | RecoveryStep> {
  return answerCheck<SetupCredentials | RecoveryStep>(pool,token,answersEmail(token,code),(client,check)=>connectWithEmailProof(client,check,remember,setup));
}
/** What the password and an emailed code open together, whichever came first. Lock the account first. */
export async function connectWithEmailProof(client: PoolClient, check: Pick<OpenCheck, 'account_id' | 'email_hash' | 'password_fingerprint' | 'attempt_limit'>,
  remember: boolean, setup: SetupPairingRequest): Promise<SetupCredentials | RecoveryStep> {
  const accountId = check.account_id;
  const has = (await client.query(`SELECT EXISTS(SELECT 1 FROM cloud_passkeys WHERE account_id=$1) AS passkey,
    EXISTS(SELECT 1 FROM cloud_factor_recovery_codes WHERE account_id=$1 AND consumed_at IS NULL) AS codes`,[accountId])).rows[0];
  if (has.passkey && has.codes) {
    await setup.live(client);
    const next = randomBytes(32).toString('base64url');
    const {expires_at: expiresAt} = (await client.query(`INSERT INTO cloud_sign_in_checks(token_hash,account_id,email_hash,password_fingerprint,code_hash,created_at,expires_at,attempt_limit)
      SELECT $1,$2,$3,$4,$5,now,now+interval '5 minutes',$6 FROM (SELECT date_trunc('milliseconds',clock_timestamp()) AS now) t RETURNING expires_at`,
      [digest(next),accountId,check.email_hash,check.password_fingerprint,recoveryStepHash(next),check.attempt_limit])).rows[0];
    return {kind:'recovery',challengeToken:next,expiresAt:expiresAt.toISOString()};
  }
  const credentials = has.passkey ? await createSession(client,accountId) : await firstMethodSession(client,accountId,check.password_fingerprint,setup);
  if (has.passkey) await setup.signIn(client,credentials);
  return {...credentials,...await rememberWithoutPasskey(client,accountId,remember),setupTied:has.passkey};
}
/** A session whose emailed code also covers the account's first passkey or app. */
export async function firstMethodSession(client: PoolClient, accountId: string, passwordFingerprint: string, setup: SetupPairingRequest) {
  const credentials = await createSession(client,accountId);
  // Without a time this proves nothing but the first method: other actions still ask for a fresh code.
  if (await setup.firstMethod(client,credentials))
    await client.query("UPDATE cloud_sessions SET action_proof_method='email',action_credential_fingerprint=$2 WHERE token_hash=$1",[digest(credentials.token),passwordFingerprint]);
  return credentials;
}
