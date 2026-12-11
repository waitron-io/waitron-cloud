import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomUUID} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {HttpBindings} from '@hono/node-server';
import {createSession} from '@waitron-cloud/identity';
import {createLeaseIssuer, transaction} from '@waitron-cloud/registration';
import {migrate} from '../../registration/src/migrate.ts';
import {migrationRelease} from '../../registration/test/fixtures/migration-release.ts';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {connectedVenue, database} from '../../translation/test/fixtures.ts';
import {createAccountApp} from '../src/app.ts';

const origin = 'https://cloud.example.test';
const bindings = {incoming: {socket: {remoteAddress: '192.0.2.20'}}} as HttpBindings;
const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
const suggestion = '{"title":"  Shortcuts  ","description":"  Use the keyboard.\\nShow the keys.  "}';
const bug = JSON.stringify({version: '1.0.0', time: 1700000000000, logs: [],
 details: {device: 'dashboard', equipment: [], upgradedAt: null, hosting: 'on_prem'}});
const automatic = {version: '1.0.0', time: 1700000000000, logs: [], code: 'test.failed', source: 'test.ts', count: 1};
type Box = Awaited<ReturnType<typeof connectedVenue>>;
type Session = Awaited<ReturnType<typeof createSession>>;
type Mode = NonNullable<Parameters<typeof createAccountApp>[0]['planMode']>;
let db: Awaited<ReturnType<typeof database>>;
let box: Box;
let owner: Session;
let app: ReturnType<typeof createAccountApp>;
let originalOperations: unknown[];
before(async () => { db = await database(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
 await resetSchema(db.pool);
 box = await connectedVenue(db, issuer, origin);
 owner = await transaction(db.pool, client => createSession(client, box.accountId));
 originalOperations = (await db.pool.query('SELECT * FROM installation_operations')).rows;
 app = server();
});

function server(planMode: Mode = 'test-venue-levels', production = false, countryCode = 'ES') {
 return createAccountApp({pool: db.pool, outbox: db.outbox, leaseIssuer: issuer, planMode,
  config: {portalOrigin: origin, production, countryCode, rateKey: db.rateKey, trustedProxyIps: []}});
}
function post(path: string, body: unknown, headers: Record<string, string> = {}) {
 return app.request(origin + '/api/' + path, {
  method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body),
 }, bindings);
}
function attachment(body = suggestion, operationId = randomUUID(), descriptor: Record<string, unknown> = {kind: 'feature-request'},
 action = 'staff-report', issuedAt = Date.now(), sender = box) {
 const signed = sender.proof(action, {version: 1, ...descriptor,
  bodySha256: createHash('sha256').update(body).digest('hex'), bodyBytes: Buffer.byteLength(body)},
 operationId, sender.lease, undefined, issuedAt);
 return {...signed, body};
}
function send(...args: Parameters<typeof attachment>) {
 return post('installations/staff-report', attachment(...args));
}
function read(venueId = box.venueId, session = owner, headers: Record<string, string> = {}) {
 return post('account/country-feature-requests/list', {venueId}, {
  origin, cookie: `__Host-cloud_session=${session.token}`, 'x-csrf-token': session.csrfToken, ...headers,
 });
}
async function expectReply(response: Response, status: number, body: unknown) {
 const actual = await response.json();
 assert.equal(response.status, status, JSON.stringify(actual));
 assert.deepEqual(actual, body);
}
async function noIntake() {
 for (const table of ['country_feature_requests', 'installation_error_reports']) {
  assert.equal((await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 0, table);
 }
 assert.deepEqual((await db.pool.query('SELECT * FROM installation_operations')).rows, originalOperations);
}

async function vote(requestId: string, venueId = box.venueId, session = owner) {
 return post('account/country-feature-requests/vote', {venueId, requestId}, {
  origin, cookie: `__Host-cloud_session=${session.token}`, 'x-csrf-token': session.csrfToken,
 });
}

test('concurrent votes and another venue or successor owner share one organisation vote', async () => {
 await expectReply(await send(), 200, {received: true});
 const {requests: [entry]} = await (await read()).json();
 assert.ok(entry?.id, 'the list exposes a public request ID');
 assert.equal(entry.voteCount, 0);
 assert.equal(entry.voted, false);
 const repeat = {id: entry.id, voteCount: 1, voted: true};
 for (const response of await Promise.all([vote(entry.id), vote(entry.id)])) await expectReply(response, 200, repeat);
 const venue = randomUUID();
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",
  [venue, box.organisationId, box.legalBusinessId]);
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)', [randomUUID(), venue, randomUUID()]);
 await expectReply(await vote(entry.id, venue), 200, repeat);

 const next = await connectedVenue(db, issuer, origin);
 const successor = await transaction(db.pool, client => createSession(client, next.accountId));
 await db.pool.query(`UPDATE organisation_memberships SET account_id=$2, owner_since=clock_timestamp()
  WHERE organisation_id=$1 AND is_owner`, [box.organisationId, next.accountId]);
 await expectReply(await read(venue, successor), 200, {requests: [{...entry, ...repeat}]});
 await expectReply(await vote(entry.id, venue, successor), 200, repeat);
 await expectReply(await read(next.venueId, successor), 200, {requests: [{...entry, voteCount: 1}]});
 await expectReply(await vote(entry.id, next.venueId, successor), 200, {...repeat, voteCount: 2});
});

test('a vote waiting for a hide refuses the newly hidden suggestion', async () => {
 await expectReply(await send(), 200, {received: true});
 const {requests: [entry]} = await (await read()).json();
 let pending: Promise<Response>|undefined;
 await transaction(db.secondPool, async writer => {
  await writer.query('UPDATE country_feature_requests SET hidden_at=clock_timestamp() WHERE public_id=$1', [entry.id]);
  const {rows: [{pid}]} = await writer.query('SELECT pg_backend_pid() AS pid');
  pending = vote(entry.id);
  await waitLock(db.pool, db.schema, 'FROM country_feature_requests f', pid);
 }).catch(async error => { await pending; throw error; });
 await expectReply(await pending!, 404, {error: 'not_found'});
 assert.equal((await db.pool.query('SELECT 1 FROM country_feature_request_votes')).rowCount, 0);
});

test('voting gives the same not found answer for unknown, foreign and hidden requests', async () => {
 const missing = {error: 'not_found'};
 await expectReply(await vote(randomUUID()), 404, missing);
 const {rows} = await db.pool.query(`INSERT INTO country_feature_requests
  (country_code,environment,venue_id,installation_id,operation_id,digest,title,description,hidden_at)
  VALUES ('FR','test',$1,$2,gen_random_uuid(),repeat('a',64),'Foreign','Text',NULL),
   ('ES','test',$1,$2,gen_random_uuid(),repeat('a',64),'Hidden','Text',clock_timestamp()) RETURNING public_id`,
 [box.venueId, box.installationId]);
 for (const row of rows) await expectReply(await vote(row.public_id), 404, missing);
});

test('a paired box sends one country feature request even when two deliveries race', async () => {
 const operation = randomUUID();
 const responses = await Promise.all([send(suggestion, operation), send(suggestion, operation)]);
 for (const response of responses) await expectReply(response, 200, {received: true});
 await expectReply(await send(suggestion + ' ', operation), 409, {error: 'conflict'});
 assert.deepEqual((await db.pool.query('SELECT country_code,environment,venue_id,installation_id,operation_id,title,description FROM country_feature_requests')).rows,
  [{country_code: 'ES', environment: 'test', venue_id: box.venueId, installation_id: box.installationId, operation_id: operation,
   title: 'Shortcuts', description: 'Use the keyboard.\nShow the keys.'}]);
 assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM installation_error_reports')).rows[0].n, 0);
 assert.deepEqual((await db.pool.query('SELECT * FROM installation_operations')).rows, originalOperations);
});

test('a fresh signed retry after handover preserves the first exact feature receipt', async () => {
 const operation = randomUUID();
 const issuedAt = Date.now() - 1000;
 await expectReply(await send(suggestion, operation, undefined, 'staff-report', issuedAt), 200, {received: true});
 const receipt = async () => (await db.pool.query(
  'SELECT to_jsonb(f) AS receipt FROM country_feature_requests f WHERE operation_id=$1', [operation],
 )).rows[0].receipt;
 const first = await receipt();
 assert.equal(first.receipt_body, suggestion);
 assert.equal(first.receipt_owner_id, box.accountId);
 assert.equal(Date.parse(first.reported_at), issuedAt);
 assert.ok(Date.parse(first.received_at) > issuedAt);

 const next = await connectedVenue(db, issuer, origin);
 await db.pool.query(`UPDATE organisation_memberships SET account_id=$2, owner_since=clock_timestamp()
  WHERE organisation_id=$1 AND is_owner`, [box.organisationId, next.accountId]);
 await expectReply(await send(suggestion, operation), 200, {received: true});
 assert.deepEqual(await receipt(), first);
});

test('upgrading and retrying an earlier feature request leaves it without an exact receipt', async () => {
 const old = await migrationRelease(103);
 try {
  await db.pool.query(`DROP SCHEMA "${db.schema}" CASCADE; CREATE SCHEMA "${db.schema}"`);
  await old.migrate(db.pool);
  const {InstallationStore} = await old.registrationModule<typeof import('../../registration/src/installations.ts')>('installations.ts');
  box = await connectedVenue(db, issuer, origin, new InstallationStore(db.pool, issuer, origin));
  const operation = randomUUID();
  await db.pool.query(`INSERT INTO country_feature_requests(country_code,environment,venue_id,installation_id,operation_id,digest,title,description)
   VALUES('ES','test',$1,$2,$3,$4,'Shortcuts','Use the keyboard.'),
    ('ES','test',$1,$2,gen_random_uuid(),$4,'Another suggestion','Another description')`,
  [box.venueId, box.installationId, operation, createHash('sha256').update(suggestion).digest('hex')]);

  await migrate(db.pool);
  const publicIds = async () => (await db.pool.query(
   'SELECT public_id FROM country_feature_requests ORDER BY id',
  )).rows.map(row => row.public_id);
  const ids = await publicIds();
  assert.equal(new Set(ids).size, 2);
  for (const id of ids) assert.match(id, /^[a-f0-9-]{36}$/);
  await expectReply(await send(suggestion, operation), 200, {received: true});
  const {rows: [{receipt}]} = await db.pool.query(
   'SELECT to_jsonb(f) AS receipt FROM country_feature_requests f WHERE operation_id=$1', [operation],
  );
  assert.deepEqual(await publicIds(), ids);
  assert.deepEqual(
   [receipt.receipt_body, receipt.receipt_owner_id, receipt.reported_at, receipt.received_at],
   [null, null, null, null],
  );
 } finally { await old.close(); }
});

test('a feature send requires the named test mode, local country and a current test venue', async () => {
 const unavailable = {error: 'feature_requests_unavailable'};
 app = server('test-venue-levels', true);
 await expectReply(await send(), 403, unavailable);
 app = server('test-free-paid');
 await expectReply(await send(), 403, unavailable);
 app = server();
 await db.pool.query("UPDATE legal_businesses SET country_code='IT' WHERE id=$1", [box.legalBusinessId]);
 await expectReply(await send(), 403, unavailable);
 await db.pool.query("UPDATE legal_businesses SET country_code='ES' WHERE id=$1", [box.legalBusinessId]);
 await db.pool.query('UPDATE installations SET portal_removed_at=clock_timestamp() WHERE id=$1', [box.installationId]);
 await expectReply(await send(), 403, unavailable);
 await db.pool.query('UPDATE installations SET portal_removed_at=NULL WHERE id=$1', [box.installationId]);
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1", [box.venueId]);
 const now = Date.now();
 box.lease = issuer.issue({origin, leaseId: randomUUID(), installationId: box.installationId, venueId: box.venueId,
  environment: 'production', publicKey: box.installationKey, issuedAt: now, expiresAt: now + 60000});
 await expectReply(await send(), 403, unavailable);
 await noIntake();
});

test('a feature send refuses a tampered attachment, an expired proof, a revoked box and a browser Origin', async () => {
 const valid = attachment(suggestion);
 await expectReply(await post('installations/staff-report', {...valid, body: suggestion + ' '}), 401, {error: 'invalid_proof'});
 await expectReply(await post('installations/staff-report', {...valid, body: suggestion.replace('Use', 'See')}), 401, {error: 'invalid_proof'});
 await expectReply(await send(suggestion, randomUUID(), undefined, 'staff-report', Date.now() - 61000), 401, {error: 'invalid_proof'});
 await expectReply(await post('installations/staff-report', valid, {origin}), 403, {error: 'forbidden'});
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [box.installationId]);
 await expectReply(await post('installations/staff-report', valid), 403, {error: 'revoked'});
 await noIntake();
});

test('a feature request accepts only bounded title and description text', async () => {
 const invalid = [
  '{"title":"A","title":"B","description":"C"}',
  '{"title":"A","description":"B","logs":[]}',
  '{"title":" ","description":"B"}',
  '{"title":"\u200b","description":"B"}',
  '{"title":"A","description":" "}',
  '{"title":"A","description":"\u200d"}',
  '{"title":"A\u202e","description":"B"}',
  '{"title":"A","description":"B\u202e"}',
  '{"title":"A\\nB","description":"C"}',
  '{"title":"A","description":"B\\u0000"}',
  '{"title":"A","description":"B\\ud800"}',
  JSON.stringify({title: '😀'.repeat(121), description: 'C'}),
  JSON.stringify({title: 'A', description: '😀'.repeat(2001)}),
 ];
 for (const body of invalid) {
  // Each invalid attachment uses the normal per-box allowance.
  await db.pool.query('DELETE FROM account_rate_limits');
  await expectReply(await send(body), 400, {error: 'invalid_input'});
 }
 await noIntake();
 await expectReply(await send(JSON.stringify({title: '😀'.repeat(120), description: '\t' + '😀'.repeat(1998) + '\n'})), 200, {received: true});
});

test('feature and staff limits are independent, and an unclassified descriptor costs a staff slot', async () => {
 for (let i = 0; i < 5; i++) await expectReply(await send(), 200, {received: true});
 assert.equal((await send()).status, 429);
 await expectReply(await send(bug, randomUUID(), {kind: 'unknown'}), 401, {error: 'invalid_proof'});
 for (let i = 0; i < 9; i++) await expectReply(await send(bug, randomUUID(), {}), 200, {received: true});
 assert.equal((await send(bug, randomUUID(), {})).status, 429);
 const other = await connectedVenue(db, issuer, origin);
 await expectReply(await send(suggestion, randomUUID(), undefined, 'staff-report', Date.now(), other), 200, {received: true});
});

test('feature and bug operations conflict in both directions without weakening ordinary production bug intake', async () => {
 const feature = randomUUID(), staff = randomUUID(), auto = randomUUID(), description = randomUUID();
 await expectReply(await send(suggestion, feature), 200, {received: true});
 await expectReply(await send(bug, staff, {}), 200, {received: true});
 for (const [operation, status] of [[feature, 409], [auto, 200]] as const) {
  const response = await post('installations/error-report', box.proof('error-report', automatic, operation, box.lease));
  await expectReply(response, status, status === 200 ? {accepted: true} : {error: 'conflict'});
 }
 const body = JSON.stringify({reportId: staff, description: 'Additional details'});
 for (const [operation, status] of [[feature, 409], [description, 200]] as const) {
  const response = await post('installations/staff-description', attachment(body, operation, {}, 'staff-description'));
  await expectReply(response, status, status === 200 ? {received: true} : {error: 'conflict'});
 }
 await expectReply(await post('installations/staff-description', attachment(body, randomUUID(), undefined, 'staff-description')),
  401, {error: 'invalid_proof'});
 await expectReply(await send(bug, feature, {}), 409, {error: 'conflict'});
 for (const operation of [staff, auto, description]) await expectReply(await send(suggestion, operation), 409, {error: 'conflict'});
 app = server('test-venue-levels', true);
 await expectReply(await send(bug, randomUUID(), {}), 200, {received: true});
});

test('the country list returns the newest 50 visible requests with only public text and vote fields', async () => {
 await expectReply(await read(), 200, {requests: []});
 const other = await connectedVenue(db, issuer, origin);
 const otherOwner = await transaction(db.pool, client => createSession(client, other.accountId));
 const {rows: seeds} = await db.pool.query(`INSERT INTO country_feature_requests(country_code,environment,venue_id,installation_id,operation_id,digest,title,description,hidden_at)
  SELECT 'ES','test',$1,$2,gen_random_uuid(),repeat('a',64),'Title '||n,'Description '||n,
   CASE WHEN n=52 THEN clock_timestamp() END FROM generate_series(1,52) n RETURNING title,public_id`,
 [box.venueId, box.installationId]);
 app = server('test-venue-levels', false, 'IT');
 await db.pool.query("UPDATE legal_businesses SET country_code='IT' WHERE id=$1", [other.legalBusinessId]);
 await expectReply(await send(suggestion, randomUUID(), undefined, 'staff-report', Date.now(), other), 200, {received: true});
 await db.pool.query("UPDATE legal_businesses SET country_code='ES' WHERE id=$1", [other.legalBusinessId]);
 app = server();
 await expectReply(await read(other.venueId, otherOwner), 200, {
  requests: Array.from({length: 50}, (_, i) => {
   const title = `Title ${51-i}`;
   return {id: seeds.find(row => row.title === title).public_id, title, description: `Description ${51-i}`, voteCount: 0, voted: false};
  }),
 });
});

test('the country list requires a live scoped owner with an eligible venue', async () => {
 const other = await connectedVenue(db, issuer, origin);
 const denied = {error: 'permission_denied'};
 async function venueCards() {
  const reply = await app.request(origin + '/api/account/installations', {headers: {cookie: `__Host-cloud_session=${owner.token}`}}, bindings);
  assert.equal(reply.status, 200);
  const {installations} = await reply.json() as {installations: {venueId: string; countryFeatureRequestsAvailable?: true}[]};
  return installations;
 }
 async function offered() {
  const card = (await venueCards()).find(installation => installation.venueId === box.venueId);
  assert.ok(card, 'the venue still has a card');
  return card.countryFeatureRequestsAvailable;
 }
 assert.equal(await offered(), true);
 app = server('existing');
 assert.equal(await offered(), undefined, 'other plan mode');
 app = server('test-venue-levels', true);
 assert.equal(await offered(), undefined, 'production service');
 app = server();
 await expectReply(await read(other.venueId), 403, denied);
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1", [box.venueId]);
 await expectReply(await read(), 403, denied);
 await db.pool.query("UPDATE venues SET environment='test' WHERE id=$1", [box.venueId]);
 await db.pool.query("UPDATE legal_businesses SET country_code='IT' WHERE id=$1", [box.legalBusinessId]);
 await expectReply(await read(), 403, denied);
 assert.equal(await offered(), undefined, 'another country');
 await db.pool.query("UPDATE legal_businesses SET country_code='ES' WHERE id=$1", [box.legalBusinessId]);
 await db.pool.query('UPDATE installations SET portal_removed_at=clock_timestamp() WHERE id=$1', [box.installationId]);
 await expectReply(await read(), 403, denied);
 assert.equal(await offered(), undefined, 'removed box');
 await db.pool.query('UPDATE installations SET portal_removed_at=NULL,revoked_at=clock_timestamp() WHERE id=$1', [box.installationId]);
 await expectReply(await read(), 403, denied);
 assert.equal(await offered(), undefined, 'revoked box');
 await db.pool.query('UPDATE installations SET revoked_at=NULL WHERE id=$1', [box.installationId]);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE organisation_id=$1', [box.organisationId]);
 await expectReply(await read(), 403, denied);
 assert.equal(await offered(), undefined, 'venue member without ownership');
 await db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE organisation_id=$1', [box.organisationId]);
 await setRecoveryScope(db.pool, box.accountId);
 await expectReply(await read(), 403, denied);
 assert.equal((await venueCards()).some(installation => installation.venueId === box.venueId), false, 'recovery scope excludes the venue');
 app = server('test-free-paid');
 await expectReply(await read(), 404, {error: 'not_found'});
 app = server('test-venue-levels', true);
 await expectReply(await read(), 404, {error: 'not_found'});
});

test('the country list checks browser proof and shares its account allowance with voting', async () => {
 await expectReply(await read(), 200, {requests: []});
 assert.equal((await read(box.venueId, owner, {cookie: ''})).status, 401);
 assert.equal((await read(box.venueId, owner, {'x-csrf-token': ''})).status, 403);
 assert.equal((await read(box.venueId, owner, {origin: 'https://elsewhere.example.test'})).status, 403);
 for (let i = 1; i < 30; i++) await expectReply(await read(), 200, {requests: []});
 assert.equal((await read()).status, 429);
 assert.equal((await vote(randomUUID())).status, 429);
});

test('feature send and list can finish while setup edits the business name', async t => {
 for (const [name, request, reply] of [
  ['list', () => read(), {requests: []}],
  ['send', () => send(), {received: true}],
 ] as const) {
  await t.test(name, async () => {
   const business = await db.secondPool.connect();
   let pending: Promise<Response>|undefined;
   try {
    await business.query('BEGIN');
    await business.query("UPDATE legal_businesses SET name='Cafe Sol Renovated' WHERE id=$1", [box.legalBusinessId]);
    const {rows: [{pid}]} = await business.query('SELECT pg_backend_pid() AS pid');
    let complete = false;
    pending = Promise.resolve(request()).finally(() => { complete = true; });
    const deadline = performance.now() + 5000;
    while (!complete && performance.now() < deadline) {
     const blocked = await db.pool.query(
      'SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))', [db.schema, pid]);
     assert.equal(blocked.rowCount, 0, `${name} must not wait for the business edit before releasing the venue lock`);
     if (!complete) await delay(10);
    }
    assert.ok(complete, `${name} must finish with the business edit uncommitted`);
    await expectReply(await pending, 200, reply);
   } finally {
    await business.query('ROLLBACK');
    business.release();
    await pending?.catch(() => {});
   }
  });
 }
});

test('current test venue owners can post and read anonymous country comments', async () => {
 await expectReply(await send(), 200, {received: true});
 const {requests: [entry]} = await (await read()).json();
 const other = await connectedVenue(db, issuer, origin);
 const otherOwner = await transaction(db.pool, client => createSession(client, other.accountId));
 const params = {venueId: box.venueId, requestId: entry.id};
 const comment = (action: 'list' | 'post', body: unknown, session = owner) =>
  post(`account/country-feature-requests/comments/${action}`, body, {
   origin, cookie: `__Host-cloud_session=${session.token}`, 'x-csrf-token': session.csrfToken,
  });
 await expectReply(await comment('list', params), 200, {comments: []});
 await expectReply(await comment('post', {...params, text: 'Not my venue'}, otherOwner), 403, {error: 'permission_denied'});
 for (const text of [' \n ', 'x'.repeat(2001), '\u0000', '\u200b', 'bell\u0007', 'direction\u202e']) {
  await expectReply(await comment('post', {...params, text}), 400, {error: 'invalid_input'});
 }
 const text = '<b>Keyboard shortcuts</b>\nFor the whole team.';
 const created = await comment('post', {...params, text: `  ${text}  `});
 const reply = await created.json();
 assert.equal(created.status, 200, JSON.stringify(reply));
 assert.match(reply.id, /^[a-f0-9-]{36}$/);
 assert.deepEqual(reply, {id: reply.id, text});
 await expectReply(await comment('list', {...params, venueId: other.venueId}, otherOwner), 200, {comments: [reply]});

 await db.pool.query('UPDATE country_feature_requests SET hidden_at=clock_timestamp() WHERE public_id=$1', [entry.id]);
 const {rows: [{public_id: foreign}]} = await db.pool.query(`INSERT INTO country_feature_requests
  (country_code,environment,venue_id,installation_id,operation_id,digest,title,description)
  VALUES ('FR','test',$1,$2,gen_random_uuid(),repeat('a',64),'Foreign','Text') RETURNING public_id`,
 [box.venueId, box.installationId]);
 for (const requestId of [entry.id, foreign, randomUUID()]) {
  await expectReply(await comment('list', {...params, requestId}), 404, {error: 'not_found'});
  await expectReply(await comment('post', {...params, requestId, text}), 404, {error: 'not_found'});
 }
});
