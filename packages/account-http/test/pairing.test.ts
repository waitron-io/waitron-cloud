import {recordMail} from '../../registration/src/billing-allowances.ts';
import {fillCell} from '../../remote-access/test/fixtures/guest-menu.ts';
import {actionTestTotp,prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {request as httpRequest} from 'node:http';
import {createHmac,createHash,createPublicKey,generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {login,encryptFactorSecret} from '@waitron-cloud/identity';
import {insertVenueInstallation,OwnerTransferStore,SignupStore,createLeaseIssuer,encodeMachine,transaction} from '@waitron-cloud/registration';
import {BackupCatalogue} from '@waitron-cloud/backups/catalogue';
import type {CaptureOptions} from '@waitron-cloud/backups/captures';
import {BackupKeyVault} from '@waitron-cloud/backups/keys';
import {RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {setGuestMenuBlocked,startGuestMenuAuthority,type CustomerMenuCells} from '@waitron-cloud/remote-access/guest-menu';
import {pairingPayload,type PairingClaims} from '../../registration/src/pairing-proof.ts';
import {startAccountServer} from '../src/server.ts';
import {createAccountApp} from '../src/app.ts';
import {accountHttpConfig} from '../src/config.ts';
import {signupVerification,database,completeEmailProof,emailLoginPolicy} from './fixtures.ts';
let db:Awaited<ReturnType<typeof database>>;let app:ReturnType<typeof createAccountApp>;
let owner:{accountId:string;organisationId:string;legalBusinessId:string};let cookie:string;let csrf:string;
const origin='https://cloud.example.test',password='A long enough café password';
const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
const settings=()=>({portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]});
function request(path:string,body?:unknown,headers:Record<string,string>={},target=app,method=body===undefined?'GET':'POST'){
  return target.request(origin+path,{method,headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)},{incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings);
}
const browser=(path:string,body?:unknown,headers:Record<string,string>={})=>request('/api/account/pairing/'+path,body,{origin,cookie,'x-csrf-token':csrf,...headers});
function machine(){const keys=generateKeyPairSync('ed25519');const c:PairingClaims={origin,action:'start',requestId:randomUUID(),publicKey:keys.publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',code:'12345678',organisationId:'',legalBusinessId:'',issuedAt:Date.now(),venueName:''};
  function proof(action:PairingClaims['action'],changes:Partial<PairingClaims>={}){const bytes=pairingPayload({...c,action,code:action==='start'?c.code:'',venueName:action==='start'?c.venueName:'',organisationId:action==='complete'?owner.organisationId:'',legalBusinessId:action==='complete'?owner.legalBusinessId:'',issuedAt:Date.now(),...changes});return {payload:bytes.toString('base64url'),signature:sign(null,bytes,keys.privateKey).toString('base64url')};}
  return {c,proof,privateKey:keys.privateKey,call:(action:PairingClaims['action'],changes:Partial<PairingClaims>={})=>request('/api/pairing/'+action,proof(action,changes))};
}
const choice=(m:ReturnType<typeof machine>)=>({requestId:m.c.requestId,code:m.c.code,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId});
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
  await resetSchema(db.pool);app=createAccountApp({leaseIssuer:issuer,factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:settings()});
  const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert.ok('token' in mail);
  owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Café Sol SL',countryCode:'ES'});
  const logged=await completeEmailProof(db,await request('/api/account/login',{email:'owner@example.test',password},{origin}),body=>request('/api/account/login/email',body,{origin}));assert.equal(logged.status,200);
  cookie=logged.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');csrf=/__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!;
  await prepareConnectionProof(db.pool,owner.accountId,/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!);
});
function setupBox(version: 4 | 5 | 'demo' | 'preparation' = 4) {
  const keys = generateKeyPairSync('ed25519');
  const publicKey = keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const customerSetup = typeof version === 'string';
  const redirectUri = `https://${customerSetup ? 'waitron.local' : 'box.example.test'}/cloud/pairing/callback`;
  const requestId = randomUUID();
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const keysForAuthenticator = {activeKeyId: 'fixture', keys: {fixture: '13'.repeat(32)}};
  const format = version === 'demo' ? 'waitron-cloud-pair-demo-v1' : `waitron-cloud-pair-v${version === 'preparation' ? 5 : version}`;
  function signed(action: string, args: readonly unknown[], privateKey = keys.privateKey, key = publicKey, id = requestId) {
    const bytes = Buffer.from(JSON.stringify([
      format,
      origin, action, id, key, 'test', Date.now(), args,
    ]));
    return {payload: bytes.toString('base64url'), signature: sign(null, bytes, privateKey).toString('base64url')};
  }
  const target = createAccountApp({
    pool: db.pool, outbox: db.outbox, leaseIssuer: issuer, planMode: customerSetup ? 'existing' : 'test-venue-levels',
    factor: {keys: keysForAuthenticator, policy: emailLoginPolicy},
    config: customerSetup ? accountHttpConfig({NODE_ENV: 'production', CLOUD_PORTAL_ORIGIN: origin, CLOUD_HTTP_RATE_KEY: db.rateKey,
      CLOUD_DEMO_PAIRING: 'true', CLOUD_PREPARATION_PAIRING: String(version === 'preparation')})
      : {...settings(), setupPairing: {publicKey, redirectUri}},
  });
  const start = signed('start', [redirectUri, state, challenge]);
  const control = (installationId: string, action: 'renew' | 'configuration' | 'revoke', lease = '', body = '{}') => {
    const bytes = encodeMachine({origin, action, installationId, operationId: randomUUID(), issuedAt: Date.now(), lease, body});
    return {payload: bytes.toString('base64url'), signature: sign(null, bytes, keys.privateKey).toString('base64url')};
  };
  const renewal = (installationId: string) => control(installationId, 'renew');
  return {target, start, signed, publicKey, requestId, redirectUri, state, challenge, verifier, keysForAuthenticator, renewal, control};
}

test('setup pairing starts a signed attempt for the configured test box', async () => {
  const {target, start, signed, requestId, redirectUri, state, challenge} = setupBox();
  const response = await request('/api/pairing/start', start, {}, target);
  const attempt = await response.json();
  assert.equal(response.status, 200, JSON.stringify(attempt));
  const query = new URLSearchParams({request_id: requestId, state, code_challenge: challenge, code_challenge_method: 'S256'});
  assert.equal(attempt.authorizationUrl, origin + '/login?' + query);
  assert.equal(attempt.requestId, requestId);
  assert.equal(attempt.state, 'awaiting_cloud');
  assert.deepEqual(await (await request('/api/pairing/start', start, {}, target)).json(), attempt);
  const foreign = generateKeyPairSync('ed25519');
  const foreignKey = foreign.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  for (const refused of [
    signed('start', [redirectUri, state, challenge], foreign.privateKey, foreignKey),
    signed('start', ['https://other.example.test/cloud/pairing/callback', state, challenge]),
  ]) {
    const reply = await request('/api/pairing/start', refused, {}, target);
    assert.equal(reply.status, 401);
    assert.deepEqual(await reply.json(), {error: 'invalid_proof'});
  }

});

test('signed setup pairing status recovers a lost start reply', async () => {
  const {target, start, signed, requestId} = setupBox();
  const started = await (await request('/api/pairing/start', start, {}, target)).json();
  const status = await request('/api/pairing/status', signed('status', []), {}, target);
  const pending = await status.json();
  assert.equal(status.status, 200, JSON.stringify(pending));
  assert.deepEqual(pending, {requestId, state: 'awaiting_cloud', expiresAt: started.expiresAt});

  await db.pool.query("UPDATE setup_pairing_attempts SET expires_at=clock_timestamp() WHERE id=$1", [requestId]);
  const expired = await request('/api/pairing/status', signed('status', []), {}, target);
  assert.equal(expired.status, 400);
  assert.deepEqual(await expired.json(), {error: 'pairing_unavailable'});
});


async function setupFactorChallenge(target: typeof app, keysForAuthenticator: ReturnType<typeof setupBox>['keysForAuthenticator'], offset = 0) {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  const encrypted = encryptFactorSecret(secret, keysForAuthenticator, {accountId: owner.accountId, version: 1, purpose: 'active'});
  await db.pool.query(`INSERT INTO cloud_authenticator_factors (account_id,version,secret_generation,secret_envelope)
    VALUES ($1,1,$2,$3) ON CONFLICT (account_id) DO NOTHING`, [owner.accountId, randomUUID(), encrypted]);
  const login = await request('/api/account/login', {email: 'owner@example.test', password}, {origin}, target);
  assert.equal(login.status, 202);
  const {challengeToken} = await login.json();
  return {challengeToken, proof: {kind: 'totp', code: actionTestTotp(secret, offset)}};
}

async function signInForSetup(target: typeof app, keysForAuthenticator: ReturnType<typeof setupBox>['keysForAuthenticator'],
  pairing: {requestId: string; state: string; codeChallenge: string}, offset = 0) {
  const fresh = await request('/api/account/login/factor', {
    ...await setupFactorChallenge(target, keysForAuthenticator, offset), setupPairing: pairing,
  }, {origin}, target);
  assert.equal(fresh.status, 200, JSON.stringify(await fresh.clone().json()));
  const sessionCookies = fresh.headers.getSetCookie().map(item => item.split(';')[0]!).join('; ');
  const sessionCsrf = /__Host-cloud_csrf=([^;]+)/.exec(sessionCookies)![1]!;

  return {cookie: sessionCookies, 'x-csrf-token': sessionCsrf};
}

const demoDetails = ['ES', 'Demo Café', ['Calle Sol 9', '', '28001', 'Madrid', 'Madrid'], 'Waitron Demo S.L.'];

async function bindSetupBox(box: ReturnType<typeof setupBox>, target: typeof app, offset = 0) {
  const opened = await request('/api/pairing/start', box.start, {}, target);
  assert.equal(opened.status, 200, await opened.clone().text());
  const pairing = {requestId: box.requestId, state: box.state, codeChallenge: box.challenge};
  const headers = await signInForSetup(target, box.keysForAuthenticator, pairing, offset);
  const authorized = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);
  assert.equal(authorized.status, 200);
  const callback = new URL((await authorized.json()).returnUrl);
  assert.equal(callback.origin + callback.pathname, box.redirectUri);
  assert.equal(callback.searchParams.get('state'), box.state);
  const body = box.signed('redeem', [callback.searchParams.get('code'), box.verifier]);
  const redeemed = await request('/api/pairing/redeem', body, {}, target);
  assert.equal(redeemed.status, 200);
  return {body, bound: await redeemed.json()};
}

test('signed Prepare setup registers a preparation venue in normal Cloud mode', async () => {
  const box = setupBox('preparation');
  const {target} = box;
  assert.equal((await request('/api/pairing/start', box.start)).status, 401);
  const {bound} = await bindSetupBox(box, target);
  assert.equal(bound.state, 'account_bound');
  assert.equal(Object.hasOwn(bound, 'provisionalRegistration'), false);
  const engineer = createAccountApp({pool: db.pool, outbox: db.outbox, planMode: 'test-venue-levels',
    factor: {keys: box.keysForAuthenticator, policy: emailLoginPolicy},
    config: {...settings(), setupPairing: {publicKey: box.publicKey, redirectUri: box.redirectUri}}});
  assert.equal((await request('/api/pairing/status', box.signed('status', []), {}, engineer)).status, 400);
  const details = ['ES', 'Café en preparación', demoDetails[2], 'B12345678', 'Café Sol SL'];
  const complete = () => request('/api/pairing/complete', box.signed('complete', details), {}, target);
  const response = await complete();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.state, 'complete');
  assert.deepEqual(await (await complete()).json(), result);
  assert.deepEqual((await db.pool.query('SELECT id, environment, venue_kind FROM venues')).rows,
    [{id: result.registration.venueId, environment: 'test', venue_kind: 'preparation'}]);
  const renewed = await request('/api/installations/renew', box.renewal(result.registration.installationId), {}, target);
  assert.equal(renewed.status, 200);
  assert.equal(Object.hasOwn(await renewed.json(), 'demoExpiresAt'), false);
});

for (const kind of ['demo', 'preparation'] as const) {
  test(`${kind} setup starts only with a .local or private IPv4 return address`, async () => {
    const {target, signed, state, challenge} = setupBox(kind);
    const start = (address: string) => request('/api/pairing/start',
      signed('start', [address + '/cloud/pairing/callback', state, challenge], undefined, undefined, randomUUID()), {}, target);
    for (const address of ['https://box.example.test', 'https://203.0.113.7', 'https://waitron.local.example.test']) {
      const refused = await start(address);
      assert.equal(refused.status, 401, address);
      assert.deepEqual(await refused.json(), {error: 'invalid_proof'});
    }
    assert.equal((await db.pool.query('SELECT count(*) FROM setup_pairing_attempts')).rows[0].count, '0');
    for (const address of ['https://waitron.local', 'https://waitron.local:3000', 'https://192.168.1.20']) {
      const accepted = await start(address);
      assert.equal(accepted.status, 200, address);
      assert.equal((await accepted.json()).state, 'awaiting_cloud');
    }
  });

  test(`a ${kind} box that never receives the return code cannot join the signed-in account`, async () => {
    const box = setupBox(kind);
    const {target, signed, requestId, redirectUri, state, challenge, verifier} = box;
    const post = (action: string, args: readonly unknown[]) => request('/api/pairing/' + action, signed(action, args), {}, target);
    assert.equal((await request('/api/pairing/start', box.start, {}, target)).status, 200);
    const pairing = {requestId, state, codeChallenge: challenge};
    const headers = await signInForSetup(target, box.keysForAuthenticator, pairing);
    const authorized = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);
    const callback = new URL((await authorized.json()).returnUrl);
    assert.equal(callback.origin + callback.pathname, redirectUri);
    assert.ok(callback.searchParams.get('code'));

    const waiting = await (await post('status', [])).json();
    assert.deepEqual(Object.keys(waiting).sort(), ['expiresAt', 'requestId', 'state']);
    assert.equal(waiting.state, 'awaiting_cloud');
    const moved = await post('start', ['https://192.168.1.20/cloud/pairing/callback', state, challenge]);
    assert.deepEqual(await moved.json(), {error: 'binding_conflict'});
    const details = kind === 'demo' ? demoDetails : ['ES', 'Café Sol', demoDetails[2], 'B12345678', 'Café Sol SL'];
    for (const reply of [await post('redeem', [randomBytes(32).toString('base64url'), verifier]), await post('complete', details)]) {
      assert.equal(reply.status, 400);
      assert.deepEqual(await reply.json(), {error: 'pairing_unavailable'});
    }
    const cancelled = await request('/api/account/pairing/cancel', {requestId, state}, {origin}, target);
    assert.equal(new URL((await cancelled.json()).returnUrl).searchParams.has('code'), false);
    assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count, '0');
    assert.equal((await db.pool.query('SELECT count(*) FROM venues')).rows[0].count, '0');
  });
}

test('switching Prepare setup off refuses browser approval of a pending preparation attempt', async () => {
  const box = setupBox('preparation');
  const {target} = box;
  const closed = setupBox('demo').target;
  const closedStart = await request('/api/pairing/start', box.start, {}, closed);
  assert.equal(closedStart.status, 401);
  assert.deepEqual(await closedStart.json(), {error: 'invalid_proof'});
  assert.equal((await request('/api/pairing/start', box.start, {}, target)).status, 200);
  const pairing = {requestId: box.requestId, state: box.state, codeChallenge: box.challenge};
  const headers = await signInForSetup(target, box.keysForAuthenticator, pairing);
  const refused = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, closed);
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), {error: 'pairing_unavailable'});
  assert.equal((await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target)).status, 200);
});

test('one verified account completes at most one demo when two boxes pair together', async () => {
  const first = setupBox('demo'), second = setupBox('demo');
  const target = first.target;
  for (const [offset, box] of [first, second].entries()) {
    const {body, bound} = await bindSetupBox(box, target, offset);
    assert.equal(Object.hasOwn(bound, 'provisionalRegistration'), false);
    assert.equal((await request('/api/pairing/redeem', body, {}, target)).status, 400);
  }
  assert.equal((await db.pool.query('SELECT count(*) FROM venues')).rows[0].count, '0');
  const wrongName = [...demoDetails.slice(0, -1), 'Café Sol SL'];
  const refused = await request('/api/pairing/complete', first.signed('complete', wrongName), {}, target);
  assert.equal(refused.status, 403);
  assert.equal((await db.pool.query('SELECT count(*) FROM venues')).rows[0].count, '0');
  const finish = (box: typeof first) => request('/api/pairing/complete', box.signed('complete', demoDetails), {}, target);
  const monthFromNow = async () => (await db.pool.query(`SELECT
    ((clock_timestamp() AT TIME ZONE 'UTC') + make_interval(months => 1)) AT TIME ZONE 'UTC' AS expiry`)).rows[0].expiry as Date;
  const earliestExpiry = await monthFromNow();
  const results = await Promise.all([finish(first), finish(second)]);
  const latestExpiry = await monthFromNow();
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const winner = results[0]!.status === 200 ? first : second;
  const completed = await results.find(result => result.status === 200)!.json();
  const {venueId, installationId, legalBusinessId, organisationId} = completed.registration;
  assert.notEqual(organisationId, owner.organisationId);
  assert.deepEqual(await (await finish(winner)).json(), completed);
  assert.deepEqual(await (await request('/api/pairing/status', winner.signed('status', []), {}, target)).json(), completed);
  const loser = winner === first ? second : first;
  const readFromOtherBox = await request('/api/pairing/status', loser.signed('status', [], undefined, undefined, winner.requestId), {}, target);
  assert.equal(readFromOtherBox.status, 400);
  assert.deepEqual(await readFromOtherBox.json(), {error: 'pairing_unavailable'});
  assert.notEqual(legalBusinessId, owner.legalBusinessId);
  const businesses = await db.pool.query('SELECT name, tax_number FROM legal_businesses ORDER BY name');
  assert.deepEqual(businesses.rows, [{name: 'Café Sol SL', tax_number: null}, {name: 'Waitron Demo S.L.', tax_number: null}]);
  const headers = {origin, cookie, 'x-csrf-token': csrf};
  const saved = await request('/api/account/businesses', {legalName: 'Café Sol SL', countryCode: 'ES', taxNumber: 'B12345678'}, headers);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).businesses.map(({id, taxNumber}: {id: string; taxNumber: string}) => ({id, taxNumber})),
    [{id: owner.legalBusinessId, taxNumber: 'B12345678'}]);
  const demoName = async () => (await db.pool.query('SELECT name FROM organisations WHERE id=$1', [organisationId])).rows[0].name;
  const beforeRename = await demoName();
  const renamed = await request('/api/account/organisations/rename', {organisationId, name: 'Café Sol'}, headers);
  assert.equal(renamed.status, 404);
  assert.equal(await demoName(), beforeRename);
  const venues = (await db.pool.query('SELECT id, venue_kind, demo_expires_at FROM venues')).rows;
  assert.equal(venues.length, 1);
  assert.equal(venues[0].id, venueId);
  assert.equal(venues[0].venue_kind, 'demo');
  assert.ok(venues[0].demo_expires_at >= earliestExpiry && venues[0].demo_expires_at <= latestExpiry);
  const firstRenewal = winner.renewal(installationId);
  const firstRenewed = await request('/api/installations/renew', firstRenewal, {}, target);
  assert.equal(firstRenewed.status, 200);
  const initialView = await firstRenewed.json();
  assert.equal(initialView.demoExpiresAt, venues[0].demo_expires_at.toISOString());
  const expiry = (await db.pool.query(`UPDATE venues SET demo_expires_at=clock_timestamp()+interval '5 minutes'
    WHERE id=$1 RETURNING demo_expires_at`, [venueId])).rows[0].demo_expires_at;
  const replay = await request('/api/installations/renew', firstRenewal, {}, target);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).demoExpiresAt, expiry.toISOString());
  const renewal = winner.renewal(installationId);
  const renewed = await request('/api/installations/renew', renewal, {}, target);
  assert.equal(renewed.status, 200);
  const view = await renewed.json();
  assert.equal(view.leaseExpiresAt, expiry.toISOString());
  for (const body of ['{}', '{"servicesVersion":2}']) {
    const configuration = await request('/api/installations/configuration',
      winner.control(installationId, 'configuration', JSON.stringify(view.lease), body), {}, target);
    assert.equal(configuration.status, 200, body);
    assert.equal((await configuration.json()).demoExpiresAt, expiry.toISOString(), body);
  }
  const expiredAt = (await db.pool.query(`UPDATE venues SET demo_expires_at=clock_timestamp()
    WHERE id=$1 RETURNING demo_expires_at`, [venueId])).rows[0].demo_expires_at;
  for (const proof of [renewal, winner.renewal(installationId)]) {
    const expired = await request('/api/installations/renew', proof, {}, target);
    assert.equal(expired.status, 403);
    assert.deepEqual(await expired.json(), {error: 'permission_denied'});
  }
  const revocation = winner.control(installationId, 'revoke');
  for (const attempt of ['first reply', 'replay']) {
    const revoked = await request('/api/installations/revoke', revocation, {}, target);
    assert.equal(revoked.status, 200, attempt);
    assert.equal((await revoked.json()).demoExpiresAt, expiredAt.toISOString(), attempt);
  }
});

test('ordinary pairing gives a demo-first account a separate organisation', async () => {
  await db.pool.query('DELETE FROM organisation_memberships WHERE account_id=$1', [owner.accountId]);
  const demo = setupBox('demo');
  await bindSetupBox(demo, demo.target);
  const completeDemo = await request('/api/pairing/complete', demo.signed('complete', demoDetails), {}, demo.target);
  assert.equal(completeDemo.status, 200, await completeDemo.clone().text());
  const {registration: demoRegistration} = await completeDemo.json();
  const ordinary = setupBox();
  await bindSetupBox(ordinary, ordinary.target, 1);
  const details = ['ES', 'Café nuevo', demoDetails[2], 'B12345678', 'Café Nuevo S.L.'];
  const completed = await request('/api/pairing/complete', ordinary.signed('complete', details), {}, ordinary.target);
  assert.equal(completed.status, 200, await completed.clone().text());
  const {registration} = await completed.json();
  assert.notEqual(registration.organisationId, demoRegistration.organisationId);
  const available = await browser('businesses');
  assert.equal(available.status, 200);
  assert.deepEqual((await available.json()).businesses.map((business: {legalBusinessId: string}) => business.legalBusinessId),
    [registration.legalBusinessId]);
  const ordinaryBox = machine();
  assert.equal((await ordinaryBox.call('start')).status, 200);
  const denied = await browser('approve', {...choice(ordinaryBox), organisationId: demoRegistration.organisationId,
    legalBusinessId: demoRegistration.legalBusinessId});
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), {error: 'permission_denied'});
});

async function assertVerifiedSetupAccountRequired(kind: 'demo' | 'preparation') {
  const {target, start, requestId, state, challenge, verifier, signed, keysForAuthenticator} = setupBox(kind);
  const opened = await request('/api/pairing/start', start, {}, target);
  assert.equal(opened.status, 200, await opened.clone().text());
  const factor = await setupFactorChallenge(target, keysForAuthenticator);
  await db.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1', [owner.accountId]);
  const reply = await request('/api/account/login/factor', {
    ...factor, setupPairing: {requestId, state, codeChallenge: challenge},
  }, {origin}, target);
  assert.equal(reply.status, 400);
  assert.deepEqual(await reply.json(), {error: 'pairing_unavailable'});
  assert.equal((await db.pool.query('SELECT cloud_account_id FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0].cloud_account_id, null);
  await db.pool.query('UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1', [owner.accountId]);
  const pairing = {requestId, state, codeChallenge: challenge};
  const headers = await signInForSetup(target, keysForAuthenticator, pairing);
  const authorized = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);
  assert.equal(authorized.status, 200);
  const code = new URL((await authorized.json()).returnUrl).searchParams.get('code');
  await db.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1', [owner.accountId]);
  const redeemed = await request('/api/pairing/redeem', signed('redeem', [code, verifier]), {}, target);
  assert.equal(redeemed.status, 400);
  assert.deepEqual(await redeemed.json(), {error: 'pairing_unavailable'});
  assert.equal((await db.pool.query('SELECT redeemed_at FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0].redeemed_at, null);
}

test('demo pairing requires a verified account at sign-in and redemption', () => assertVerifiedSetupAccountRequired('demo'));
test('preparation pairing requires a verified account at sign-in and redemption', () => assertVerifiedSetupAccountRequired('preparation'));

test('a refused setup sign-in keeps the spent authenticator attempt', async () => {
  const {target, requestId, state, challenge, keysForAuthenticator} = setupBox();
  const factor = await setupFactorChallenge(target, keysForAuthenticator);
  const reply = await request('/api/account/login/factor', {
    ...factor, setupPairing: {requestId, state, codeChallenge: challenge},
  }, {origin}, target);
  assert.equal(reply.status, 400);
  assert.deepEqual(await reply.json(), {error: 'pairing_unavailable'});
  assert.deepEqual((await db.pool.query('SELECT attempts, consumed_at FROM cloud_factor_login_challenges')).rows,
    [{attempts: 1, consumed_at: null}]);
});

test('setup pairing accepts only the signed-in session and redeems its code once', async () => {
  const {target, start, signed, requestId, redirectUri, state, challenge, verifier, keysForAuthenticator} = setupBox();
  assert.equal((await request('/api/pairing/start', start, {}, target)).status, 200);
  const pairing = {requestId, state, codeChallenge: challenge};
  const authorize = (headers: Record<string, string>) => request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);

  const browserHeaders = await signInForSetup(target, keysForAuthenticator, pairing);

  assert.equal((await authorize({cookie, 'x-csrf-token': csrf})).status, 403);
  const authorized = await authorize(browserHeaders);
  assert.equal(authorized.status, 200);
  const callback = new URL((await authorized.json()).returnUrl);
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.equal(callback.searchParams.get('request_id'), requestId);
  assert.equal(callback.searchParams.get('state'), state);
  const code = callback.searchParams.get('code')!;
  assert.match(code, /^[A-Za-z0-9_-]{43}$/);

  const redeem = (codeVerifier: string) => request('/api/pairing/redeem', signed('redeem', [code, codeVerifier]), {}, target);
  assert.equal((await redeem(randomBytes(32).toString('base64url'))).status, 400);
  const redeemed = await redeem(verifier);
  assert.equal(redeemed.status, 200);
  assert.equal((await redeemed.json()).state, 'account_bound');
  const replay = await redeem(verifier);
  assert.equal(replay.status, 400);
  assert.deepEqual(await replay.json(), {error: 'pairing_unavailable'});

  assert.equal((await request('/api/account/logout', {}, {origin, ...browserHeaders}, target)).status, 204);
  const afterSignOut = await request('/api/pairing/status', signed('status', []), {}, target);
  assert.equal(afterSignOut.status, 400);
  assert.deepEqual(await afterSignOut.json(), {error: 'pairing_unavailable'});
});


test('early setup pairing returns the provisional registration from redeem and signed status', async () => {
  const {target, start, signed, requestId, state, challenge, verifier, keysForAuthenticator} = setupBox(5);
  const opened = await request('/api/pairing/start', start, {}, target);
  assert.equal(opened.status, 200, await opened.clone().text());
  const pairing = {requestId, state, codeChallenge: challenge};
  const headers = await signInForSetup(target, keysForAuthenticator, pairing);
  const authorization = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);
  assert.equal(authorization.status, 200);
  const code = new URL((await authorization.json()).returnUrl).searchParams.get('code')!;
  const redeem = await request('/api/pairing/redeem', signed('redeem', [code, verifier]), {}, target);
  const bound = await redeem.json();
  assert.equal(redeem.status, 200, JSON.stringify(bound));
  assert.equal(bound.state, 'account_bound');
  assert.equal(bound.requestId, requestId);
  assert.deepEqual(Object.keys(bound.provisionalRegistration).sort(),
    ['installationId', 'legalBusinessId', 'organisationId', 'venueId']);
  const status = await request('/api/pairing/status', signed('status', []), {}, target);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), bound);
  const completed = await request('/api/pairing/complete', signed('complete',
    ['ES', 'Café Sol', ['Calle Sol 9', '', '28001', 'Madrid', 'Madrid'], 'B12345678', 'Café Sol SL']), {}, target);
  assert.equal(completed.status, 200);
  const saved = await completed.json();
  assert.equal(saved.state, 'complete');
  assert.deepEqual(saved.registration, bound.provisionalRegistration);
  assert.equal(Object.hasOwn(saved, 'provisionalRegistration'), false);
});

test('setup pairing accepts the maximum Unicode venue details in a signed body', async () => {
  const {target, start, signed, requestId, state, challenge, verifier, keysForAuthenticator} = setupBox();
  assert.equal((await request('/api/pairing/start', start, {}, target)).status, 200);
  const pairing = {requestId, state, codeChallenge: challenge};
  const headers = await signInForSetup(target, keysForAuthenticator, pairing);
  const authorize = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, target);
  assert.equal(authorize.status, 200);
  const code = new URL((await authorize.json()).returnUrl).searchParams.get('code')!;
  assert.equal((await request('/api/pairing/redeem', signed('redeem', [code, verifier]), {}, target)).status, 200);

  const venueName = '🥐'.repeat(120);
  const address = [200, 200, 20, 200, 100].map(length => '🥐'.repeat(length));
  const envelope = signed('complete', ['ES', venueName, address, '🥐'.repeat(16), '🥐'.repeat(100)]);
  assert.ok(envelope.payload.length > 4096);
  const completed = await request('/api/pairing/complete', envelope, {}, target);
  const result = await completed.json();
  assert.equal(completed.status, 200, JSON.stringify(result));
  assert.equal(result.state, 'complete');
  assert.ok(result.registration.venueId);
  const venue = (await db.pool.query('SELECT display_name, setup_address FROM venues WHERE id=$1', [result.registration.venueId])).rows[0];
  assert.deepEqual(venue, {display_name: venueName, setup_address: address});
});

test('setup pairing cancel returns to the bound box without an account', async () => {
  const {target, start, signed, requestId, redirectUri, state} = setupBox();
  assert.equal((await request('/api/pairing/start', start, {}, target)).status, 200);
  const cancelPairing = () => request('/api/account/pairing/cancel', {requestId, state}, {origin}, target);
  const cancel = await cancelPairing();
  assert.equal(cancel.status, 200);
  const callback = new URL((await cancel.json()).returnUrl);
  assert.equal(callback.origin + callback.pathname, redirectUri);
  assert.deepEqual(Object.fromEntries(callback.searchParams), {request_id: requestId, state, error: 'access_denied'});
  const status = await request('/api/pairing/status', signed('status', []), {}, target);
  assert.equal(status.status, 400);
  assert.deepEqual(await status.json(), {error: 'pairing_unavailable'});
  for (let i = 1; i < 60; i++) assert.equal((await cancelPairing()).status, 200);
  const limited = await cancelPairing();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

const expireSetup = (requestId: string) => db.pool.query(`UPDATE setup_pairing_attempts
  SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour' WHERE id=$1`, [requestId]);
async function openedSetup(version: Parameters<typeof setupBox>[0] = 'preparation') {
  const box = setupBox(version);
  assert.equal((await request('/api/pairing/start', box.start, {}, box.target)).status, 200);
  const pairing = {requestId: box.requestId, state: box.state, codeChallenge: box.challenge};
  const signIn = async (offset = 0, setupPairing = pairing) => request('/api/account/login/factor',
    {...await setupFactorChallenge(box.target, box.keysForAuthenticator, offset), setupPairing}, {origin}, box.target);
  const authorize = (headers: Record<string, string>, body = pairing) =>
    request('/api/account/pairing/authorize', body, {origin, ...headers}, box.target);
  const cancel = () => request('/api/account/pairing/cancel', {requestId: box.requestId, state: box.state}, {origin}, box.target);
  const redeem = (code: string) => request('/api/pairing/redeem', box.signed('redeem', [code, box.verifier]), {}, box.target);
  return {box, pairing, signIn, authorize, cancel, redeem};
}
async function answers(reply: Response, status: number, error: string) {
  assert.deepEqual([reply.status, await reply.json()], [status, {error}]);
}
const returnedCode = async (reply: Response) => {
  assert.equal(reply.status, 200);
  return new URL((await reply.json()).returnUrl).searchParams.get('code')!;
};

for (const version of [4, 5, 'demo', 'preparation'] as const) test(`a request lasts one hour: ${version}`, async () => {
  const box = setupBox(version), before = Date.now();
  const started = await (await request('/api/pairing/start', box.start, {}, box.target)).json();
  const minutes = (Date.parse(started.expiresAt) - before) / 60_000;
  assert.ok(minutes > 59.9 && minutes < 60.5, String(minutes));
  const status = await (await request('/api/pairing/status', box.signed('status', []), {}, box.target)).json();
  assert.equal(status.expiresAt, started.expiresAt);
});

test('a request still connects in its last minute', async () => {
  const {box, pairing, authorize, redeem} = await openedSetup();
  await db.pool.query(`UPDATE setup_pairing_attempts SET started_at=started_at-interval '59 minutes',
    expires_at=expires_at-interval '59 minutes' WHERE id=$1`, [box.requestId]);
  const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  assert.equal((await redeem(await returnedCode(await authorize(headers)))).status, 200);
});

test('at 60 minutes a sign-in is told that the request ended, and opens no session', async () => {
  const {box, signIn} = await openedSetup();
  const sessions = async () => (await db.pool.query('SELECT count(*)::int AS n FROM cloud_sessions')).rows[0].n;
  const before = await sessions();
  await expireSetup(box.requestId);
  await answers(await signIn(), 400, 'pairing_expired');
  assert.equal(await sessions(), before);
});

test('at 60 minutes the return code is refused as ended', async () => {
  const {box, pairing, authorize} = await openedSetup();
  const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  await expireSetup(box.requestId);
  await answers(await authorize(headers), 400, 'pairing_expired');
});

test('at 60 minutes the redemption is refused as the box hears it today', async () => {
  const {box, pairing, authorize, redeem} = await openedSetup();
  const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  const code = await returnedCode(await authorize(headers));
  await db.pool.query(`UPDATE setup_pairing_attempts SET expires_at=clock_timestamp() WHERE id=$1`, [box.requestId]);
  await answers(await redeem(code), 400, 'pairing_unavailable');
});

test('two sessions: the second is told taken, and the first still connects', async () => {
  const {box, pairing, signIn, authorize, redeem} = await openedSetup();
  const first = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  await answers(await signIn(1), 400, 'pairing_unavailable');
  const other = {cookie, 'x-csrf-token': csrf};
  await answers(await authorize(other), 403, 'permission_denied');
  assert.equal((await redeem(await returnedCode(await authorize(first)))).status, 200);
  await answers(await authorize(first), 400, 'pairing_unavailable');
  await answers(await authorize(other), 403, 'permission_denied');
});

for (const [how, error] of [['its hour', 'expired'], ['cancelling', 'access_denied']] as const)
  test(`after ${how} both sessions are told that the request ended`, async () => {
    const {box, pairing, signIn, authorize, cancel} = await openedSetup();
    const first = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
    if (how === 'cancelling') assert.equal((await cancel()).status, 200);
    else await expireSetup(box.requestId);
    await answers(await signIn(1), 400, 'pairing_expired');
    await answers(await authorize(first), 400, 'pairing_expired');
    await answers(await authorize({cookie, 'x-csrf-token': csrf}), 400, 'pairing_expired');
    const returned = new URL((await (await cancel()).json()).returnUrl);
    assert.equal(returned.searchParams.get('error'), error);
  });

test('without the secret an ended request is not told apart, and the box itself hears what it hears today', async () => {
  const {box, pairing, signIn, authorize, redeem} = await openedSetup();
  const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  const wrong = {...pairing, state: randomBytes(32).toString('base64url')};
  await expireSetup(box.requestId);
  await answers(await signIn(1, wrong), 400, 'pairing_unavailable');
  await answers(await authorize(headers, wrong), 400, 'pairing_unavailable');
  await answers(await authorize(headers, {...pairing, requestId: randomUUID()}), 400, 'pairing_unavailable');
  await answers(await redeem(randomBytes(32).toString('base64url')), 400, 'pairing_unavailable');
  await answers(await request('/api/pairing/status', box.signed('status', []), {}, box.target), 400, 'pairing_unavailable');
  await answers(await request('/api/pairing/start', box.start, {}, box.target), 400, 'pairing_unavailable');
});

const setupRow = async (requestId: string) => (await db.pool.query('SELECT * FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0];
const returnIfEnded = (box: ReturnType<typeof setupBox>, changes: Record<string, string> = {}) => request('/api/account/pairing/cancel',
  {requestId: box.requestId, state: box.state, onlyIfEnded: 'true', ...changes}, {origin}, box.target);

for (const tied of [false, true]) test(`an automatic return leaves a live request alone: ${tied ? 'tied to another session' : 'not signed in'}`, async () => {
  const {box, pairing, authorize, redeem} = await openedSetup();
  let headers = tied ? await signInForSetup(box.target, box.keysForAuthenticator, pairing) : undefined;
  const issued = headers && await returnedCode(await authorize(headers));
  const before = await setupRow(box.requestId), reply = await returnIfEnded(box);
  assert.equal(reply.status, 200);
  const body = await reply.json();
  assert.deepEqual(Object.keys(body), ['remainingMs']);
  assert.ok(body.remainingMs > 59.5 * 60_000 && body.remainingMs <= 60 * 60_000, String(body.remainingMs));
  assert.deepEqual(await setupRow(box.requestId), before);
  headers ??= await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  assert.equal((await redeem(issued ?? await returnedCode(await authorize(headers)))).status, 200);
});

for (const [how, error] of [['its hour', 'expired'], ['cancelling', 'access_denied']] as const)
  test(`an automatic return goes back to the box after ${how}`, async () => {
    const {box, cancel} = await openedSetup();
    if (how === 'cancelling') assert.equal((await cancel()).status, 200);
    else await expireSetup(box.requestId);
    const reply = await returnIfEnded(box);
    assert.equal(reply.status, 200);
    const returned = new URL((await reply.json()).returnUrl);
    assert.equal(returned.origin + returned.pathname, box.redirectUri);
    assert.deepEqual(Object.fromEntries(returned.searchParams), {request_id: box.requestId, state: box.state, error});
  });

test('an automatic return is refused for a wrong secret, an unknown request and a redeemed one', async () => {
  const {box, pairing, authorize, redeem} = await openedSetup();
  const wrong = {state: randomBytes(32).toString('base64url')};
  await answers(await returnIfEnded(box, wrong), 400, 'pairing_unavailable');
  await answers(await returnIfEnded(box, {requestId: randomUUID()}), 400, 'pairing_unavailable');
  await answers(await returnIfEnded(box, {onlyIfEnded: 'false'}), 400, 'invalid_input');
  const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
  assert.equal((await redeem(await returnedCode(await authorize(headers)))).status, 200);
  await answers(await returnIfEnded(box), 400, 'pairing_unavailable');
  const other = await openedSetup();
  await expireSetup(other.box.requestId);
  await answers(await returnIfEnded(other.box, wrong), 400, 'pairing_unavailable');
});

for (const version of [4, 5, 'demo', 'preparation'] as const)
  test(`only a box with the right key is told the address: ${version}`, async () => {
    const box = setupBox(version), status = (proof: object) => request('/api/pairing/status', proof, {}, box.target);
    assert.equal((await request('/api/pairing/start', box.start, {}, box.target)).status, 200);
    const pairing = {requestId: box.requestId, state: box.state, codeChallenge: box.challenge};
    const headers = await signInForSetup(box.target, box.keysForAuthenticator, pairing);
    assert.equal(Object.hasOwn(await (await status(box.signed('status', []))).json(), 'accountEmail'), false);
    const authorized = await request('/api/account/pairing/authorize', pairing, {origin, ...headers}, box.target);
    const redeemed = await request('/api/pairing/redeem',
      box.signed('redeem', [await returnedCode(authorized), box.verifier]), {}, box.target);
    assert.equal((await redeemed.json()).accountEmail, 'owner@example.test');
    const bound = await (await status(box.signed('status', []))).json();
    assert.deepEqual([bound.state, bound.accountEmail], ['account_bound', 'owner@example.test']);
    const foreign = generateKeyPairSync('ed25519');
    const foreignKey = foreign.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
    const refused = await status(box.signed('status', [], foreign.privateKey, foreignKey));
    assert.ok([400, 401].includes(refused.status));
    assert.equal((await refused.text()).includes('owner@example.test'), false);
  });


test('signed machines and browser approval link two distinct venues with durable retry',async()=>{
  const a=machine(),b=machine();assert.equal((await browser('businesses')).status,200);
  for(const m of [a,b]) {
    const started=await m.call('start');assert.equal(started.status,200);assert.equal((await started.json() as {state:string}).state,'awaiting_cloud');
    assert.equal((await m.call('complete')).status,400);
    const inspect=await browser('inspect',{requestId:m.c.requestId,code:m.c.code});assert.equal(inspect.status,200);assert.equal((await inspect.json() as {venueId:string}).venueId,m.c.venueId);
    assert.equal((await browser('approve',choice(m))).status,200);
  }
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
  const first=await a.call('complete');assert.equal(first.status,200);const result=await first.json();
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.secondPool,outbox:db.outbox,config:settings()});assert.deepEqual(await (await a.call('complete')).json(),result);
  assert.equal((await b.call('complete')).status,200);assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'2');
  assert.equal((await a.call('status',{publicKey:b.c.publicKey})).status,401);
});

test('only browser pairing replies show the original signed venue name after a start retry',async()=>{
  const m=machine();
  const start=await m.call('start',{venueName:'Café Sol'});
  assert.equal(start.status,200);
  const initial=await start.json();
  assert.equal(Object.hasOwn(initial,'venueName'),false);
  const retry=await m.call('start',{venueName:'Café Luna'});
  assert.equal(retry.status,200);
  assert.deepEqual(await retry.json(),initial);

  const inspect=await browser('inspect',{requestId:m.c.requestId,code:m.c.code});
  assert.equal(inspect.status,200);
  assert.equal((await inspect.json()).venueName,'Café Sol');
  const approve=await browser('approve',choice(m));
  assert.equal(approve.status,200);
  assert.equal((await approve.json()).venueName,'Café Sol');

  for(const action of ['status','complete'] as const){
    const reply=await m.call(action);
    assert.equal(reply.status,200);
    assert.equal(Object.hasOwn(await reply.json(),'venueName'),false);
  }
});
test('the account sees the signed venue name after pairing and nameless replacement',async()=>{
  const named=machine();
  assert.equal((await named.call('start',{venueName:'Café Luna'})).status,200);
  assert.equal((await browser('approve',choice(named))).status,200);
  const completed=await named.call('complete');
  assert.equal(completed.status,200);
  const {registration:{venueId,installationId}}=await completed.json();
  const name=async()=>{
    const response=await request('/api/account/installations',undefined,{cookie});
    assert.equal(response.status,200);
    const {installations}=await response.json();
    assert.equal(installations.length,1);
    assert.equal(installations[0].venueId,venueId);
    return installations[0].overview.venueName;
  };
  assert.equal(await name(),'Café Luna');
  assert.equal((await named.call('complete')).status,200);
  assert.equal(await name(),'Café Luna');

  // A stopped box can pair again to the same venue with a new key.
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[installationId]);
  const replacement=machine();
  replacement.c.venueId=venueId;
  assert.equal((await replacement.call('start')).status,200);
  assert.equal((await browser('approve',choice(replacement))).status,200);
  assert.equal((await replacement.call('complete')).status,200);
  assert.equal(await name(),'Café Luna');
});

async function preparationInstallation() {
  const source = machine();
  assert.equal((await source.call('start', {venueName: 'Café Sol'})).status, 200);
  assert.equal((await browser('approve', choice(source))).status, 200);
  const completed = await source.call('complete');
  assert.equal(completed.status, 200);
  const {registration: {venueId, installationId}} = await completed.json();
  await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1", [venueId]);
  return {venueId, sourceInstallationId: installationId, sourceKey: source.privateKey, practice: {...owner}};
}

function goLive(source: Awaited<ReturnType<typeof preparationInstallation>>, pool = db.pool, captures?: CaptureOptions, cells?: CustomerMenuCells,
  keys = generateKeyPairSync('ed25519'), tunnelPublicKey = randomBytes(32).toString('base64')) {
  const requestId = randomUUID(), publicKey = keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const binding = {...source, nodeId: randomUUID(), tunnelPublicKey};
  const code = '78432165';
  const target = createAccountApp({pool, outbox: db.outbox, config: settings(), leaseIssuer: issuer, preparationGoLive: true, captures,
    tunnelProvision: cells && {mode: 'customer', cells}});
  function proof(action: 'start' | 'status' | 'complete', changed: Partial<typeof binding> = {}, business: string[] = []) {
    const b = {...binding, ...changed};
    const args = action === 'start' ? [code, 'Name from the new box', ...business] : action === 'status' ? [] : [source.practice.organisationId, source.practice.legalBusinessId];
    const bytes = Buffer.from(JSON.stringify(['waitron-cloud-pair-go-live-v1', origin, action, requestId, publicKey,
      'production', Date.now(), b.venueId, b.sourceInstallationId, b.nodeId, b.tunnelPublicKey, args]));
    return {payload: bytes.toString('base64url'), signature: sign(null, bytes, keys.privateKey).toString('base64url')};
  }
  const account = (action: 'inspect' | 'approve', change: {legalBusinessId?: string} = {}) => request('/api/account/pairing/'+action,
    action === 'inspect' ? {requestId, code} : {requestId, code, organisationId: owner.organisationId, legalBusinessId: owner.legalBusinessId, ...change},
    {origin, cookie, 'x-csrf-token': csrf}, target);
  const call = (action: 'start' | 'status' | 'complete', changed?: Partial<typeof binding>, runtime = target) =>
    request('/api/pairing/'+action, proof(action, changed), {}, runtime);
  return {requestId, account, call, proof, target, tunnelPublicKey: binding.tunnelPublicKey};
}

test('preparation go-live reuses pairing and reads back the one completed switch', async () => {
  const source = await preparationInstallation();
  const captures = {vault: new BackupKeyVault(randomBytes(32)), customerSnapshotsOnly: true,
    objects() { throw Error('switch does not access the archive'); },
    async grant() { throw Error('switch does not issue storage grants'); }};
  const location = {endpoint: 'https://store.test', bucket: 'preparation', region: 'local'};
  await new BackupCatalogue(db.pool, captures.vault, captures.objects, 'existing', undefined, true)
    .provision(source.sourceInstallationId, location);
  const box = goLive(source, db.pool, captures), readback = goLive(source, db.secondPool, captures);
  assert.equal((await box.call('start', {}, app)).status, 401);
  const signedStart = box.proof('start'), signature = Buffer.from(signedStart.signature, 'base64url');
  signature[0] = signature[0]! ^ 1;
  assert.equal((await request('/api/pairing/start', {...signedStart, signature: signature.toString('base64url')}, {}, box.target)).status, 401);
  const started = await box.call('start');
  assert.equal(started.status, 200, await started.clone().text());
  assert.equal((await started.json()).state, 'awaiting_cloud');
  assert.equal((await box.call('complete')).status, 400);
  const inspected = await box.account('inspect');
  assert.equal(inspected.status, 200);
  assert.equal((await inspected.json()).venueName, 'Café Sol');
  assert.equal((await box.account('approve', {legalBusinessId: randomUUID()})).status, 403);
  assert.equal((await box.account('approve')).status, 200);
  await answers(await sourceStart(box, source), 400, 'binding_conflict');
  assert.equal((await (await box.call('status')).json()).state, 'awaiting_local');
  for (const changed of [{nodeId: randomUUID()}, {sourceInstallationId: randomUUID()}, {tunnelPublicKey: randomBytes(32).toString('base64')}]) {
    assert.equal((await box.call('complete', changed)).status, 400);
  }
  const complete = await box.call('complete');
  assert.equal(complete.status, 200, await complete.clone().text());
  const result = await complete.json();
  assert.equal(result.state, 'complete');
  assert.equal(result.environment, 'production');
  assert.equal(result.registration.venueId, source.venueId);
  assert.notEqual(result.registration.installationId, source.sourceInstallationId);
  const renewal = encodeMachine({origin, action: 'renew', installationId: source.sourceInstallationId, operationId: randomUUID(),
    issuedAt: Date.now(), lease: '', body: '{}'});
  const retired = await request('/api/installations/renew', {payload: renewal.toString('base64url'),
    signature: sign(null, renewal, source.sourceKey).toString('base64url')}, {}, box.target);
  assert.equal(retired.status, 403);
  assert.deepEqual(await retired.json(), {error: 'revoked', wentLive: true});
  assert.deepEqual(await (await box.call('status', {}, readback.target)).json(), result);
  assert.deepEqual(await (await box.call('complete')).json(), result);
  assert.equal((await box.call('status', {nodeId: randomUUID()})).status, 400);
  assert.deepEqual((await db.pool.query(`SELECT installation_id,active_key_version,endpoint,bucket,region
    FROM backup_locations WHERE venue_id=$1`, [source.venueId])).rows,
    [{installation_id: result.registration.installationId, active_key_version: 2, ...location}]);
  assert.equal((await readback.call('start')).status, 200);
  assert.equal((await readback.account('approve')).status, 403);
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [result.registration.installationId]);
  assert.equal((await box.call('status')).status, 400);
  assert.equal((await box.call('complete')).status, 400);
});

test('a Go live request never carries the Preparation mark', async () => {
  const box = goLive(await preparationInstallation());
  assert.equal((await box.call('start')).status, 200);
  for (const action of ['inspect', 'approve', 'inspect'] as const) {
    const reply = await box.account(action);
    assert.equal(reply.status, 200);
    assert.equal(Object.hasOwn(await reply.json(), 'preparation'), false);
  }
});

test('browser-approved import replaces the practice key on the same route and refuses another venue’s key', async () => {
  const source = await preparationInstallation(), other = await preparationInstallation();
  const remote = new RemoteAccessStore(db.pool), cells = {cellId: randomUUID()};
  await remote.createCell({id: cells.cellId, environment: 'test', suffix: 'prep.example.test', subnet: 31,
    country: 'ES', provider: 'aws', publicKey: randomBytes(32).toString('base64'), endpoint: 'gateway.prep.example.test:51820'});
  const practice = await remote.provision(source.sourceInstallationId, cells.cellId, randomBytes(32).toString('base64'));
  const taken = await remote.provision(other.sourceInstallationId, cells.cellId, randomBytes(32).toString('base64'));
  const routes = async () => (await remote.manifest(cells.cellId)).routes;
  const before = await routes();
  const conflict = goLive(source, db.pool, undefined, cells, undefined, taken.peerPublicKey);
  assert.equal((await conflict.call('start')).status, 200);
  assert.equal((await conflict.account('approve')).status, 200);
  await answers(await conflict.call('complete'), 409, 'placement_conflict');
  assert.deepEqual(await routes(), before);

  const box = goLive(source, db.pool, undefined, cells);
  assert.equal((await box.call('start')).status, 200);
  assert.equal((await box.account('approve')).status, 200);
  const complete = await box.call('complete');
  assert.equal(complete.status, 200, await complete.clone().text());
  const {registration} = await complete.json();
  const after = await routes();
  assert.equal(after.some(route => route.peerPublicKey === practice.peerPublicKey), false);
  assert.deepEqual(after.filter(route => route.venueId === source.venueId), [{
    ...before.find(route => route.venueId === source.venueId),
    installationId: registration.installationId, peerPublicKey: box.tunnelPublicKey,
  }]);
});

test('go-live keeps the route and block on a full customer gateway', async t => {
  const source = await preparationInstallation(), remote = new RemoteAccessStore(db.pool);
  const cells = {cellId: randomUUID()};
  await remote.createCell({id: cells.cellId, environment: 'test', suffix: 'prep.example.test', subnet: 31,
    country: 'ES', provider: 'aws', publicKey: randomBytes(32).toString('base64'), endpoint: 'gateway.prep.example.test:51820'});
  const box = goLive(source, db.pool, undefined, cells);
  const printed = await remote.provision(source.sourceInstallationId, cells.cellId, box.tunnelPublicKey);
  await fillCell(db,cells.cellId,63);
  const customStaff='staff.cafe.example.test',instructions=await remote.hostnameInstructions(source.sourceInstallationId,'staff',customStaff);
  await remote.setHostname(source.sourceInstallationId,'staff',customStaff,1,async name=>[instructions.find(record=>record.name===name)!.value]);
  const authority = await startGuestMenuAuthority(db.pool.options, '127.0.0.1', 0, cells);
  t.after(() => authority.close());
  const allowed = async (id: string, cell: string) => (await fetch(
    `http://127.0.0.1:${authority.port}/guest-menu/${source.venueId}/${id}/${cell}/${printed.publicHostname}`)).status;
  assert.equal(await allowed(source.sourceInstallationId, cells.cellId), 204);
  assert.equal((await box.call('start')).status, 200);
  assert.equal((await box.account('approve')).status, 200);
  for (const configured of [undefined, {cellId: randomUUID()}]) {
    const runtime = goLive(source, db.pool, undefined, configured).target;
    const mismatched = await box.call('complete', {}, runtime);
    assert.equal(mismatched.status, 409, await mismatched.clone().text());
    assert.equal(mismatched.headers.get('retry-after'), null);
  }

  assert.deepEqual((await db.pool.query(`SELECT v.environment,i.revoked_at FROM venues v
    JOIN installations i ON i.venue_id=v.id WHERE v.id=$1`, [source.venueId])).rows,
  [{environment: 'test', revoked_at: null}]);
  assert.equal((await remote.manifest(cells.cellId)).routes.find(r=>r.venueId===source.venueId)?.publicHostnames[0], printed.publicHostname);

  await transaction(db.pool, client => setGuestMenuBlocked(client, source.venueId, true));
  const complete = await box.call('complete');
  assert.equal(complete.status, 200, await complete.clone().text());
  const result = await complete.json();
  assert.equal(result.registration.venueId, source.venueId);
  assert.deepEqual(await (await box.call('complete')).json(), result);
  assert.deepEqual((await remote.manifest(cells.cellId)).routes.filter(r=>r.venueId===source.venueId), [{
    installationId: result.registration.installationId, venueId: source.venueId,
    publicHostnames: [printed.publicHostname], staffHostname: customStaff,
    address: printed.address, port: 443, peerPublicKey: box.tunnelPublicKey,
  }]);
  assert.equal(await allowed(source.sourceInstallationId, cells.cellId), 404);
  assert.equal(await allowed(result.registration.installationId, cells.cellId), 404);
  await transaction(db.pool, client => setGuestMenuBlocked(client, source.venueId, false));
  assert.equal(await allowed(result.registration.installationId, cells.cellId), 204);
});

test('only one approved go-live attempt can switch the same preparation source', async () => {
  const source = await preparationInstallation(), a = goLive(source), b = goLive(source, db.secondPool);
  for (const box of [a, b]) {
    assert.equal((await box.call('start')).status, 200);
    assert.equal((await box.account('approve')).status, 200);
  }
  const replies = await Promise.all([a.call('complete'), b.call('complete')]);
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 400]);
  assert.deepEqual(await replies.find(reply => !reply.ok)!.json(), {error: 'pairing_unavailable'});
  const result = await replies.find(reply => reply.ok)!.json();
  assert.deepEqual((await db.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND revoked_at IS NULL', [source.venueId])).rows,
    [{id: result.registration.installationId}]);
});

test('preparation go-live refuses when a concurrent source revocation commits first', async t => {
  const source = await preparationInstallation(), box = goLive(source);
  assert.equal((await box.call('start')).status, 200);
  assert.equal((await box.account('approve')).status, 200);
  const revocation = await db.secondPool.connect();
  let completion: Promise<Response> | undefined;
  try {
    await revocation.query('BEGIN');
    const {rows: [{pid}]} = await revocation.query('SELECT pg_backend_pid() AS pid');
    await revocation.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [source.sourceInstallationId]);
    completion = Promise.resolve(box.call('complete'));
    await t.waitFor(async () => {
      const {rows: [{waiting}]} = await db.pool.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
        WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))) AS waiting`, [db.schema, pid]);
      assert.equal(waiting, true);
    }, {timeout: 3000});
    await revocation.query('COMMIT');
    const reply = await completion;
    assert.equal(reply.status, 400, await reply.clone().text());
    assert.deepEqual(await reply.json(), {error: 'binding_conflict'});
    assert.deepEqual((await db.pool.query('SELECT environment FROM venues WHERE id=$1', [source.venueId])).rows,
      [{environment: 'test'}]);
  } finally {
    await revocation.query('ROLLBACK');
    revocation.release();
    await completion?.catch(() => undefined);
  }
});

test('preparation go-live refuses an expired approval and a member with registration rights', async () => {
  const box = goLive(await preparationInstallation());
  assert.equal((await box.call('start')).status, 200);
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1', [owner.accountId]);
  assert.equal((await box.account('approve')).status, 403);
  await db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1', [owner.accountId]);
  assert.equal((await box.account('approve')).status, 200);
  await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [box.requestId]);
  assert.equal((await box.call('complete')).status, 400);
});

async function liveVenue() {
  const {venueId} = await preparationInstallation();
  await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1", [venueId]);
  return venueId;
}
async function testBox(venueId: string) {
  const box = machine();
  box.c.venueId = venueId;
  assert.equal((await box.call('start')).status, 200);
  return box;
}
async function otherBusiness(legalBusinessId=randomUUID(),taxNumber:string|null=null) {
  const organisationId=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Separate group')",[organisationId]);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,organisationId]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number) VALUES($1,$2,'Second SL','ES',$3)",[legalBusinessId,organisationId,taxNumber]);
  return {organisationId,legalBusinessId};
}
async function answer(reply: Response, status: number, error: string) {
  assert.deepEqual({status: reply.status, body: await reply.json()}, {status, body: {error}});
}
const saved = async (requestId: string) => (await db.pool.query('SELECT * FROM pairing_requests WHERE id=$1', [requestId])).rows[0];

test('an owner is told that the venue a test box asks for is already live, and the box is not', async () => {
  const box = await testBox(await liveVenue()), before = await saved(box.c.requestId), heard = await (await box.call('status')).json();
  await answer(await browser('approve', choice(box)), 403, 'venue_went_live');
  assert.deepEqual(await saved(box.c.requestId), before);
  assert.deepEqual(await (await box.call('status')).json(), heard);
});

test('a member who is not an owner is not told that the venue is live', async () => {
  const box = await testBox(await liveVenue());
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1', [owner.accountId]);
  await answer(await browser('approve', choice(box)), 403, 'permission_denied');
});

test('an owner who chose another business is not told that the venue is live', async () => {
  const box = await testBox(await liveVenue());
  await answer(await browser('approve', {...choice(box), ...await otherBusiness()}), 403, 'permission_denied');
});

test('a wrong code is not told that the venue is live', async () => {
  const box = await testBox(await liveVenue());
  await answer(await browser('approve', {...choice(box), code: '87654321'}), 400, 'pairing_unavailable');
});

test('an unknown venue is refused as before', async () => {
  const box = await testBox(randomUUID());
  await answer(await browser('approve', choice(box)), 403, 'permission_denied');
});

test('a box whose venue goes live after approval hears the same completion answer as before', async () => {
  const {venueId, sourceInstallationId} = await preparationInstallation();
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [sourceInstallationId]);
  const box = await testBox(venueId);
  assert.equal((await browser('approve', choice(box))).status, 200);
  await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1", [venueId]);
  await answer(await box.call('complete'), 403, 'permission_denied');
});

test('only an owner who chose its business is told that a second go-live request is for a live venue', async () => {
  const source = await preparationInstallation(), first = goLive(source), second = goLive(source);
  assert.equal((await first.call('start')).status, 200);
  assert.equal((await first.account('approve')).status, 200);
  assert.equal((await second.call('start')).status, 200);
  assert.equal((await first.call('complete')).status, 200);
  const before = await saved(second.requestId);
  await answer(await second.account('approve'), 403, 'venue_went_live');
  assert.deepEqual(await saved(second.requestId), before);
  await answer(await second.account('inspect'), 403, 'permission_denied');
  await answer(await second.account('approve', {...await otherBusiness()}), 403, 'permission_denied');
  await answer(await second.account('approve', {legalBusinessId: 'not-an-id'}), 403, 'permission_denied');
  for (const sourceInstallationId of [randomUUID(), (await preparationInstallation()).sourceInstallationId]) {
    const unrelated = goLive({...source, sourceInstallationId});
    assert.equal((await unrelated.call('start')).status, 200);
    await answer(await unrelated.account('approve'), 403, 'permission_denied');
  }
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1', [owner.accountId]);
  await answer(await second.account('approve'), 403, 'permission_denied');
});

test('an owner whose session ends while the approval waits is not told why the venue is refused', async t => {
  const source = await preparationInstallation(), first = goLive(source), second = goLive(source);
  assert.equal((await first.call('start')).status, 200);
  assert.equal((await first.account('approve')).status, 200);
  assert.equal((await second.call('start')).status, 200);
  assert.equal((await first.call('complete')).status, 200);
  const box = await testBox(source.venueId);
  const elsewhere = await testBox((await preparationInstallation()).venueId), other = await otherBusiness();
  for (const [requestId, approve] of [
    [box.c.requestId, () => browser('approve', choice(box))],
    [second.requestId, () => second.account('approve')],
    [elsewhere.c.requestId, () => browser('approve', {...choice(elsewhere), ...other})],
  ] as const) {
    const locker = await db.secondPool.connect();
    let approval: Promise<Response> | undefined;
    try {
      await locker.query('BEGIN');
      const {rows: [{pid}]} = await locker.query('SELECT pg_backend_pid() AS pid');
      await locker.query('SELECT id FROM pairing_requests WHERE id=$1 FOR UPDATE', [requestId]);
      const {rows: [{deadline}]} = await db.pool.query(`UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '2 seconds'
        WHERE account_id=$1 RETURNING absolute_expires_at::text AS deadline`, [owner.accountId]);
      approval = Promise.resolve(approve());
      // The approval is past its first session check once it waits for the request.
      await t.waitFor(async () => {
        const {rows: [{waiting}]} = await db.pool.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
          WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))) AS waiting`, [db.schema, pid]);
        assert.equal(waiting, true);
      }, {timeout: 3000});
      await t.waitFor(async () => assert.equal((await db.pool.query('SELECT clock_timestamp()>$1::timestamptz AS ended', [deadline])).rows[0].ended, true), {timeout: 5000});
      await locker.query('COMMIT');
      await answer(await approval, 401, 'session_expired');
    } finally {
      await locker.query('ROLLBACK');
      locker.release();
      await approval?.catch(() => undefined);
    }
  }
  assert.equal((await (await elsewhere.call('status')).json()).refusal, 'venue_in_other_business');
});

test('machine and browser authority, action, origin, method and shape stay separate',async()=>{
  const m=machine();
  assert.equal((await request('/api/pairing/start',m.proof('start'),{origin})).status,403);
  assert.equal((await request('/api/pairing/start',{}, {cookie})).status,400);
  assert.equal((await request('/api/pairing/status',m.proof('start'))).status,401);
  assert.equal((await m.call('start',{origin:'https://wrong.example'})).status,401);
  assert.equal((await request('/api/pairing/start')).status,405);
  assert.equal((await request('/api/pairing/start',{...m.proof('start'),extra:'secret'})).status,400);
  assert.equal((await m.call('start')).status,200);
  for(const headers of [{origin:'https://wrong.example'},{'x-csrf-token':'wrong'},{cookie:''}] as Record<string,string>[])assert.ok([401,403].includes((await browser('approve',choice(m),headers)).status));
  assert.equal((await request('/api/account/pairing/approve',m.proof('complete'),{origin,cookie,'x-csrf-token':csrf})).status,400);
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
});
test('code refusal persists and public errors never echo private input',async()=>{
  const m=machine();await m.call('start');
  for(let i=0;i<5;i++){const response=await browser('inspect',{requestId:m.c.requestId,code:'87654321'});assert.equal(response.status,400);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.equal((await response.text()).includes('87654321'),false);}
  assert.equal((await browser('approve',choice(m))).status,400);
});
test('pairing start limits persist across app workers',async()=>{
  for(let i=0;i<10;i++){const m=machine();assert.equal((await m.call('start')).status,200);app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:i%2?db.pool:db.secondPool,outbox:db.outbox,config:settings()});}
  const response=await machine().call('start');assert.equal(response.status,429);assert.ok(Number(response.headers.get('retry-after'))>0);
});

test('real sockets retain pairing state after server restart with portal assets enabled',async()=>{
  const assets=new Map([['/index.html',{body:Buffer.from('<title>Cloud</title>'),contentType:'text/html'}]]);
  const start=()=>startAccountServer({pool:db.pool,outbox:db.outbox,config:settings(),port:0,portalAssets:assets});
  let running=await start();
  const send=(path:string,body:unknown,headers:Record<string,string>={})=>new Promise<Response>((resolve,reject)=>{
    const req=httpRequest({host:'127.0.0.1',port:(running.server.address() as {port:number}).port,path,method:'POST',headers:{host:'cloud.example.test','content-type':'application/json',...headers}},res=>{
      let text='';res.on('data',chunk=>{text+=chunk;});res.on('end',()=>resolve(new Response(text,{status:res.statusCode!})));res.on('error',reject);
    });req.on('error',reject);req.end(JSON.stringify(body));
  });
  try {
    const first=machine(),second=machine();
    for(const m of [first,second]){
      assert.equal((await send('/api/pairing/start',m.proof('start'))).status,200);
      assert.equal((await send('/api/account/pairing/approve',choice(m),{origin,cookie,'x-csrf-token':csrf})).status,200);
    }
    const response=await send('/api/pairing/complete',first.proof('complete'));assert.equal(response.status,200);await response.body?.cancel();
    await running.close();running=await start();
    const recovered=await send('/api/pairing/complete',first.proof('complete'));assert.equal(recovered.status,200);
    const a=await recovered.json() as {registration:{installationId:string}};
    const b=await (await send('/api/pairing/complete',second.proof('complete'))).json() as {registration:{installationId:string}};
    assert.notEqual(a.registration.installationId,b.registration.installationId);
    assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'2');
  }finally{await running.close();}
});

test('HTTP pairing requires an external key, preserves rotation overlap and never echoes secrets',async()=>{
  const old={activeKeyId:'old',keys:{old:'a'.repeat(64)}};
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:settings(),pairingCodeKeys:old});
  const a=machine();assert.equal((await a.call('start')).status,200);
  const hash=(await db.pool.query('SELECT code_hash FROM pairing_requests WHERE id=$1',[a.c.requestId])).rows[0].code_hash;
  assert.match(hash,/^v1:old:/);
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:settings(),pairingCodeKeys:null});
  const refused=await browser('approve',choice(a));assert.equal(refused.status,503);
  const text=await refused.text();assert.equal(text.includes(a.c.code),false);assert.equal(text.includes(old.keys.old),false);
  assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests')).rows[0].failed_codes,0);
  assert.equal((await a.call('status')).status,200);
  assert.equal((await machine().call('start')).status,503);
  const wrong={activeKeyId:'old',keys:{old:'b'.repeat(64)}};
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:settings(),pairingCodeKeys:wrong});
  assert.equal((await browser('approve',choice(a))).status,400);
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.secondPool,outbox:db.outbox,config:settings(),pairingCodeKeys:{activeKeyId:'new',keys:{...old.keys,new:'c'.repeat(64)}}});
  assert.equal((await a.call('start')).status,200);assert.equal((await browser('approve',choice(a))).status,200);
  assert.equal((await a.call('complete')).status,200);
  const dump=JSON.stringify((await db.pool.query('SELECT * FROM security_audit_events')).rows);
  for(const secret of [a.c.code,old.keys.old,wrong.keys.old])assert.equal(dump.includes(secret),false);
});

test('HTTP code checks keep request separation, concurrent attempt limits and expiry',async()=>{
 const a=machine(),b=machine();b.c.code='87654321';
 assert.equal((await a.call('start')).status,200);assert.equal((await b.call('start')).status,200);
 const guesses=await Promise.all(Array.from({length:8},()=>browser('inspect',{requestId:a.c.requestId,code:b.c.code})));
 assert.equal(guesses.every(r=>r.status===400),true);
 assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests WHERE id=$1',[a.c.requestId])).rows[0].failed_codes,5);
 assert.equal((await browser('approve',choice(a))).status,400);
 assert.equal((await browser('approve',choice(b))).status,200);
 await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[b.c.requestId]);
 assert.equal((await b.call('complete')).status,400);assert.equal((await b.call('start')).status,400);
 assert.equal((await browser('approve',choice(b))).status,400);
 assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
});

test('pairing HTTP distinguishes required enrollment and fresh proof without changing machine messages',async()=>{
 const m=machine();await m.call('start');
 await db.pool.query('DELETE FROM cloud_passkeys');
 const enrollment=await browser('approve',choice(m));assert.equal(enrollment.status,403);assert.deepEqual(await enrollment.json(),{error:'enrollment_required'});
 await prepareConnectionProof(db.pool,owner.accountId,/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!);
 await db.pool.query('UPDATE cloud_sessions SET action_proved_at=NULL');
 const proof=await browser('approve',choice(m));assert.equal(proof.status,403);assert.deepEqual(await proof.json(),{error:'proof_required'});
 assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
});

test('withdrawn browser authority uses the existing unavailable-request machine reply',async()=>{
 const m=machine();await m.call('start');assert.equal((await browser('approve',choice(m))).status,200);
 await db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
 const reply=await m.call('complete');assert.equal(reply.status,400);assert.deepEqual(await reply.json(),{error:'pairing_unavailable'});
});

test('a replacement box takes over the printed menu address and the old box is refused',async()=>{
  const old=machine();old.c.environment='production';
  assert.equal((await old.call('start',{venueName:'Café Sol'})).status,200);assert.equal((await browser('approve',choice(old))).status,200);
  const {registration:{venueId,installationId}}=await (await old.call('complete')).json();
  const store=new RemoteAccessStore(db.pool),cellId=randomUUID(),peer=()=>randomBytes(32).toString('base64');
  await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'menu.example.test',subnet:21,publicKey:peer(),endpoint:'gateway.example.test:51820'});
  const oldPeer=peer(),prior=await store.provision(installationId,cellId,oldPeer);
  const renew=(box:typeof old,id:string)=>{
    const bytes=encodeMachine({origin,action:'renew',installationId:id,operationId:randomUUID(),issuedAt:Date.now(),lease:'',body:'{}'});
    return request('/api/installations/renew',{payload:bytes.toString('base64url'),signature:sign(null,bytes,box.privateKey).toString('base64url')});
  };
  for(let n=0;n<60;n++)assert.equal((await request('/api/installations/renew',{})).status,400);
  assert.equal((await request('/api/installations/renew',{})).status,429);
  assert.equal((await renew(old,installationId)).status,200);
  const box=machine();box.c.environment='production';box.c.venueId=venueId;
  assert.equal((await box.call('start',{venueName:'Name from the asking box'})).status,200);
  const approve=(shown?:unknown)=>browser('approve',{...choice(box),...(shown===undefined?{}:{replacingInstallationId:shown})});
  const lastContactAt=(await db.pool.query('SELECT last_contact_at FROM installations WHERE id=$1',[installationId])).rows[0].last_contact_at.toISOString();
  const seen=await (await browser('inspect',{requestId:box.c.requestId,code:box.c.code})).json();
  const counter=createHmac('sha256',Buffer.from(db.rateKey,'hex')).update(JSON.stringify(['installation-ip','192.0.2.1'])).digest('hex');
  await db.pool.query('UPDATE account_rate_limits SET expires_at=now() WHERE key=$1',[counter]);
  assert.deepEqual(seen.replacing,{installationId,address:prior.publicHostname,lastContactAt,recentContact:true});assert.equal(seen.venueName,'Café Sol');
  for(const [shown,error] of [[undefined,'pairing_unavailable'],[randomUUID(),'pairing_unavailable'],['not-a-uuid','invalid_input'],['','invalid_input'],[null,'invalid_input']]){
    const reply=await approve(shown);assert.equal(reply.status,400);assert.deepEqual(await reply.json(),{error});
  }
  assert.equal((await db.pool.query('SELECT cloud_account_id FROM pairing_requests WHERE id=$1',[box.c.requestId])).rows[0].cloud_account_id,null);
  assert.equal((await approve(installationId)).status,200);
  assert.equal((await renew(old,installationId)).status,200);
  const completed=await box.call('complete');assert.equal(completed.status,200,await completed.clone().text());
  const {registration}=await completed.json();assert.equal(registration.venueId,venueId);
  assert.equal((await renew(old,installationId)).status,403);assert.equal((await renew(box,registration.installationId)).status,200);
  await assert.rejects(store.provision(registration.installationId,cellId,oldPeer),/placement_conflict/);
  const peerPublicKey=peer();
  assert.deepEqual(await store.provision(registration.installationId,cellId,peerPublicKey),{...prior,installationId:registration.installationId,peerPublicKey});
  assert.deepEqual((await store.manifest(cellId)).routes.map(route=>route.installationId),[registration.installationId]);
  assert.deepEqual((await db.pool.query('SELECT id FROM installations WHERE revoked_at IS NULL')).rows,[{id:registration.installationId}]);
  assert.deepEqual((await db.pool.query("SELECT venue_id,hostname FROM remote_hostnames WHERE kind='public'")).rows,[{venue_id:venueId,hostname:prior.publicHostname}]);
});

test('after the lost box is removed, the owner sees the printed address move and the venue keeps its name',async()=>{
  const old=machine();old.c.environment='production';
  assert.equal((await old.call('start',{venueName:'Café Sol'})).status,200);assert.equal((await browser('approve',choice(old))).status,200);
  const {registration:{venueId,installationId}}=await (await old.call('complete')).json();
  const store=new RemoteAccessStore(db.pool),cellId=randomUUID(),peer=()=>randomBytes(32).toString('base64');
  await store.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'menu.example.test',subnet:21,publicKey:peer(),endpoint:'gateway.example.test:51820'});
  const prior=await store.provision(installationId,cellId,peer());
  const targetCellId=randomUUID(),operationId=randomUUID();
  await store.createCell({id:targetCellId,country:'ES',provider:'aws',environment:'production',suffix:'move.example.test',subnet:22,publicKey:peer(),endpoint:'gateway.example.test:51820'});
  await store.stageMove({operationId,installationId,targetCellId,targetPeerPublicKey:prior.peerPublicKey,expectedRevision:1});
  const removed=await request('/api/account/installations/remove',{installationId},{origin,cookie,'x-csrf-token':csrf});assert.equal(removed.status,200,await removed.clone().text());
  assert.equal((await db.pool.query('SELECT state FROM remote_cell_moves WHERE id=$1',[operationId])).rows[0].state,'cancelled');
  const other=machine();other.c.environment='production';
  assert.equal((await other.call('start',{venueName:'Other'})).status,200);
  assert.equal((await browser('approve',choice(other))).status,200);
  const {registration:replacement}=await (await other.call('complete')).json();
  const used=await store.provision(replacement.installationId,cellId,peer());
  assert.equal(used.address,prior.address);
  const box=machine();box.c.environment='production';box.c.venueId=venueId;
  assert.equal((await box.call('start',{venueName:'Name from the asking box'})).status,200);
  for(const reply of [await browser('inspect',{requestId:box.c.requestId,code:box.c.code}),await browser('approve',choice(box))]){
    assert.equal(reply.status,200);const seen=await reply.json();
    assert.equal(seen.keptAddress,prior.publicHostname);assert.equal(seen.venueName,'Café Sol');assert.equal(Object.hasOwn(seen,'replacing'),false);
  }
  const status=await box.call('status');assert.equal(status.status,200);assert.equal(Object.hasOwn(await status.json(),'keptAddress'),false);
  const completed=await box.call('complete');assert.equal(completed.status,200);const done=await completed.json();
  assert.equal(Object.hasOwn(done,'keptAddress'),false);
  const {installations}=await (await request('/api/account/installations',undefined,{cookie})).json();assert.equal(installations.find((i:{installationId:string})=>i.installationId===done.registration.installationId).overview.venueName,'Café Sol');
  const next=done.registration.installationId,peerPublicKey=peer();
  assert.deepEqual(await store.provision(next,cellId,peerPublicKey),{...prior,address:'10.77.21.3',installationId:next,peerPublicKey});
});

test('the signed status reply says the venue belongs to another business until its owner picks the right one',async()=>{
  const old=machine();await old.call('start');await browser('approve',choice(old));
  const {registration:{venueId}}=await (await old.call('complete')).json();
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');
  const other=await otherBusiness();
  const box=machine();box.c.venueId=venueId;const {expiresAt}=await (await box.call('start')).json();
  const refused=await browser('approve',{...choice(box),...other});assert.equal(refused.status,403);assert.deepEqual(await refused.json(),{error:'venue_in_other_business'});
  const waiting={requestId:box.c.requestId,venueId,environment:'test',expiresAt,state:'awaiting_cloud'};
  const status=await box.call('status');assert.equal(status.status,200);assert.deepEqual(await status.json(),{...waiting,refusal:'venue_in_other_business'});
  assert.deepEqual(await (await browser('inspect',{requestId:box.c.requestId,code:box.c.code})).json(),waiting);
  assert.equal((await browser('approve',choice(box))).status,200);
  const approved=await (await box.call('status')).json();assert.equal(approved.state,'awaiting_local');assert.equal(Object.hasOwn(approved,'refusal'),false);
});

import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
const master=randomBytes(32);
const storageEnv={
  DATABASE_URL:process.env.TEST_DATABASE_URL,CLOUD_BACKUP_MASTER_KEY:master.toString('hex'),
  CLOUD_BACKUP_ENDPOINT:'https://store.test',CLOUD_BACKUP_REGION:'local',
  CLOUD_BACKUP_ACCESS_KEY:'operator',CLOUD_BACKUP_SECRET_KEY:'secret',
  CLOUD_BACKUP_AUTHORITY:JSON.stringify({issuer:'https://identity.test',audience:'backup',keyId:'fixture',
    privateKey:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString(),
    roles:{capture:'upload',stream:'stream',restore:'restore'}})
};
function provision(venue:string,bucket='venue-one',configured=true,env={}){
  return spawnSync(process.execPath,[new URL('../../backups/src/provision-snapshot-cli.ts',import.meta.url).pathname,venue,bucket],
    {encoding:'utf8',env:{PGOPTIONS:'-c search_path='+db.schema,DATABASE_URL:process.env.TEST_DATABASE_URL,...(configured?storageEnv:{}),...env}});
}
async function connectBox(environment:'production'|'test'='production',venueId='',replacingInstallationId?:string){
  const box=machine();Object.assign(box.c,{environment,venueId});
  assert.equal((await box.call('start')).status,200);
  assert.equal((await browser('approve',{...choice(box),replacingInstallationId})).status,200);
  const completed=await box.call('complete');
  assert.equal(completed.status,200,await completed.clone().text());
  return {box,...(await completed.json()).registration};
}
const place=async()=> (await db.pool.query('SELECT installation_id,active_key_version,bucket FROM backup_locations')).rows;
test('the operator assigns a snapshot place only to an active real venue and repeats without resetting it',async()=>{
  const first=await connectBox();
  const result=provision(first.venueId);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(await place(),[{installation_id:first.installationId,active_key_version:1,bucket:"venue-one"}]);
  const practice=await connectBox('test');
  assert.equal(provision(practice.venueId,'practice-test').status,1);
  const second=await connectBox(),sharing=await connectBox(),alone=await connectBox();
  const slash={CLOUD_BACKUP_ENDPOINT:storageEnv.CLOUD_BACKUP_ENDPOINT+'/'};
  assert.equal(provision(sharing.venueId,undefined,true,slash).status,0);
  assert.equal(provision(sharing.venueId).status,0);
  assert.equal(provision(sharing.venueId,'venue-two').status,1);
  assert.equal(provision(alone.venueId,'venue-alone').status,0);
  assert.equal(provision(first.venueId,undefined,true,slash).status,0);
  assert.ok(result.stdout.includes(first.installationId)&&result.stdout.includes('venue-one'));
  assert.equal(provision(second.venueId,'venue-two',false).status,1);
  await db.pool.query("UPDATE installation_services SET state='failed' WHERE installation_id=$1 AND service='retained_snapshots'",[first.installationId]);
  assert.equal(provision(first.venueId).status,0);
  assert.equal((await db.pool.query("SELECT state FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'",[first.installationId])).rows[0].state,'failed');
  await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[second.installationId]);
  assert.equal(provision(second.venueId,'venue-two').status,1);
  assert.deepEqual(await place(),[{installation_id:first.installationId,active_key_version:1,bucket:'venue-one'},
    {installation_id:sharing.installationId,active_key_version:1,bucket:'venue-one'},
    {installation_id:alone.installationId,active_key_version:1,bucket:'venue-alone'}]);
});

const spainAddress='https://s3.eu-south-2.amazonaws.com',shared='waitron-es-snapshot-333333333333-eu-south-2';
const amazonEnv={...storageEnv,CLOUD_BACKUP_ENDPOINT:spainAddress,CLOUD_BACKUP_REGION:'eu-south-2',
  CLOUD_BACKUP_AUTHORITY:JSON.stringify({restoreRole:'arn:aws:iam::333333333333:role/waitron-es-a-restore'})};
test('set-up at Amazon refuses a new snapshot place whose months Cloud could not fetch',async()=>{
  const {venueId,installationId}=await connectBox();
  for(const bucket of ['restaurant-one','waitron-es-snapshot-444444444444-eu-south-2']){
    const refused=provision(venueId,bucket,true,amazonEnv);
    assert.equal(refused.status,1);
    assert.equal(refused.stderr,'Could not assign Cloud backup storage. Cloud could not fetch monthly backups from storage with this name\n');
    assert.deepEqual(await place(),[]);
  }
  assert.equal(provision(venueId,shared,true,amazonEnv).status,0);
  assert.deepEqual(await place(),[{installation_id:installationId,active_key_version:1,bucket:shared}]);
  // After a failed move, only a repair restarts this restaurant's daily backups.
  await db.pool.query("UPDATE backup_locations SET bucket='restaurant-one'");
  const repaired=provision(venueId,'restaurant-one',true,amazonEnv);
  assert.equal(repaired.status,0,repaired.stderr);
});
const scheduleCli=new URL('../../backups/src/snapshot-schedule-cli.ts',import.meta.url).pathname;
function schedule(args:string[],env:Record<string,string|undefined>=amazonEnv){
  const {status,stdout,stderr}=spawnSync(process.execPath,[scheduleCli,...args],
    {encoding:'utf8',env:{PGOPTIONS:'-c search_path='+db.schema,...env}});
  return {status,stdout,stderr};
}
const services=async()=>(await db.pool.query(`SELECT i.id,i.configuration_revision,s.state,s.configuration FROM installations i
  JOIN installation_services s ON s.installation_id=i.id AND s.service='retained_snapshots' ORDER BY i.id`)).rows;
async function storedBox(){
  const box=await connectBox(),result=provision(box.venueId,shared,true,amazonEnv);
  assert.equal(result.status,0,result.stderr);
  return box;
}
test('the backup schedule of one restaurant goes weekly and back, and nothing else changes',async()=>{
  const box=await storedBox();await storedBox();
  const before=await services(),said=(stdout:string)=>({status:0,stdout:stdout+'\n',stderr:''});
  const expected=(weekly:boolean)=>before.map(row=>weekly&&row.id===box.installationId
    ?{...row,configuration:{version:1,provider:'local-s3',bucket:shared,schedule:'weekly'}}:row);
  assert.deepEqual(before[0].configuration,{version:1,provider:'local-s3',bucket:shared});
  assert.deepEqual(schedule([box.venueId,'daily']),said('Already on daily backups. Nothing changed.'));
  for(const [name,weekly] of [['weekly',true],['daily',false]] as const){
    assert.deepEqual(schedule([box.venueId.toUpperCase(),name]),said(`Switched to ${name} backups. Restaurant ${box.venueId}, box ${box.installationId}.`));
    assert.deepEqual(await services(),expected(weekly));
    assert.deepEqual(schedule([box.venueId,name]),said(`Already on ${name} backups. Nothing changed.`));
    assert.deepEqual(await services(),expected(weekly));
  }
});
test('a refused backup schedule switch says why and changes nothing',async()=>{
  const box=await storedBox(),none=await connectBox(),ended=await storedBox(),moved=await storedBox(),removed=await storedBox(),odd=await storedBox();
  await db.pool.query("UPDATE installation_services SET state='unconfigured',configuration='{}' WHERE installation_id=$1",[ended.installationId]);
  const successor=await connectBox('production',moved.venueId,moved.installationId);
  await db.pool.query("UPDATE installation_services SET state='provisioning' WHERE installation_id=$1",[successor.installationId]);
  await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[removed.installationId]);
  await db.pool.query("UPDATE backup_locations SET bucket='restaurant-one' WHERE venue_id=$1",[odd.venueId]);
  const before=await services();
  const bad='The restaurant ID, weekly or daily, or DATABASE_URL is missing or wrong.',settings='The backup settings are missing or wrong.';
  const unknown='No restaurant has this ID.',empty='This restaurant’s box has no backup storage.';
  const {DATABASE_URL}=amazonEnv;
  for(const [args,reason,env] of [
    [[],bad],[[box.venueId],bad],[['','weekly'],bad],[[box.venueId,'monthly'],bad],[[box.venueId,'weekly','now'],bad],
    [[box.venueId,'weekly'],bad,{...amazonEnv,DATABASE_URL:undefined}],
    [[box.venueId,'weekly'],settings,{DATABASE_URL}],
    [[box.venueId,'weekly'],settings,{...amazonEnv,CLOUD_BACKUP_MASTER_KEY:'short'}],
    [[randomUUID(),'weekly'],unknown],[['Café Sol','daily'],unknown],
    [[removed.venueId,'weekly'],'This restaurant has no connected box.'],
    [[none.venueId,'weekly'],empty],[[ended.venueId,'weekly'],empty],[[moved.venueId,'weekly'],empty],
    [[odd.venueId,'weekly'],'Cloud could not fetch monthly backups from this restaurant’s storage.'],
    [[box.venueId,'weekly'],'The database failed (ECONNREFUSED).',{...amazonEnv,DATABASE_URL:'postgres://someone:secret@127.0.0.1:1/cloud'}],
  ] as [string[],string,Record<string,string|undefined>?][]){
    const result=schedule(args,env);
    assert.equal(result.stderr,reason+' Nothing changed.\n',args.join(' '));
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.deepEqual(await services(),before);
  }
});
test('a backup schedule switch whose saving fails does not claim that nothing changed',async()=>{
  const box=await storedBox();
  await db.pool.query(`CREATE FUNCTION lose_reply() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_terminate_backend(pg_backend_pid());RETURN NULL;END$$;
    CREATE CONSTRAINT TRIGGER lose_reply AFTER UPDATE ON installation_services DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lose_reply()`);
  const result=schedule([box.venueId,'weekly']);
  assert.deepEqual(result,{status:1,stdout:'',stderr:'The database failed (57P01). The database did not confirm the switch.\n'});
});
test('the daily backup schedule needs no storage settings and no fetchable storage',async()=>{
  const box=await storedBox();
  // A restaurant in Preparation can be on weekly backups too.
  await db.pool.query("UPDATE venues SET environment='test',venue_kind='preparation',went_live_at=NULL");
  assert.equal(schedule([box.venueId,'weekly']).status,0);
  await db.pool.query("UPDATE backup_locations SET bucket='restaurant-one'");
  const result=schedule([box.venueId,'daily'],{DATABASE_URL:storageEnv.DATABASE_URL});
  assert.equal(result.status,0,result.stderr);
  assert.equal((await services())[0].configuration.schedule,undefined);
});
async function whileLocked(sql:string,id:string,work:(blocked:(count:number)=>Promise<void>)=>Promise<void>){
  const locker=await db.secondPool.connect();
  try{
    await locker.query('BEGIN');await locker.query(sql,[id]);
    await work(async count=>{
      const until=Date.now()+5000,waiting=async()=>(await locker.query(`SELECT 1 FROM pg_locks WHERE NOT granted
        AND cardinality(pg_blocking_pids(pid))>0`)).rowCount;
      while(await waiting()!==count){assert.ok(Date.now()<until,'nothing waited for the lock');await locker.query('SELECT pg_sleep(0.02)');}
    });
    await locker.query('COMMIT');
  }finally{await locker.query('ROLLBACK');locker.release();}
}
const startDaily=(venue:string)=>promisify(execFile)(process.execPath,[scheduleCli,venue,'daily'],
  {env:{PGOPTIONS:'-c search_path='+db.schema,DATABASE_URL:amazonEnv.DATABASE_URL}});
test('a backup schedule switch acts on the box that replaced the old one while it waited',async()=>{
  const {first}=await withStorage();
  await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
    WHERE installation_id=$1 AND service='retained_snapshots'`,[first.installationId]);
  const box=machine();Object.assign(box.c,{environment:'production',venueId:first.venueId});
  assert.equal((await box.call('start')).status,200);
  assert.equal((await browser('approve',{...choice(box),replacingInstallationId:first.installationId})).status,200);
  let replacing!:ReturnType<typeof box.call>,switching!:ReturnType<typeof startDaily>;
  await whileLocked('SELECT 1 FROM installations WHERE id=$1 FOR UPDATE',first.installationId,async blocked=>{
    replacing=box.call('complete');await blocked(1);
    switching=startDaily(first.venueId);switching.catch(()=>{});await blocked(2);
  });
  const {registration:{installationId}}=await (await replacing).json();
  assert.notEqual(installationId,first.installationId);
  assert.equal((await switching).stdout,`Switched to daily backups. Restaurant ${first.venueId}, box ${installationId}.\n`);
  assert.deepEqual((await services()).find(row=>row.id===installationId).configuration,{version:1,provider:'local-s3',bucket:'venue-one'});
});
test('a backup schedule switch waits for a removal that has begun',async()=>{
  const box=await storedBox();
  assert.equal(schedule([box.venueId,'weekly']).status,0);
  let switching!:ReturnType<typeof startDaily>;
  await whileLocked('SELECT 1 FROM backup_locations WHERE venue_id=$1 FOR UPDATE',box.venueId,async blocked=>{
    switching=startDaily(box.venueId);switching.catch(()=>{});await blocked(1);
    assert.equal((await services())[0].configuration.schedule,'weekly');
  });
  await switching;
  assert.equal((await services())[0].configuration.schedule,undefined);
});

import {accountMail} from '../../registration/src/account-mail.ts';
async function withStorage(){
  const captures={vault:new BackupKeyVault(master),customerSnapshotsOnly:true,
    objects(){throw Error('unexpected storage request');},async grant(){throw Error('unexpected storage grant');}};
  app=createAccountApp({leaseIssuer:issuer,factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,
    outbox:db.outbox,config:settings(),operatorAccountId:owner.accountId,captures});
  const first=await connectBox();
  assert.equal(provision(first.venueId).status,0);
  return {first,catalogue:new BackupCatalogue(db.pool,captures.vault,captures.objects,'existing',undefined,true)};
}
for(const removed of [false,true])test('Connect keeps the snapshot place '+(removed?'after removal':'on replacement'),async()=>{
  const {first,catalogue}=await withStorage();
  if(removed)await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[first.installationId]);
  const next=await connectBox('production',first.venueId,removed?undefined:first.installationId);
  assert.equal((await next.box.call('complete')).status,200);
  assert.deepEqual(await place(),[{installation_id:next.installationId,active_key_version:2,bucket:'venue-one'}]);
  await assert.rejects(catalogue.reserveCapture(first.installationId,randomUUID()),/revoked/);
  assert.equal((await catalogue.reserveCapture(next.installationId,randomUUID())).keyVersion,2);
});
test('Connect survives a snapshot place failure, warns once and allows operator repair',async t=>{
  const {first}=await withStorage();
  await db.pool.query('ALTER TABLE backup_locations ADD CONSTRAINT simulate_failure CHECK(active_key_version=1)');
  const alarm=t.mock.method(console,'error',(..._args:unknown[])=>{});
  const next=await connectBox('production',first.venueId,first.installationId);
  assert.equal((await next.box.call('complete')).status,200);
  assert.deepEqual(await place(),[{installation_id:first.installationId,active_key_version:1,bucket:'venue-one'}]);
  assert.ok(alarm.mock.calls.some(call=>call.arguments.includes(first.venueId)));
  assert.ok(alarm.mock.calls.some(c=>c.arguments.includes('storage assignment')));
  const notices=await db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice'");
  assert.equal(notices.rowCount,1);
  const notice=db.outbox.open(notices.rows[0]);
  assert.equal(notice.email,'owner@example.test');
  const message=accountMail(new URL(origin),'operator_notice',notice);
  assert.match(message.text,/backup/i);assert.ok(message.text.includes(first.venueId));
  await db.pool.query('ALTER TABLE backup_locations DROP CONSTRAINT simulate_failure');
  assert.match(message.text,/provision-snapshot-cli/);
  const wrong=provision(first.venueId,undefined,true,{CLOUD_BACKUP_MASTER_KEY:randomBytes(32).toString('hex')});
  assert.equal(wrong.status,1);
  assert.match(wrong.stderr,/key/);
  assert.equal(provision(first.venueId).status,0);
  assert.deepEqual(await place(),[{installation_id:next.installationId,active_key_version:2,bucket:'venue-one'}]);
});

test('Connect still completes when a policy update locks the snapshot place transfer',async t=>{
  const alarm=t.mock.method(console,'error',(..._args:unknown[])=>{});
  const {first}=await withStorage();
  const locker=await db.secondPool.connect();
  const release=setTimeout(()=>void locker.query('ROLLBACK'),5000);
  try{
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM backup_verification_policy WHERE id=1 FOR UPDATE');
    const next=await connectBox('production',first.venueId,first.installationId);
    assert.notEqual(next.installationId,first.installationId);
    assert.ok(alarm.mock.calls.some(c=>c.arguments.includes('policy unavailable')));
    assert.equal((await db.pool.query("SELECT 1 FROM email_outbox WHERE kind='operator_notice'")).rowCount,1);
  }finally{
    clearTimeout(release);
    await locker.query('ROLLBACK');locker.release();
  }
});

for(const brief of [true,false])test('Connect handles a '+(brief?'brief':'persistent')+' snapshot place lock',async t=>{
  const {first}=await withStorage();
  const locker=await db.secondPool.connect();
  const alarm=t.mock.method(console,'error',(..._args:unknown[])=>{});
  try{
    await locker.query('BEGIN');
    await locker.query('SELECT * FROM backup_locations FOR UPDATE');
    const pending=connectBox('production',first.venueId,first.installationId);
    if(brief){
      const deadline=Date.now()+5000;
      let waiting=false;
      while(!waiting&&Date.now()<deadline){
        waiting=!!(await locker.query(`SELECT 1 FROM pg_locks WHERE NOT granted
          AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`)).rowCount;
        if(!waiting)await locker.query('SELECT pg_sleep(0.02)');
      }
      await locker.query('COMMIT');
      await pending;
      assert.ok(waiting,'Connect waited for the location lock');
    }
    const next=await pending;
    assert.equal((await place())[0].installation_id,brief?next.installationId:first.installationId);
    if(!brief)assert.ok(alarm.mock.calls.some(c=>c.arguments.includes('lock timeout')));
  }finally{await locker.query('ROLLBACK');locker.release();}
});

function sourceStart(box: ReturnType<typeof goLive>, source: Awaited<ReturnType<typeof preparationInstallation>>, target = box.target,
  taxNumber = 'B12345678', organisation = source.practice.organisationId) {
  const proof = box.proof('start', {}, [organisation, source.practice.legalBusinessId, 'ES', taxNumber, 'Live SL']);
  const sourceSignature = sign(null, Buffer.from(proof.payload, 'base64url'), source.sourceKey).toString('base64url');
  return request('/api/pairing/start', {...proof, sourceSignature}, {}, target);
}

test('two practice groups going live together create one business for the same tax ID',async()=>{
  const first=await preparationInstallation(),second=await preparationInstallation();
  const group=randomUUID(),business=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Other group')",[group]);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,group]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Other SL','ES')",[business,group]);
  await db.pool.query('UPDATE venues SET organisation_id=$2,legal_business_id=$3 WHERE id=$1',[second.venueId,group,business]);
  second.practice={...owner,organisationId:group,legalBusinessId:business};
  const a=goLive(first),b=goLive(second,db.secondPool);
  assert.equal((await sourceStart(a,first)).status,200);
  assert.equal((await sourceStart(b,second)).status,200);
  const replies=await Promise.all([a.call('complete'),b.call('complete')]);
  assert.deepEqual(replies.map(r=>r.status),[200,200]);
  const rows=(await db.pool.query("SELECT id,organisation_id FROM legal_businesses WHERE tax_number='B12345678'")).rows;
  assert.equal(rows.length,1);
  for(const reply of replies){
    const live=(await reply.json()).registration;
    assert.equal(live.legalBusinessId,rows[0].id);
    assert.equal(live.organisationId,rows[0].organisation_id);
  }
});

for (const existing of [true,false]) test('source-signed business switch '+(existing?'matches':'creates')+' across the owner’s groups', async () => {
  const source = await preparationInstallation(), box = goLive(source);
  const sibling = await preparationInstallation();
  await db.pool.query("UPDATE legal_businesses SET tax_number='B11111111' WHERE id=$1",[owner.legalBusinessId]);
  await transaction(db.pool,client=>recordMail(client,{...owner,venueId:source.venueId,
    installationId:source.sourceInstallationId,operationId:randomUUID(),binding:'practice email'}));
  const cellId=randomUUID(), gateway=randomUUID(), processId=randomUUID();
  await new RemoteAccessStore(db.pool).createCell({id:cellId,environment:'test',suffix:'prep.example.test',subnet:31,
    country:'ES',provider:'aws',publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.prep.example.test:51820'});
  const scope=[cellId,gateway,owner.organisationId,owner.legalBusinessId,source.venueId,source.sourceInstallationId];
  await db.pool.query(`INSERT INTO remote_traffic_coverage(cell_id,gateway_id,generation,manifest_digest,manifest_sequence,
    issued_at,expires_at,kind,organisation_id,legal_business_id,venue_id,installation_id,configuration_revision,route_binding,channel)
    VALUES($1,$2,1,repeat('a',64),1,now(),now()+interval '1 minute','route',$3,$4,$5,$6,1,repeat('b',64),'public')`,scope);
  await db.pool.query(`INSERT INTO remote_traffic_processes(cell_id,gateway_id,generation,process_id,reporter_public_key,
    start_manifest_digest,started_at,start_payload,start_signature,last_until)
    VALUES($1,$2,1,$3,'key',repeat('a',64),now(),'e30',repeat('a',86),now())`,[cellId,gateway,processId]);
  await db.pool.query(`INSERT INTO remote_traffic_samples(cell_id,gateway_id,generation,process_id,sequence,organisation_id,
    legal_business_id,venue_id,installation_id,configuration_revision,route_binding,channel,from_at,until_at,complete,
    ingress,egress,report_digest,report_payload,report_signature)
    VALUES($1,$2,1,$7,1,$3,$4,$5,$6,1,repeat('b',64),'public',now(),now()+interval '1 minute',true,1,2,
      repeat('c',64),'e30',repeat('a',86))`,[...scope,processId]);
  const elsewhere = randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Separate')",[elsewhere]);
  await db.pool.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number)
    VALUES($1,$2,'Separate SL','ES','B12345678')`,[randomUUID(),elsewhere]);
  const destination=randomUUID(), match=existing?randomUUID():null;
  if(match){
    await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Second group')",[destination]);
    await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,destination]);
    await db.pool.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number)
      VALUES($1,$2,'Second SL','ES','b-12345678')`,[match,destination]);
    await otherBusiness('ffffffff-ffff-ffff-ffff-ffffffffffff','B12345678');
  }
  const ids=[source.venueId,owner.organisationId,owner.accountId];
  await db.pool.query(`INSERT INTO venue_mail_signing(venue_id,organisation_id,domain,selector,public_key,ses_region,zone_id,dns_suffix,tag)
    VALUES($1,$2,'example.test',gen_random_uuid(),'test','test','zone','test',gen_random_uuid())`,ids.slice(0,2));
  await db.pool.query(`INSERT INTO translation_consents(id,venue_id,organisation_id,account_id,consent_version,providers,withdrawn_at)
    SELECT gen_random_uuid(),$1,$2,$3,'v1',ARRAY['openai','anthropic','google'],ended
    FROM (VALUES (NULL::timestamptz),(clock_timestamp()+interval '1 second')) t(ended)`,ids);
  await db.pool.query(`INSERT INTO support_grants(id,venue_id,organisation_id,platform_account_id,approved_by_account_id,actions,reason,expires_at,revoked_at,revoked_by_account_id)
    SELECT gen_random_uuid(),venue,$2,$3,$3,ARRAY['read'],'test',now()+interval '1 day',ended,CASE WHEN ended IS NOT NULL THEN $3::uuid END
    FROM (VALUES ($1::uuid,NULL::timestamptz),($1,now()),(NULL,NULL)) t(venue,ended)`,ids);
  await answers(await sourceStart(box,source,box.target,'B12345678',randomUUID()),400,'binding_conflict');
  assert.equal((await sourceStart(box,source)).status,200);
  await answers(await sourceStart(box,source,box.target,'B99999999'),400,'binding_conflict');
  const complete = await box.call('complete');
  assert.equal(complete.status,200,await complete.clone().text());
  const result = await complete.json();
  const id = result.registration.legalBusinessId;
  assert.notEqual(id,owner.legalBusinessId);
  const group=result.registration.organisationId;
  assert.notEqual(group,owner.organisationId);
  assert.notEqual(group,elsewhere);
  if(match){assert.equal(id,match);assert.equal(group,destination);}
  assert.equal(result.organisationId,group);
  assert.equal(result.organisationName,existing?'Second group':'Live SL');
  assert.equal(result.legalBusinessName,existing?'Second SL':'Live SL');
  assert.equal((await db.pool.query('SELECT organisation_id FROM venue_mail_signing WHERE venue_id=$1',[source.venueId])).rows[0].organisation_id,group);
  for(const [table,end] of [['support_grants','revoked_at'],['translation_consents','withdrawn_at']])
    assert.deepEqual((await db.pool.query(`SELECT organisation_id,${end} IS NOT NULL AS ended FROM ${table} WHERE venue_id=$1 ORDER BY ended`,
      [source.venueId])).rows,[{organisation_id:group,ended:false},{organisation_id:group,ended:true}]);
  assert.equal((await db.pool.query('SELECT organisation_id FROM support_grants WHERE venue_id IS NULL')).rows[0].organisation_id,owner.organisationId);
  assert.equal(result.legalBusinessId,id);
  for (const table of ['billing_allowance_reservations','remote_traffic_samples','remote_traffic_coverage'])
    assert.deepEqual((await db.pool.query(`SELECT organisation_id,legal_business_id FROM ${table} WHERE venue_id=$1`,
    [source.venueId])).rows,[{organisation_id:owner.organisationId,legal_business_id:owner.legalBusinessId}]);
  assert.deepEqual(await (await box.call('complete')).json(),result);
  assert.deepEqual(await (await box.call('status')).json(),result);
  assert.deepEqual((await db.pool.query(`SELECT v.id,b.tax_number,b.name FROM venues v JOIN legal_businesses b ON b.id=v.legal_business_id
    WHERE v.organisation_id IN ($1,$2) ORDER BY v.environment`,[owner.organisationId,group])).rows,[
    {id:source.venueId,tax_number:existing?'b-12345678':'B12345678',name:existing?'Second SL':'Live SL'},
    {id:sibling.venueId,tax_number:'B11111111',name:'Café Sol SL'}]);
});

for (const table of ['billing_venues','billing_service_authority']) test('source-signed business change stops before switching with '+table, async () => {
  const source=await preparationInstallation(), box=goLive(source);
  const scope=[owner.organisationId,owner.legalBusinessId,source.venueId];
  await db.pool.query("UPDATE legal_businesses SET tax_number='B11111111' WHERE id=$1",[owner.legalBusinessId]);
  if(table==='billing_venues'){
    await db.pool.query('INSERT INTO billing_businesses(organisation_id,legal_business_id) VALUES($1,$2)',scope.slice(0,2));
    await db.pool.query('INSERT INTO billing_venues(organisation_id,legal_business_id,venue_id) VALUES($1,$2,$3)',scope);
  }else await db.pool.query('INSERT INTO billing_service_authority(organisation_id,legal_business_id,venue_id,revision) VALUES($1,$2,$3,1)',scope);
  await answers(await sourceStart(box,source),400,'billing_business_change');
  assert.equal(await saved(box.requestId),undefined);
  assert.equal((await db.pool.query(`SELECT 1 FROM installations i JOIN venues v ON v.id=i.venue_id
    WHERE i.id=$1 AND i.revoked_at IS NULL AND i.superseded_by IS NULL AND v.venue_kind='preparation'
      AND v.legal_business_id=$2`,[source.sourceInstallationId,owner.legalBusinessId])).rowCount,1);
  assert.equal((await sourceStart(box,source,box.target,'B11111111')).status,200);
});

for (const billed of [true,false]) test('source-signed business rejects malformed tax numbers and keeps the practice match, billed='+billed, async () => {
  const source=await preparationInstallation(), box=goLive(source);
  await otherBusiness('00000000-0000-0000-0000-000000000001','B12345678');
  await db.pool.query("UPDATE legal_businesses SET tax_number='b-12345678' WHERE id=$1",[owner.legalBusinessId]);
  if (billed) await db.pool.query('INSERT INTO billing_service_authority(organisation_id,legal_business_id,venue_id,revision) VALUES($1,$2,$3,1)',
    [owner.organisationId,owner.legalBusinessId,source.venueId]);
  await answers(await sourceStart(box,source,box.target,'B123\u000045678'),401,'invalid_proof');
  await answers(await sourceStart(box,source,box.target,'B123\ud80045678'),401,'invalid_proof');
  assert.equal((await sourceStart(box,source)).status,200);
  const completed=await box.call('complete');
  assert.equal(completed.status,200);
  assert.equal((await completed.json()).registration.legalBusinessId,owner.legalBusinessId);
});

test('source-signed business switch refuses a changed practice binding', async () => {
  const source = await preparationInstallation(), box = goLive(source);
  assert.equal((await sourceStart(box,source)).status,200);
  const other=await otherBusiness();
  await db.pool.query('UPDATE venues SET organisation_id=$2,legal_business_id=$3 WHERE id=$1',[source.venueId,other.organisationId,other.legalBusinessId]);
  await answers(await box.call('status'),400,'pairing_unavailable');
  await answers(await box.call('complete'),400,'binding_conflict');
});

test('source-signed go-live keeps the business without a browser and recovers a lost reply', async () => {
  const source = await preparationInstallation(), box = goLive(source);
  await db.pool.query("UPDATE legal_businesses SET tax_number='B12345678' WHERE id=$1",[owner.legalBusinessId]);
  const started = await sourceStart(box, source);
  assert.equal(started.status, 200, await started.clone().text());
  const pending = await started.json();
  assert.equal(pending.state, 'awaiting_local');
  assert.equal(pending.organisationId, owner.organisationId);
  assert.equal(pending.legalBusinessId, owner.legalBusinessId);
  assert.deepEqual(await (await sourceStart(box, source)).json(), pending);
  await answers(await box.call('start'), 400, 'binding_conflict');
  assert.equal((await box.account('approve')).status, 400);
  assert.equal((await box.account('inspect')).status, 400);
  assert.equal((await box.call('status', {nodeId: randomUUID()})).status, 400);
  const complete = await box.call('complete');
  assert.equal(complete.status, 200, await complete.clone().text());
  const result = await complete.json();
  assert.equal(result.registration.venueId, source.venueId);
  assert.deepEqual(await (await box.call('status')).json(), result);
  assert.deepEqual(await (await box.call('complete')).json(), result);
  assert.deepEqual((await db.pool.query(`SELECT actor_kind,actor_id FROM security_audit_events
    WHERE event_type='pairing.local_approved' AND subject_id=$1`, [box.requestId])).rows,
    [{actor_kind:'installation', actor_id:source.sourceInstallationId}]);
});

test('source-signed go-live refuses the practice signing key before stopping', async () => {
  const source = await preparationInstallation();
  const box = goLive(source, db.pool, undefined, undefined,
    {privateKey:source.sourceKey, publicKey:createPublicKey(source.sourceKey)});
  await answers(await sourceStart(box, source), 400, 'binding_conflict');
});

test('source-signed go-live checks both signatures and the active practice installation', async () => {
  const source = await preparationInstallation(), box = goLive(source);
  const details = [owner.organisationId, owner.legalBusinessId, 'ES', 'B12345678', 'Live SL'];
  const proof = box.proof('start', {}, details);
  const sourceSignature = sign(null, Buffer.from(proof.payload, 'base64url'), source.sourceKey).toString('base64url');
  const changed = box.proof('start', {tunnelPublicKey: randomBytes(32).toString('base64')}, details);
  assert.equal((await request('/api/pairing/start', {...changed, sourceSignature}, {}, box.target)).status, 401);
  assert.equal((await sourceStart(box, source, app)).status, 401);
  assert.equal((await sourceStart(box, source)).status, 200);
  await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1', [source.sourceInstallationId]);
  assert.equal((await sourceStart(goLive(source), source)).status, 400);
  assert.equal((await box.call('status')).status, 400);
  assert.equal((await box.call('complete')).status, 400);
});

test('source-signed go-live renews only the latest attempt and refuses its predecessor', async () => {
  const source = await preparationInstallation(), a = goLive(source), b = goLive(source, db.secondPool);
  for (const box of [a,b]) assert.equal((await sourceStart(box, source)).status, 200);
  await answers(await sourceStart(a, source), 400, 'pairing_unavailable');
  await answers(await a.call('complete'), 400, 'pairing_unavailable');
  await db.pool.query("UPDATE pairing_requests SET expires_at=now()-interval '1 minute' WHERE id IN ($1,$2)", [a.requestId,b.requestId]);
  assert.equal((await a.call('status')).status, 400);
  assert.equal((await b.call('status', {nodeId: randomUUID()})).status, 400);
  assert.equal((await b.call('complete')).status, 400);
  const renewed = await (await b.call('status')).json();
  assert.equal(renewed.state, 'awaiting_local');
  assert.ok(Date.parse(renewed.expiresAt) > Date.now());
  const replies = await Promise.all([a.call('complete'), b.call('complete')]);
  assert.deepEqual(replies.map(r=>r.status), [400,200]);
  assert.equal((await a.call('status')).status, 400);
  await db.pool.query('DELETE FROM pairing_requests WHERE id=$1', [a.requestId]);
  assert.equal((await a.call('status')).status, 400);
});

for (const key of ['current','retired','held elsewhere']) test('source-signed switch checks a tunnel key '+key, async () => {
  const source = await preparationInstallation(), remote = new RemoteAccessStore(db.pool);
  const cells = {cellId: randomUUID()};
  await remote.createCell({id: cells.cellId, environment: 'test', suffix: 'prep.example.test', subnet: 31,
    country: 'ES', provider: 'aws', publicKey: randomBytes(32).toString('base64'), endpoint: 'gateway.prep.example.test:51820'});
  const box = goLive(source, db.pool, undefined, cells);
  const holder = key==='held elsewhere' ? await preparationInstallation() : source;
  await remote.provision(holder.sourceInstallationId, cells.cellId, box.tunnelPublicKey);
  if (key!=='held elsewhere') {
    if(key==='current'){
      const targetCellId=randomUUID(), operationId=randomUUID();
      await remote.createCell({id:targetCellId,environment:'test',suffix:'other.example.test',subnet:32,
        country:'ES',provider:'aws',publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.other.example.test:51820'});
      await remote.stageMove({operationId,installationId:source.sourceInstallationId,targetCellId,
        targetPeerPublicKey:box.tunnelPublicKey,expectedRevision:1});
      await remote.cancelMove(operationId,1);
    }
    await db.pool.query('DELETE FROM remote_hostnames WHERE venue_id=$1',[source.venueId]);
    await db.pool.query('DELETE FROM remote_placements WHERE venue_id=$1',[source.venueId]);
    if(key==='current')await answers(await sourceStart(goLive(source,db.pool,undefined,cells),source),409,'placement_conflict');
    assert.equal((await sourceStart(box,source)).status,200);
    if(key==='current'){
      assert.equal((await box.call('complete')).status,200);
      return;
    }
    const replacement=machine();
    const installation=await transaction(db.pool,c=>insertVenueInstallation(c,source.venueId,replacement.c.publicKey,source.sourceInstallationId));
    const current={...source,sourceInstallationId:installation.id,sourceKey:replacement.privateKey};
    const next=goLive(current,db.pool,undefined,cells,undefined,box.tunnelPublicKey);
    await answers(await sourceStart(next,current),409,'placement_conflict');
    return;
  }
  await answers(await sourceStart(box, source), 409, 'placement_conflict');
});

test('source-signed switch keeps the printed name on a full gateway and refuses a different tunnel key', async () => {
  const source = await preparationInstallation(), remote = new RemoteAccessStore(db.pool);
  const cells = {cellId: randomUUID()};
  await remote.createCell({id: cells.cellId, environment: 'test', suffix: 'prep.example.test', subnet: 31,
    country: 'ES', provider: 'aws', publicKey: randomBytes(32).toString('base64'), endpoint: 'gateway.prep.example.test:51820'});
  const box = goLive(source, db.pool, undefined, cells);
  const printed = await remote.provision(source.sourceInstallationId, cells.cellId, box.tunnelPublicKey);
  await fillCell(db,cells.cellId,63);
  const other = goLive(source, db.pool, undefined, cells);
  assert.equal((await sourceStart(other, source)).status, 409);
  assert.equal((await sourceStart(box, source)).status, 200);
  const route = async () => (await remote.manifest(cells.cellId)).routes.find(r=>r.venueId===source.venueId);
  assert.equal((await route())?.publicHostnames[0], printed.publicHostname);
  assert.equal((await box.call('complete')).status, 200);
  assert.equal((await route())?.publicHostnames[0], printed.publicHostname);
  assert.equal((await route())?.address, printed.address);
});

test('source-signed switch requires backup settings before stopping and rolls back if settings disappear', async () => {
  const source = await preparationInstallation();
  const captures = {vault: new BackupKeyVault(randomBytes(32)), customerSnapshotsOnly: true,
    objects() { throw Error('switch does not access the archive'); },
    async grant() { throw Error('switch does not issue storage grants'); }};
  await new BackupCatalogue(db.pool, captures.vault, captures.objects, 'existing', undefined, true)
    .provision(source.sourceInstallationId, {endpoint: 'https://store.test', bucket: 'preparation', region: 'local'});
  const box = goLive(source, db.pool, captures), missing = goLive(source).target;
  await answers(await sourceStart(box, source, missing), 400, 'backup_settings_missing');
  assert.equal((await sourceStart(box, source)).status, 200);
  await answers(await box.call('complete', {}, missing), 400, 'backup_settings_missing');
  assert.deepEqual((await db.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND revoked_at IS NULL', [source.venueId])).rows,
    [{id: source.sourceInstallationId}]);
  assert.equal((await box.call('complete')).status, 200);
  assert.equal((await box.call('status', {}, missing)).status, 200);
});

test('source-signed go-live requires an active owner at start and again at completion', async () => {
  const source = await preparationInstallation(), box = goLive(source);
  assert.equal((await sourceStart(box, source)).status, 200);
  await db.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1', [owner.accountId]);
  const start = await sourceStart(goLive(source), source);
  const complete = await box.call('complete');
  await answer(start, 403, 'permission_denied');
  await answer(complete, 403, 'permission_denied');
});

test('simultaneous signed starts leave exactly one usable request', async t => {
  const source=await preparationInstallation(), boxes=[goLive(source),goLive(source,db.secondPool)];
  const blocker=await db.pool.connect();
  let requests:Promise<Response[]>|undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[owner.organisationId]);
    requests=Promise.all(boxes.map(box=>sourceStart(box,source)));
    await t.waitFor(async () => {
      const waiting=await blocker.query(`SELECT DISTINCT pid FROM pg_locks WHERE NOT granted AND
        (pg_backend_pid()=ANY(pg_blocking_pids(pid)) OR EXISTS (SELECT 1 FROM unnest(pg_blocking_pids(pid)) parent
          WHERE pg_backend_pid()=ANY(pg_blocking_pids(parent))))`);
      assert.equal(waiting.rowCount,2);
    },{timeout:3000});
  }finally{
    await blocker.query('ROLLBACK');
    blocker.release();
    await requests;
  }
  const starts=await requests;
  assert.deepEqual(starts.map(r=>r.status),[200,200]);
  const replies=await Promise.all(boxes.map(box=>box.call('status')));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,400]);
  assert.equal((await boxes[replies.findIndex(r=>r.ok)]!.call('complete')).status,200);
});

async function pendingTransfer(group=owner.organisationId) {
  const email='recipient@example.test', signup=new SignupStore(db.pool,db.outbox);
  await signup.request(email);
  const recipient=await signup.complete((await signupVerification(db,email)).token,
    {password,organisationName:'Second',legalBusinessName:'Second SL',countryCode:'ES'});
  const session=await transaction(db.pool,c=>login(c,{email,password}));
  await prepareConnectionProof(db.pool,recipient.accountId,session.token);
  const store=new OwnerTransferStore(db.secondPool,db.outbox);
  const offer=await store.create(/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!,csrf,group,email,'es');
  return {store,offer,session};
}

test('a transaction started before the invitation cannot add a second business to the offer',async()=>{
  await assert.rejects(transaction(db.pool,async client=>{
    await pendingTransfer();
    await client.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'New SL','ES')",[randomUUID(),owner.organisationId]);
  }),{code:'23505',constraint:'legal_businesses_organisation_id_key'});
});

test('Go live refuses a pending transfer of the destination at start and completion',async()=>{
  const source=await preparationInstallation(),box=goLive(source);
  const group=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Destination')",[group]);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues,owner_since) VALUES($1,$2,true,true,now())',[owner.accountId,group]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code,tax_number) VALUES($1,$2,'Live SL','ES','B12345678')",[randomUUID(),group]);
  assert.equal((await sourceStart(box,source)).status,200);
  const since=async()=>(await db.pool.query('SELECT owner_since::text FROM organisation_memberships WHERE organisation_id=$1 AND is_owner',[group])).rows[0].owner_since;
  const original=await since();
  const {store,offer}=await pendingTransfer(group);
  await answers(await box.call('complete'),409,'transfer_pending');
  await answers(await sourceStart(goLive(source),source),409,'transfer_pending');
  await store.decide(/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!,csrf,offer.id,'cancel');
  assert.equal((await box.call('complete')).status,200);
  assert.equal(await since(),original);
});

test('Sent reports keeps the same owner’s earlier reports when Go live creates a group',async()=>{
  const source=await preparationInstallation(),box=goLive(source),report=randomUUID();
  await db.pool.query(`INSERT INTO installation_error_reports
    (installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,received_at,logs,details,description,staff_receipt_owner_id,staff_report_body)
    VALUES($1,$2,'test',repeat('a',64),'staff',1,2,3,now(),now(),'[]','{}','Report',$3,'{"version":"1.2.3"}')`,
    [source.sourceInstallationId,report,owner.accountId]);
  const check=async()=>{
    const reply=await request('/api/account/sent-reports/list',{venueId:source.venueId},{origin,cookie,'x-csrf-token':csrf});
    assert.equal(reply.status,200,await reply.clone().text());
    assert.deepEqual((await reply.json()).reports.map((r:{reportId:string})=>r.reportId),[report]);
  };
  await check();
  assert.equal((await sourceStart(box,source)).status,200);
  assert.equal((await box.call('complete')).status,200);
  await check();
});

test('a new Go live business stays with the sender when an earlier offer is accepted',async()=>{
  const source=await preparationInstallation(),box=goLive(source);
  const {store,offer,session}=await pendingTransfer();
  assert.equal((await sourceStart(box,source)).status,200);
  const complete=await box.call('complete');
  assert.equal(complete.status,200);
  const group=(await complete.json()).registration.organisationId;
  assert.equal((await store.decide(session.token,session.csrfToken,offer.id,'accept')).state,'accepted');
  assert.equal((await db.pool.query('SELECT account_id FROM organisation_memberships WHERE organisation_id=$1 AND is_owner',[group])).rows[0].account_id,owner.accountId);
});

for (const via of ['Account','setup']) test('a business added through '+via+' stays with the sender after accepting an older transfer',async()=>{
  await preparationInstallation();
  const {store,offer,session}=await pendingTransfer();
  if(via==='Account'){
    const reply=await request('/api/account/businesses',{legalName:'New SL',countryCode:'ES',taxNumber:'B12345678'},{origin,cookie,'x-csrf-token':csrf});
    assert.equal(reply.status,200);
  }else{
    for(const [offset,name] of ['First venue','Second venue'].entries()){
      const box=setupBox();
      await bindSetupBox(box,box.target,offset);
      const details=['ES',name,demoDetails[2],'B12345678','New SL'];
      assert.equal((await request('/api/pairing/complete',box.signed('complete',details),{},box.target)).status,200);
    }
    const venues=await db.pool.query("SELECT legal_business_id FROM venues JOIN legal_businesses b ON b.id=legal_business_id WHERE b.tax_number='B12345678'");
    assert.equal(venues.rowCount,2);
    assert.equal(venues.rows[0].legal_business_id,venues.rows[1].legal_business_id);
  }
  const headers={origin,cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken};
  const acceptance=await request('/api/account/owner-transfers/accept',{id:offer.id},headers);
  assert.equal(acceptance.status,200);
  assert.equal((await store.list(session.token)).find(row=>row.id===offer.id)?.state,'accepted');
  const owners=await db.pool.query(`SELECT b.organisation_id,m.account_id FROM legal_businesses b
    JOIN organisation_memberships m USING (organisation_id) WHERE m.is_owner AND (b.organisation_id=$1 OR b.tax_number=$2)
    ORDER BY b.organisation_id=$1 DESC`,[owner.organisationId,'B12345678']);
  assert.deepEqual(owners.rows.map(row=>row.account_id),[session.accountId,owner.accountId]);
  assert.notEqual(owners.rows[0].organisation_id,owners.rows[1].organisation_id);
});

test('source-signed completion lets an ownership transfer clear the saved reply address', async t => {
  const source = await preparationInstallation(), box = goLive(source);
  await db.pool.query("UPDATE venues SET waitron_mail_reply_to='bar@example.test' WHERE id=$1", [source.venueId]);
  assert.equal((await sourceStart(box, source)).status, 200);
  const {store,offer,session}=await pendingTransfer();
  const transfer = await db.secondPool.connect(), policy=await db.pool.connect();
  let completion: Promise<Response> | undefined;
  try {
    await policy.query('BEGIN');
    await policy.query('SELECT id FROM backup_verification_policy WHERE id=1 FOR UPDATE');
    await transfer.query('BEGIN');
    await transfer.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE', [owner.organisationId]);
    const decision=store.decide(session.token,session.csrfToken,offer.id,'accept');
    await t.waitFor(async () => {
      assert.ok((await transfer.query('SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))')).rowCount);
    }, {timeout:3000});
    completion = Promise.resolve(box.call('complete'));
    await t.waitFor(async () => {
      assert.ok((await transfer.query(`SELECT 1 FROM pg_locks WHERE NOT granted
        AND EXISTS (SELECT 1 FROM unnest(pg_blocking_pids(pid)) blocker
          WHERE pg_backend_pid()=ANY(pg_blocking_pids(blocker)))`)).rowCount);
    }, {timeout: 3000});
    await transfer.query('COMMIT');
    assert.equal((await decision).state,'accepted');
    await t.waitFor(async () => {
      assert.ok((await policy.query('SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))')).rowCount);
    },{timeout:3000});
    await transfer.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE NOWAIT',[owner.accountId]);
    await policy.query('COMMIT');
    assert.equal((await db.pool.query('SELECT waitron_mail_reply_to FROM venues WHERE id=$1',[source.venueId])).rows[0].waitron_mail_reply_to,null);
    assert.equal((await completion).status, 200);
  } finally {
    await policy.query('ROLLBACK');
    policy.release();
    await transfer.query('ROLLBACK');
    transfer.release();
    await completion?.catch(() => undefined);
  }
});

const finishSetup = (box: ReturnType<typeof setupBox>) => request('/api/pairing/complete',
  box.signed('complete',['ES','Sol',demoDetails[2],'b-1234567 4','Sol SL']),{},box.target);

for (const [reversed,named] of [[false,true],[true,true],[true,false]]) test('two setups share one business, reversed completion: '+reversed+', named: '+named,async()=>{
  if (!named) await db.pool.query('DELETE FROM organisation_memberships WHERE account_id=$1',[owner.accountId]);
  const first=setupBox(5), second=setupBox(5);
  const {bound}=await bindSetupBox(first,first.target);
  await bindSetupBox(second,second.target,1);
  const [a,b]=reversed?[second,first]:[first,second];
  const initial=await (await finishSetup(a)).json();
  const reply=await finishSetup(b);
  assert.equal(reply.status,200,await reply.clone().text());
  const last=await reply.json();
  assert.equal(last.registration.legalBusinessId,initial.registration.legalBusinessId);
  assert.notEqual(last.registration.venueId,initial.registration.venueId);
  const {organisationId,legalBusinessId}=last.registration;
  const account=await (await request('/api/account/businesses',undefined,{origin,cookie})).json();
  assert.equal(account.businesses.length,named&&reversed?2:1);
  const approvals=await db.pool.query("SELECT organisation_id FROM security_audit_events WHERE venue_id=$1 AND event_type='pairing.local_approved'",[bound.provisionalRegistration.venueId]);
  assert.deepEqual(new Set(approvals.rows.map(row=>row.organisation_id)),new Set([bound.provisionalRegistration.organisationId,organisationId]));
  assert.deepEqual((reversed?last:initial).registration,{...bound.provisionalRegistration,organisationId,legalBusinessId});
  assert.deepEqual(await (await finishSetup(b)).json(),last);
  assert.deepEqual(await (await request('/api/pairing/status',b.signed('status',[]),{},b.target)).json(),last);
  assert.equal((await db.pool.query('SELECT id FROM venues WHERE organisation_id=$1 AND legal_business_id=$2',[organisationId,legalBusinessId])).rowCount,2);
});

for (const provisional of [true,false]) test('offered business at setup, provisional: '+provisional,async()=>{
  const box=setupBox(provisional?5:4);
  await bindSetupBox(box,box.target);
  const group=await otherBusiness(randomUUID(),'B12345674');
  const {store,offer}=await pendingTransfer(group.organisationId);
  await answer(await finishSetup(box),409,'transfer_pending');
  assert.equal((await db.pool.query('SELECT id FROM venues WHERE organisation_id=$1',[group.organisationId])).rowCount,0);
  await store.decide(/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!,csrf,offer.id,'cancel');
  assert.equal((await finishSetup(box)).status,200);
});

test('a billed provisional venue cannot change business',async()=>{
  const box=setupBox(5),{bound}=await bindSetupBox(box,box.target);
  const {organisationId,legalBusinessId,venueId}=bound.provisionalRegistration;
  await otherBusiness(randomUUID(),'B12345674');
  await db.pool.query('INSERT INTO billing_service_authority(organisation_id,legal_business_id,venue_id,revision) VALUES($1,$2,$3,1)',
    [organisationId,legalBusinessId,venueId]);
  await answer(await finishSetup(box),400,'billing_business_change');
  assert.equal((await db.pool.query('SELECT tax_number FROM legal_businesses WHERE id=$1',[legalBusinessId])).rows[0].tax_number,null);
});

test('setup leaves a blank business on offer without a new venue',async()=>{
  await pendingTransfer();
  const box=setupBox(5),{bound}=await bindSetupBox(box,box.target);
  assert.equal(bound.provisionalRegistration,undefined);
  await answer(await finishSetup(box),409,'transfer_pending');
  assert.equal((await db.pool.query('SELECT id FROM venues WHERE organisation_id=$1',[owner.organisationId])).rowCount,0);
});

test('an offer after binding stops setup of the provisional business',async()=>{
  const box=setupBox(5),{bound}=await bindSetupBox(box,box.target);
  await pendingTransfer(bound.provisionalRegistration.organisationId);
  await answer(await finishSetup(box),409,'transfer_pending');
});
