import type { Pool, PoolClient } from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashSecret } from '@waitron-cloud/identity';
import type { EmailDeliveryContext, EmailDeliveryReceipt } from './email-delivery.ts';
import type { EmailOutbox } from './email-outbox.ts';
import {emailCodeProved} from './email-code.ts';
import type {SetupPairingRequest} from './setup-pairing.ts';
import {firstMethodSession, rememberBrowser} from './sign-in-check.ts';
import {attachOwnerTransferRecipients} from './owner-transfer.ts';
import { transaction } from './transaction.ts';
import { normaliseEmail, validNewPassword, validLocale, type AccountLocale, type AccountEmail } from './account-input.ts';
import { screenPassword, type PasswordScreeningProvider } from './compromised-passwords.ts';

export type SignupEmail = AccountEmail;
export const defaultSignupMailLimits = Object.freeze({emailsPerAddressPerDay: 3, resendSeconds: 300});
type SignupMailLimits = { [Key in keyof typeof defaultSignupMailLimits]: number };
type SignupAdmission = (client: PoolClient, email: string) => Promise<void>;
export interface SignupMailer { sendVerification(message: SignupEmail, context?: EmailDeliveryContext): Promise<void | EmailDeliveryReceipt>; }
export interface SignupDetails { password: string; organisationName: string; legalBusinessName: string; countryCode: string; rememberBrowser?: boolean; }
export interface SignupResult { accountId: string; organisationId: string; legalBusinessId: string; browserToken?: string; }
export class SignupError extends Error {
  readonly code: 'country_unavailable' | 'signup_invalid' | 'verification_unavailable' | 'password_compromised' | 'password_screening_unavailable';
  constructor(code: SignupError['code']) { super(code); this.name = 'SignupError'; this.code = code; }
}
/** What shows that the address is theirs: the link sent to it, or a code sent to it and entered. */
const proofs = {
  link: {table: 'signup_requests', live: 'consumed_at IS NULL AND expires_at > clock_timestamp()'},
  code: {table: 'cloud_email_codes', live: emailCodeProved},
};
export class SignupStore {
  readonly #pool: Pool;
  readonly #outbox: EmailOutbox;
  readonly #screening: PasswordScreeningProvider | undefined;
  readonly #countryCode: string;
  constructor(pool: Pool, outbox: EmailOutbox, screening?: PasswordScreeningProvider, countryCode = 'ES') { this.#pool = pool; this.#outbox = outbox; this.#screening = screening; this.#countryCode = countryCode; }

  async request(input: string, locale: AccountLocale = 'en', limits: SignupMailLimits = defaultSignupMailLimits): Promise<{status: 'accepted'}> {
    const email = normaliseEmail(input);
    if (!email || !validLocale(locale)) throw new SignupError('signup_invalid');
    await transaction(this.#pool, async client => {
      // Serialise requests for an address across workers; hash collisions only share a cooldown lock.
      await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':signup'), hashtext($1))", [email]);
      const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      const midnight = new Date(now); midnight.setUTCHours(0, 0, 0, 0);
      const cooldown = new Date(now.getTime() - limits.resendSeconds * 1000);
      const {daily, coolingDown} = (await client.query(`SELECT count(*) FILTER (WHERE created_at >= $2)::integer AS daily,
        coalesce(bool_or(created_at > $3), false) AS "coolingDown"
        FROM signup_requests WHERE email = $1 AND created_at >= LEAST($2, $3)`, [email, midnight, cooldown])).rows[0];
      if (coolingDown || daily >= limits.emailsPerAddressPerDay) return;
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(now.getTime() + 30 * 60_000).toISOString();
      await client.query('INSERT INTO signup_requests (token_hash, email, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        [digest(token), email, now, expiresAt]);
      await this.#outbox.enqueue(client, 'verification', { email, token, expiresAt, locale });
    });
    return { status: 'accepted' };
  }

  async complete(token: string, input: SignupDetails): Promise<SignupResult> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new SignupError('verification_unavailable');
    if (!input) throw new SignupError('signup_invalid');
    const organisationName = name(input.organisationName);
    const legalBusinessName = name(input.legalBusinessName);
    const countryCode = requireSignupCountry(input.countryCode, this.#countryCode);
    return this.#complete(token,input,async (client,accountId)=>{
      const organisationId=randomUUID(),legalBusinessId=randomUUID();
      await client.query('INSERT INTO organisations (id, name) VALUES ($1, $2)', [organisationId, organisationName]);
      await client.query('INSERT INTO legal_businesses (id, organisation_id, name, country_code) VALUES ($1, $2, $3, $4)',
        [legalBusinessId, organisationId, legalBusinessName, countryCode]);
      await client.query(`INSERT INTO organisation_memberships (account_id, organisation_id, can_register_venues, is_owner, owner_since)
        VALUES ($1, $2, true, true, clock_timestamp())`, [accountId, organisationId]);
      return {organisationId,legalBusinessId};
    });
  }

  async completeAccount(token: string, input: Pick<SignupDetails, 'password'> & {locale?: AccountLocale}, admit?: SignupAdmission) {
    const {accountId} = await this.#complete(token, input, async () => ({}), admit);
    return {accountId};
  }

  /** Makes the account and signs in, for a box's request that still lives. */
  completeWithCode(token: string, password: string, setup: SetupPairingRequest, admit: SignupAdmission, locale?: AccountLocale) {
    return this.#complete(token, {password, locale}, (client, accountId, passwordHash) => firstMethodSession(client, accountId, digest(passwordHash), setup), admit, proofs.code);
  }

  async #complete<T extends object>(token:string,input:Pick<SignupDetails,'password'|'rememberBrowser'> & {locale?: AccountLocale | undefined},createBusiness:(client:PoolClient,accountId:string,passwordHash:string)=>Promise<T>, admit?: SignupAdmission, {table, live} = proofs.link){
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new SignupError('verification_unavailable');
    if (!input || !validNewPassword(input.password)) throw new SignupError('signup_invalid');
    const tokenHash = digest(token);
    return transaction(this.#pool, async client => {
      const candidate = await client.query(`SELECT 1 FROM ${table} WHERE token_hash = $1 AND ${live}`, [tokenHash]);
      if (!candidate.rowCount) throw new SignupError('verification_unavailable');
      const screening = await screenPassword(this.#screening, input.password);
      if (screening === 'compromised') throw new SignupError('password_compromised');
      if (screening === 'unavailable') throw new SignupError('password_screening_unavailable');
      const passwordHash = await hashSecret(input.password);
      const request = (await client.query(`SELECT email, expires_at, consumed_at FROM ${table} WHERE token_hash = $1 FOR UPDATE`, [tokenHash])).rows[0];
      // Exit early after a request-lock wait; the final consume check also covers later write waits.
      const now: Date = (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;
      if (!request || request.consumed_at || request.expires_at <= now) throw new SignupError('verification_unavailable');
      const accountId = randomUUID();
      await client.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [accountId]);
      // Email uniqueness arbitrates different links racing to create the same account.
      const credentials = await client.query(`INSERT INTO cloud_credentials (account_id, email, password_hash, email_verified_at)
        VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING`, [accountId, request.email, passwordHash, now]);
      if (!credentials.rowCount) throw new SignupError('verification_unavailable');
      if (input.locale) await client.query('INSERT INTO account_alert_preferences (account_id, enabled, locale) VALUES ($1, true, $2)', [accountId, input.locale]);
      await attachOwnerTransferRecipients(client, accountId, request.email);
      const business=await createBusiness(client,accountId,passwordHash);
      const browserToken=input.rememberBrowser?await rememberBrowser(client,accountId):undefined;
      // A handover can wait on an existing organisation. Finish that wait before taking shared admission locks.
      await admit?.(client, request.email);
      // Expiry after a contended write rolls back the account, business and membership together.
      const consumed = await client.query(`UPDATE ${table} SET consumed_at = clock_timestamp()
        WHERE token_hash = $1 AND ${live}`, [tokenHash]);
      if (!consumed.rowCount) throw new SignupError('verification_unavailable');
      return { accountId, ...business, ...(browserToken ? {browserToken} : {}) };
    });
  }
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function name(value: string): string {
  if (typeof value !== 'string' || value.length > 200 || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) throw new SignupError('signup_invalid');
  return value.trim();
}

export function requireSignupCountry(input: string, servedCountry: string) {
  if (typeof input !== 'string' || !/^[A-Za-z]{2}$/.test(input)) throw new SignupError('signup_invalid');
  const country = input.toUpperCase();
  if (country !== servedCountry) throw new SignupError('country_unavailable');
  return country;
}
