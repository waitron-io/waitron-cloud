import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, randomUUID, sign} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createLeaseIssuer, SignupStore, type PasskeyCeremonyAdapter, type RegistrationResponseJSON} from '@waitron-cloud/registration';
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
beforeEach(async () => {
  await resetSchema(db.pool);
  app = createAccountApp({pool: db.pool, outbox: db.outbox, leaseIssuer: issuer, planMode: 'existing', passkeyAdapter: device,
    factor: {keys: {activeKeyId: 'fixture', keys: {fixture: '13'.repeat(32)}}, policy: emailLoginPolicy},
    config: {...accountHttpConfig({NODE_ENV: 'production', CLOUD_PORTAL_ORIGIN: origin, CLOUD_HTTP_RATE_KEY: db.rateKey,
      CLOUD_DEMO_PAIRING: 'true', CLOUD_PREPARATION_PAIRING: 'true'}), requireEnrollment: true}});
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request(email);
  const mail = db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);
  assert.ok('token' in mail);
  await signup.complete(mail.token, {password, organisationName: 'Café Sol', legalBusinessName: 'Café Sol SL', countryCode: 'ES'});
});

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

const emailedSignIn = async (extra: Record<string, unknown> = {}) =>
  completeEmailProof(db, await post('/login', {email, password}), body => post('/login/email', {...body, ...extra}));
function sessionOf(reply: Response): Headers {
  const cookie = reply.headers.getSetCookie().map(item => item.split(';')[0]!).join('; ');
  return {cookie, 'x-csrf-token': /__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!};
}
async function signIn(box?: Box) {
  const reply = await emailedSignIn(box && {setupPairing: box.pairing});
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
async function answers(reply: Response, status: number, error: string) {
  assert.deepEqual([reply.status, await reply.json()], [status, {error}]);
}
const count = async (table: string, where = 'true') => (await db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
const passkeys = () => count('cloud_passkeys');
const tied = async (box: Box) => (await db.pool.query('SELECT cloud_session_id FROM setup_pairing_attempts WHERE id=$1', [box.requestId])).rows[0].cloud_session_id !== null;
const unused = (minutes: number) => db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-$1*interval '1 minute'", [minutes]);
const endHour = () => db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
/** Every session has just proved itself, so only the request can refuse the next step. */
const proveAgain = () => db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp(),action_proof_method='passkey',
  action_credential_fingerprint=(SELECT encode(sha256(convert_to(password_hash,'UTF8')),'hex') FROM cloud_credentials)`);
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
