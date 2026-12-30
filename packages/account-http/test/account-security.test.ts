import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {clearEndedSignInDevices, encryptFactorSecret, hashSecret} from '@waitron-cloud/identity';
import type {PasskeyCeremonyAdapter} from '@waitron-cloud/registration';
import {recoveryCodeHash} from '../../registration/src/password-login.ts';
import {createAccountApp} from '../src/app.ts';
import {database,completeEmailProof,emailLoginPolicy} from './fixtures.ts';
import {openProofWindow} from '../../registration/test/fixtures/action-proof.ts';

let db: Awaited<ReturnType<typeof database>>;
let app: ReturnType<typeof createAccountApp>;
const origin = 'https://cloud.example.test';
const password = 'A distinct account password';
const config = () => ({portalOrigin: origin, production: true, rateKey: db.rateKey, trustedProxyIps: [] as string[]});

before(async () => { db = await database(); });
after(async () => db?.close());
beforeEach(async () => {
  await resetSchema(db.pool);
  app = createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool: db.pool, outbox: db.outbox, config: config()});
});

function request(path: string, body?: unknown, options: {headers?: Record<string, string>; method?: string} = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has('origin')) headers.set('origin', origin);
  if (body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return app.request(`${origin}/api/account${path}`, {method: options.method ?? (body === undefined ? 'GET' : 'POST'), headers,
    ...(body === undefined ? {} : {body: JSON.stringify(body)})},
  {incoming: {socket: {remoteAddress: '192.0.2.10'}}} as HttpBindings);
}

function cookies(response: Response) {
  const values = response.headers.getSetCookie().map(line => line.split(';')[0]!);
  return {header: values.join('; '), csrf: values.find(value => value.startsWith('__Host-cloud_csrf='))!.split('=')[1]!};
}

async function account(email: string) {
  const accountId = randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [accountId]);
  await db.pool.query('INSERT INTO cloud_credentials (account_id, email, password_hash) VALUES ($1, $2, $3)',
    [accountId, email, await hashSecret(password)]);
  return {accountId, email};
}

async function signIn(email: string) {
  const response = await completeEmailProof(db,await request('/login', {email, password}),body=>request('/login/email',body));
  assert.equal(response.status, 200);
  return cookies(response);
}

test('session list is passive, account-scoped and identifies the current session', async () => {
  const owner = await account('owner@example.test');
  const current = await signIn(owner.email);
  await signIn(owner.email);
  const foreign = await account('foreign@example.test');
  await signIn(foreign.email);
  const before = (await db.pool.query('SELECT token_hash, last_seen_at FROM cloud_sessions ORDER BY token_hash')).rows;

  const response = await request('/sessions', undefined, {headers: {cookie: current.header}});

  assert.equal(response.status, 200);
  const body = await response.json() as {sessions: {id: string; createdAt: string; lastUsedAt: string; expiresAt: string; current: boolean}[]};
  assert.equal(body.sessions.length, 2);
  assert.equal(body.sessions.filter(session => session.current).length, 1);
  for (const session of body.sessions) {
    assert.match(session.id, /^[0-9a-f-]{36}$/);
    for (const value of [session.createdAt, session.lastUsedAt, session.expiresAt]) assert.ok(Number.isFinite(Date.parse(value)));
  }
  assert.deepEqual((await db.pool.query('SELECT token_hash, last_seen_at FROM cloud_sessions ORDER BY token_hash')).rows, before);
});

test('session revocation requires exact CSRF input and hides other accounts', async () => {
  const owner = await account('owner@example.test');
  const current = await signIn(owner.email);
  const target = await signIn(owner.email);
  const targetList = await (await request('/sessions', undefined, {headers: {cookie: target.header}})).json() as
    {sessions: {id: string; current: boolean}[]};
  const targetId = targetList.sessions.find(session => session.current)!.id;
  const foreign = await account('foreign@example.test');
  const foreignSession = await signIn(foreign.email);
  const foreignList = await (await request('/sessions', undefined, {headers: {cookie: foreignSession.header}})).json() as
    {sessions: {id: string; current: boolean}[]};
  const foreignId = foreignList.sessions.find(session => session.current)!.id;

  assert.equal((await request('/sessions/revoke', {id: targetId}, {headers: {cookie: current.header}})).status, 403);
  assert.equal((await request('/sessions/revoke', {id: targetId, extra: true},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}})).status, 400);
  assert.equal((await request('/sessions/revoke', {id: 'not-a-uuid'},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}})).status, 400);
  assert.equal((await request('/sessions/revoke', {id: foreignId},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}})).status, 204);
  assert.equal((await request('/session', undefined, {headers: {cookie: foreignSession.header}})).status, 200);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await request('/sessions/revoke', {id: targetId},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}})).status, 204);
  assert.equal((await request('/session', undefined, {headers: {cookie: target.header}})).status, 401);
});

test('revoking the current session clears its cookies and stale authority cannot revoke another session', async () => {
  const owner = await account('owner@example.test');
  const current = await signIn(owner.email);
  const target = await signIn(owner.email);
  const sessions = await (await request('/sessions', undefined, {headers: {cookie: current.header}})).json() as
    {sessions: {id: string; current: boolean}[]};
  const currentId = sessions.sessions.find(session => session.current)!.id;
  const targetId = sessions.sessions.find(session => !session.current)!.id;
  await db.pool.query('UPDATE cloud_accounts SET disabled_at = clock_timestamp() WHERE id = $1', [owner.accountId]);
  assert.equal((await request('/sessions/revoke', {id: targetId},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}})).status, 401);
  assert.equal((await request('/session', undefined, {headers: {cookie: target.header}})).status, 401);
  await db.pool.query('UPDATE cloud_accounts SET disabled_at = NULL WHERE id = $1', [owner.accountId]);
  assert.equal((await request('/session', undefined, {headers: {cookie: target.header}})).status, 200);

  const response = await request('/sessions/revoke', {id: currentId},
    {headers: {cookie: current.header, 'x-csrf-token': current.csrf}});
  assert.equal(response.status, 204);
  assert.equal(response.headers.getSetCookie().length, 2);
  assert.ok(response.headers.getSetCookie().every(value => /Max-Age=0/i.test(value)));
  assert.equal((await request('/session', undefined, {headers: {cookie: current.header}})).status, 401);
});

test('concurrent logout and revoke both return 204 and leave the target ended', async () => {
  const owner = await account('owner@example.test');
  const actor = await signIn(owner.email);
  const target = await signIn(owner.email);
  const targetList = await (await request('/sessions', undefined, {headers: {cookie: target.header}})).json() as
    {sessions: {id: string; current: boolean}[]};
  const targetId = targetList.sessions.find(session => session.current)!.id;
  const [revoked, loggedOut] = await Promise.all([
    request('/sessions/revoke', {id: targetId}, {headers: {cookie: actor.header, 'x-csrf-token': actor.csrf}}),
    request('/logout', {}, {headers: {cookie: target.header, 'x-csrf-token': target.csrf}}),
  ]);
  assert.equal(revoked.status, 204);
  assert.equal(loggedOut.status, 204);
  assert.equal((await request('/session', undefined, {headers: {cookie: target.header}})).status, 401);
});

test('password change requires session proof and exact CSRF body, then clears cookies',async()=>{
  const owner=await account('change-password@example.test'),actor=await signIn(owner.email);
  const body={password:'A synthetic replacement password',locale:'en'};
  const headers={cookie:actor.header,'x-csrf-token':actor.csrf};
  assert.equal((await request('/security/password',body,{headers:{cookie:actor.header}})).status,403);
  assert.equal((await request('/security/password',body,{headers})).status,403);
  await openProofWindow(db.pool,actor.header.match(/__Host-cloud_session=([^; ]+)/)![1]!);
  assert.equal((await request('/security/password',{...body,extra:true},{headers})).status,400);
  const response=await request('/security/password',body,{headers});assert.equal(response.status,204);
  assert.equal(response.headers.getSetCookie().length,2);assert.ok(response.headers.getSetCookie().every(v=>/Max-Age=0/.test(v)));
  assert.equal((await request('/session',undefined,{headers})).status,401);
});

test('email route queues verification, returns a generic accepted answer, verifies and clears cookies',async()=>{
  const owner=await account('change-email@example.test'),actor=await signIn(owner.email),headers={cookie:actor.header,'x-csrf-token':actor.csrf};
  await openProofWindow(db.pool,actor.header.match(/__Host-cloud_session=([^; ]+)/)![1]!);
  const response=await request('/security/email',{email:'verified-new@example.test',locale:'es'},{headers});
  assert.equal(response.status,202);assert.deepEqual(await response.json(),{status:'accepted'});
  const row=(await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_change'")).rows[0];
  const message=db.outbox.open(row);assert.ok('token' in message);
  const verified=await request('/security/email/verify',{token:message.token},{headers});
  assert.equal(verified.status,204);assert.ok(verified.headers.getSetCookie().every(v=>/Max-Age=0/.test(v)));
  assert.equal((await db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1',[owner.accountId])).rows[0].email,'verified-new@example.test');
});

test('password screening refusal has a distinct retryable answer before any credential write',async()=>{
  const owner=await account('screening@example.test'),actor=await signIn(owner.email),headers={cookie:actor.header,'x-csrf-token':actor.csrf};
  await openProofWindow(db.pool,actor.header.match(/__Host-cloud_session=([^; ]+)/)![1]!);
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),passwordScreening:{async check(){throw new Error('synthetic unavailable screening');}}});
  const response=await request('/security/password',{password:'A synthetic replacement password'},{headers});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{error:'password_screening_unavailable'});
  assert.equal(response.headers.get('retry-after'),'1');assert.equal((await request('/session',undefined,{headers})).status,200);
});

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const macintosh = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const latest = async () => (await db.pool.query('SELECT to_jsonb(s) AS row FROM cloud_sessions s ORDER BY created_at DESC LIMIT 1')).rows[0].row;
const devices = async () => (await db.pool.query('SELECT signed_in_on FROM cloud_sessions ORDER BY created_at')).rows.map(row => row.signed_in_on);
async function signInOn(email: string, headers: Record<string, string>) {
  const response = await completeEmailProof(db, await request('/login', {email, password}), body => request('/login/email', body, {headers}));
  assert.equal(response.status, 200);
  return cookies(response);
}

test('every way of signing in with an account keeps the short name of its device, never the browser text', async () => {
  const keys = {activeKeyId: 'factor', keys: {factor: 'ab'.repeat(32)}};
  const passkeyAdapter = {
    authenticationOptions: async () => ({challenge: randomBytes(32).toString('base64url')}),
    verifyAuthentication: async () => ({verified: true, authenticationInfo: {credentialID: 'cGFzc2tleQ', newCounter: 1, userVerified: true,
      credentialDeviceType: 'multiDevice', credentialBackedUp: true, origin, rpID: 'cloud.example.test'}}),
  } as unknown as PasskeyCeremonyAdapter;
  app = createAccountApp({factor: {keys, policy: emailLoginPolicy}, pool: db.pool, outbox: db.outbox, config: config(), passkeyAdapter});
  const headers = {'user-agent': iphone};
  const signedIn = async (way: string, response: Response) => {
    assert.equal(response.status, 200, way);
    const row = await latest();
    assert.equal(row.signed_in_on, 'safari/iphone', way);
    assert.ok(!JSON.stringify(row).includes('Mozilla'), way);
    await db.pool.query('DELETE FROM cloud_sessions');
    return response;
  };
  const plain = await account('plain@example.test');
  const emailed = await signedIn('emailed code', await completeEmailProof(db, await request('/login', {email: plain.email, password}),
    body => request('/login/email', {...body, rememberBrowser: true}, {headers})));
  const browser = emailed.headers.getSetCookie().find(line => line.startsWith('__Host-cloud_browser='))!.split(';')[0]!;
  await signedIn('known browser', await request('/login', {email: plain.email, password}, {headers: {...headers, cookie: browser}}));

  const owner = await account('app@example.test'), generation = randomUUID(), codes = ['A'.repeat(32), 'B'.repeat(32)];
  await db.pool.query('INSERT INTO cloud_authenticator_factors(account_id,version,secret_generation,secret_envelope) VALUES($1,1,$2,$3)',
    [owner.accountId, generation, encryptFactorSecret('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', keys, {accountId: owner.accountId, version: 1, purpose: 'active'})]);
  for (const code of codes) await db.pool.query('INSERT INTO cloud_factor_recovery_codes(account_id,factor_version,secret_generation,code_hash) VALUES($1,1,$2,$3)',
    [owner.accountId, generation, recoveryCodeHash(owner.accountId, 1, code)]);
  const {challengeToken} = await (await request('/login', {email: owner.email, password})).json() as {challengeToken: string};
  await signedIn('second step', await request('/login/factor', {challengeToken, proof: {kind: 'recovery', code: codes[0]}}, {headers}));

  const userHandle = randomBytes(32);
  await db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) VALUES($1,$2)', [owner.accountId, userHandle]);
  await db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up)
    VALUES($1,$2,'cGFzc2tleQ',$3,0,'multiDevice',true)`, [randomUUID(), owner.accountId, Buffer.from([1, 2, 3])]);
  const {ceremonyId} = await (await request('/passkeys/authentication/options', {})).json() as {ceremonyId: string};
  const response = {id: 'cGFzc2tleQ', rawId: 'cGFzc2tleQ', type: 'public-key', clientExtensionResults: {},
    response: {clientDataJSON: 'Y2xpZW50', authenticatorData: 'YXV0aA', signature: 'c2ln', userHandle: userHandle.toString('base64url')}};
  await signedIn('passkey', await request('/passkeys/authentication/verify', {ceremonyId, response}, {headers}));

  await db.pool.query('UPDATE cloud_authenticator_factors SET version=2,secret_generation=NULL,secret_envelope=NULL WHERE account_id=$1', [owner.accountId]);
  const check = await (await request('/login', {email: owner.email, password})).json() as {challengeToken: string};
  await signedIn('recovery code', await request('/login/recovery', {challengeToken: check.challengeToken, code: codes[1]}, {headers}));
});

test('only the exact answer "true" about touch points turns a Macintosh into an iPad, and the answer is optional', async () => {
  const owner = await account('touch@example.test');
  for (const [answer, device] of [[undefined, 'safari/mac'], ['true', 'safari/ipad'], ['false', 'safari/mac'], ['1', 'safari/mac'],
    ['True', 'safari/mac'], ['5', 'safari/mac'], ['', 'safari/mac']] as const) {
    await signInOn(owner.email, {'user-agent': macintosh, ...(answer === undefined ? {} : {'x-waitron-multi-touch': answer})});
    assert.equal((await latest()).signed_in_on, device, String(answer));
  }
});

test('the list names the device of a sign-in only when it is known', async () => {
  const owner = await account('named@example.test'), named = await signInOn(owner.email, {'user-agent': iphone});
  await signInOn(owner.email, {'user-agent': '<b>Unknown</b>'});
  const {sessions} = await (await request('/sessions', undefined, {headers: {cookie: named.header}})).json() as {sessions: {current: boolean; device?: string}[]};
  assert.equal(sessions.length, 2);
  assert.equal(sessions.find(session => session.current)!.device, 'safari/iphone');
  assert.ok(!('device' in sessions.find(session => !session.current)!));
});

test('the clean-up empties the device of sign-ins that ended or ran out, and a live one keeps it', async () => {
  const headers = {'user-agent': iphone}, owner = await account('clean@example.test');
  const live = await signInOn(owner.email, headers), left = await signInOn(owner.email, headers);
  assert.equal((await request('/logout', {}, {headers: {cookie: left.header, 'x-csrf-token': left.csrf}})).status, 204);
  await signInOn(owner.email, headers);
  await db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-interval '31 minutes' WHERE created_at=(SELECT max(created_at) FROM cloud_sessions)");
  await signInOn(owner.email, headers);
  await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()-interval '1 second' WHERE created_at=(SELECT max(created_at) FROM cloud_sessions)");
  assert.deepEqual(await devices(), Array(4).fill('safari/iphone'));
  assert.equal(await clearEndedSignInDevices(db.pool), 3);
  assert.deepEqual(await devices(), ['safari/iphone', null, null, null]);
  assert.equal((await request('/session', undefined, {headers: {cookie: live.header}})).status, 200);

  await db.pool.query('UPDATE cloud_credentials SET email_verified_at=clock_timestamp()');
  assert.equal((await request('/password-reset/request', {email: owner.email})).status, 202);
  const mail = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='password_reset'")).rows[0]);
  assert.ok('token' in mail);
  assert.equal((await request('/password-reset/complete', {token: mail.token, password: 'Another distinct account password'})).status, 200);
  assert.equal(await clearEndedSignInDevices(db.pool), 1);
  assert.deepEqual(await devices(), Array(4).fill(null));
});
