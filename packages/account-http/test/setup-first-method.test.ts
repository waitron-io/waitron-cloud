import {actionTestTotp} from '../../registration/test/fixtures/action-proof.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, randomUUID, sign} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createLeaseIssuer, SignupStore, type PasskeyCeremonyAdapter, type RegistrationResponseJSON} from '@waitron-cloud/registration';
import type {BackupKeyVault} from '@waitron-cloud/backups/keys';
import {createAccountApp} from '../src/app.ts';
import {accountHttpConfig} from '../src/config.ts';
import {completeEmailProof, database, emailLoginPolicy} from './fixtures.ts';

const origin = 'https://cloud.example.test', email = 'owner@example.test', password = 'A long enough café password';
const redirectUri = 'https://waitron.local/cloud/pairing/callback';
const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
let db: Awaited<ReturnType<typeof database>>, app: ReturnType<typeof createAccountApp>;
type Headers = Record<string, string>;

// Stands in for the device: it accepts whatever passkey the page sends.
const device: PasskeyCeremonyAdapter = {
  registrationOptions: async input => ({rp: {name: input.rpName, id: input.rpID},
    user: {id: Buffer.from(input.userID!).toString('base64url'), name: input.userName, displayName: input.userName},
    challenge: randomBytes(32).toString('base64url'), pubKeyCredParams: [{type: 'public-key', alg: -7}]}),
  verifyRegistration: async input => ({verified: true, registrationInfo: {fmt: 'none', aaguid: randomUUID(),
    credential: {id: input.response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0}, credentialType: 'public-key',
    attestationObject: new Uint8Array([1]), userVerified: true, credentialDeviceType: 'multiDevice', credentialBackedUp: true,
    origin, rpID: 'cloud.example.test'}}),
  authenticationOptions: async () => { throw new Error('No passkey sign-in in these tests'); },
  verifyAuthentication: async () => { throw new Error('No passkey sign-in in these tests'); },
};
const newPasskey = (): RegistrationResponseJSON => {
  const id = randomBytes(32).toString('base64url');
  return {id, rawId: id, response: {clientDataJSON: 'Y2xpZW50', attestationObject: 'YXR0ZXN0YXRpb24'}, clientExtensionResults: {}, type: 'public-key'};
};

before(async () => { db = await database(); });
after(async () => db?.close());
const createApp = (requireEnrollment: boolean, extra: Partial<Parameters<typeof createAccountApp>[0]> = {}) => createAccountApp({pool: db.pool, outbox: db.outbox, leaseIssuer: issuer, planMode: 'existing', passkeyAdapter: device,
    factor: {keys: {activeKeyId: 'fixture', keys: {fixture: '13'.repeat(32)}}, policy: emailLoginPolicy},
    config: {...accountHttpConfig({NODE_ENV: 'production', CLOUD_PORTAL_ORIGIN: origin, CLOUD_HTTP_RATE_KEY: db.rateKey,
      CLOUD_DEMO_PAIRING: 'true', CLOUD_PREPARATION_PAIRING: 'true'}), requireEnrollment}, ...extra});
async function signUp(address: string) {
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request(address);
  const mail = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]);
  assert.ok('token' in mail);
  await signup.complete(mail.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Café Sol SL', countryCode: 'ES'});
}
async function start() {
  await resetSchema(db.pool);
  app = createApp(true);
  await signUp(email);
}
beforeEach(start);

const request = (path: string, body: unknown, headers: Headers = {}) => app.request(origin + path,
  {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)},
  {incoming: {socket: {remoteAddress: '192.0.2.1'}}} as HttpBindings);
const post = (path: string, body: unknown, headers: Headers = {}) => request('/api/account' + path, body, {origin, ...headers});

async function openBox() {
  const keys = generateKeyPairSync('ed25519'), requestId = randomUUID(), state = randomBytes(32).toString('base64url');
  const publicKey = keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const verifier = randomBytes(32).toString('base64url'), codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const call = (action: string, args: readonly unknown[]) => {
    const bytes = Buffer.from(JSON.stringify(['waitron-cloud-pair-v5', origin, action, requestId, publicKey, 'test', Date.now(), args]));
    return request('/api/pairing/' + action, {payload: bytes.toString('base64url'), signature: sign(null, bytes, keys.privateKey).toString('base64url')});
  };
  assert.equal((await call('start', [redirectUri, state, codeChallenge])).status, 200);
  const pairing = {requestId, state, codeChallenge};
  return {requestId, pairing,
    cancel: () => post('/pairing/cancel', {requestId, state}),
    /** What the box hears once this session has returned to it. */
    async connects(headers: Headers) {
      const authorized = await post('/pairing/authorize', pairing, headers);
      if (authorized.status !== 200) return authorized.status;
      const redeemed = await call('redeem', [new URL((await authorized.json()).returnUrl).searchParams.get('code'), verifier]);
      return redeemed.status === 200 ? (await redeemed.json()).state : redeemed.status;
    }};
}
type Box = Awaited<ReturnType<typeof openBox>>;

const emailedSignIn = async (extra: Record<string, unknown> = {}, address = email) =>
  completeEmailProof(db, await post('/login', {email: address, password}), body => post('/login/email', {...body, ...extra}));
function sessionOf(reply: Response): Headers {
  const cookie = reply.headers.getSetCookie().map(item => item.split(';')[0]!).join('; ');
  return {cookie, 'x-csrf-token': /__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!};
}
async function signIn(box?: Box, address = email) {
  const reply = await emailedSignIn(box && {setupPairing: box.pairing}, address);
  assert.equal(reply.status, 200, await reply.clone().text());
  return sessionOf(reply);
}
/** An ordinary sign-in that has answered the account's own emailed code, as before this request existed. */
async function proveByEmail(headers: Headers) {
  const proof = await post('/action-proof/email', {}, headers);
  assert.equal(proof.status, 200, await proof.clone().text());
  const mail = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='sign_in_check' ORDER BY created_at DESC LIMIT 1")).rows[0]);
  assert.ok('code' in mail);
  assert.equal((await post('/action-proof/email/verify', {challengeToken: (await proof.json()).challengeToken, code: mail.code}, headers)).status, 204);
}
const naming = (setupPairing: unknown) => setupPairing ? {setupPairing} : {};
const passkeyOptions = (headers: Headers, setupPairing?: unknown) => post('/passkeys/registration/options', naming(setupPairing), headers);
async function savePasskey(headers: Headers, setupPairing?: unknown, asked: unknown = setupPairing) {
  const options = await passkeyOptions(headers, asked);
  if (options.status !== 200) return options;
  const {ceremonyId} = await options.json();
  return post('/passkeys/registration/verify', {ceremonyId, response: newPasskey(), ...naming(setupPairing)}, headers);
}
const beginApp = (headers: Headers, setupPairing?: unknown) => post('/authenticator/begin', naming(setupPairing), headers);
async function saveApp(headers: Headers, setupPairing?: unknown, asked: unknown = setupPairing) {
  const begun = await beginApp(headers, asked);
  if (begun.status !== 200) return begun;
  const {pendingToken, secret} = await begun.json();
  return post('/authenticator/activate', {pendingToken, code: actionTestTotp(secret), ...naming(setupPairing)}, headers);
}
async function answers(reply: Response, status: number, error: string) {
  assert.deepEqual([reply.status, await reply.json()], [status, {error}]);
}
const count = async (table: string, where = 'true') => (await db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
const passkeys = () => count('cloud_passkeys');
const apps = () => count('cloud_authenticator_factors', 'secret_envelope IS NOT NULL');
const recoveryCodes = () => count('cloud_factor_recovery_codes', 'consumed_at IS NULL');
const tied = async (box: Box) => (await db.pool.query('SELECT cloud_session_id FROM setup_pairing_attempts WHERE id=$1', [box.requestId])).rows[0].cloud_session_id !== null;
const unused = (minutes: number) => db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-$1*interval '1 minute'", [minutes]);
const endHour = () => db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
/** Every session has just proved itself, so only the request can refuse the next step. */
const proveAgain = () => db.pool.query(`UPDATE cloud_sessions s SET action_proved_at=clock_timestamp(),action_proof_method='passkey',
  action_credential_fingerprint=(SELECT encode(sha256(convert_to(password_hash,'UTF8')),'hex') FROM cloud_credentials c WHERE c.account_id=s.account_id)`);
/** Moves the start of the request and of its sign-ins back, as if this much of the hour had gone, with the page in use. */
async function later(minutes: number) {
  await db.pool.query(`UPDATE setup_pairing_attempts SET started_at=started_at-$1*interval '1 minute',expires_at=expires_at-$1*interval '1 minute'`, [minutes]);
  await db.pool.query(`UPDATE cloud_sessions SET created_at=created_at-$1*interval '1 minute',absolute_expires_at=absolute_expires_at-$1*interval '1 minute',
    action_proved_at=action_proved_at-$1*interval '1 minute'`, [minutes]);
}
const emails = () => count('email_outbox', "kind='sign_in_check'");

test('the first passkey connects the box in the same session, with one emailed code', async () => {
  const box = await openBox(), owner = await signIn(box);
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  assert.equal(await box.connects(owner), 'account_bound');
  assert.equal(await emails(), 1);
});

test('the same passkey without the request is saved, and the box is refused', async () => {
  const box = await openBox(), owner = await signIn(box);
  await proveByEmail(owner);
  assert.equal((await savePasskey(owner)).status, 201);
  assert.equal(await box.connects(owner), 403);
});

test('a session older than the request connects nothing and saves nothing', async () => {
  const owner = await signIn();
  await proveByEmail(owner);
  const box = await openBox();
  await answers(await passkeyOptions(owner, box.pairing), 400, 'pairing_unavailable');
  await answers(await savePasskey(owner, box.pairing, null), 400, 'pairing_unavailable');
  assert.deepEqual([await passkeys(), await tied(box)], [0, false]);
});

test('a wrong secret and an ended request save nothing, and only an ended one says so', async () => {
  const box = await openBox(), owner = await signIn(box);
  const wrong = {...box.pairing, state: randomBytes(32).toString('base64url')};
  await answers(await savePasskey(owner, wrong), 400, 'pairing_unavailable');
  await answers(await savePasskey(owner, wrong, box.pairing), 400, 'pairing_unavailable');
  const {ceremonyId} = await (await passkeyOptions(owner, box.pairing)).json();
  await endHour();
  await answers(await post('/passkeys/registration/verify', {ceremonyId, response: newPasskey(), setupPairing: box.pairing}, owner), 400, 'pairing_expired');
  await answers(await passkeyOptions(owner, box.pairing), 400, 'pairing_expired');
  assert.deepEqual([await passkeys(), await tied(box)], [0, false]);
});

test('a second session cannot take a request that is already tied, and the first still connects', async () => {
  const box = await openBox(), first = await signIn(box), second = await signIn(box);
  assert.equal((await savePasskey(first, box.pairing)).status, 201);
  await proveAgain();
  await answers(await savePasskey(second, box.pairing), 400, 'pairing_unavailable');
  assert.equal(await passkeys(), 1);
  assert.equal(await box.connects(second), 403);
  assert.equal(await box.connects(first), 'account_bound');
});

for (const code of ['of the sign-in', 'asked for on the page'] as const) test(`fifty minutes after the code ${code}, the first passkey is allowed only for the live request`, async () => {
  const box = await openBox(), owner = await signIn(code === 'of the sign-in' ? box : undefined);
  if (code !== 'of the sign-in') {
    await answers(await passkeyOptions(owner, box.pairing), 403, 'proof_required');
    await proveByEmail(owner);
  }
  await later(50);
  await answers(await passkeyOptions(owner), 403, 'proof_required');
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  assert.equal(await box.connects(owner), 'account_bound');
  const next = await openBox();
  await answers(await passkeyOptions(owner, next.pairing), 403, 'proof_required');
});

test('the emailed code of a sign-in for a box proves nothing but the first method', async () => {
  const box = await openBox(), owner = await signIn(box);
  await answers(await passkeyOptions(owner), 403, 'proof_required');
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  await answers(await post('/security/password', {password: 'Another long café password'}, owner), 403, 'proof_required');
  await answers(await passkeyOptions(owner, box.pairing), 403, 'proof_required');
  const next = await openBox(), again = await signIn(next);
  await answers(await passkeyOptions(again, next.pairing), 403, 'proof_required');
});

test('a sign-in that names an ended request, or a wrong one, opens no session', async () => {
  const box = await openBox(), sessions = await count('cloud_sessions');
  await answers(await emailedSignIn({setupPairing: {...box.pairing, state: randomBytes(32).toString('base64url')}}), 400, 'pairing_unavailable');
  await endHour();
  await answers(await emailedSignIn({setupPairing: box.pairing}), 400, 'pairing_expired');
  assert.equal(await count('cloud_sessions'), sessions);
});

test('only an emailed code covers the first method, not a recovery code used as proof', async () => {
  const box = await openBox(), owner = await signIn(box);
  await db.pool.query("UPDATE cloud_sessions SET action_proof_method='recovery'");
  await answers(await passkeyOptions(owner, box.pairing), 403, 'proof_required');
});

test('after 29 unused minutes a passkey is allowed; after 31 the session has ended and nothing is saved', async () => {
  const box = await openBox(), owner = await signIn(box);
  await unused(29);
  const {ceremonyId} = await (await passkeyOptions(owner, box.pairing)).json();
  assert.ok(ceremonyId);
  await unused(31);
  await answers(await post('/passkeys/registration/verify', {ceremonyId, response: newPasskey(), setupPairing: box.pairing}, owner), 401, 'session_expired');
  assert.deepEqual([await passkeys(), await tied(box)], [0, false]);
});

test('the first app connects the box, keeps this session and ends the others', async () => {
  const box = await openBox(), owner = await signIn(box), other = await signIn();
  const saved = await saveApp(owner, box.pairing);
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json()).recoveryCodes.length, 10);
  assert.deepEqual(saved.headers.getSetCookie(), []);
  assert.equal(await count('cloud_sessions', 'ended_at IS NULL'), 1);
  await answers(await beginApp(other), 403, 'credentials_invalid');
  assert.equal(await box.connects(owner), 'account_bound');
  assert.equal(await emails(), 2);
});

test('an app switched on without the request still ends every session', async () => {
  const box = await openBox(), owner = await signIn(box);
  await signIn();
  await proveByEmail(owner);
  const saved = await saveApp(owner);
  assert.equal(saved.status, 200);
  assert.ok(saved.headers.getSetCookie().every(cookie => /Max-Age=0/i.test(cookie)) && saved.headers.getSetCookie().length);
  assert.equal(await count('cloud_sessions', 'ended_at IS NULL'), 0);
  assert.equal(await box.connects(owner), 401);
});

test('an app is not switched on for an older session, a wrong secret, an ended request or one already taken', async () => {
  const early = await signIn();
  await proveByEmail(early);
  const box = await openBox(), owner = await signIn(box), second = await signIn(box);
  await answers(await beginApp(early, box.pairing), 400, 'pairing_unavailable');
  await answers(await saveApp(early, box.pairing, null), 400, 'pairing_unavailable');
  await answers(await saveApp(owner, {...box.pairing, state: randomBytes(32).toString('base64url')}, box.pairing), 400, 'pairing_unavailable');
  assert.deepEqual([await apps(), await recoveryCodes(), await tied(box), await count('cloud_sessions', 'ended_at IS NULL')], [0, 0, false, 3]);

  const begun = await (await beginApp(second, box.pairing)).json();
  await db.pool.query(`UPDATE setup_pairing_attempts SET cloud_account_id=(SELECT id FROM cloud_accounts),
    cloud_session_id=(SELECT id FROM cloud_sessions ORDER BY created_at LIMIT 1 OFFSET 1),cloud_security_revision=0,credential_hash=repeat('a',64)`);
  const activate = () => post('/authenticator/activate',
    {pendingToken: begun.pendingToken, code: actionTestTotp(begun.secret), setupPairing: box.pairing}, second);
  await answers(await activate(), 400, 'pairing_unavailable');
  await answers(await beginApp(second, box.pairing), 400, 'pairing_unavailable');
  await endHour();
  await answers(await activate(), 400, 'pairing_expired');
  await answers(await beginApp(second, box.pairing), 400, 'pairing_expired');
  assert.deepEqual([await apps(), await recoveryCodes()], [0, 0]);
});

test('fifty minutes after the code, the first app is allowed only for the live request', async () => {
  const box = await openBox(), owner = await signIn(box);
  await later(50);
  await answers(await beginApp(owner), 403, 'proof_required');
  assert.equal((await saveApp(owner, box.pairing)).status, 200);
  assert.equal(await box.connects(owner), 'account_bound');
  await answers(await beginApp(owner, (await openBox()).pairing), 403, 'proof_required');
});

test('after 29 unused minutes an app is allowed; after 31 the session has ended and nothing is saved', async () => {
  const box = await openBox(), owner = await signIn(box);
  await unused(29);
  const {pendingToken, secret} = await (await beginApp(owner, box.pairing)).json();
  await unused(31);
  await answers(await post('/authenticator/activate', {pendingToken, code: actionTestTotp(secret), setupPairing: box.pairing}, owner), 401, 'session_expired');
  await answers(await beginApp(owner, box.pairing), 401, 'session_expired');
  assert.deepEqual([await apps(), await recoveryCodes(), await tied(box)], [0, 0, false]);
});

/** Moves everything that carries a time back, as if the owner had left the key on the screen this long. */
async function keyShownFor(seconds: number) {
  await later(seconds / 60);
  await db.pool.query(`UPDATE cloud_sessions SET last_seen_at=last_seen_at-$1*interval '1 second'`, [seconds]);
  await db.pool.query(`UPDATE cloud_factor_enrolments SET created_at=created_at-$1*interval '1 second',expires_at=expires_at-$1*interval '1 second'`, [seconds]);
}
for (const connecting of [true, false])
  test(`${connecting ? 'while a box connects' : 'on the account page'}, an app key works after 14 minutes and not after 15 minutes and a second`, async () => {
    app = createApp(true, {factor: {keys: {activeKeyId: 'fixture', keys: {fixture: '13'.repeat(32)}},
      policy: {...emailLoginPolicy, pendingLifetimeMs: 900_000}}});
    const box = await openBox(), owner = await signIn(box), pairing = connecting ? box.pairing : undefined;
    if (!connecting) await proveByEmail(owner);
    const activate = ({pendingToken, secret}: {pendingToken: string; secret: string}) =>
      post('/authenticator/activate', {pendingToken, code: actionTestTotp(secret), ...naming(pairing)}, owner);
    const old = await (await beginApp(owner, pairing)).json();
    await keyShownFor(901);
    await answers(await activate(old), 400, 'setup_unavailable');
    assert.equal(await apps(), 0);
    if (!connecting) {
      // The ten minutes of the owner's own proof are over, so the account page asks for it again first.
      await answers(await beginApp(owner), 403, 'proof_required');
      await proveByEmail(owner);
    }
    const renewed = await beginApp(owner, pairing);
    assert.equal(renewed.status, 200);
    const fresh = await renewed.json();
    assert.notEqual(fresh.secret, old.secret);
    await db.pool.query('UPDATE cloud_sessions SET last_seen_at=clock_timestamp()');
    await keyShownFor(840);
    assert.equal((await activate(fresh)).status, 200);
    assert.equal(await apps(), 1);
  });

const cancelled = async (box: Box) => new URL((await (await box.cancel()).json()).returnUrl).searchParams.get('error');
for (const how of ['unused for 31 minutes', 'signed out'] as const)
  test(`a session ${how} on the recovery codes sends the box "expired", and the app and its codes stay`, async () => {
    const box = await openBox(), owner = await signIn(box);
    assert.equal((await saveApp(owner, box.pairing)).status, 200);
    if (how === 'signed out') assert.equal((await post('/logout', {}, owner)).status, 204);
    else await unused(31);
    assert.equal(await box.connects(owner), 401);
    assert.equal(await cancelled(box), 'expired');
    assert.deepEqual([await apps(), await recoveryCodes()], [1, 10]);
  });

test('a request cancelled while its session lives, or before anybody signed in, still says it was cancelled', async () => {
  const box = await openBox(), owner = await signIn(box);
  assert.equal(await cancelled(await openBox()), 'access_denied');
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  assert.equal(await cancelled(box), 'access_denied');
});

const methods = {passkey: {save: savePasskey, count: passkeys}, app: {save: saveApp, count: apps}};
type Method = keyof typeof methods;
const liveSessions = () => count('cloud_sessions', 'ended_at IS NULL');

for (const existing of ['passkey', 'app'] as const) for (const added of ['passkey', 'app'] as const)
  test(`with ${existing === 'app' ? 'an app' : 'a passkey'} already saved, a fresh proof cannot tie a box to a new ${added}`, async () => {
    const box = await openBox(), owner = await signIn(box);
    await proveByEmail(owner);
    assert.ok((await methods[existing].save(owner)).ok);
    // Saving an app has just ended this session.
    await db.pool.query('UPDATE cloud_sessions SET ended_at=NULL');
    await proveAgain();
    const before = [await passkeys(), await apps(), await recoveryCodes(), await liveSessions()];
    await answers(await methods[added].save(owner, box.pairing), 400, 'pairing_unavailable');
    assert.deepEqual([await passkeys(), await apps(), await recoveryCodes(), await liveSessions()], before);
    assert.equal(await tied(box), false);
    assert.ok((await methods[added].save(owner)).ok);
  });

/** Everything up to the last step, which is left for the test to send. */
async function prepare(method: Method, headers: Headers, setupPairing: unknown): Promise<() => Promise<Response>> {
  const reply = await (method === 'passkey' ? passkeyOptions : beginApp)(headers, setupPairing);
  assert.equal(reply.status, 200, await reply.clone().text());
  const begun = await reply.json();
  return async () => method === 'passkey'
    ? post('/passkeys/registration/verify', {ceremonyId: begun.ceremonyId, response: newPasskey(), setupPairing}, headers)
    : post('/authenticator/activate', {pendingToken: begun.pendingToken, code: actionTestTotp(begun.secret), setupPairing}, headers);
}

for (const method of ['passkey', 'app'] as const)
  test(`the first ${method} is refused for another box's request`, async () => {
    const theirs = await openBox(), mine = await openBox(), owner = await signIn(mine);
    for (const mixed of [{...theirs.pairing, state: mine.pairing.state}, {...theirs.pairing, codeChallenge: mine.pairing.codeChallenge},
      {...mine.pairing, requestId: randomUUID()}]) {
      await answers(await methods[method].save(owner, mixed), 400, 'pairing_unavailable');
      await answers(await methods[method].save(owner, mixed, mine.pairing), 400, 'pairing_unavailable');
    }
    assert.deepEqual([await passkeys(), await apps(), await recoveryCodes(), await tied(theirs), await tied(mine)], [0, 0, 0, false, false]);
    assert.ok((await methods[method].save(owner, mine.pairing)).ok);
  });

const lockWaits = async (): Promise<number> => (await db.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
  WHERE application_name=$1 AND wait_event_type='Lock'`, [db.schema])).rows[0].n;
/** Holds the request until both last steps are waiting for a lock, so that they really meet. */
async function together(box: Box, first: () => Promise<Response>, second: () => Promise<Response>) {
  const holder = await db.secondPool.connect();
  let replies: Promise<Response[]> | undefined;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM setup_pairing_attempts WHERE id=$1 FOR UPDATE', [box.requestId]);
    replies = Promise.all([first(), second()]);
    replies.catch(() => {});
    const deadline = Date.now() + 10_000;
    while (await lockWaits() < 2) {
      assert.ok(Date.now() < deadline, 'both saves should be waiting');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  } finally {
    await holder.query('ROLLBACK');
    holder.release();
  }
  return replies;
}

for (const [one, two] of [['passkey', 'passkey'], ['passkey', 'app'], ['app', 'passkey']] as const)
  test(`two sessions of one account saving a ${one} and a ${two} at once: one is saved and tied`, async () => {
    for (let round = 0; round < 3; round++) {
      if (round) await start();
      const box = await openBox(), sessions = [await signIn(box), await signIn(box)] as const;
      const replies = await together(box, await prepare(one, sessions[0], box.pairing), await prepare(two, sessions[1], box.pairing));
      const [won, lost] = replies[0]!.ok ? [0, 1] : [1, 0];
      assert.ok(replies[won]!.ok, await replies[won]!.clone().text());
      assert.ok([400, 401, 403].includes(replies[lost]!.status), await replies[lost]!.clone().text());
      assert.equal(await passkeys() + await apps(), 1);
      assert.equal(await box.connects(sessions[won]!), 'account_bound');
    }
  });

for (const [one, two] of [['passkey', 'passkey'], ['app', 'app'], ['passkey', 'app']] as const)
  test(`two accounts naming one request with a ${one} and a ${two} at once: one is saved and tied, the other can still save its own`, async () => {
    for (let round = 0; round < 3; round++) {
      if (round) await start();
      await signUp('other@example.test');
      const box = await openBox(), sessions = [await signIn(box), await signIn(box, 'other@example.test')] as const, kinds = [one, two];
      const replies = await together(box, await prepare(one, sessions[0], box.pairing), await prepare(two, sessions[1], box.pairing));
      const [won, lost] = replies[0]!.ok ? [0, 1] : [1, 0];
      assert.ok(replies[won]!.ok, await replies[won]!.clone().text());
      await answers(replies[lost]!, 400, 'pairing_unavailable');
      assert.equal(await passkeys() + await apps(), 1);
      assert.equal(await box.connects(sessions[won]!), 'account_bound');
      await proveByEmail(sessions[lost]!);
      assert.ok((await methods[kinds[lost]!].save(sessions[lost]!)).ok);
      assert.equal(await passkeys() + await apps(), 2);
    }
  });

async function snapshot() {
  const rows = async (sql: string) => (await db.pool.query(sql)).rows;
  return {
    methods: [await rows('SELECT * FROM cloud_passkeys'), await rows('SELECT * FROM cloud_authenticator_factors'),
      await rows('SELECT * FROM cloud_factor_recovery_codes'), await rows('SELECT * FROM cloud_factor_replays')],
    sessions: await rows(`SELECT id,ended_at,action_security_revision,action_proved_at,action_proof_method,action_credential_fingerprint
      FROM cloud_sessions ORDER BY id`),
    handover: await rows('SELECT * FROM owner_transfers'), emails: await count('email_outbox'),
  };
}
for (const method of ['passkey', 'app'] as const) for (const how of ['ended', 'taken', 'still open'] as const)
  test(`the last step of the first ${method} with a request ${how} ${how === 'still open' ? 'changes' : 'keeps'} the methods, codes, sessions, handover and emails`, async () => {
    const box = await openBox(), owner = await signIn(box);
    await signIn();
    // A pending handover makes the save send emails, which have to be undone too.
    await db.pool.query(`INSERT INTO owner_transfers(id,organisation_id,sender_id,sender_email,recipient_email,recipient_needs_enrolment,locale)
      SELECT $1,organisation_id,account_id,$2,'next@example.test',true,'en' FROM organisation_memberships`, [randomUUID(), email]);
    const finish = await prepare(method, owner, box.pairing);
    if (how === 'ended') await endHour();
    if (how === 'taken') await db.pool.query(`UPDATE setup_pairing_attempts SET cloud_account_id=(SELECT id FROM cloud_accounts),
      cloud_session_id=(SELECT id FROM cloud_sessions ORDER BY created_at DESC LIMIT 1),cloud_security_revision=0,credential_hash=repeat('a',64)`);
    const before = await snapshot(), reply = await finish();
    if (how === 'still open') {
      assert.ok(reply.ok, await reply.clone().text());
      const changed = await snapshot();
      for (const part of ['methods', 'sessions', 'handover', 'emails'] as const) assert.notDeepEqual(changed[part], before[part], part);
      return;
    }
    await answers(reply, 400, how === 'ended' ? 'pairing_expired' : 'pairing_unavailable');
    assert.deepEqual(await snapshot(), before);
  });

for (const saved of [false, true])
  test(`${saved ? 'after' : 'before'} the first passkey, the emailed code of a sign-in for a box opens no other protected action`, async () => {
    // Without the enrolment rule, so that only the missing proof can refuse an account that has no method.
    app = createApp(false);
    const box = await openBox(), owner = await signIn(box);
    if (saved) assert.equal((await savePasskey(owner, box.pairing)).status, 201);
    assert.deepEqual((await db.pool.query('SELECT action_proved_at,action_proof_method FROM cloud_sessions')).rows,
      [{action_proved_at: null, action_proof_method: 'email'}]);
    const id = saved ? (await db.pool.query('SELECT id FROM cloud_passkeys')).rows[0].id : randomUUID();
    const {organisation_id: organisationId, id: legalBusinessId} = (await db.pool.query('SELECT id,organisation_id FROM legal_businesses')).rows[0];
    const approval = {requestId: randomUUID(), code: '12345678', organisationId, legalBusinessId};
    const before = await snapshot();
    for (const [path, body] of [
      ['/passkeys/registration/options', {}], ['/passkeys/remove', {id}], ['/authenticator/begin', {}], ['/authenticator/remove', {}],
      ['/authenticator/regenerate', {}], ['/security/password', {password: 'Another long café password'}], ['/security/email', {email: 'new@example.test'}],
      ['/owner-transfers/create', {organisationId, email: 'next@example.test'}],
    ] as const) {
      const reply = await post(path, body, owner);
      assert.deepEqual([path, reply.status, await reply.json()], [path, 403, {error: 'proof_required'}]);
    }
    await answers(await post('/pairing/approve', approval, owner), 403, saved ? 'proof_required' : 'enrollment_required');
    assert.deepEqual(await snapshot(), before);
    if (!saved) return;
    await proveAgain();
    await answers(await post('/pairing/approve', approval, owner), 400, 'pairing_unavailable');
  });

test('a session that was signed out saves nothing for a box', async () => {
  const box = await openBox(), owner = await signIn(box);
  const finish = [await prepare('passkey', owner, box.pairing), await prepare('app', owner, box.pairing)];
  assert.equal((await post('/logout', {}, owner)).status, 204);
  await answers(await passkeyOptions(owner, box.pairing), 401, 'unauthenticated');
  await answers(await finish[0]!(), 401, 'unauthenticated');
  await answers(await beginApp(owner, box.pairing), 401, 'unauthenticated');
  await answers(await finish[1]!(), 401, 'unauthenticated');
  assert.deepEqual([await passkeys(), await apps(), await tied(box)], [0, 0, false]);
});

// A lost passkey: what connects a box when the passkey itself is not used.
const wrongSecret = (box: Box) => ({...box.pairing, state: randomBytes(32).toString('base64url')});
const newestCode = async () => {
  const mail = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='sign_in_check' ORDER BY created_at DESC LIMIT 1")).rows[0]);
  assert.ok('code' in mail);
  return mail.code;
};
/** The account after an earlier, ordinary visit that left it with these ways to sign in. */
async function accountWith(...has: ('passkey' | 'app' | 'codes' | 'used codes')[]) {
  let secret = '', codes: string[] = [];
  if (has.includes('passkey')) {
    const owner = await signIn();
    await proveByEmail(owner);
    assert.equal((await savePasskey(owner)).status, 201);
  }
  if (has.includes('app')) {
    const owner = await signIn();
    await proveAgain();
    const begun = await (await beginApp(owner)).json();
    secret = begun.secret;
    const saved = await post('/authenticator/activate', {pendingToken: begun.pendingToken, code: actionTestTotp(secret)}, owner);
    assert.equal(saved.status, 200, await saved.clone().text());
    codes = (await saved.json()).recoveryCodes;
  } else if (has.includes('codes') || has.includes('used codes')) {
    const owner = await signIn();
    await proveAgain();
    const made = await post('/authenticator/regenerate', {}, owner);
    assert.equal(made.status, 200, await made.clone().text());
    codes = (await made.json()).recoveryCodes;
  }
  if (!has.includes('codes')) await db.pool.query('UPDATE cloud_factor_recovery_codes SET consumed_at=clock_timestamp()');
  // Whatever signs in below is the only live session.
  await db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp() WHERE ended_at IS NULL');
  return {codes, appCode: () => actionTestTotp(secret, 1)};
}
type Step = {challengeToken: string};
/** The step that the emailed code opens for an account with unused recovery codes. */
async function recoveryStep(box: Box): Promise<Step> {
  const reply = await emailedSignIn({setupPairing: box.pairing});
  assert.equal(reply.status, 202, await reply.clone().text());
  assert.deepEqual(reply.headers.getSetCookie(), []);
  const {expiresAt, ...step} = await reply.json();
  assert.deepEqual(step, {recoveryRequired: true, challengeToken: step.challengeToken});
  assert.ok(Date.parse(expiresAt) > Date.now());
  return step;
}
const recover = ({challengeToken}: Step, code: string, setupPairing?: unknown) => post('/login/recovery', {challengeToken, code, ...naming(setupPairing)});
const passwordStep = async () => (await post('/login', {email, password})).json();
/** The token of a code that was emailed, and entered, before anybody signed in. */
async function enteredCode(box: Box): Promise<string> {
  const asked = await (await post('/email-code/request', {email, setupPairing: box.pairing})).json();
  const mail = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_code' ORDER BY created_at DESC LIMIT 1")).rows[0]);
  assert.ok('code' in mail);
  const checked = await post('/email-code/check', {token: asked.token, code: mail.code, setupPairing: box.pairing});
  assert.equal(checked.status, 200, await checked.clone().text());
  assert.equal((await checked.json()).account, true);
  return asked.token;
}
const passwordAfterCode = async (token: string, box: Box) => post('/email-code/password', {token, password, setupPairing: box.pairing});
const codeThenPassword = async (box: Box) => passwordAfterCode(await enteredCode(box), box);
async function connected(reply: Response, box: Box) {
  assert.equal(reply.status, 200, await reply.clone().text());
  assert.equal((await reply.clone().json()).setupTied, true);
  assert.equal(await box.connects(sessionOf(reply)), 'account_bound');
}

for (const has of [['passkey'], ['passkey', 'used codes']] as const)
  test(`with ${has.join(' and ')}, the password and the emailed code connect the box`, async () => {
    await accountWith(...has);
    const box = await openBox();
    await connected(await emailedSignIn({setupPairing: box.pairing}), box);
  });

test('with an app and no unused codes, the app code connects the box and no email is sent', async () => {
  const {appCode} = await accountWith('passkey', 'app'), box = await openBox(), sent = await emails();
  const {challengeToken, ...step} = await passwordStep();
  assert.equal(step.factorRequired, true);
  await answers(await post('/login/factor', {challengeToken, proof: {kind: 'totp', code: '000000'}, setupPairing: box.pairing}), 401, 'credentials_invalid');
  assert.equal(await tied(box), false);
  await connected(await post('/login/factor', {challengeToken, proof: {kind: 'totp', code: appCode()}, setupPairing: box.pairing}), box);
  assert.equal(await emails(), sent);
});

test('with codes and no app, the emailed code opens no session, and one recovery code then connects the box', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox(), step = await recoveryStep(box);
  assert.deepEqual([await liveSessions(), await tied(box)], [0, false]);
  await answers(await post('/login/email', {challengeToken: step.challengeToken, code: await newestCode(), setupPairing: box.pairing}), 401, 'credentials_invalid');
  await answers(await recover(step, 'AB'.repeat(16), box.pairing), 401, 'credentials_invalid');
  assert.deepEqual([await liveSessions(), await recoveryCodes()], [0, 10]);
  await connected(await recover(step, codes[0]!, box.pairing), box);
  assert.equal(await recoveryCodes(), 9);
});

test('codes only: leaving out the emailed code fails and spends no code', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox();
  await answers(await recover(await passwordStep(), codes[0]!, box.pairing), 401, 'credentials_invalid');
  assert.deepEqual([await liveSessions(), await recoveryCodes(), await tied(box)], [0, 10, false]);
});

for (const kind of ['totp', 'recovery'] as const)
  test(`with an app and unused codes, ${kind === 'totp' ? 'the app code' : 'a recovery code'} connects the box and no email is sent`, async () => {
    const {codes, appCode} = await accountWith('passkey', 'app', 'codes'), box = await openBox(), sent = await emails();
    const {challengeToken} = await passwordStep();
    await connected(await post('/login/factor', {challengeToken, proof: {kind, code: kind === 'totp' ? appCode() : codes[0]}, setupPairing: box.pairing}), box);
    assert.equal(await emails(), sent);
  });

test('with neither passkey nor app, the emailed code ties nothing until the first method is saved', async () => {
  const box = await openBox(), reply = await emailedSignIn({setupPairing: box.pairing}), owner = sessionOf(reply);
  assert.equal((await reply.json()).setupTied, false);
  assert.equal(await tied(box), false);
  assert.equal(await box.connects(owner), 403);
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  assert.equal(await box.connects(owner), 'account_bound');
});

test('without a request the emailed code opens the account and connects nothing', async () => {
  await accountWith('passkey', 'codes');
  const box = await openBox(), reply = await emailedSignIn();
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(await reply.json()), ['accountId']);
  assert.equal(await box.connects(sessionOf(reply)), 403);
});

test('without a request password and a recovery code still sign in, and connect nothing', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox();
  const reply = await recover(await passwordStep(), codes[0]!);
  assert.equal(reply.status, 200);
  assert.deepEqual(Object.keys(await reply.json()), ['accountId']);
  assert.equal(await box.connects(sessionOf(reply)), 403);
});

for (const has of [['passkey'], ['passkey', 'codes']] as const)
  test(`with ${has.join(' and ')}, a wrong, ended or taken request opens no session and no further step`, async () => {
    await accountWith(...has);
    const box = await openBox(), steps = () => count('cloud_sign_in_checks', 'consumed_at IS NULL');
    const refused = async (setupPairing: unknown, error: string) => {
      await db.pool.query('UPDATE cloud_sign_in_checks SET consumed_at=clock_timestamp()');
      const reply = await emailedSignIn({setupPairing});
      assert.deepEqual(reply.headers.getSetCookie(), []);
      await answers(reply, 400, error);
      assert.deepEqual([await liveSessions(), await steps()], [0, 1]);
    };
    await refused(wrongSecret(box), 'pairing_unavailable');
    await db.pool.query(`UPDATE setup_pairing_attempts SET cloud_account_id=(SELECT id FROM cloud_accounts),
      cloud_session_id=(SELECT id FROM cloud_sessions LIMIT 1),cloud_security_revision=0`);
    await refused(box.pairing, 'pairing_unavailable');
    await db.pool.query('UPDATE setup_pairing_attempts SET cloud_account_id=NULL,cloud_session_id=NULL,cloud_security_revision=NULL');
    await endHour();
    await refused(box.pairing, 'pairing_expired');
  });

test('a wrong or ended request on the recovery step opens no session and spends no code', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox(), step = await recoveryStep(box);
  await answers(await recover(step, codes[0]!, wrongSecret(box)), 400, 'pairing_unavailable');
  await endHour();
  await answers(await recover(step, codes[0]!, box.pairing), 400, 'pairing_expired');
  assert.deepEqual([await liveSessions(), await recoveryCodes()], [0, 10]);
});

test('the recovery step ends after five minutes, after too many tries, and with the password it was opened with', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox();
  const refused = async (step: Step) => {
    await answers(await recover(step, codes[0]!, box.pairing), 401, 'credentials_invalid');
    assert.deepEqual([await liveSessions(), await recoveryCodes()], [0, 10]);
  };
  const late = await recoveryStep(box);
  await db.pool.query("UPDATE cloud_sign_in_checks SET created_at=created_at-interval '5 minutes',expires_at=expires_at-interval '5 minutes'");
  await refused(late);
  const tried = await recoveryStep(box);
  for (let i = 0; i < emailLoginPolicy.challengeAttempts; i++) await answers(await recover(tried, 'AB'.repeat(16), box.pairing), 401, 'credentials_invalid');
  await refused(tried);
  const changed = await recoveryStep(box);
  await db.pool.query("UPDATE cloud_credentials SET password_hash='changed'");
  await refused(changed);
});

test('two sign-ins at once with the same recovery code: one connects', async () => {
  const {codes} = await accountWith('passkey', 'codes'), boxes = [await openBox(), await openBox()];
  const steps = [await recoveryStep(boxes[0]!), await recoveryStep(boxes[1]!)];
  const replies = await Promise.all(steps.map((step, i) => recover(step, codes[0]!, boxes[i]!.pairing)));
  const winner = replies.findIndex(reply => reply.status === 200);
  assert.ok(winner >= 0);
  await answers(replies[1 - winner]!, 401, 'credentials_invalid');
  assert.deepEqual([await liveSessions(), await recoveryCodes(), await tied(boxes[1 - winner]!)], [1, 9, false]);
  await connected(replies[winner]!, boxes[winner]!);
});

test('one recovery step answered twice at once with two different codes connects once and spends one code', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox(), step = await recoveryStep(box);
  const replies = await Promise.all(codes.slice(0, 2).map(code => recover(step, code, box.pairing)));
  const winner = replies.findIndex(reply => reply.status === 200);
  assert.ok(winner >= 0);
  await answers(replies[1 - winner]!, 401, 'credentials_invalid');
  assert.deepEqual([await liveSessions(), await recoveryCodes()], [1, 9]);
  await connected(replies[winner]!, box);
});

test('a recovery step opened for one box connects only the box whose own secret comes with the code', async () => {
  const {codes} = await accountWith('passkey', 'codes'), opened = await openBox(), box = await openBox();
  const reply = await recover(await recoveryStep(opened), codes[0]!, box.pairing);
  await connected(reply, box);
  assert.equal(await opened.connects(sessionOf(reply)), 403);
  assert.deepEqual([await tied(opened), await liveSessions(), await recoveryCodes()], [false, 1, 9]);
});

for (const first of ['the sign-in', 'the cancellation'] as const)
  test(`a recovery-code sign-in and a cancellation of its request at once, ${first} first`, async () => {
    const {codes} = await accountWith('passkey', 'codes'), box = await openBox(), step = await recoveryStep(box);
    const calls = [async () => recover(step, codes[0]!, box.pairing), async () => box.cancel()];
    if (first === 'the cancellation') calls.reverse();
    const replies = await together(box, calls[0]!, async () => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && await lockWaits() < 1) await new Promise(resolve => setTimeout(resolve, 5));
      return calls[1]!();
    });
    const [signedIn, cancellation] = first === 'the sign-in' ? replies : replies.toReversed();
    assert.equal(cancellation!.status, 200);
    assert.equal(new URL((await cancellation!.json()).returnUrl).searchParams.get('error'), 'access_denied');
    if (first === 'the cancellation') {
      await answers(signedIn!, 400, 'pairing_expired');
      assert.deepEqual([await liveSessions(), await recoveryCodes(), await tied(box)], [0, 10, false]);
      return;
    }
    assert.equal(signedIn!.status, 200);
    assert.equal((await signedIn!.clone().json()).setupTied, true);
    assert.equal(await box.connects(sessionOf(signedIn!)), 400);
  });

test('connecting with the emailed code gives no right to download a backup or its key', async () => {
  await accountWith('passkey');
  const unexpected = () => { throw new Error('No backup is read in this test'); };
  app = createApp(true, {planMode: 'test-venue-levels', captures: {vault: {} as BackupKeyVault, objects: unexpected, grant: unexpected}});
  const box = await openBox(), owner = await signIn(box), backup = {venueId: randomUUID(), pointId: randomUUID()};
  assert.equal(await box.connects(owner), 'account_bound');
  const paths = ['/backups/download', '/backups/download-key', '/backups/download-manifest'];
  for (const path of paths) await answers(await post(path, backup, owner), 403, 'proof_required');
  await proveAgain();
  for (const path of paths) await answers(await post(path, backup, owner), 403, 'permission_denied');
});

test('connecting with the emailed code gives no right to change how the owner signs in, or to approve a real box', async () => {
  await accountWith('passkey');
  const box = await openBox(), owner = await signIn(box);
  assert.equal(await box.connects(owner), 'account_bound');
  const id = (await db.pool.query('SELECT id FROM cloud_passkeys')).rows[0].id, before = await snapshot();
  for (const [path, body] of [['/passkeys/registration/options', {}], ['/passkeys/remove', {id}], ['/authenticator/begin', {}],
    ['/authenticator/regenerate', {}]] as const) await answers(await post(path, body, owner), 403, 'proof_required');
  await answers(await passkeyOptions(owner, box.pairing), 403, 'proof_required');
  const {organisation_id: organisationId, id: legalBusinessId} = (await db.pool.query('SELECT id,organisation_id FROM legal_businesses')).rows[0];
  await answers(await post('/pairing/approve', {requestId: randomUUID(), code: '12345678', organisationId, legalBusinessId}, owner), 403, 'proof_required');
  assert.deepEqual(await snapshot(), before);
});

for (const has of [['passkey'], ['passkey', 'used codes']] as const)
  test(`a code entered before the password connects the box with ${has.join(' and ')}, and no second email is sent`, async () => {
    await accountWith(...has);
    const box = await openBox(), sent = await emails();
    await connected(await codeThenPassword(box), box);
    assert.equal(await emails(), sent);
  });

for (const has of [['passkey', 'app'], ['passkey', 'app', 'codes']] as const)
  test(`a code entered before the password still leaves an account with ${has.join(', ')} to use its app${has.length > 2 ? ' or a recovery code' : ''}`, async () => {
    const {appCode, codes} = await accountWith(...has), box = await openBox(), sent = await emails();
    const reply = await codeThenPassword(box);
    assert.equal(reply.status, 202, await reply.clone().text());
    assert.deepEqual(reply.headers.getSetCookie(), []);
    const {challengeToken, expiresAt, ...step} = await reply.json();
    assert.deepEqual(step, {factorRequired: true});
    assert.ok(Date.parse(expiresAt) > Date.now());
    assert.deepEqual([await liveSessions(), await tied(box)], [0, false]);
    const proof = has.length > 2 ? {kind: 'recovery', code: codes[0]!} : {kind: 'totp', code: appCode()};
    await connected(await post('/login/factor', {challengeToken, proof, setupPairing: box.pairing}), box);
    assert.equal(await emails(), sent);
  });

test('with an app, a request that ends while the password waits opens no further step, and the token works for the next box', async () => {
  await accountWith('passkey', 'app');
  const box = await openBox(), token = await enteredCode(box), holder = await db.secondPool.connect();
  let reply: Promise<Response> | undefined;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM cloud_accounts FOR UPDATE');
    reply = passwordAfterCode(token, box);
    const deadline = Date.now() + 10_000;
    while (await lockWaits() < 1) {
      assert.ok(Date.now() < deadline, 'the password should be waiting');
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await endHour();
  } finally { await holder.query('ROLLBACK'); holder.release(); }
  await answers(await reply, 400, 'pairing_expired');
  assert.equal(await count('cloud_factor_login_challenges'), 0);
  assert.deepEqual((await db.pool.query('SELECT consumed_at FROM cloud_email_codes')).rows, [{consumed_at: null}]);
  assert.equal((await passwordAfterCode(token, await openBox())).status, 202);
});

test('a code entered before the password still needs a recovery code when some are unused', async () => {
  const {codes} = await accountWith('passkey', 'codes'), box = await openBox(), reply = await codeThenPassword(box);
  assert.equal(reply.status, 202, await reply.clone().text());
  assert.deepEqual(reply.headers.getSetCookie(), []);
  const {challengeToken, expiresAt, ...step} = await reply.json();
  assert.deepEqual(step, {recoveryRequired: true});
  assert.ok(Date.parse(expiresAt) > Date.now());
  assert.deepEqual([await liveSessions(), await tied(box), await recoveryCodes()], [0, false, 10]);
  await connected(await recover({challengeToken}, codes[0]!, box.pairing), box);
  assert.equal(await recoveryCodes(), 9);
});

test('a code entered before the password ties nothing for an account with neither passkey nor app, and covers its first method only', async () => {
  const box = await openBox(), reply = await codeThenPassword(box), owner = sessionOf(reply);
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).setupTied, false);
  assert.equal(await box.connects(owner), 403);
  await answers(await passkeyOptions(owner), 403, 'proof_required');
  assert.equal((await savePasskey(owner, box.pairing)).status, 201);
  assert.equal(await box.connects(owner), 'account_bound');
  await answers(await post('/security/password', {password: 'Another long café password'}, owner), 403, 'proof_required');
});
