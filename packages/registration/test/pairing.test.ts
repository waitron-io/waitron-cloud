import {setRecoveryScope} from './fixtures/recovery-scope.ts';
import {prepareConnectionProof} from './fixtures/action-proof.ts';
import {requireConnectionProof} from '../src/connection-proof.ts';
import {resetSchema} from './fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import {Pool} from 'pg';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {migrate,migrationNames} from '../src/migrate.ts';
import {createSession,login} from '@waitron-cloud/identity';
import {database} from '../../account-http/test/fixtures.ts';
import {AccountBusinessStore,AllowanceConfigStore,insertVenueInstallation,RegistrationStore,reserveAllowance,SetupPairingStore,SignupStore,transaction} from '../src/index.ts';
import {PairingStore} from '../src/pairing.ts';
import type {PairingClaims,PairingV4Claims} from '../src/pairing-proof.ts';
let db:Awaited<ReturnType<typeof database>>;let store:PairingStore;let other:PairingStore;
let owner:{accountId:string;organisationId:string;legalBusinessId:string};let session:{token:string;csrfToken:string};
const password='a long enough local test password';
function machine():PairingClaims {return {origin:'https://cloud.example',action:'start',requestId:randomUUID(),publicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',code:'12345678',organisationId:'',legalBusinessId:'',issuedAt:Date.now(),venueName:''};}
const status=(c:PairingClaims):PairingClaims=>({...c,action:'status',code:''});
const completion=(c:PairingClaims):PairingClaims=>({...c,action:'complete',code:'',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId});
const approve=(c:PairingClaims,target=store)=>target.approve(c.requestId,c.code,owner.organisationId,owner.legalBusinessId,session.token,session.csrfToken);
const unavailable=(p:Promise<unknown>)=>assert.rejects(p,/pairing_unavailable/);
before(async()=>{db=await database();store=new PairingStore(db.pool);other=new PairingStore(db.secondPool);});
after(async()=>db?.close());
beforeEach(async()=>{
  await resetSchema(db.pool);
  const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');
  const queued=(await db.pool.query('SELECT * FROM email_outbox')).rows[0];const mail=db.outbox.open(queued);assert.ok('token' in mail);
  owner=await signup.complete(mail.token,{password,organisationName:'Café Sol',legalBusinessName:'Café Sol SL',countryCode:'ES'});
  session=await transaction(db.pool,c=>login(c,{email:'owner@example.test',password}));
  await prepareConnectionProof(db.pool,owner.accountId,session.token);
});
async function boundSetupBox(store: SetupPairingStore, taxNumber: string, venueName: string,
  options: {version?: 5; publicKey?: string; accountId?: string} = {}) {
  const redirectUri = 'https://box.example.test/cloud/pairing/callback';
  const {origin, requestId, publicKey, issuedAt} = machine();
  const base = {origin, requestId, publicKey: options.publicKey ?? publicKey, issuedAt, version: options.version};
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const context = {requestId, state, codeChallenge};
  const settings = {publicKey: base.publicKey, redirectUri};
  await store.start({...base, action: 'start', args: [redirectUri, state, codeChallenge]});
  const fresh = await transaction(db.pool, async client => {
    const credentials = await createSession(client, options.accountId ?? owner.accountId);
    await store.signIn(context, settings)(client, credentials);
    return credentials;
  });
  const {returnUrl} = await store.authorize(context, settings, fresh.token, fresh.csrfToken);
  const redeemed = await store.redeem({...base, action: 'redeem', args: [new URL(returnUrl).searchParams.get('code')!, verifier]}, settings);
  const complete: PairingV4Claims & {action: 'complete'; version?: 5} = {
    ...base, action: 'complete', args: ['ES', venueName, ['Calle Sol 9', '', '28001', 'Madrid', 'Madrid'], taxNumber, 'Café Luna SL'],
  };
  return {base, complete, settings, redeemed};
}

async function freshSetupOwner() {
  const signup = new SignupStore(db.pool, db.outbox), email = 'setup@example.test';
  await signup.request(email);
  const mail = db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);
  assert.ok('token' in mail);
  await signup.completeAccount(mail.token, {password});
  return transaction(db.pool, client => login(client, {email, password}));
}

test('early setup registers a fresh account at redeem and files the same venue on save', async () => {
  const {accountId} = await freshSetupOwner();
  const store = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(store, 'B-1234 5678', 'Café Sol', {version: 5, accountId});
  const early = box.redeemed.provisionalRegistration;
  assert.ok(early);
  assert.notEqual(early.organisationId, owner.organisationId);
  assert.notEqual(early.legalBusinessId, owner.legalBusinessId);
  assert.deepEqual((await db.pool.query('SELECT display_name,setup_address FROM venues WHERE id=$1', [early.venueId])).rows,
    [{display_name: null, setup_address: null}]);
  assert.deepEqual((await db.pool.query('SELECT legal_business_id FROM billing_businesses')).rows,
    [{legal_business_id: early.legalBusinessId}]);
  assert.equal((await db.pool.query('SELECT 1 FROM billing_trials')).rowCount, 0);
  const status = {...box.base, action: 'status', args: []} as const;
  assert.deepEqual(await store.status(status), box.redeemed);
  await unavailable(store.status({...status, version: undefined}));
  const differentKey = machine().publicKey;
  await unavailable(store.complete({...box.complete, publicKey: differentKey},
    {...box.settings, publicKey: differentKey}, 'ES'));
  const limit = {address_lookup:'10',transactional_email:'5',sms:'0',content_translation:'0',rota_solver:'0'};
  await new AllowanceConfigStore(db.pool).publish({revision:1,effectiveFrom:'2020-01-01',
    limits:{registered:limit,connected:limit,hosted:limit},unpaidTrial:{content_translation:'0',rota_solver:'0'}});
  const operationId = randomUUID();
  await transaction(db.pool, client => reserveAllowance(client, {...early, accountId,
    service: 'address_lookup', operationId, binding: 'setup-address', units: 1n}));
  const result = await store.complete(box.complete, box.settings, 'ES');
  assert.deepEqual(result.registration, early);
  assert.deepEqual(await store.complete(box.complete, box.settings, 'ES'), result);
  assert.deepEqual((await db.pool.query(`SELECT v.display_name,v.setup_address,b.name,b.tax_number
    FROM venues v JOIN legal_businesses b ON b.id=v.legal_business_id WHERE v.id=$1`, [early.venueId])).rows,
    [{display_name: 'Café Sol', setup_address: ['Calle Sol 9', '', '28001', 'Madrid', 'Madrid'],
      name: 'Café Luna SL', tax_number: 'B-1234 5678'}]);
  assert.equal((await db.pool.query('SELECT name FROM organisations WHERE id=$1', [early.organisationId])).rows[0].name, 'Café Luna SL');
  assert.equal((await db.pool.query('SELECT 1 FROM installations')).rowCount, 1);
  assert.deepEqual((await db.pool.query('SELECT legal_business_id,venue_id FROM billing_allowance_reservations WHERE operation_id=$1',
    [operationId])).rows, [{legal_business_id: early.legalBusinessId, venue_id: early.venueId}]);
});

test('an abandoned setup does not keep a named business out of Connect', async () => {
  const owner = await freshSetupOwner();
  const setup = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(setup, 'B12345678', 'Café Sol', {version: 5, accountId: owner.accountId});
  const provisional = box.redeemed.provisionalRegistration;
  assert.ok(provisional);

  const account = await new AccountBusinessStore(db.pool, 'ES').register(owner.token, owner.csrfToken,
    {legalName: 'Registered SL', countryCode: 'ES', taxNumber: 'B12345678'});
  const registered = account.businesses.find(business => business.taxNumber === 'B12345678');
  assert.ok(registered);
  assert.notEqual(registered.organisationId, provisional.organisationId);
  assert.deepEqual({groups: account.organisations.map(group => group.name), choices: await store.businesses(owner.token)}, {
    groups: ['Registered SL', null],
    choices: [{organisationId: registered.organisationId, organisationName: 'Registered SL',
      legalBusinessId: registered.id, legalBusinessName: 'Registered SL', countryCode: 'ES'}],
  });
});

test('saving from a different box creates a separate group after abandoned setup', async () => {
  const owner = await freshSetupOwner();
  const setup = new SetupPairingStore(db.pool);
  const first = await boundSetupBox(setup, 'B12345678', 'Café Sol', {version: 5, accountId: owner.accountId});
  assert.ok(first.redeemed.provisionalRegistration);
  const second = await boundSetupBox(setup, 'B12345678', 'Café Sol', {version: 5, accountId: owner.accountId});
  assert.equal(second.redeemed.provisionalRegistration, undefined);

  const {registration} = await setup.complete(second.complete, second.settings, 'ES');
  assert.notEqual(registration.organisationId, first.redeemed.provisionalRegistration.organisationId);
  assert.deepEqual(await store.businesses(owner.token), [{
    organisationId: registration.organisationId, organisationName: 'Café Luna SL',
    legalBusinessId: registration.legalBusinessId, legalBusinessName: 'Café Luna SL', countryCode: 'ES',
  }]);
});

test('early setup resumes only with the same account and installation key after expiry', async () => {
  const store = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(store, 'B12345678', 'Café Sol', {version: 5});
  const early = box.redeemed.provisionalRegistration;
  assert.ok(early);
  await db.pool.query('UPDATE setup_pairing_attempts SET expires_at=clock_timestamp() WHERE id=$1', [box.base.requestId]);
  await unavailable(store.complete(box.complete, box.settings, 'ES'));
  await unavailable(store.status({...box.base, action: 'status', args: []}));
  await db.pool.query('DELETE FROM setup_pairing_attempts WHERE id=$1', [box.base.requestId]);
  const second = await boundSetupBox(store, 'B12345678', 'Café Sol', {version: 5, publicKey: box.base.publicKey});
  assert.deepEqual(second.redeemed.provisionalRegistration, early);
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request('other@example.test');
  const mail = db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);
  assert.ok('token' in mail);
  const foreign = await signup.complete(mail.token,
    {password,organisationName:'Café Mar',legalBusinessName:'Café Mar SL',countryCode:'ES'});
  await db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp() WHERE account_id=$1', [owner.accountId]);
  await unavailable(store.complete(second.complete, second.settings, 'ES'));
  await db.pool.query('UPDATE organisation_memberships SET account_id=$2 WHERE organisation_id=$1',
    [owner.organisationId, foreign.accountId]);
  await assert.rejects(boundSetupBox(store, 'B12345678', 'Café Sol',
    {version: 5, publicKey: box.base.publicKey, accountId: foreign.accountId}), /registration_conflict/);
  assert.equal((await db.pool.query('SELECT 1 FROM installations')).rowCount, 1);
});

test('early setup accepts a second live request with the same account and installation key', async () => {
  const store = new SetupPairingStore(db.pool);
  const older = await boundSetupBox(store, 'B12345678', 'Café Sol', {version: 5});
  const newer = await boundSetupBox(store, 'B12345678', 'Café Sol', {version: 5, publicKey: older.base.publicKey});
  assert.ok(older.redeemed.provisionalRegistration);
  assert.deepEqual(newer.redeemed.provisionalRegistration, older.redeemed.provisionalRegistration);
  assert.equal((await store.status({...older.base, action: 'status', args: []})).state, 'account_bound');
  assert.deepEqual((await store.complete(newer.complete, newer.settings, 'ES')).registration, older.redeemed.provisionalRegistration);
  await unavailable(store.status({...older.base, action: 'status', args: []}));
  await unavailable(store.complete(older.complete, older.settings, 'ES'));
  for (const table of ['venues', 'installations']) assert.equal((await db.pool.query(`SELECT 1 FROM ${table}`)).rowCount, 1);
});

test('setup pairing uses the empty business created at signup and fills its tax number', async () => {
  const store = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(store, 'B-1234 5678', 'Café Sol');
  assert.equal(Object.hasOwn(box.redeemed, 'provisionalRegistration'), false);
  assert.equal((await db.pool.query('SELECT 1 FROM installations')).rowCount, 0);
  const result = await store.complete(box.complete, box.settings, 'ES');
  assert.equal(result.registration.legalBusinessId, owner.legalBusinessId);
  assert.deepEqual((await db.pool.query('SELECT id, tax_number FROM legal_businesses')).rows,
    [{id: owner.legalBusinessId, tax_number: 'B-1234 5678'}]);
});

for (const existing of ['venue', 'different tax number']) {
  test(`setup pairing creates another business when the sole prior business has a ${existing}`, async () => {
    const oldTax = existing === 'venue' ? null : 'B98765432';
    if (oldTax) await db.pool.query('UPDATE legal_businesses SET tax_number=$2 WHERE id=$1', [owner.legalBusinessId, oldTax]);
    else await db.pool.query(`INSERT INTO venues (id, organisation_id, legal_business_id, environment)
      VALUES ($1,$2,$3,'test')`, [randomUUID(), owner.organisationId, owner.legalBusinessId]);
    const store = new SetupPairingStore(db.pool);
    const box = await boundSetupBox(store, 'B12345678', 'Café Sol');
    const result = await store.complete(box.complete, box.settings, 'ES');
    assert.notEqual(result.registration.legalBusinessId, owner.legalBusinessId);
    const rows = (await db.pool.query('SELECT id, tax_number FROM legal_businesses')).rows;
    assert.equal(rows.length, 2);
    assert.equal(rows.find(row => row.id === owner.legalBusinessId)?.tax_number, oldTax);
  });
}

test('early setup retains both names on a business from older signup', async () => {
  const setup = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(setup, 'B12345678', 'Café Sol', {version: 5});
  const {registration} = await setup.complete(box.complete, box.settings, 'ES');
  assert.deepEqual(await store.businesses(session.token), [{
    organisationId: registration.organisationId, organisationName: 'Café Sol',
    legalBusinessId: registration.legalBusinessId, legalBusinessName: 'Café Sol SL', countryCode: 'ES',
  }]);
});

test('early setup files on save when the account already has a venue', async () => {
  await db.pool.query(`INSERT INTO venues (id, organisation_id, legal_business_id, environment)
    VALUES ($1,$2,$3,'test')`, [randomUUID(), owner.organisationId, owner.legalBusinessId]);
  const store = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(store, 'B12345678', 'Café Sol', {version: 5});
  assert.equal(Object.hasOwn(box.redeemed, 'provisionalRegistration'), false);
  assert.equal((await db.pool.query('SELECT 1 FROM installations')).rowCount, 0);
  const result = await store.complete(box.complete, box.settings, 'ES');
  assert.notEqual(result.registration.legalBusinessId, owner.legalBusinessId);
});

test('setup pairing files two new venues under one business and preserves its billing details', async () => {
  const a = new SetupPairingStore(db.pool), b = new SetupPairingStore(db.secondPool);
  const originalAddress = 'Calle Olivo 11';
  await db.pool.query('UPDATE legal_businesses SET tax_number=$2, billing_address=$3 WHERE id=$1',
    [owner.legalBusinessId, 'B-1234 5678', originalAddress]);


  const first = await boundSetupBox(a, 'B-1234 5678', 'Café Sol');
  const second = await boundSetupBox(a, 'B12345678', 'Café Luna');
  const [one, duplicate, two] = await Promise.all([
    a.complete(first.complete, first.settings, 'ES'),
    b.complete(first.complete, first.settings, 'ES'),
    b.complete(second.complete, second.settings, 'ES'),
  ]);
  assert.deepEqual(one, duplicate);
  assert.notEqual(one.registration.venueId, two.registration.venueId);
  assert.equal(one.registration.legalBusinessId, owner.legalBusinessId);
  assert.equal(two.registration.legalBusinessId, owner.legalBusinessId);
  assert.deepEqual((await db.pool.query('SELECT tax_number, billing_address FROM legal_businesses')).rows,
    [{tax_number: 'B-1234 5678', billing_address: originalAddress}]);
  const events = (await db.pool.query(`SELECT event_type, count(*)::integer AS count FROM security_audit_events
    WHERE organisation_id=$1 GROUP BY event_type ORDER BY event_type`, [owner.organisationId])).rows;
  assert.deepEqual(events, [{event_type: 'pairing.cloud_approved', count: 2}, {event_type: 'pairing.local_approved', count: 2}]);
  await db.pool.query("UPDATE setup_pairing_attempts SET expires_at=clock_timestamp() WHERE id=$1", [first.base.requestId]);
  await db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp() WHERE account_id=$1', [owner.accountId]);
  const status = {...first.base, action: 'status', args: []} as const;
  const recovered = await b.status(status);
  assert.equal(recovered.state, 'complete');
  assert.deepEqual(recovered.registration, one.registration);
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [one.registration.installationId]);
  await unavailable(b.status(status));
});

test('setup pairing refuses a venue registrar without business ownership', async () => {
  const store = new SetupPairingStore(db.pool);
  const box = await boundSetupBox(store, 'B12345678', 'Café Girasol');
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1 AND organisation_id=$2',
    [owner.accountId, owner.organisationId]);
  await assert.rejects(() => store.complete(box.complete, box.settings, 'ES'), /permission_denied/);
});

test('an empty request creates one Cloud venue and keeps its empty binding across concurrent retries',async()=>{
  const a={...machine(),venueId:''};
  const started=await store.start(a);assert.equal(started.venueId,'');await approve(a);
  const [one,two]=await Promise.all([store.complete(completion(a)),other.complete(completion(a))]);
  assert.deepEqual(one,two);assert.equal(one.venueId,'');assert.ok(one.registration?.venueId);
  assert.equal((await db.pool.query('SELECT count(*) FROM venues')).rows[0].count,'1');
  assert.deepEqual(await other.start(a),one);
  await assert.rejects(store.status({...status(a),venueId:one.registration!.venueId}),/binding_conflict/);
  const duplicate={...a,requestId:randomUUID()};await store.start(duplicate);await approve(duplicate);
  await assert.rejects(store.complete(completion(duplicate)),/registration_conflict/);
  assert.equal((await db.pool.query('SELECT count(*) FROM venues')).rows[0].count,'1');
});
test('unknown and foreign requested Cloud venues refuse before account approval or local completion',async()=>{
  for(const foreign of [false,true]){
    const venueId=randomUUID();
    if(foreign){
      const org=randomUUID(),business=randomUUID();
      await db.pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Other']);
      await db.pool.query('INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,$3,$4)',[business,org,'Other SL','ES']);
      await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venueId,org,business]);
    }
    const a={...machine(),venueId};
    await store.start(a);await assert.rejects(approve(a),/permission_denied/);
    const row=(await db.pool.query('SELECT cloud_account_id FROM pairing_requests WHERE id=$1',[a.requestId])).rows[0];
    assert.equal(row.cloud_account_id,null);
    const proof=await transaction(db.pool,client=>requireConnectionProof(client,session.token,session.csrfToken));
    await db.pool.query('UPDATE pairing_requests SET cloud_account_id=$2,organisation_id=$3,legal_business_id=$4,cloud_session_id=$5,cloud_security_revision=$6 WHERE id=$1',[a.requestId,owner.accountId,owner.organisationId,owner.legalBusinessId,proof.sessionId,proof.securityRevision]);
    await assert.rejects(store.complete(completion(a)),/permission_denied/);
  }
});
test('two approvals create one installation; independent workers recover lost replies',async()=>{
  const a=machine(),b=machine();const start=await store.start(a);assert.equal(start.state,'awaiting_cloud');
  assert.deepEqual(await other.start(a),start);await store.start(b);
  await assert.rejects(store.complete(completion(a)),/approval_required/);
  assert.equal((await store.inspect(a.requestId,a.code,session.token,session.csrfToken)).venueId,a.venueId);
  assert.equal((await approve(a)).state,'awaiting_local');
  const cloudEvent=(await db.pool.query("SELECT id,actor_kind,actor_id,subject_id,source_id FROM security_audit_events WHERE event_type='pairing.cloud_approved'")).rows[0];
  assert.equal(cloudEvent.actor_kind,'account');assert.equal(cloudEvent.actor_id,owner.accountId);assert.equal(cloudEvent.subject_id,a.requestId);assert.equal(cloudEvent.source_id,a.requestId);
  await approve(a);assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='pairing.cloud_approved'")).rows[0].count,'1');
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
  const [one,two]=await Promise.all([store.complete(completion(a)),other.complete(completion(a))]);assert.deepEqual(one,two);
  assert.equal(one.state,'complete');assert.ok(one.registration?.installationId);
  assert.equal((await store.status(status(b))).state,'awaiting_cloud');
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'1');
  assert.equal((await db.pool.query("SELECT count(*) FROM installation_services WHERE state='unconfigured'")).rows[0].count,'3');
  const localEvent=(await db.pool.query("SELECT id,venue_id,actor_kind,actor_id,subject_id,source_id FROM security_audit_events WHERE event_type='pairing.local_approved'")).rows[0];
  assert.equal(localEvent.venue_id,one.registration?.venueId);assert.equal(localEvent.actor_kind,'local_authority');assert.equal(localEvent.actor_id,a.requestId);assert.equal(localEvent.subject_id,a.requestId);assert.equal(localEvent.source_id,a.requestId);
  await store.complete(completion(a));assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='pairing.local_approved'")).rows[0].count,'1');
});
test('binding cannot change key, venue, environment, code or selected business',async()=>{
  const a=machine();await store.start(a);
  for(const change of [{publicKey:machine().publicKey},{venueId:randomUUID()},{environment:'production' as const},{code:'87654321'}]) await assert.rejects(other.start({...a,...change}),/binding_conflict/);
  await approve(a);
  for(const change of [{publicKey:machine().publicKey},{venueId:randomUUID()},{environment:'production' as const},{organisationId:randomUUID()},{legalBusinessId:randomUUID()}]) await assert.rejects(store.complete({...completion(a),...change}),/binding_conflict/);
  await assert.rejects(store.status({...status(a),publicKey:machine().publicKey}),/binding_conflict/);
});
test('five wrong codes persist across workers and block even a subsequent correct code',async()=>{
  const a=machine();await store.start(a);
  for(let i=0;i<5;i++)await unavailable((i%2?other:store).inspect(a.requestId,'87654321',session.token,session.csrfToken));
  assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests')).rows[0].failed_codes,5);
  await unavailable(approve(a));await unavailable(store.complete(completion(a)));assert.equal((await db.pool.query('SELECT count(*) FROM connection_requests')).rows[0].count,'0');
});
test('invalid session and CSRF cannot inspect or approve; business choices follow memberships',async()=>{
  const a=machine();await store.start(a);
  await assert.rejects(store.inspect(a.requestId,a.code,session.token,'wrong'),/csrf_invalid/);
  await assert.rejects(store.approve(a.requestId,a.code,owner.organisationId,owner.legalBusinessId,'missing',session.csrfToken),/session_unavailable/);
  assert.deepEqual(await store.businesses(session.token),[{organisationId:owner.organisationId,organisationName:'Café Sol',legalBusinessId:owner.legalBusinessId,legalBusinessName:'Café Sol SL',countryCode:'ES'}]);
  await db.pool.query('UPDATE organisation_memberships SET can_register_venues=false');assert.deepEqual(await store.businesses(session.token),[]);
  await assert.rejects(approve(a),/permission_denied/);
});
test('permission is rechecked at local completion and all writes roll back',async()=>{
  const a=machine();await store.start(a);await approve(a);await db.pool.query('UPDATE organisation_memberships SET can_register_venues=false');
  await assert.rejects(store.complete(completion(a)),/permission_denied/);
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
  assert.equal((await db.pool.query('SELECT count(*) FROM connection_requests')).rows[0].count,'0');
  assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='pairing.local_approved'")).rows[0].count,'0');
});
test('expired unfinished requests refuse all changes, while completed retries never revive revoked installations',async()=>{
  const a=machine(),b=machine();await store.start(a);await approve(a);const done=await store.complete(completion(a));await store.start(b);await approve(b);
  await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()-interval '1 second'");
  const retry=await other.complete(completion(a));assert.deepEqual(retry.registration,done.registration);assert.equal(retry.state,'complete');assert.deepEqual(await store.status(status(a)),retry);
  await unavailable(store.complete(completion(b)));await unavailable(store.start(b));await unavailable(approve(b));
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');await unavailable(store.complete(completion(a)));await unavailable(store.status(status(a)));
});
test('a competing pairing cannot transfer the same Cloud venue to another installation',async()=>{
  const venue=randomUUID();await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,owner.organisationId,owner.legalBusinessId]);
  const a={...machine(),venueId:venue},b={...machine(),venueId:venue};await store.start(a);await store.start(b);await approve(a);await approve(b);
  const results=await Promise.allSettled([store.complete(completion(a)),other.complete(completion(b))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'1');
});
test('expiry after waiting for membership lock rolls back pairing and registration',async()=>{
  const a=machine();await store.start(a);await approve(a);const block=await db.secondPool.connect();await block.query('BEGIN');
  await block.query('SELECT 1 FROM organisation_memberships FOR UPDATE');
  // Observe the lock while authority is valid, then use the database clock for expiry.
  const expiresAt=(await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()+interval '5 seconds' RETURNING expires_at")).rows[0].expires_at;
  const pending=unavailable(store.complete(completion(a)));
  let blocked=false;
  try { for(let i=0;i<100;i++){if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[db.schema])).rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));} await db.secondPool.query("SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ($1::timestamptz-clock_timestamp())))+0.05)",[expiresAt]); }
  finally {await block.query('COMMIT');block.release();}
  await pending;assert.equal(blocked,true);assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
});

test('a fresh process resumes Cloud approval and reads the committed result after a lost reply',async()=>{
  const a=machine();await store.start(a);await approve(a);
  const run=()=>JSON.parse(execFileSync(process.execPath,['test/fixtures/pairing-restart.ts'],{encoding:'utf8',timeout:10000,input:JSON.stringify(completion(a)),env:{...process.env,PAIRING_SCHEMA:db.schema}}));
  const first=run();assert.equal(first.state,'complete');assert.deepEqual(run(),first);
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'1');
});
test('migrations upgrade a seven-migration schema without changing its existing registration',async()=>{
  const schema=`upgrade_${randomUUID().replaceAll('-','')}`;const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz DEFAULT clock_timestamp())');
    for(const name of ['001_registration.sql','002_identity.sql','003_signup.sql','004_password_recovery.sql','005_email_outbox.sql','006_email_transport.sql','007_account_http.sql']){
      const sql=await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8');await pool.query(sql);await pool.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
    }
    const org=randomUUID(),biz=randomUUID(),venue=randomUUID(),installation=randomUUID(),account=randomUUID();
    await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[account]);
    await pool.query('INSERT INTO cloud_sessions(token_hash,csrf_hash,account_id) VALUES($1,$2,$3)',['a'.repeat(64),'b'.repeat(64),account]);
    await pool.query('INSERT INTO organisations(id) VALUES($1)',[org]);await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[biz,org]);
    await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,local_venue_id,environment) VALUES($1,$2,$3,$4,'test')",[venue,org,biz,randomUUID()]);
    await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'existing-key')",[installation,venue]);
    const previous=(await pool.query('SELECT id,venue_id,public_key,revoked_at FROM installations')).rows;await migrate(pool);await migrate(pool);
    assert.deepEqual((await pool.query('SELECT id,venue_id,public_key,revoked_at FROM installations')).rows,previous);assert.equal((await pool.query('SELECT count(*) FROM schema_migrations')).rows[0].count,String(migrationNames.length));
    assert.match((await pool.query("SELECT id::text FROM cloud_sessions WHERE token_hash=$1",['a'.repeat(64)])).rows[0].id,/^[0-9a-f-]{36}$/);
    assert.equal((await pool.query('SELECT count(*) FROM pairing_requests')).rows[0].count,'0');
  }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});

test('session expiry while Cloud approval waits on permission leaves no approval',async()=>{
  const a=machine();await store.start(a);
  // Slow setup must not consume the session's lock-wait expiry budget.
  await db.pool.query('SELECT pg_sleep(0.2)');
  const block=await db.secondPool.connect();await block.query('BEGIN');await block.query('SELECT 1 FROM organisation_memberships FOR UPDATE');
  // Approval locks the session row, so let its deadline pass instead of updating it from another connection.
  const expiresAt=(await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '5 seconds' RETURNING absolute_expires_at")).rows[0].absolute_expires_at;
  const blockerPid=(await block.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const pending=assert.rejects(approve(a),/session_expired/);let blocked=false;
  try{
    for(let i=0;i<100;i++){
      if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND $2::int=ANY(pg_blocking_pids(pid))",[db.schema,blockerPid])).rowCount){blocked=true;break;}
      await new Promise(r=>setTimeout(r,10));
    }
    assert.equal((await db.secondPool.query('SELECT absolute_expires_at>clock_timestamp() AS valid FROM cloud_sessions')).rows[0].valid,true);
    await db.secondPool.query("SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ($1::timestamptz-clock_timestamp())))+0.05)",[expiresAt]);
  }
  finally{await block.query('COMMIT');block.release();}
  await pending;assert.equal(blocked,true);assert.equal((await db.pool.query('SELECT cloud_account_id FROM pairing_requests')).rows[0].cloud_account_id,null);
});

test('a borrowed registration transaction reads its own new configuration and rolls it back together',async()=>{
  const a=machine();const binding={operationId:a.requestId,installationKey:a.publicKey,venueId:a.venueId,environment:a.environment,organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  await assert.rejects(transaction(db.pool,async client=>{
    const nested=new RegistrationStore(db.pool,client);await nested.start(binding);await nested.approveLocal(binding,a.requestId);await nested.approveCloud(binding,owner.accountId);
    const registration=await nested.complete(binding);const config=await nested.configuration(a.publicKey);assert.equal(config.installationId,registration.installationId);assert.equal(config.services.length,3);
    throw new Error('intentional outer rollback');
  }),/intentional outer rollback/);
  assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
});

test('completed requests retain the browser code-guess bound while machine retries still work',async()=>{
  const a=machine();await store.start(a);await approve(a);const done=await store.complete(completion(a));
  for(let i=0;i<5;i++)await unavailable(store.inspect(a.requestId,'87654321',session.token,session.csrfToken));
  await unavailable(store.inspect(a.requestId,a.code,session.token,session.csrfToken));
  assert.deepEqual((await store.complete(completion(a))).registration,done.registration);
});

async function waitForLock(){
  for(let i=0;i<100;i++){
    if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[db.schema])).rowCount)return;
    await new Promise(r=>setTimeout(r,10));
  }
  assert.fail('request did not reach the database lock');
}
// The deadline must outlast the queries before the lock, or the request is refused without waiting on it.
async function waitForLockUntilPast(expiresAt:Date){
  await waitForLock();
  await db.secondPool.query("SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ($1::timestamptz-clock_timestamp())))+0.05)",[expiresAt]);
}
test('pairing expiry during venue insertion rolls back the registration and both approvals',async()=>{
  const a=machine();await store.start(a);await approve(a);
  const blocker=await db.secondPool.connect();await blocker.query('BEGIN');
  await blocker.query("LOCK TABLE venues IN SHARE MODE");
  const expiresAt=(await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()+interval '5 seconds' RETURNING expires_at")).rows[0].expires_at;
  const pending=unavailable(store.complete(completion(a)));
  try{await waitForLockUntilPast(expiresAt);}finally{await blocker.query('COMMIT');blocker.release();}
  await pending;assert.equal((await db.pool.query('SELECT count(*) FROM installations')).rows[0].count,'0');
  assert.equal((await db.pool.query('SELECT count(*) FROM connection_requests')).rows[0].count,'0');
  assert.equal((await db.pool.query('SELECT result FROM pairing_requests')).rows[0].result,null);
});
test('pairing expiry while Cloud approval waits on membership leaves its approval absent',async()=>{
  const a=machine();await store.start(a);const blocker=await db.secondPool.connect();await blocker.query('BEGIN');await blocker.query('SELECT 1 FROM organisation_memberships FOR UPDATE');
  const expiresAt=(await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()+interval '5 seconds' RETURNING expires_at")).rows[0].expires_at;
  const pending=unavailable(approve(a));
  try{await waitForLockUntilPast(expiresAt);}finally{await blocker.query('COMMIT');blocker.release();}
  await pending;assert.equal((await db.pool.query('SELECT cloud_account_id FROM pairing_requests')).rows[0].cloud_account_id,null);
  assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='pairing.cloud_approved'")).rows[0].count,'0');
});
test('the passive business read rechecks session expiry after a table maintenance lock',async()=>{
  const blocker=await db.secondPool.connect();await blocker.query('BEGIN');await blocker.query('LOCK TABLE legal_businesses IN ACCESS EXCLUSIVE MODE');
  const expiresAt=(await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '5 seconds' RETURNING absolute_expires_at")).rows[0].absolute_expires_at;
  const pending=assert.rejects(store.businesses(session.token),/session_expired/);
  try{await waitForLockUntilPast(expiresAt);}finally{await blocker.query('COMMIT');blocker.release();}
  await pending;
});
test('a missing business name refuses approval instead of producing a blank local confirmation',async()=>{
  const a=machine();await store.start(a);await db.pool.query('UPDATE legal_businesses SET name=NULL');
  await unavailable(approve(a));assert.equal((await db.pool.query('SELECT cloud_account_id FROM pairing_requests')).rows[0].cloud_account_id,null);
});

test('stored pairing verifiers are keyed and bound to the complete request',async()=>{
  const a=machine(),b=machine();await store.start(a);await store.start(b);
  const rows=(await db.pool.query('SELECT id,code_hash FROM pairing_requests ORDER BY id')).rows;
  assert.notEqual(rows[0].code_hash,createHash('sha256').update(a.code).digest('hex'));
  assert.notEqual(rows[0].code_hash,rows[1].code_hash);
  assert.match(rows[0].code_hash,/^v1:[A-Za-z0-9_-]+:[a-f0-9]{64}$/);
  await db.pool.query('UPDATE pairing_requests SET code_hash=$2 WHERE id=$1',[b.requestId,rows.find(r=>r.id===a.requestId).code_hash]);
  await unavailable(approve(b));
  assert.equal((await db.pool.query('SELECT cloud_account_id FROM pairing_requests WHERE id=$1',[b.requestId])).rows[0].cloud_account_id,null);
});

test('rotation overlap preserves retries and approval; missing and wrong keys fail closed',async()=>{
  const old={activeKeyId:'old',keys:{old:'a'.repeat(64)}};
  const rotated={activeKeyId:'new',keys:{...old.keys,new:'b'.repeat(64)}};
  const original=new PairingStore(db.pool,old),overlap=new PairingStore(db.secondPool,rotated);
  const a=machine(),b=machine();const started=await original.start(a);
  assert.deepEqual(await overlap.start(a),started);await overlap.start(b);
  const rows=(await db.pool.query('SELECT id,code_hash FROM pairing_requests')).rows;
  assert.match(rows.find(r=>r.id===a.requestId).code_hash,/^v1:old:/);
  assert.match(rows.find(r=>r.id===b.requestId).code_hash,/^v1:new:/);
  const removed=new PairingStore(db.pool,{activeKeyId:'new',keys:{new:rotated.keys.new}});
  await assert.rejects(approve(a,removed),/configuration unavailable/);
  assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests WHERE id=$1',[a.requestId])).rows[0].failed_codes,0);
  const wrong=new PairingStore(db.pool,{activeKeyId:'old',keys:{old:'c'.repeat(64)}});
  await unavailable(approve(a,wrong));await assert.rejects(wrong.start(a),/binding_conflict/);
  await approve(a,overlap);const done=await overlap.complete(completion(a));
  assert.deepEqual((await removed.complete(completion(a))).registration,done.registration);
  assert.equal((await approve(b,removed)).state,'awaiting_local');
});

test('concurrent wrong guesses stop at five and cannot approve another request code',async()=>{
  const a=machine(),b={...machine(),code:'87654321'};await store.start(a);await store.start(b);
  const guesses=await Promise.allSettled(Array.from({length:12},(_,i)=>(i%2?store:other).inspect(a.requestId,b.code,session.token,session.csrfToken)));
  assert.equal(guesses.filter(r=>r.status==='rejected').length,12);
  assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests WHERE id=$1',[a.requestId])).rows[0].failed_codes,5);
  await unavailable(approve(a));assert.equal((await approve(b)).state,'awaiting_local');
});

test('legacy upgrade wraps pending, approved and completed rows without changing their history',async()=>{
  const a=machine(),b=machine(),c=machine();for(const m of [a,b,c])await store.start(m);
  await approve(b);await approve(c);await store.complete(completion(c));
  await db.pool.query('UPDATE pairing_requests SET code_hash=$1',[createHash('sha256').update(a.code).digest('hex')]);
  const before=(await db.pool.query('SELECT * FROM pairing_requests ORDER BY id')).rows;
  await assert.rejects(approve(a),/configuration unavailable/);
  const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options',`-c search_path=${db.schema}`);
  const run=()=>JSON.parse(execFileSync(process.execPath,['src/pairing-codes-cli.ts','--once'],{encoding:'utf8',timeout:10000,env:{...process.env,DATABASE_URL:url.href}}));
  assert.deepEqual(run(),{upgraded:3});assert.deepEqual(run(),{upgraded:0});
  const after=(await db.pool.query('SELECT * FROM pairing_requests ORDER BY id')).rows;
  for(let i=0;i<before.length;i++){assert.match(after[i].code_hash,/^v1:/);assert.deepEqual({...after[i],code_hash:null},{...before[i],code_hash:null});}
  assert.deepEqual(await store.start(a),await store.status(status(a)));
  await approve(a);assert.equal((await store.complete(completion(b))).state,'complete');
  assert.deepEqual((await store.complete(completion(c))).registration,before.find(r=>r.id===c.requestId).result);
});

test('a missing key refuses malformed guesses without spending attempts',async()=>{
 const a=machine();await store.start(a);const missing=new PairingStore(db.pool,null);
 await assert.rejects(missing.inspect(a.requestId,'bad-code',session.token,session.csrfToken),/configuration unavailable/);
 assert.equal((await db.pool.query('SELECT failed_codes FROM pairing_requests')).rows[0].failed_codes,0);
});

test('legacy upgrade waits for locked rows instead of reporting a false zero',async()=>{
 const {upgradePairingCodes,pairingCodeKeysFromEnv}=await import('../src/pairing-codes.ts');
 const a=machine();await store.start(a);
 await db.pool.query('UPDATE pairing_requests SET code_hash=$1',[createHash('sha256').update(a.code).digest('hex')]);
 const blocker=await db.secondPool.connect();await blocker.query('BEGIN');await blocker.query('SELECT id FROM pairing_requests FOR UPDATE');
 const pending=upgradePairingCodes(db.pool,pairingCodeKeysFromEnv(process.env)!,1);
 try{await waitForLock();}finally{await blocker.query('COMMIT');blocker.release();}
 assert.equal(await pending,1);assert.equal(await upgradePairingCodes(db.pool,pairingCodeKeysFromEnv(process.env)!,1),0);
});

test('legacy upgrade is bounded and a failed pass leaves all rows retryable',async()=>{
 const {upgradePairingCodes,pairingCodeKeysFromEnv}=await import('../src/pairing-codes.ts');
 const keys=pairingCodeKeysFromEnv(process.env)!;const a=machine(),b=machine();await store.start(a);await store.start(b);
 const legacy=createHash('sha256').update(a.code).digest('hex');await db.pool.query('UPDATE pairing_requests SET code_hash=$1',[legacy]);
 const rows=(await db.pool.query('SELECT id FROM pairing_requests ORDER BY id')).rows;
 await db.pool.query(`CREATE FUNCTION refuse_pairing_upgrade() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
   IF NEW.id='${rows[1].id}' THEN RAISE EXCEPTION 'upgrade probe'; END IF; RETURN NEW; END $$;
   CREATE TRIGGER refuse_pairing_upgrade BEFORE UPDATE ON pairing_requests FOR EACH ROW EXECUTE FUNCTION refuse_pairing_upgrade()`);
 try {await assert.rejects(upgradePairingCodes(db.pool,keys),/upgrade probe/);
  assert.equal((await db.pool.query('SELECT count(*) FROM pairing_requests WHERE code_hash=$1',[legacy])).rows[0].count,'2');
 }finally{await db.pool.query('DROP TRIGGER refuse_pairing_upgrade ON pairing_requests; DROP FUNCTION refuse_pairing_upgrade()');}
 assert.equal(await upgradePairingCodes(db.pool,keys,1),1);
 assert.equal((await db.pool.query('SELECT count(*) FROM pairing_requests WHERE code_hash=$1',[legacy])).rows[0].count,'1');
 assert.equal(await upgradePairingCodes(db.pool,keys,1),1);assert.equal(await upgradePairingCodes(db.pool,keys,1),0);
 assert.equal((await approve(a)).state,'awaiting_local');
});

test('a replacement needs both ordinary approvals and returns the retained Cloud venue identity',async()=>{
  const first=machine();await store.start(first);await approve(first);
  const old=(await store.complete(completion(first))).registration!;
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[old.installationId]);
  const replacement={...machine(),venueId:old.venueId};await store.start(replacement);
  await assert.rejects(store.complete(completion(replacement)),/approval_required/);
  await approve(replacement);
  assert.equal((await store.status(status(replacement))).state,'awaiting_local');
  const result=(await store.complete(completion(replacement))).registration!;
  assert.equal(result.venueId,old.venueId);assert.notEqual(result.installationId,old.installationId);
  assert.deepEqual((await other.complete(completion(replacement))).registration,result);
});

test('recovered scope: pairing lists and approval retain only the recovered organisation',async()=>{
 await setRecoveryScope(db.pool,owner.accountId);assert.deepEqual(await store.businesses(session.token),[]);
 const request=machine();await store.start(request);await assert.rejects(approve(request),/permission_denied/);
 await setRecoveryScope(db.pool,owner.accountId,owner.organisationId);assert.equal((await store.businesses(session.token)).length,1);await approve(request);
});

const inspect=(c:PairingClaims,who=session)=>store.inspect(c.requestId,c.code,who.token,who.csrfToken);
const replace=(c:PairingClaims,installationId?:string)=>store.approve(c.requestId,c.code,owner.organisationId,owner.legalBusinessId,session.token,session.csrfToken,installationId);
const lastContact=(id:string,age:string|null)=>db.pool.query('UPDATE installations SET last_contact_at=clock_timestamp()-$2::interval WHERE id=$1',[id,age]);
const installations=async()=>(await db.pool.query('SELECT id,public_key,revoked_at,superseded_by FROM installations ORDER BY id')).rows;
const saved=async(c:PairingClaims)=>(await db.pool.query('SELECT cloud_account_id,replaces_installation_id FROM pairing_requests WHERE id=$1',[c.requestId])).rows[0];
async function connectedBox(age:string|null='301 seconds') {
  const box={...machine(),venueName:'Café Sol'};await store.start(box);await approve(box);
  const registration=(await store.complete(completion(box))).registration!;
  await lastContact(registration.installationId,age);return registration;
}
async function asking(venueId:string,changes:Partial<PairingClaims>={}) {
  const box={...machine(),venueId,venueName:'Name from the asking box',...changes};await store.start(box);return box;
}

test('replacing a quiet box keeps Cloud\'s name, ends the old key and records one approval',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId);
  const lastContactAt=(await db.pool.query('SELECT last_contact_at FROM installations WHERE id=$1',[old.installationId])).rows[0].last_contact_at.toISOString();
  const seen=await inspect(box);
  assert.deepEqual(seen.replacing,{installationId:old.installationId,address:null,lastContactAt,recentContact:false});assert.equal(seen.venueName,'Café Sol');
  const approved=await replace(box,old.installationId);assert.deepEqual(approved.replacing,seen.replacing);assert.equal(approved.venueName,'Café Sol');
  assert.deepEqual(await replace(box,old.installationId),approved);
  assert.equal((await saved(box)).replaces_installation_id,old.installationId);
  assert.equal(Object.hasOwn(await store.start(box),'replacing'),false);assert.equal(Object.hasOwn(await store.status(status(box)),'replacing'),false);
  const done=await store.complete(completion(box));assert.equal(Object.hasOwn(done,'replacing'),false);
  assert.deepEqual(await other.complete(completion(box)),done);
  assert.equal(done.registration!.venueId,old.venueId);
  const retired=(await installations()).find(row=>row.id===old.installationId);
  assert.ok(retired.revoked_at);assert.equal(retired.superseded_by,done.registration!.installationId);
  assert.equal((await db.pool.query('SELECT display_name FROM venues WHERE id=$1',[old.venueId])).rows[0].display_name,'Café Sol');
  assert.deepEqual((await db.pool.query("SELECT venue_id,actor_id,subject_id FROM security_audit_events WHERE event_type='replacement.approved'")).rows,
    [{venue_id:old.venueId,actor_id:owner.accountId,subject_id:box.requestId}]);
});
test('an owner replaces a box in contact a moment ago, even while it calls in',async()=>{
  const old=await connectedBox('1 second'),address=await printedAddress(old),box=await asking(old.venueId);
  assert.equal((await inspect(box)).replacing!.recentContact,true);
  assert.equal((await replace(box,old.installationId)).state,'awaiting_local');
  // The old box's call holds its row while the replacement completes.
  const call=await db.secondPool.connect();await call.query('BEGIN');
  await call.query('SELECT 1 FROM installations WHERE id=$1 FOR UPDATE',[old.installationId]);
  const pending=store.complete(completion(box));let blocked=false;
  try{for(let i=0;i<200&&!blocked;i++){blocked=!!(await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[db.schema])).rowCount;await new Promise(r=>setTimeout(r,10));}
    await call.query('UPDATE installations SET last_contact_at=clock_timestamp() WHERE id=$1',[old.installationId]);
  }finally{await call.query('COMMIT');call.release();}
  const {registration}=await pending;assert.equal(blocked,true);
  const rows=await installations(),retired=rows.find(row=>row.id===old.installationId);
  assert.ok(retired.revoked_at);assert.equal(retired.superseded_by,registration!.installationId);
  assert.deepEqual(rows.filter(row=>!row.revoked_at).map(row=>[row.id,row.public_key]),[[registration!.installationId,box.publicKey]]);
  assert.deepEqual((await db.pool.query("SELECT venue_id,hostname FROM remote_hostnames WHERE kind='public'")).rows,[{venue_id:old.venueId,hostname:address}]);
});
test('an approval that showed no replacement never ends a box connected since',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId);await end(old.installationId);await approve(box);
  const first=await asking(old.venueId);await approve(first);await store.complete(completion(first));
  const before=await installations();
  await assert.rejects(store.complete(completion(box)),/registration_conflict/);assert.deepEqual(await installations(),before);
});
test('a box never in contact counts as in contact from when it connected',async()=>{
  const old=await connectedBox(null),box=await asking(old.venueId);
  const shown=async(c:PairingClaims)=>(await inspect(c)).replacing!;
  const connected=(await db.pool.query("SELECT occurred_at FROM security_audit_events WHERE event_type='pairing.local_approved'")).rows[0].occurred_at.toISOString();
  assert.deepEqual(await shown(box),{installationId:old.installationId,address:null,lastContactAt:connected,recentContact:true});
  const connectedAt=async(age:string)=>{
    await db.pool.query('ALTER TABLE security_audit_events DISABLE TRIGGER security_audit_events_immutable');
    await db.pool.query("UPDATE security_audit_events SET occurred_at=clock_timestamp()-$1::interval",[age]);
    await db.pool.query('ALTER TABLE security_audit_events ENABLE TRIGGER security_audit_events_immutable');
  };
  await connectedAt('301 seconds');assert.equal((await shown(box)).recentContact,false);
  await connectedAt('290 seconds');assert.equal((await shown(box)).recentContact,true);
  await replace(box,old.installationId);await store.complete(completion(box));

  // A handover adds the next box without a pairing event.
  const current=(await installations()).find(row=>!row.revoked_at)!;await connectedAt('301 seconds');
  const {id}=await transaction(db.pool,client=>insertVenueInstallation(client,old.venueId,machine().publicKey,current.id));
  const retiredAt=(await installations()).find(row=>row.id===current.id)!.revoked_at.toISOString();
  const next=await asking(old.venueId);assert.deepEqual(await shown(next),{installationId:id,address:null,lastContactAt:retiredAt,recentContact:true});
  await db.pool.query("UPDATE installations SET revoked_at=clock_timestamp()-interval '301 seconds' WHERE id=$1",[current.id]);
  assert.equal((await shown(next)).recentContact,false);
  assert.equal((await replace(next,id)).state,'awaiting_local');

  // Nothing says when this box connected or was last in contact.
  const unknown=await connectedBox(null);
  await db.pool.query('ALTER TABLE security_audit_events DISABLE TRIGGER security_audit_events_immutable');
  await db.pool.query('DELETE FROM security_audit_events');
  await db.pool.query('ALTER TABLE security_audit_events ENABLE TRIGGER security_audit_events_immutable');
  const last=await asking(unknown.venueId);assert.deepEqual(await shown(last),{installationId:unknown.installationId,address:null,lastContactAt:null,recentContact:false});
  assert.equal((await replace(last,unknown.installationId)).state,'awaiting_local');
});
test('two approved replacements at once leave one winner, and the other cannot take its place',async()=>{
  const old=await connectedBox(),boxes=[await asking(old.venueId),await asking(old.venueId)];
  for(const box of boxes)await replace(box,old.installationId);
  const results=await Promise.allSettled([store.complete(completion(boxes[0]!)),other.complete(completion(boxes[1]!))]);
  assert.deepEqual(results.map(result=>result.status).sort(),['fulfilled','rejected']);
  const refused=results.findIndex(result=>result.status==='rejected'),loser=boxes[refused]!;
  assert.match(String((results[refused] as PromiseRejectedResult).reason),/registration_conflict/);
  const winner=(await installations()).find(row=>!row.revoked_at)!;await lastContact(winner.id,'301 seconds');
  for(const shown of [old.installationId,winner.id,undefined])await assert.rejects(replace(loser,shown),/pairing_unavailable/);
  assert.equal((await saved(loser)).replaces_installation_id,old.installationId);
  await assert.rejects(store.complete(completion(loser)),/registration_conflict/);
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[winner.id]);
  await assert.rejects(store.complete(completion(loser)),/registration_conflict/);
  assert.equal((await installations()).length,2);
});
test('an approval counts only for the box its page showed',async()=>{
  const unsaved=async(box:PairingClaims,shown?:string)=>{
    await assert.rejects(replace(box,shown),/pairing_unavailable/);
    assert.deepEqual(await saved(box),{cloud_account_id:null,replaces_installation_id:null});
  };
  const old=await connectedBox();
  // A page that showed no box, or an older page that cannot say.
  const box=await asking(old.venueId);await unsaved(box);
  // The box shown has since been replaced by another.
  const first=await asking(old.venueId);await replace(first,old.installationId);
  const current=(await store.complete(completion(first))).registration!;await lastContact(current.installationId,'301 seconds');
  await unsaved(box,old.installationId);
  // The box shown has since ended.
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[current.installationId]);
  await unsaved(box,current.installationId);
  assert.equal((await inspect(box)).replacing,undefined);assert.equal((await replace(box)).state,'awaiting_local');
  assert.equal((await replace(box)).state,'awaiting_local');
  await assert.rejects(replace(box,current.installationId),/pairing_unavailable/);
});
test('a repeated approval stands after the approved box has ended',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId);await replace(box,old.installationId);
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[old.installationId]);
  assert.equal((await replace(box,old.installationId)).state,'awaiting_local');
  assert.equal((await saved(box)).replaces_installation_id,old.installationId);
  await assert.rejects(replace(box),/pairing_unavailable/);
  assert.equal((await store.complete(completion(box))).state,'complete');assert.equal((await replace(box,old.installationId)).state,'complete');
});
async function strangerAccount() {
  const signup=new SignupStore(db.pool,db.outbox);await signup.request('stranger@example.test');
  const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);assert.ok('token' in mail);
  const stranger=await signup.complete(mail.token,{password,organisationName:'Other',legalBusinessName:'Other SL',countryCode:'ES'});
  const theirs=await transaction(db.pool,c=>login(c,{email:'stranger@example.test',password}));await prepareConnectionProof(db.pool,stranger.accountId,theirs.token);
  return {stranger,theirs};
}
test('only an owner sees or approves a replacement',async()=>{
  const old=await connectedBox(),before=await installations(),{stranger,theirs}=await strangerAccount();
  const refused=async()=>{
    const box=await asking(old.venueId),{state,expiresAt}=await store.status(status(box));
    assert.deepEqual(await inspect(box,theirs),{requestId:box.requestId,venueId:old.venueId,environment:'test',expiresAt,state,venueName:'Name from the asking box'});
    for(const [org,business] of [[owner.organisationId,owner.legalBusinessId],[stranger.organisationId,stranger.legalBusinessId]])
      await assert.rejects(store.approve(box.requestId,box.code,org!,business!,theirs.token,theirs.csrfToken,old.installationId),/permission_denied/);
    assert.equal((await saved(box)).cloud_account_id,null);
  };
  await refused();
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,false,true)',[stranger.accountId,owner.organisationId]);
  await refused();
  const box=await asking(old.venueId);assert.ok((await inspect(box)).replacing);await replace(box,old.installationId);
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[owner.accountId]);
  await assert.rejects(store.complete(completion(box)),/permission_denied/);assert.deepEqual(await installations(),before);
});
async function printedAddress({venueId,installationId}:{venueId:string;installationId:string}) {
  const cell=randomUUID(),address='carta.cafesol.example';
  await db.pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','menu.example.test',21,'cell key','gateway.example.test:51820')",[cell]);
  await db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.21.2','peer key',443)",[venueId,installationId,cell]);
  await db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES('staff.example',$1,'staff','staff.example'),($2,$1,'public','v.example')",[venueId,address]);
  return address;
}
const cloudName=async(venueId:string)=>(await db.pool.query('SELECT display_name FROM venues WHERE id=$1',[venueId])).rows[0].display_name;
const end=(id:string)=>db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[id]);
test('after the old box has ended, only an owner sees the kept printed address and Cloud\'s name',async()=>{
  const old=await connectedBox('1 second'),keptAddress=await printedAddress(old),{stranger,theirs}=await strangerAccount();
  const early=await asking(old.venueId);assert.equal(Object.hasOwn(await inspect(early),'keptAddress'),false,'the old box is still registered');
  await end(old.installationId);
  const today=async()=>{
    const box=await asking(old.venueId),{state,expiresAt}=await store.status(status(box));
    const plain={requestId:box.requestId,venueId:old.venueId,environment:'test',expiresAt,state,venueName:'Name from the asking box'};
    assert.deepEqual(await inspect(box,theirs),plain);return {box,plain};
  };
  const outside=await today();
  await assert.rejects(store.approve(outside.box.requestId,outside.box.code,owner.organisationId,owner.legalBusinessId,theirs.token,theirs.csrfToken),/permission_denied/);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,false,true)',[stranger.accountId,owner.organisationId]);
  const {box:theirBox,plain}=await today();
  assert.deepEqual(await store.approve(theirBox.requestId,theirBox.code,owner.organisationId,owner.legalBusinessId,theirs.token,theirs.csrfToken),
    {...plain,state:'awaiting_local',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId,organisationName:'Café Sol',legalBusinessName:'Café Sol SL'});
  await assert.rejects(store.complete(completion(theirBox)),/permission_denied/);
  const copied=await inspect(await asking(old.venueId,{environment:'production'}));
  assert.equal(Object.hasOwn(copied,'keptAddress'),false);assert.equal(copied.venueName,'Name from the asking box');

  const box=await asking(old.venueId),seen=await inspect(box);
  assert.equal(seen.keptAddress,keptAddress);assert.equal(seen.venueName,'Café Sol');assert.equal(Object.hasOwn(seen,'replacing'),false);
  const approved=await approve(box);assert.equal(approved.keptAddress,keptAddress);assert.equal(approved.venueName,'Café Sol');
  assert.deepEqual(await approve(box),approved);
  for(const reply of [await store.start(box),await store.status(status(box)),await store.complete(completion(box))])
    for(const field of ['keptAddress','venueName'])assert.equal(Object.hasOwn(reply,field),false);
  assert.equal(await cloudName(old.venueId),'Café Sol');
  // The box that is connected can still rename the venue by pairing again.
  const again={...machine(),publicKey:box.publicKey,venueId:old.venueId,venueName:'Café Luna'};await store.start(again);
  assert.equal(Object.hasOwn(await inspect(again),'keptAddress'),false);
  await approve(again);await store.complete(completion(again));assert.equal(await cloudName(old.venueId),'Café Luna');
});
test('without a kept address, a box connected after the old one has ended names the venue',async()=>{
  const old=await connectedBox('1 second');await end(old.installationId);
  const box=await asking(old.venueId),seen=await inspect(box);
  for(const field of ['keptAddress','replacing'])assert.equal(Object.hasOwn(seen,field),false);
  assert.equal(seen.venueName,'Name from the asking box');
  await approve(box);await store.complete(completion(box));assert.equal(await cloudName(old.venueId),'Name from the asking box');
});
test('a practice copy cannot replace the real box',async()=>{
  const old=await connectedBox();await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[old.venueId]);
  const before=await installations(),box=await asking(old.venueId),seen=await inspect(box);
  assert.equal(Object.hasOwn(seen,'replacing'),false);assert.equal(seen.venueName,'Name from the asking box');
  await assert.rejects(approve(box),{message:'permission_denied',reason:'venue_went_live'});
  assert.deepEqual(await saved(box),{cloud_account_id:null,replaces_installation_id:null});assert.deepEqual(await installations(),before);
});
const mark=(reply:object)=>(reply as {preparation?:unknown}).preparation;
test('only a member of its organisation is told that the asking box is for a venue in preparation, also after it connects',async()=>{
  const old=await connectedBox(),{stranger,theirs}=await strangerAccount();
  await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[old.venueId]);
  const box=await asking(old.venueId);
  assert.equal(mark(await inspect(box)),true);
  assert.equal(Object.hasOwn(await inspect(box,theirs),'preparation'),false,'a stranger learns nothing');
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$2,false)',[stranger.accountId,owner.organisationId]);
  assert.equal(mark(await inspect(box,theirs)),true);
  await setRecoveryScope(db.pool,stranger.accountId);
  assert.equal(Object.hasOwn(await inspect(box,theirs),'preparation'),false,'recovery scope applies');
  assert.equal(mark(await replace(box,old.installationId)),true);
  assert.equal(mark(await inspect(box)),true);
  for(const reply of [await store.start(box),await store.status(status(box)),await store.complete(completion(box))])
    assert.equal(Object.hasOwn(reply,'preparation'),false,'the box is not told');
  const done=await inspect(box);assert.equal(done.state,'complete');assert.equal(mark(done),true);
});
test('a new or ordinary test venue is not called a preparation venue, and only the requested venue counts',async()=>{
  const fresh=await asking('');assert.equal(Object.hasOwn(await inspect(fresh),'preparation'),false);
  const old=await connectedBox(),preparing=await connectedBox();
  await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[preparing.venueId]);
  assert.equal(Object.hasOwn(await inspect(await asking(old.venueId)),'preparation'),false);
  assert.equal(Object.hasOwn(await inspect(await asking(preparing.venueId,{environment:'production'})),'preparation'),false,'a real box is not marked');
  assert.equal(Object.hasOwn(await approve(fresh),'preparation'),false);
  await store.complete(completion(fresh));assert.equal(Object.hasOwn(await inspect(fresh),'preparation'),false);
});
const pick=(c:PairingClaims,[org,business]:readonly [string,string],who=session,target=store)=>target.approve(c.requestId,c.code,org,business,who.token,who.csrfToken);
const refusal=async(c:PairingClaims)=>(await store.status(status(c))).refusal;
async function secondBusiness():Promise<[string,string]> {
  const org=randomUUID(),business=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Second')",[org]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Second SL','ES')",[business,org]);
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)',[owner.accountId,org]);
  return [org,business];
}
test('an owner who picks another of their businesses is refused, and the owner and box are told why',async()=>{
  const old=await connectedBox();await end(old.installationId);
  const box=await asking(old.venueId),before=await store.status(status(box));assert.equal(Object.hasOwn(before,'refusal'),false);
  await assert.rejects(pick(box,await secondBusiness()),{message:'permission_denied',reason:'venue_in_other_business'});
  const told={...before,refusal:'venue_in_other_business'};assert.equal(told.state,'awaiting_cloud');
  assert.deepEqual(await store.status(status(box)),told);assert.deepEqual(await other.status(status(box)),told);
  for(const reply of [await inspect(box),await store.start(box)])assert.equal(Object.hasOwn(reply,'refusal'),false);
  assert.equal(Object.hasOwn(await approve(box),'refusal'),false);assert.equal(await refusal(box),undefined);
  const done=await store.complete(completion(box));assert.equal(Object.hasOwn(done,'refusal'),false);assert.equal(done.registration!.venueId,old.venueId);
});
test('crossed group and business IDs are refused before a valid wrong choice tells the box',async()=>{
  const old=await connectedBox(),second=await secondBusiness();await end(old.installationId);
  const [,business]=second;
  const box=await asking(old.venueId);await assert.rejects(pick(box,[owner.organisationId,business]),/permission_denied/);
  assert.equal(await refusal(box),undefined);
  await assert.rejects(pick(box,second),/permission_denied/);
  assert.equal(await refusal(box),'venue_in_other_business');
});
test('picking the right business clears the note even when that approval is refused',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId);
  await assert.rejects(pick(box,await secondBusiness()),/permission_denied/);assert.equal(await refusal(box),'venue_in_other_business');
  // This approval does not name the box it would replace.
  await assert.rejects(approve(box),/pairing_unavailable/);
  assert.equal((await store.status(status(box))).state,'awaiting_cloud');assert.equal(await refusal(box),undefined);
});
test('a wrong choice that finishes late cannot bring the note back after the owner has corrected it',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId),second=await secondBusiness();
  const only=new Pool({...db.pool.options,max:1});
  try{
    // The first approval has the pool's one connection. Taking it next holds up anything that approval does after its transaction.
    const wrong=assert.rejects(pick(box,second,session,new PairingStore(only)),/permission_denied/),held=await only.connect();
    try{await assert.rejects(approve(box),/pairing_unavailable/);}finally{held.release();}
    await wrong;assert.equal((await store.status(status(box))).state,'awaiting_cloud');assert.equal(await refusal(box),undefined);
  }finally{await only.end();}
});
test('an approval refused after it was written leaves only the cleared note',async()=>{
  const old=await connectedBox(),box=await asking(old.venueId);await end(old.installationId);
  await assert.rejects(pick(box,await secondBusiness()),/permission_denied/);assert.equal(await refusal(box),'venue_in_other_business');
  const events=async()=>(await db.pool.query('SELECT id FROM security_audit_events ORDER BY id')).rows,before=await events();
  // The sign-in ends once the approval is written, before its last check.
  await db.pool.query(`CREATE FUNCTION end_sign_in() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE cloud_sessions SET ended_at=clock_timestamp();RETURN NULL;END$$;
    CREATE TRIGGER end_sign_in AFTER INSERT ON security_audit_events FOR EACH ROW EXECUTE FUNCTION end_sign_in()`);
  try{await assert.rejects(approve(box),/session_unavailable/);}
  finally{await db.pool.query('DROP FUNCTION end_sign_in() CASCADE');}
  assert.deepEqual(await saved(box),{cloud_account_id:null,replaces_installation_id:null});assert.deepEqual(await events(),before);
  assert.equal(await refusal(box),undefined);assert.equal((await approve(box)).state,'awaiting_local');
});
test('nobody but an owner of the business that holds the venue can leave a note',async()=>{
  const old=await connectedBox(),{stranger,theirs}=await strangerAccount();await end(old.installationId);
  const second=await secondBusiness(),foreign=[stranger.organisationId,stranger.legalBusinessId] as const;
  const quiet=async(who:string,box:PairingClaims,refused:Promise<unknown>,code=/permission_denied/)=>{
    await assert.rejects(refused,error=>{
      assert.ok(error instanceof Error);assert.match(error.message,code);
      assert.equal('reason' in error,false);return true;
    },who);const {expiresAt,...reply}=await store.status(status(box));
    assert.ok(expiresAt);assert.deepEqual(reply,{requestId:box.requestId,venueId:box.venueId,environment:box.environment,state:'awaiting_cloud'},who);
  };
  for(const venueId of [old.venueId,randomUUID()]){const box=await asking(venueId);await quiet('a stranger',box,pick(box,foreign,theirs));}
  const noted=await asking(old.venueId);
  await assert.rejects(pick(noted,second),/permission_denied/);
  assert.equal(await refusal(noted),'venue_in_other_business');
  await assert.rejects(pick(noted,foreign,theirs),error=>error instanceof Error&&error.message==='permission_denied'&&!('reason' in error));
  assert.equal(await refusal(noted),'venue_in_other_business');
  await db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,false,true)',[stranger.accountId,owner.organisationId]);
  let box=await asking(old.venueId);await quiet('a member',box,pick(box,foreign,theirs));
  box=await asking(randomUUID());await quiet('an unknown number',box,pick(box,second));
  box=await asking(old.venueId,{environment:'production'});await quiet('a practice copy',box,pick(box,second));
  box=await asking(old.venueId);await quiet('a wrong code',box,pick({...box,code:'87654321'},second),/pairing_unavailable/);
  await db.pool.query('UPDATE organisation_memberships SET can_register_venues=false WHERE organisation_id=$1',[second[0]]);
  box=await asking(old.venueId);await quiet('an owner who may not add venues there',box,pick(box,second));
  await db.pool.query('UPDATE organisation_memberships SET can_register_venues=true WHERE organisation_id=$1',[second[0]]);
  await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 day' WHERE id=$1",[old.venueId,owner.accountId]);
  box=await asking(old.venueId);await quiet('a demo venue',box,pick(box,second));
});
test('an approved request takes no note, and an expired one answers as before',async()=>{
  const old=await connectedBox(),second=await secondBusiness();await end(old.installationId);
  const approved=await asking(old.venueId);await approve(approved);await assert.rejects(pick(approved,second),/binding_conflict/);
  assert.equal((await store.status(status(approved))).state,'awaiting_local');assert.equal(await refusal(approved),undefined);
  const expired=await asking(old.venueId);await assert.rejects(pick(expired,second),/permission_denied/);
  await db.pool.query("UPDATE pairing_requests SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expired.requestId]);
  await unavailable(store.status(status(expired)));await unavailable(pick(expired,second));
});
