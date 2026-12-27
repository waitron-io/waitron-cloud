import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash, generateKeyPairSync, randomBytes, randomUUID, sign} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {createAccountApp} from '../../packages/account-http/src/app.ts';
import {createSession, endSession} from '../../packages/identity/src/index.ts';
import {BillingStore, createLeaseIssuer, encodeMachine, InstallationStore, OrganisationPlanStore, SetupPairingStore, SignupStore, transaction} from '../../packages/registration/src/index.ts';
import {RelayMessages} from '../../packages/registration/src/relay-messages.ts';
import {RelayWorker} from '../../packages/registration/src/relay-worker.ts';
import {connectedVenue, database} from '../../packages/translation/test/fixtures.ts';
import {bootstrapTestCloud} from './bootstrap.mjs';
import {openTestRelayRuntime} from './relay-runtime.mjs';
import {createTestAccountWorker,runTestEmailQueues} from './email-worker.mjs';
import {createTestCaptureMailer} from './capture-mailer.mjs';
import {config as sesConfig,keys as recipientKeys} from '../../packages/registration/test/fixtures/mail-attempt.ts';
import {emailOff, emailOn} from '../../packages/registration/test/fixtures/relay-connection.ts';
import {captured as capturedMail} from '../../packages/registration/test/fixtures/captured-mail.ts';
import {fixture as relayFixture} from '../../packages/registration/test/fixtures/relay-worker.ts';

test('both plans send with nothing agreed, and a removed box stops before handoff', async () => {
  const db = await database();
  try {
    const managementOrigin = 'https://waitron.local:3000';
    const secret = () => ({activeKeyId: 'test', keys: {test: randomBytes(32).toString('hex')}});
    const payloadKeys = secret(), relay = {mode: 'local-proof', payloadKeys, replayKeys: secret(), bounds: {version: 'local-v1', epoch: '2026-01-01T00:00:00.000Z', windowSeconds: 3600, recipientLimit: 100, grantLimit: 100, queuedPayloadBytes: 1000000, maxCounterRows: 1000, recipientKeys: secret()}};
    const origin = 'https://cloud.example.test', issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
    const messages = new RelayMessages(db.pool, issuer, origin, relay), installations = new InstallationStore(db.pool, issuer, origin);
    const worker = new RelayWorker(db.pool, {mode: 'local-proof', payloadKeys, suppressionKeys: secret(), smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT)});
    for (const plan of ['free', 'paid']) {
      const venue = await connectedVenue(db, issuer, origin);
      await new OrganisationPlanStore(db.pool).set(venue.organisationId, plan);
      const recipient = `${randomUUID()}@example.test`;
      const body = () => ({version: 1, messageId: randomUUID(), grantId: venue.installationId, grantRevision: 1, class: 'password_reset', recipient, displayName: 'Test', locale: 'en', timeZone: 'Europe/Rome', expiresAt: new Date(Date.now() + 1800000).toISOString(), code: '123456'});
      const send = async input => messages.execute('email-submit', venue.proof('email-submit', input, input.messageId, venue.lease));
      await assert.rejects(send(body()), {code: 'grant_unavailable'}, 'the box has not stated its address');
      await installations.execute('configuration', venue.proof('configuration', {servicesVersion: 2, managementOrigin}, randomUUID(), venue.lease));
      const first = body(); await send(first); assert.equal(await worker.runOnce(), true);
      assert.equal((await db.pool.query('SELECT state FROM relay_messages WHERE message_id=$1', [first.messageId])).rows[0].state, 'accepted');
      const second = body(); await send(second);
      await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [venue.installationId]);
      assert.equal(await worker.runOnce(), true);
      assert.equal((await db.pool.query('SELECT state FROM relay_messages WHERE message_id=$1', [second.messageId])).rows[0].state, 'cancelled');
      const response = await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`, {signal: AbortSignal.timeout(5000)});
      assert.equal(response.status, 200);
      assert.equal((await response.json()).messages.filter(message => message.To.some(to => to.Address === recipient)).length, 1);
    }
  } finally {await db.close();}
});

test('setup box and Cloud staff mail reach Mailpit with the Stockholm switch on after owner sign-out', async () => {
  const db = await database(), directory = await mkdtemp(join(tmpdir(), 'cloud-setup-relay-'));
  try {
    const origin = 'https://cloud.example.test', mode = 'test-venue-levels';
    const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
    const {admission, worker} = await openTestRelayRuntime({pool: db.pool, directory, mode, smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT)});
    const key = generateKeyPairSync('ed25519'), publicKey = key.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
    const redirectUri = 'https://waitron.local:3000/cloud/pairing/callback', pairing = new SetupPairingStore(db.pool);
    const setup = {publicKey, redirectUri};
    const app = createAccountApp({pool: db.pool, outbox: db.outbox, relay: admission, leaseIssuer: issuer,
      planMode: mode, config: {portalOrigin: origin, production: false, rateKey: db.rateKey, trustedProxyIps: [], setupPairing: setup}});
    const signup = new SignupStore(db.pool, db.outbox);
    await signup.request(`setup-owner-${randomUUID()}@example.test`);
    const verification = db.outbox.open((await db.pool.query("SELECT * FROM email_outbox WHERE kind='verification'")).rows[0]);
    const owner = await signup.complete(verification.token, {password: 'A synthetic setup owner password',
      organisationName: 'Café Sol', legalBusinessName: 'Café Sol', countryCode: 'ES'});
    const verifier = randomBytes(32).toString('base64url'), state = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url'), requestId = randomUUID();
    const base = {origin, requestId, publicKey, version: 5, issuedAt: Date.now()};
    const context = {requestId, state, codeChallenge};
    await pairing.start({...base, action: 'start', args: [redirectUri, state, codeChallenge]});
    const session = await transaction(db.pool, async client => {
      const session = await createSession(client, owner.accountId);
      await pairing.signIn(context, setup)(client, session);
      return session;
    });
    const {returnUrl} = await pairing.authorize(context, setup, session.token, session.csrfToken);
    const code = new URL(returnUrl).searchParams.get('code');
    const {provisionalRegistration: {installationId}} = await pairing.redeem({...base, action: 'redeem', args: [code, verifier]}, setup);
    function proof(action, body, lease, operationId = randomUUID()) {
      const payload = encodeMachine({origin, action, installationId, operationId, issuedAt: Date.now(),
        lease: lease ? JSON.stringify(lease) : '', body: JSON.stringify(body)});
      return {payload: payload.toString('base64url'), signature: sign(null, payload, key.privateKey).toString('base64url')};
    }
    async function post(path, envelope, status) {
      const response = await app.request(origin + path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(envelope)},
        {incoming: {socket: {remoteAddress: '192.0.2.10'}}});
      const result = await response.json();
      assert.equal(response.status, status, result.error);
      return result;
    }
    const {lease} = await post('/api/installations/renew', proof('renew', {}), 200);
    const managementOrigin = 'https://waitron.local:3000';
    const configuration = () => proof('configuration', {servicesVersion: 2, managementOrigin}, lease);
    const setupAnswer = await post('/api/installations/configuration', proof('configuration', {servicesVersion: 2}, lease), 200);
    assert.deepEqual(setupAnswer.emailRelay, emailOff(installationId));
    assert.equal((await pairing.status({...base, action: 'status', args: []})).state, 'account_bound');
    await transaction(db.pool, client => endSession(client, session.token));
    const {emailRelay} = await post('/api/installations/configuration', configuration(), 200);
    assert.deepEqual(emailRelay, emailOn(installationId));
    const recipient = `setup-staff-${randomUUID()}@example.test`, messageId = randomUUID();
    const message = {version: 1, messageId, grantId: emailRelay.grant.id, grantRevision: emailRelay.grant.revision,
      class: 'password_reset', recipient, displayName: 'Test', locale: 'en', timeZone: 'Europe/Rome',
      expiresAt: new Date(Date.now() + 300_000).toISOString(), code: '123456'};
    await post('/v1/installations/email/submit', proof('email-submit', message, lease, messageId), 202);
    const staff=`cloud-staff-${randomUUID()}@example.test`;
    await signup.request(staff);
    const unexpected=()=>assert.fail('Mailpit traffic reached the SES transport');
    const capture=createTestCaptureMailer({origin,port:Number(process.env.MAILPIT_TEST_SMTP_PORT)},origin);
    const account=createTestAccountWorker(db.pool,db.outbox,capture,{
      email:recipient,ses:{config:sesConfig(),recipientKeys},
      mailer:{sendVerification:unexpected,sendPasswordReset:unexpected,sendPasswordChanged:unexpected,sendServiceAlert:unexpected}
    });
    const queues={account,relay:worker,once:true};
    assert.equal(await runTestEmailQueues(queues),true);
    assert.equal(await runTestEmailQueues(queues),true);
    assert.equal(await runTestEmailQueues(queues),false);
    assert.deepEqual((await db.pool.query('SELECT status FROM email_outbox ORDER BY status')).rows,
      [{status:'cancelled'},{status:'sent'}]);
    assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM mail_attempts')).rows[0].n,0);
    const response = await fetch(`${process.env.MAILPIT_TEST_URL}/api/v1/messages?limit=1000`, {signal: AbortSignal.timeout(5000)});
    assert.equal(response.status, 200);
    const captured=(await response.json()).messages;
    assert.equal(captured.filter(mail => mail.To.some(to => to.Address === recipient)).length, 1);
    assert.equal(captured.filter(mail => mail.To.some(to => to.Address === staff)).length, 1);
  } finally { await rm(directory, {recursive: true, force: true}); await db.close(); }
});

test('a completed classic pairing delivers an invitation to Mailpit with nothing agreed', async t => {
  const db = await database(), directory = await mkdtemp(join(tmpdir(), 'cloud-after-setup-relay-'));
  t.after(async () => {await rm(directory, {recursive: true, force: true}); await db.close();});
  const origin = 'https://cloud.example.test', mode = 'test-venue-levels';
  const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
  const {admission, worker} = await openTestRelayRuntime({pool: db.pool, directory, mode, smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT)});
  const box = await connectedVenue(db, issuer, origin);
  const app = createAccountApp({pool: db.pool, outbox: db.outbox, relay: admission, leaseIssuer: issuer,
    planMode: mode, config: {portalOrigin: origin, production: false, rateKey: db.rateKey, trustedProxyIps: []}});
  async function post(path, body, status) {
    const headers = {'content-type': 'application/json'};
    const reply = await app.request(origin+path, {method: 'POST', headers, body: JSON.stringify(body)},
      {incoming: {socket: {remoteAddress: '192.0.2.10'}}});
    const result = await reply.json();
    assert.equal(reply.status, status, result.error);
    return result;
  }
  const config = body => box.proof('configuration', body, randomUUID(), box.lease);
  const url = '/api/installations/configuration';
  const {emailRelay: {grant}} = await post(url, config({servicesVersion: 2, managementOrigin: 'https://waitron.local:3000'}), 200);
  assert.deepEqual({version: 1, grant}, emailOn(box.installationId));
  const recipient = `after-setup-${randomUUID()}@example.test`, messageId = randomUUID();
  const invitation = {version: 1, messageId, grantId: grant.id, grantRevision: grant.revision,
    class: 'invitation', recipient, displayName: 'Test', locale: 'en', timeZone: 'Europe/Rome',
    expiresAt: new Date(Date.now() + 300_000).toISOString(), code: '123456'};
  await post('/v1/installations/email/submit', box.proof('email-submit', invitation, messageId, box.lease), 202);
  assert.equal(await worker.runOnce(), true);
  await capturedMail(process.env.MAILPIT_TEST_URL, 'Set up your Waitron account', recipient);
});

test('Mailpit gets the venue sender and reply address, also after a downgrade', async t => {
  const f = await relayFixture();
  t.after(() => f.close());
  const venue = await f.venue(), mode = 'test-venue-levels', origin = 'http://localhost';
  const {id: venueId, legal_business_id: legalBusinessId} = (await f.pool.query(`SELECT v.id,v.legal_business_id
    FROM venues v JOIN installations i ON i.venue_id=v.id WHERE i.id=$1`, [venue.installation])).rows[0];
  await f.pool.query('UPDATE venues SET display_name=$2 WHERE id=$1', [venueId, 'Café del Sol']);
  const billing = new BillingStore(f.pool), scope = {organisationId: venue.organisation, legalBusinessId};
  const event = () => ({key: randomUUID(), occurredAt: new Date().toISOString(), source: {kind: 'internal'}});
  await billing.execute(scope, event(), {type: 'ensure_business'});
  const level = async level => {
    const {revision} = await billing.venue(scope, venueId);
    await billing.transition(scope, event(), {type: 'set_venue', venueId, expectedRevision: revision,
      value: {level, connectedFrom: null, lapsedOn: null, scheduledLevel: null, scheduledOn: null}});
  };
  await level('connected');
  const app = createAccountApp({pool: f.pool, outbox: {}, planMode: mode, venueMailDnsSuffix: 'cloud.example.test',
    config: {portalOrigin: origin, production: false, rateKey: 'ab'.repeat(32), trustedProxyIps: []}});
  const save = (action, body) => app.request(origin + '/api/account/venue-email/' + action, {
    method: 'POST', headers: {origin, 'content-type': 'application/json', cookie: `cloud_session=${venue.session.token}`,
      'x-csrf-token': venue.session.csrfToken},
    body: JSON.stringify({installationId: venue.installation, ...body}),
  }, {incoming: {socket: {remoteAddress: '192.0.2.20'}}});
  assert.equal((await save('save-domain', {address: 'bookings@cafe.example.test'})).status, 200);
  const worker = new RelayWorker(f.pool, f.config, mode);
  async function deliver(message) {
    assert.equal(await worker.runOnce(), true);
    assert.equal((await f.row(message.messageId)).state, 'accepted');
    return capturedMail(process.env.MAILPIT_TEST_URL, 'Reset your Waitron password', message.recipient);
  }
  const defaultReply = await deliver(await venue.submit({locale: 'en'}));
  assert.deepEqual([defaultReply.From.Name, defaultReply.From.Address], ['Café del Sol', 'relay@example.test']);
  assert.deepEqual(defaultReply.ReplyTo.map(address => address.Address), ['bookings@cafe.example.test']);
  assert.equal((await save('save', {replyTo: 'office@example.test'})).status, 200);
  const paid = await deliver(await venue.submit({locale: 'en'}));
  assert.deepEqual([paid.From.Name, paid.From.Address], ['Café del Sol', 'relay@example.test']);
  assert.deepEqual(paid.ReplyTo.map(address => address.Address), ['office@example.test']);
  await f.pool.query('UPDATE venues SET display_name=NULL WHERE id=$1', [venueId]);
  await f.pool.query('UPDATE legal_businesses SET name=$2 WHERE id=$1', [legalBusinessId, 'Synthetic legal name']);
  const unnamed = await deliver(await venue.submit({locale: 'en'}));
  assert.deepEqual([unnamed.From.Name, unnamed.From.Address], ['Waitron', 'relay@example.test']);
  assert.deepEqual(unnamed.ReplyTo.map(address => address.Address), ['office@example.test']);
  await f.pool.query('UPDATE venues SET display_name=$2 WHERE id=$1', [venueId, 'Café del Sol']);
  assert.equal((await save('save', {replyTo: ''})).status, 200);
  const cleared = await deliver(await venue.submit({locale: 'en'}));
  assert.deepEqual([cleared.From.Name, cleared.From.Address], ['Waitron', 'relay@example.test']);
  assert.equal(cleared.ReplyTo?.length ?? 0, 0);
  assert.equal((await save('save', {replyTo: 'office@example.test'})).status, 200);
  const queued = await venue.submit({locale: 'en'});
  await level('registered');
  const free = await deliver(queued);
  assert.deepEqual([free.From.Name, free.From.Address], ['Café del Sol', 'relay@example.test']);
  assert.deepEqual(free.ReplyTo.map(address => address.Address), ['office@example.test']);
});

test('owner save reaches signing after its exact alias is published', async t => {
  const db = await database();
  t.after(db.close);
  const directory = await mkdtemp(join(tmpdir(), 'cloud-signing-save-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  await bootstrapTestCloud(directory);
  const origin = 'http://localhost', domain = 'cafe.example.test', suffix = 'cloud.example.test';
  const mode = 'test-venue-levels', accountId = '000000000000';
  const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
  const venue = await connectedVenue(db, issuer, origin);
  const billing = new BillingStore(db.pool), scope = {organisationId: venue.organisationId, legalBusinessId: venue.legalBusinessId};
  const event = () => ({key: randomUUID(), occurredAt: new Date().toISOString(), source: {kind: 'internal'}});
  await billing.execute(scope, event(), {type: 'ensure_business'});
  const {revision} = await billing.venue(scope, venue.venueId);
  await billing.transition(scope, event(),
    {type: 'set_venue', venueId: venue.venueId, expectedRevision: revision,
      value: {level: 'connected', connectedFrom: null, lapsedOn: null, scheduledLevel: null, scheduledOn: null}});
  const session = await transaction(db.pool, client => createSession(client, venue.accountId));
  const app = createAccountApp({pool: db.pool, outbox: db.outbox, planMode: mode, venueMailDnsSuffix: suffix,
    config: {portalOrigin: origin, production: false, rateKey: db.rateKey, trustedProxyIps: []}});
  const saved = await app.request(origin + '/api/account/venue-email/save-domain', {
    method: 'POST', headers: {origin, 'content-type': 'application/json', cookie: `cloud_session=${session.token}`,
      'x-csrf-token': session.csrfToken},
    body: JSON.stringify({installationId: venue.installationId, address: 'staff@' + domain}),
  }, {incoming: {socket: {remoteAddress: '192.0.2.20'}}});
  const choice = await saved.json();
  assert.equal(saved.status, 200, choice.error);
  const [alias] = choice.domain.records;

  const connection = new URL(process.env.TEST_DATABASE_URL);
  connection.searchParams.set('options', '-c search_path=' + db.schema);
  const url = relative => JSON.stringify(new URL(relative, import.meta.url).href);
  const providers = '../../packages/remote-access/src/';
  const script = `import {mock} from 'node:test';
    import {fakeVenueMailProviders} from ${url('../../packages/remote-access/test/fixtures/venue-mail-signing.ts')};
    const runtime=await import(${url('../local-stack/runtime.mjs')});
    mock.module(${url('../local-stack/runtime.mjs')},{namedExports:{...runtime,
      runtimeEnvironment:(...args)=>({...runtime.runtimeEnvironment(...args),DATABASE_URL:process.env.TEST_SIGNING_DB})}});
    const alias=${JSON.stringify(alias)},domain=${JSON.stringify(domain)};
    const fake=fakeVenueMailProviders(${JSON.stringify(suffix)},[domain]);
    const route53=await import(${url(providers+'route53-dns.ts')});
    mock.module(${url(providers+'route53-dns.ts')},{namedExports:{...route53,createRoute53MailDnsProvider:()=>({...fake.options.dns,close(){}})}});
    mock.module(${url(providers+'ses-signing.ts')},{namedExports:{createSesSigningProvider:()=>({...fake.options.ses,close(){}})}});
    let published=false;const queries=[];
    mock.module(${url(providers+'dns-lookup.ts')},{namedExports:{
      boundedResolveCname:async name=>{queries.push(name);return published&&name===alias.name?[alias.value]:[];},
      boundedResolveTxt:fake.options.resolveTxt}});
    const {runTestEmailWorker}=await import(${url('./email-worker.mjs')});
    const run=()=>runTestEmailWorker({directory:process.env.LOCAL_STACK_CONFIG_DIR,root:process.cwd(),once:true});
    await run();const before={writes:[...fake.writes],queries:queries.splice(0)};
    published=true;await run();const writesAfterSetup=[...fake.writes];
    await run();console.log(JSON.stringify({before,writesAfterSetup,writes:fake.writes,identity:fake.identities.get(domain),key:fake.txt.get(alias.value)}));`;
  const {stdout} = await promisify(execFile)(process.execPath,
    ['--experimental-test-module-mocks', '--input-type=module', '--eval', script], {
      cwd: new URL('../../', import.meta.url), timeout: 30_000,
      env: {PATH: process.env.PATH, LOCAL_STACK_CONFIG_DIR: directory, TEST_SIGNING_DB: connection.href,
        CLOUD_VENUE_SERVICE_LEVELS: 'test', CLOUD_TEST_VENUE_MAIL_SIGNING: '1', CLOUD_VENUE_MAIL_DNS_SUFFIX: suffix,
        CLOUD_VENUE_MAIL_DNS_ZONE_ID: 'Z123', CLOUD_VENUE_MAIL_SES_REGION: 'eu-north-1',
        CLOUD_VENUE_MAIL_TEST_DOMAINS: domain, CLOUD_VENUE_MAIL_SES_ACCOUNT_ID: accountId},
    });
  const observed = JSON.parse(stdout);
  assert.deepEqual(observed.before, {writes: [], queries: [alias.name]});
  assert.deepEqual(observed.writesAfterSetup, ['ses create', 'dns create']);
  assert.deepEqual(observed.writes, observed.writesAfterSetup);
  const {rows: [claim]} = await db.pool.query(`SELECT domain, selector, tag, public_key, verified, ses_identity_arn
    FROM venue_mail_signing WHERE venue_id=$1`, [venue.venueId]);
  assert.equal(claim.verified, true);
  assert.equal(claim.domain, domain);
  assert.equal(claim.ses_identity_arn, `arn:aws:ses:eu-north-1:${accountId}:identity/${domain}`);
  assert.deepEqual([claim.tag, claim.selector, claim.public_key], [observed.identity.tag, alias.name.split('.')[0], observed.key]);
  assert.deepEqual(observed.identity.selectors, [claim.selector]);
});

test('Test Cloud stops a locked account claim while relay and signing are idle', async t => {
  const db=await database();
  t.after(()=>db.close());
  const recipient=`account-stop-${randomUUID()}@example.test`;
  const id=await transaction(db.pool,client=>db.outbox.enqueue(client,'password_changed',{email:recipient}));
  const origin='https://cloud.example.test';
  const capture=createTestCaptureMailer({origin,port:Number(process.env.MAILPIT_TEST_SMTP_PORT)},origin);
  const account=createTestAccountWorker(db.pool,db.outbox,capture);
  const lock=await db.secondPool.connect();
  const stop=new AbortController();
  let running;
  try{
    await lock.query('BEGIN');
    await lock.query('LOCK TABLE email_outbox IN ACCESS EXCLUSIVE MODE');
    running=runTestEmailQueues({account,relay:{runOnce:async()=>false},signing:async()=>{},signal:stop.signal});
    const blockedClaims=async()=>(await db.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM email_outbox%'`,[db.schema])).rows[0].n;
    await Promise.race([running,(async()=>{
      const deadline=performance.now()+6000;
      do{
        if(await blockedClaims()>=3)return;
        await delay(20);
      }while(performance.now()<deadline);
      assert.fail('three Test Cloud account claims must reach the lock');
    })()]);
    await delay(100);
    assert.equal(await blockedClaims(),3,'relay uses the fourth mail slot');
    const since=performance.now();
    stop.abort();
    const deadline=new AbortController();
    try{await Promise.race([running,delay(10000,undefined,{signal:deadline.signal}).then(()=>assert.fail('Test Cloud exceeded its 10-second stop allowance'))]);}
    finally{deadline.abort();}
    t.diagnostic(`Account loop drained ${Math.round(performance.now()-since)} ms after stop`);
  }finally{
    stop.abort();
    await lock.query('ROLLBACK');lock.release();
    await running?.catch(()=>{});
  }
  const {rows}=await db.pool.query('SELECT status,attempts FROM email_outbox WHERE id=$1',[id]);
  assert.deepEqual(rows,[{status:'pending',attempts:0}]);
});
