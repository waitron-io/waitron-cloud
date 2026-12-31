import {createAdditionalOrganisation, createFirstOrganisation, fillBlankBusinessTaxNumber, lockBlankBusiness, lockOwnedOrganisations, matchingTaxBusinesses, taxNumberInUse} from './account-businesses.ts';
import {hasSignInMethod} from './account-recovery-codes.ts';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {IDLE_TIMEOUT_MS, resolveSession, type SessionCredentials} from '@waitron-cloud/identity';
import type {Pool, PoolClient} from 'pg';
import {isPairingUuid, PairingError, type PairingV4Claims} from './pairing-proof.ts';
import {requireMovableVenue, requireNoTransfer, transferPending} from './pairing.ts';
import {BillingStore} from './billing-store.ts';
import {RegistrationError, RegistrationStore, type Registration} from './index.ts';
import {recordSecurityAuditEvent, securityAuditSourceId} from './security-audit.ts';
import {transaction} from './transaction.ts';

const demoIntent = 'waitron-cloud-pair-demo-v1';
type Intent = typeof demoIntent | 'preparation' | null;

interface StartRow {
  version: number;
  intent: Intent;
  public_key: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
  start_expires_at: Date;
  available: boolean;
}

export interface SetupPairingContext { requestId: string; state: string; codeChallenge: string }
type SetupSession = Pick<SessionCredentials, 'token' | 'accountId'>;
export type SetupPairingSignIn = (client: PoolClient, session: SetupSession) => Promise<void>;
export type SetupPairingFirstMethod = (client: PoolClient, session: SetupSession) => Promise<boolean>;
export interface SetupPairingRequest {
  /** Ties the session to the request. */
  signIn: SetupPairingSignIn;
  firstMethod: SetupPairingFirstMethod;
  /** Refuses a request that is wrong, has ended or is taken. Lock any account or emailed code first. */
  live(client: PoolClient): Promise<void>;
}

interface Attempt {
  version: number;
  intent: Intent;
  provisional_registration: Registration | null;
  public_key: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
  started_at: Date;
  expires_at: Date;
  cloud_account_id: string | null;
  cloud_session_id: string | null;
  cloud_security_revision: number | null;
  credential_hash: string | null;
  code_hash: string | null;
  code_expires_at: Date | null;
  redeemed_at: Date | null;
  cancelled_at: Date | null;
  details_hash: string | null;
  result: Registration | null;
}

type SetupClaims<Action extends PairingV4Claims['action']> =
  Extract<PairingV4Claims, {action: Action}> & {version?: 4 | 5; intent?: Intent};
type Business = Pick<Registration, 'organisationId' | 'legalBusinessId'>;
type Setup = {publicKey: string; redirectUri: string};
export type SetupPairingAccess = Readonly<Setup> | Readonly<{demo: boolean; preparation: boolean}>;
const demoLegalName = 'Waitron Demo S.L.';

interface SignIn {
  id: string;
  created_at: Date;
  absolute_expires_at: Date;
  action_security_revision: number;
  password_hash: string | null;
}

type BoundSignIn = SignIn & {email: string | null};

const codeHash = (value: string) => createHash('sha256').update(value).digest('hex');
type SignInAuthority = Pick<SignIn, 'id' | 'action_security_revision' | 'password_hash'>;
type AttemptAuthority = Pick<Attempt, 'cloud_session_id' | 'cloud_security_revision' | 'credential_hash'>;

const credentialHash = (session: SignInAuthority) => session.password_hash === null ? null : codeHash(session.password_hash);
const unavailable = () => new PairingError('pairing_unavailable');
/** Only the portal page is told, and only with the request's secret. The box keeps hearing pairing_unavailable. */
export class SetupRequestEndedError extends PairingError {
  readonly reason = 'pairing_expired';
  constructor() { super('pairing_unavailable'); }
}
const now = async (client: PoolClient): Promise<Date> =>
  (await client.query('SELECT clock_timestamp() AS now')).rows[0].now;

async function attempt(client: PoolClient, requestId: string, setup: SetupPairingAccess) {
  if (!isPairingUuid(requestId)) throw unavailable();
  const row = (await client.query<Attempt>('SELECT * FROM setup_pairing_attempts WHERE id=$1 FOR UPDATE', [requestId])).rows[0];
  if (!row) throw unavailable();
  const admitted = 'publicKey' in setup
    ? row.intent === null && row.public_key === setup.publicKey && row.redirect_uri === setup.redirectUri
    : (row.intent === demoIntent && setup.demo) || (row.intent === 'preparation' && setup.preparation);
  if (!admitted) throw unavailable();
  return row;
}

function checkContext(row: Attempt, context: SetupPairingContext) {
  if (row.state !== context.state || row.code_challenge !== context.codeChallenge) throw unavailable();
}

async function requireNotEnded(client: PoolClient, row: Attempt) {
  if (!row.redeemed_at && (row.cancelled_at || row.expires_at <= await now(client))) throw new SetupRequestEndedError();
}

/** Locks the request while it lives and nobody has taken it. */
async function liveRequest(client: PoolClient, context: SetupPairingContext, setup: SetupPairingAccess) {
  const row = await attempt(client, context.requestId, setup);
  checkContext(row, context);
  await requireNotEnded(client, row);
  if (row.cloud_session_id) throw unavailable();
  return row;
}

/** The same, for a sign-in made after the request started. */
async function openRequest(client: PoolClient, context: SetupPairingContext, setup: SetupPairingAccess, who: SetupSession) {
  const row = await liveRequest(client, context, setup);
  const session = (await client.query<SignIn>(`SELECT s.id,s.created_at,s.absolute_expires_at,
    s.action_security_revision,c.password_hash FROM cloud_sessions s LEFT JOIN cloud_credentials c USING (account_id)
    WHERE s.token_hash=$1 AND s.account_id=$2 AND s.ended_at IS NULL`,
  [codeHash(who.token), who.accountId])).rows[0];
  if (!session || session.created_at < row.started_at) throw unavailable();
  return {row, session};
}

function statusView(requestId: string, row: Pick<Attempt, 'redeemed_at' | 'expires_at'>, accountEmail: string | null, provisional?: Registration | null) {
  return {requestId, state: row.redeemed_at ? 'account_bound' as const : 'awaiting_cloud' as const,
    expiresAt: row.expires_at.toISOString(), ...(row.redeemed_at && accountEmail ? {accountEmail} : {}), ...(provisional ? {provisionalRegistration: provisional} : {})};
}

function completedView(requestId: string, expiresAt: Date, registration: Registration) {
  return {requestId, state: 'complete' as const, expiresAt: expiresAt.toISOString(), registration};
}

function returnToBox(row: Attempt, requestId: string, params: {code: string} | {error: string}) {
  const callback = new URL(row.redirect_uri);
  callback.search = new URLSearchParams({request_id: requestId, state: row.state, ...params}).toString();
  return {returnUrl: callback.href};
}

function sameAuthority(row: AttemptAuthority, session: SignInAuthority) {
  return row.cloud_session_id === session.id && row.cloud_security_revision === session.action_security_revision
    && row.credential_hash === credentialHash(session);
}

async function boundSession(client: PoolClient, row: Attempt, registering: boolean) {
  if (!row.cloud_account_id || !row.cloud_session_id) throw unavailable();
  if (!(await client.query(`SELECT id FROM cloud_accounts WHERE id=$1 AND disabled_at IS NULL FOR ${registering ? 'UPDATE' : 'SHARE'}`,
    [row.cloud_account_id])).rowCount) throw unavailable();
  if (row.intent !== null) await requireVerifiedAccount(client, row.cloud_account_id);
  const session = (await client.query<BoundSignIn>(`SELECT s.id,s.absolute_expires_at,s.action_security_revision,c.password_hash,c.email
    FROM cloud_sessions s LEFT JOIN cloud_credentials c USING (account_id)
    WHERE s.id=$1 AND s.account_id=$2 AND s.ended_at IS NULL FOR SHARE OF s`,
  [row.cloud_session_id, row.cloud_account_id])).rows[0];
  if (!session || !sameAuthority(row, session)) throw unavailable();
  return session;
}

async function requireVerifiedAccount(client: PoolClient, accountId: string) {
  const account = await client.query(`SELECT account_id FROM cloud_credentials
    WHERE account_id=$1 AND email_verified_at IS NOT NULL FOR SHARE`, [accountId]);
  if (!account.rowCount) throw unavailable();
}

async function businessForDemo(client: PoolClient, accountId: string, countryCode: string): Promise<Business> {
  if ((await client.query('SELECT 1 FROM venues WHERE demo_account_id=$1', [accountId])).rowCount)
    throw new PairingError('binding_conflict');
  const organisationId = await createAdditionalOrganisation(client, accountId, demoLegalName);
  if (!organisationId) throw new PairingError('permission_denied');
  const legalBusinessId = randomUUID();
  await client.query('INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES ($1,$2,$3,$4)',
    [legalBusinessId, organisationId, demoLegalName, countryCode]);
  return {organisationId, legalBusinessId};
}

async function businessForVenue(client: PoolClient, accountId: string, countryCode: string, taxNumber: string, legalName: string) {
  const organisations = await lockOwnedOrganisations(client, accountId);
  const matches = await matchingTaxBusinesses(client, organisations.map(o => o.id), countryCode, taxNumber);
  if (matches.length > 1) throw new RegistrationError('business_match_ambiguous');
  if (matches[0]) return {organisationId: matches[0].organisation_id, legalBusinessId: matches[0].id};
  if (organisations.length === 1) {
    const organisationId = organisations[0]!.id;
    const blank = await lockBlankBusiness(client, accountId, organisationId, countryCode);
    if (blank && await fillBlankBusinessTaxNumber(client, blank.id, taxNumber || null)) {
      return {organisationId, legalBusinessId: blank.id};
    }
  }
  const create = organisations.length ? createAdditionalOrganisation : createFirstOrganisation;
  const organisationId = await create(client, accountId, legalName);
  if (!organisationId) throw new PairingError('permission_denied');
  const legalBusinessId = randomUUID();
  await client.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number)
    VALUES ($1,$2,$3,$4,$5)`, [legalBusinessId, organisationId, legalName, countryCode, taxNumber || null]);
  return {organisationId, legalBusinessId};
}

async function register(pool: Pool, client: PoolClient, accountId: string, requestId: string, publicKey: string, business: Business) {
  const store = new RegistrationStore(pool, client);
  const connection = {operationId: requestId, installationKey: publicKey, venueId: '', environment: 'test', ...business};
  await store.start(connection);
  await store.approveCloud(connection, accountId);
  await store.approveLocal(connection, requestId);
  const result = await store.complete(connection);
  const audit = {organisationId: business.organisationId, subjectKind: 'pairing_request' as const,
    subjectId: requestId, sourceId: requestId};
  await recordSecurityAuditEvent(client, {...audit, venueId: null, type: 'pairing.cloud_approved',
    actorKind: 'account', actorId: accountId});
  await recordSecurityAuditEvent(client, {...audit, venueId: result.venueId, type: 'pairing.local_approved',
    actorKind: 'local_authority', actorId: requestId});
  return result;
}

async function lockPlaceholder(client: PoolClient, registration: Registration, accountId: string) {
  // Removal and replacement lock the venue before the installation.
  const venue = await client.query(`SELECT id FROM venues WHERE id=$1 AND organisation_id=$2
    AND legal_business_id=$3 AND environment='test' FOR NO KEY UPDATE`,
  [registration.venueId, registration.organisationId, registration.legalBusinessId]);
  return !!venue.rowCount && !!(await client.query(`SELECT id FROM installations WHERE id=$1 AND venue_id=$2
    AND setup_pairing_account_id=$3 AND revoked_at IS NULL AND superseded_by IS NULL FOR UPDATE`,
  [registration.installationId, registration.venueId, accountId])).rowCount;
}

export class SetupPairingStore {
  readonly #pool: Pool;

  constructor(pool: Pool) { this.#pool = pool; }

  /** What a sign-in that names this request may do with it. */
  request(context: SetupPairingContext, setup: SetupPairingAccess): SetupPairingRequest {
    return {signIn: this.signIn(context, setup), firstMethod: this.firstMethod(context, setup),
      live: async client => { await liveRequest(client, context, setup); }};
  }

  signIn(context: SetupPairingContext, setup: SetupPairingAccess): SetupPairingSignIn {
    return async (client, credentials) => {
      const {row, session} = await openRequest(client, context, setup, credentials);
      if (row.intent !== null) await requireVerifiedAccount(client, credentials.accountId);

      // Pairing authority belongs to this request and gives the session no extra account permissions.
      await client.query(`UPDATE setup_pairing_attempts SET cloud_account_id=$2,cloud_session_id=$3,
        cloud_security_revision=$4,credential_hash=$5 WHERE id=$1`,
      [context.requestId, credentials.accountId, session.id, session.action_security_revision, credentialHash(session)]);
    };
  }

  requireOpen(context: SetupPairingContext, setup: SetupPairingAccess): Promise<void> {
    return transaction(this.#pool, async client => { await liveRequest(client, context, setup); });
  }

  /** Whether this sign-in's emailed code also covers the account's first passkey or app. Lock the account first. */
  firstMethod(context: SetupPairingContext, setup: SetupPairingAccess): SetupPairingFirstMethod {
    return async (client, who) => {
      if (await hasSignInMethod(client, who.accountId)) return false;
      await openRequest(client, context, setup, who);
      return true;
    };
  }

  authorize(context: SetupPairingContext, setup: SetupPairingAccess, token: string, csrf: string) {
    return transaction(this.#pool, async client => {
      const browser = await resolveSession(client, token, {csrfToken: csrf, touch: false});
      const session = (await client.query<SignIn>(`SELECT s.id,s.action_security_revision,c.password_hash
        FROM cloud_sessions s LEFT JOIN cloud_credentials c USING (account_id) WHERE s.token_hash=$1`, [codeHash(token)])).rows[0]!;
      const row = await attempt(client, context.requestId, setup);
      checkContext(row, context);
      await requireNotEnded(client, row);
      if (row.cloud_account_id !== browser.accountId || !sameAuthority(row, session))
        throw new PairingError('permission_denied');
      if (row.redeemed_at) throw unavailable();
      const code = randomBytes(32).toString('base64url');
      await client.query(`UPDATE setup_pairing_attempts SET code_hash=$2,
        code_expires_at=LEAST(expires_at,clock_timestamp()+interval '60 seconds') WHERE id=$1`,
      [context.requestId, codeHash(code)]);
      return returnToBox(row, context.requestId, {code});
    });
  }

  async #provision(client: PoolClient, accountId: string, requestId: string, publicKey: string, country: string, time: Date) {
    const organisations = await lockOwnedOrganisations(client, accountId);
    const existing = (await client.query<Registration>(`SELECT i.id AS "installationId",v.id AS "venueId",
      v.organisation_id AS "organisationId",v.legal_business_id AS "legalBusinessId"
      FROM installations i JOIN venues v ON v.id=i.venue_id WHERE i.public_key=$1`, [publicKey])).rows[0];
    if (existing) {
      if (!organisations.some(org => org.id === existing.organisationId) || !await lockPlaceholder(client, existing, accountId))
        throw new RegistrationError('registration_conflict');
      return existing;
    }

    if (organisations.length > 1) return;
    let organisationId = organisations[0]?.id;
    let legalBusinessId: string;
    if (!organisationId) {
      organisationId = await createFirstOrganisation(client, accountId, null);
      if (!organisationId) return;
      legalBusinessId = randomUUID();
      await client.query('INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES ($1,$2,$3)',
        [legalBusinessId, organisationId, country]);
    } else {
      const blank = await lockBlankBusiness(client, accountId, organisationId, country);
      if (!blank || (await client.query('SELECT 1 FROM venues WHERE legal_business_id=$1 LIMIT 1', [blank.id])).rowCount) return;
      if (await transferPending(client, organisationId)) return;
      legalBusinessId = blank.id;
    }
    const business = {organisationId, legalBusinessId};
    await new BillingStore(this.#pool).executeOn(client, business,
      {key: requestId, occurredAt: time.toISOString(), source: {kind: 'internal'}}, {type: 'ensure_business'});
    const registration = await register(this.#pool, client, accountId, requestId, publicKey, business);
    await client.query('UPDATE installations SET setup_pairing_account_id=$2 WHERE id=$1',
      [registration.installationId, accountId]);
    return registration;
  }

  redeem(claims: SetupClaims<'redeem'>, setup: SetupPairingAccess, country = 'ES') {
    const {requestId, args: [code, verifier]} = claims;
    const version = claims.version ?? 4;
    return transaction(this.#pool, async client => {
      const binding = (await client.query<Attempt>('SELECT * FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0];
      if (!binding?.cloud_account_id || binding.version !== version || binding.public_key !== claims.publicKey
        || binding.intent !== (claims.intent ?? null)) throw unavailable();
      const provision = version === 5 && binding.intent === null;
      const session = await boundSession(client, binding, provision);
      const row = await attempt(client, requestId, setup);
      const time = await now(client);
      if (session.absolute_expires_at <= time || !sameAuthority(row, session) || row.cancelled_at || row.redeemed_at
        || row.expires_at <= time || !row.code_expires_at || row.code_expires_at <= time
        || row.code_hash !== codeHash(code) || row.code_challenge !== createHash('sha256').update(verifier).digest('base64url'))
        throw unavailable();
      const provisional = provision
        ? await this.#provision(client, binding.cloud_account_id, requestId, row.public_key, country, time) : undefined;
      if (version === 5 && row.code_expires_at <= await now(client)) throw unavailable();
      await client.query(`UPDATE setup_pairing_attempts SET redeemed_at=$2,expires_at=$3,
        code_hash=NULL,code_expires_at=NULL,provisional_registration=$4 WHERE id=$1`,
      [requestId, time, session.absolute_expires_at, provisional ?? null]);
      return statusView(requestId, {redeemed_at: time, expires_at: session.absolute_expires_at}, session.email, provisional);
    });
  }

  /** onlyIfEnded leaves a live request as it is and answers how long it has left. */
  cancel(requestId: string, state: string, setup: SetupPairingAccess, onlyIfEnded = false): Promise<{returnUrl: string} | {remainingMs: number}> {
    return transaction(this.#pool, async client => {
      const row = await attempt(client, requestId, setup);
      if (row.state !== state || row.redeemed_at) throw unavailable();
      const remainingMs = row.expires_at.getTime() - (await now(client)).getTime(), expired = remainingMs <= 0;
      if (onlyIfEnded && !expired && !row.cancelled_at) return {remainingMs};
      await client.query(`UPDATE setup_pairing_attempts SET cancelled_at=COALESCE(cancelled_at,clock_timestamp()),
        code_hash=NULL,code_expires_at=NULL WHERE id=$1`, [requestId]);
      // A request tied to a session that has ended could no longer connect, so nobody cancelled it.
      const sessionEnded = !!row.cloud_session_id && !(await client.query(`SELECT 1 FROM cloud_sessions WHERE id=$1 AND ended_at IS NULL
        AND absolute_expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-$2*interval '1 millisecond'`,
      [row.cloud_session_id, IDLE_TIMEOUT_MS])).rowCount;
      return returnToBox(row, requestId, {error: expired || sessionEnded ? 'expired' : 'access_denied'});
    });
  }

  complete(claims: SetupClaims<'complete'>, setup: SetupPairingAccess, country: string) {
    const {requestId, publicKey, intent = null, args: [countryCode, venueName, address, taxNumber, legalName]} = claims;
    if (countryCode !== country || (intent === demoIntent && legalName !== demoLegalName)) throw new PairingError('permission_denied');
    const detailsHash = codeHash(JSON.stringify(claims.args));
    return transaction(this.#pool, async client => {
      const binding = (await client.query<Attempt>('SELECT * FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0];
      if (!binding?.redeemed_at || !binding.cloud_account_id || binding.public_key !== publicKey
        || binding.version !== (claims.version ?? 4) || binding.intent !== intent) throw unavailable();
      const session = binding.result ? undefined : await boundSession(client, binding, true);
      const row = await attempt(client, requestId, setup);
      if (row.result) {
        if (row.details_hash !== detailsHash) throw new PairingError('binding_conflict');
        if (!(await client.query(`SELECT i.id FROM installations i JOIN venues v ON v.id=i.venue_id
          WHERE i.id=$1 AND i.revoked_at IS NULL AND (v.demo_expires_at IS NULL OR v.demo_expires_at>clock_timestamp()) FOR SHARE OF i`,
          [row.result.installationId])).rowCount) throw unavailable();
        return completedView(requestId, row.expires_at, row.result);
      }
      if (!session || !sameAuthority(row, session) || row.expires_at <= await now(client)) throw unavailable();
      const provisional = row.provisional_registration;
      let result: Registration;
      if (provisional) {
        const organisations = await lockOwnedOrganisations(client, binding.cloud_account_id);
        if (!organisations.some(org => org.id === provisional.organisationId)) throw new PairingError('permission_denied');
        await requireNoTransfer(client, provisional.organisationId);
        const business = (await client.query(`SELECT tax_number FROM legal_businesses
          WHERE id=$1 AND organisation_id=$2 AND country_code=$3 FOR UPDATE`,
        [provisional.legalBusinessId, provisional.organisationId, countryCode])).rows[0];
        if (!business || !await lockPlaceholder(client, provisional, binding.cloud_account_id)) throw unavailable();
        const matches = business.tax_number === null
          ? await matchingTaxBusinesses(client, organisations.map(o => o.id), countryCode, taxNumber) : [];
        if (matches.length > 1) throw new RegistrationError('business_match_ambiguous');
        const match = matches[0];
        if (match) {
          await requireNoTransfer(client, match.organisation_id);
          await requireMovableVenue(client, provisional.venueId);
          await client.query('UPDATE venues SET organisation_id=$2,legal_business_id=$3 WHERE id=$1',
            [provisional.venueId, match.organisation_id, match.id]);
          await client.query('UPDATE venue_mail_signing SET organisation_id=$2 WHERE venue_id=$1 AND organisation_id=$3',
            [provisional.venueId, match.organisation_id, provisional.organisationId]);
          result = {...provisional, organisationId: match.organisation_id, legalBusinessId: match.id};
          await recordSecurityAuditEvent(client, {organisationId: result.organisationId, venueId: result.venueId,
            type: 'pairing.local_approved', actorKind: 'local_authority', actorId: requestId,
            subjectKind: 'pairing_request', subjectId: requestId,
            sourceId: securityAuditSourceId('pairing.local_approved', requestId, result.organisationId)});
          // Keep the setup history, but remove access to its abandoned, unnamed placeholder.
          await client.query(`DELETE FROM organisation_memberships m USING organisations o, legal_businesses b
            WHERE m.organisation_id=$1 AND m.account_id=$2 AND m.is_owner
              AND o.id=m.organisation_id AND o.name IS NULL
              AND b.organisation_id=o.id AND b.name IS NULL AND b.tax_number IS NULL
              AND NOT EXISTS (SELECT 1 FROM venues WHERE organisation_id=o.id)
              AND NOT EXISTS (SELECT 1 FROM organisation_memberships WHERE organisation_id=o.id AND account_id<>$2)`,
          [provisional.organisationId, binding.cloud_account_id]);
        } else {
          const number = business.tax_number ?? taxNumber;
          if (number && await taxNumberInUse(client, binding.cloud_account_id, provisional.organisationId, countryCode, number))
            throw new RegistrationError('business_match_ambiguous');
          await client.query('UPDATE legal_businesses SET tax_number=COALESCE(tax_number,$2),name=COALESCE(name,$3) WHERE id=$1',
            [provisional.legalBusinessId, taxNumber || null, legalName]);
          result = provisional;
        }
        await client.query('UPDATE installations SET setup_pairing_account_id=NULL WHERE id=$1', [provisional.installationId]);
      } else {
        const business = intent === demoIntent ? await businessForDemo(client, binding.cloud_account_id, countryCode)
          : await businessForVenue(client, binding.cloud_account_id, countryCode, taxNumber, legalName);
        await requireNoTransfer(client, business.organisationId);
        result = await register(this.#pool, client, binding.cloud_account_id, requestId, publicKey, business);
      }
      if (intent === demoIntent) {
        await client.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,
          demo_expires_at=(clock_timestamp() AT TIME ZONE 'UTC' + interval '1 month') AT TIME ZONE 'UTC' WHERE id=$1`,
        [result.venueId, binding.cloud_account_id]);
      } else {
        await client.query('UPDATE organisations SET name=$2 WHERE id=$1 AND name IS NULL', [result.organisationId, legalName]);
      }
      if (intent === 'preparation') await client.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1", [result.venueId]);
      await client.query('UPDATE venues SET display_name=$2,setup_address=$3 WHERE id=$1',
        [result.venueId, venueName, JSON.stringify(address)]);
      if (row.expires_at <= await now(client)) throw unavailable();
      await client.query('UPDATE setup_pairing_attempts SET details_hash=$2,result=$3 WHERE id=$1',
        [requestId, detailsHash, result]);
      return completedView(requestId, row.expires_at, result);
    });
  }

  start(claims: SetupClaims<'start'>) {
    const {origin, requestId, publicKey, intent = null, args: [redirectUri, state, codeChallenge]} = claims;
    return transaction(this.#pool, async client => {
      const version = claims.version ?? 4;
      await client.query(`INSERT INTO setup_pairing_attempts (id,public_key,redirect_uri,state,code_challenge,version,intent,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_TIMESTAMP + interval '1 hour') ON CONFLICT (id) DO NOTHING`, [requestId, publicKey, redirectUri, state, codeChallenge, version, intent]);
      const row = (await client.query<StartRow>(`SELECT public_key,redirect_uri,state,code_challenge,version,intent,
        started_at + interval '1 hour' AS start_expires_at, cancelled_at IS NULL AND expires_at > clock_timestamp() AS available
        FROM setup_pairing_attempts WHERE id=$1 FOR UPDATE`, [requestId])).rows[0];
      if (!row?.available) throw unavailable();
      if (row.public_key !== publicKey || row.redirect_uri !== redirectUri || row.state !== state || row.code_challenge !== codeChallenge
        || row.version !== version || row.intent !== intent)
        throw new PairingError('binding_conflict');

      const authorizationUrl = new URL('/login', origin);
      authorizationUrl.search = new URLSearchParams({
        request_id: requestId, state, code_challenge: codeChallenge, code_challenge_method: 'S256',
      }).toString();
      return {requestId, state: 'awaiting_cloud', expiresAt: row.start_expires_at.toISOString(), authorizationUrl: authorizationUrl.href};
    });
  }

  async status({requestId, publicKey, version = 4, intent = null}: SetupClaims<'status'>) {
    const row = (await this.#pool.query<Pick<Attempt, 'redeemed_at' | 'expires_at' | 'result' | 'provisional_registration'> & AttemptAuthority & {
      session_id: string | null; action_security_revision: number; password_hash: string | null; email: string | null;
    }>(`SELECT a.redeemed_at,a.expires_at,a.result,a.provisional_registration,a.cloud_session_id,a.cloud_security_revision,a.credential_hash,
        s.id AS session_id,s.action_security_revision,c.password_hash,c.email
      FROM setup_pairing_attempts a
      LEFT JOIN cloud_accounts owner ON owner.id=a.cloud_account_id AND owner.disabled_at IS NULL
      LEFT JOIN cloud_sessions s ON s.id=a.cloud_session_id AND s.account_id=owner.id AND s.ended_at IS NULL
      LEFT JOIN cloud_credentials c ON c.account_id=owner.id
      WHERE a.id=$1 AND a.public_key=$2 AND a.version=$3 AND a.cancelled_at IS NULL
      AND a.intent IS NOT DISTINCT FROM $4
      AND ((a.result IS NULL AND a.expires_at > clock_timestamp() AND (a.provisional_registration IS NULL OR EXISTS (
        SELECT 1 FROM installations i WHERE i.id=(a.provisional_registration->>'installationId')::uuid
          AND i.setup_pairing_account_id=a.cloud_account_id AND i.revoked_at IS NULL AND i.superseded_by IS NULL)))
        OR EXISTS (SELECT 1 FROM installations i JOIN venues v ON v.id=i.venue_id
          WHERE i.id=(a.result->>'installationId')::uuid AND i.revoked_at IS NULL
          AND (v.demo_expires_at IS NULL OR v.demo_expires_at>clock_timestamp())))`,
    [requestId, publicKey, version, intent])).rows[0];
    if (!row) throw unavailable();
    if (row.result) return completedView(requestId, row.expires_at, row.result);
    if (row.redeemed_at && (!row.session_id || !sameAuthority(row, {
      id: row.session_id, action_security_revision: row.action_security_revision, password_hash: row.password_hash,
    }))) throw unavailable();
    return statusView(requestId, row, row.email, row.provisional_registration);
  }
}
