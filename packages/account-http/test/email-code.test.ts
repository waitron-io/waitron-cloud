import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, randomUUID, sign} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import type {HttpBindings} from '@hono/node-server';
import {Pool} from 'pg';
import {SignupStore} from '@waitron-cloud/registration';
import {createAccountApp} from '../src/app.ts';
import {accountHttpConfig, type AccountHttpConfig} from '../src/config.ts';
import {database, emailLoginPolicy, signupVerification} from './fixtures.ts';

const origin = 'https://cloud.example.test', email = 'owner@example.test', password = 'A long enough café password';
let db: Awaited<ReturnType<typeof database>>, app: ReturnType<typeof createAccountApp>;
type Ask = {email?: string; token?: unknown; locale?: unknown; turnstileToken?: string; setupPairing?: unknown};
type Code = {token: string; expiresAt: string; resendInSeconds: number};

before(async () => { db = await database(); });
after(async () => db?.close());
beforeEach(async () => { await resetSchema(db.pool); app = createApp(); });
/** Tests that reach the daily counts lift the hourly one, which stops at five. */
function createApp(change: Partial<AccountHttpConfig> = {}, turnstileFetch?: typeof fetch, pool = db.pool, extra: Partial<Parameters<typeof createAccountApp>[0]> = {}) {
  return createAccountApp({pool, outbox: db.outbox, planMode: 'existing', turnstileFetch,
    factor: {keys: null, policy: emailLoginPolicy},
    config: {...accountHttpConfig({NODE_ENV: 'production', CLOUD_PORTAL_ORIGIN: origin, CLOUD_HTTP_RATE_KEY: db.rateKey,
      CLOUD_DEMO_PAIRING: 'true', CLOUD_PREPARATION_PAIRING: 'true'}), signupLimits: {requestsPerHour: 1000}, ...change}, ...extra});
}
const request = (path: string, body: unknown, {target = app, peer = '192.0.2.1', headers = {}}: {target?: typeof app; peer?: string; headers?: Record<string, string>} = {}) =>
  target.request(origin + path, {method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)},
    {incoming: {socket: {remoteAddress: peer}}} as HttpBindings);
const post = (path: string, body: unknown, options: Parameters<typeof request>[2] = {}) =>
  request('/api/account' + path, body, {...options, headers: {origin, ...options.headers}});

async function openBox() {
  const keys = generateKeyPairSync('ed25519'), requestId = randomUUID(), state = randomBytes(32).toString('base64url');
  const publicKey = keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url');
  const codeChallenge = createHash('sha256').update('verifier').digest('base64url');
  const bytes = Buffer.from(JSON.stringify(['waitron-cloud-pair-v5', origin, 'start', requestId, publicKey, 'test', Date.now(),
    ['https://waitron.local/cloud/pairing/callback', state, codeChallenge]]));
  // Each box has its own connection, so the count of box starts never gets in the way.
  const started = await request('/api/pairing/start', {payload: bytes.toString('base64url'), signature: sign(null, bytes, keys.privateKey).toString('base64url')},
    {peer: '203.0.113.' + (1 + randomBytes(1)[0]! % 250)});
  assert.equal(started.status, 200);
  return {requestId, state, codeChallenge};
}
let box: Awaited<ReturnType<typeof openBox>>;
beforeEach(async () => { box = await openBox(); });
const ask = (body: Ask = {}, options?: Parameters<typeof post>[2]) => post('/email-code/request', {email, setupPairing: box, ...body}, options);
async function asked(body?: Ask, options?: Parameters<typeof post>[2]): Promise<Code> {
  const reply = await ask(body, options);
  assert.equal(reply.status, 202, await reply.clone().text());
  return reply.json();
}
async function refused(reply: Response, status: number, error: string) {
  assert.deepEqual([reply.status, await reply.json()], [status, {error}]);
}
async function mails() {
  const {rows} = await db.pool.query("SELECT * FROM email_outbox WHERE kind='email_code' ORDER BY created_at");
  return rows.map(row => db.outbox.open(row) as {email: string; token: string; code: string; expiresAt: string; locale: string});
}
/** Moves every code back in time, as if this long had passed since it was asked for. */
const later = (seconds: number) => db.pool.query(`UPDATE cloud_email_codes SET created_at=created_at-$1*interval '1 second',
  sent_at=sent_at-$1*interval '1 second',expires_at=expires_at-$1*interval '1 second'`, [seconds]);
async function waitingOnLocks(wanted: number) {
  const waiting = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'";
  for (const until = performance.now() + 5000; (await db.secondPool.query(waiting, [db.schema])).rows[0].n < wanted;) {
    assert.ok(performance.now() < until, `${wanted} calls wait on the code`);
    await delay(10);
  }
}
const count = async (table: string) => (await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
async function account(address = email) {
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request(address);
  await signup.completeAccount((await signupVerification(db, address)).token, {password});
}

test('asking emails a six-digit code that lasts 30 minutes, and hands the browser its token', async () => {
  const reply = await asked({email: ' Owner@Example.test ', locale: 'es'});
  assert.match(reply.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(reply.resendInSeconds, 60);
  assert.ok(Math.abs(Date.parse(reply.expiresAt) - Date.now() - 30 * 60_000) < 10_000);
  const [mail, ...others] = await mails();
  assert.equal(others.length, 0);
  assert.match(mail!.code, /^[0-9]{6}$/);
  assert.deepEqual(mail, {email, token: reply.token, code: mail!.code, expiresAt: reply.expiresAt, locale: 'es'});
  assert.equal(JSON.stringify(reply).includes(mail!.code), false, 'only the email holds the code');
});

test('ask answers alike for an account, a new address and an address outside the pilot', async () => {
  await account();
  const pilot = createApp({signupEmail: email});
  const answer = async (address: string, target: typeof app, token?: string) => {
    const started = performance.now(), reply = await ask({email: address, ...(token ? {token} : {})}, {target});
    assert.ok(performance.now() - started >= 295, `${address} must wait as long as the others`);
    const headers = Object.fromEntries(reply.headers); delete headers.date;
    const body = await reply.text(), parsed = JSON.parse(body);
    const hidden = parsed.token ? body.replace(parsed.token, 'TOKEN').replace(parsed.expiresAt, 'TIME').replace(/(resendInSeconds":)5\d}/, '$1SOON}') : body;
    return {token: parsed.token as string | undefined, seen: {status: reply.status, body: hidden, length: body.length, headers}};
  };
  const people = [[email, app], ['new@example.test', app], ['stranger@example.test', pilot]] as const;
  const journeys = [];
  for (const [address, target] of people) {
    const first = await answer(address, target);
    const soon = await answer(address, target, first.token);
    await later(61);
    const again = await answer(address, target, first.token);
    const [second, third, fourth] = [await answer(address, target), await answer(address, target), await answer(address, target)];
    assert.equal(again.token, first.token);
    journeys.push([first, soon, again, second, third, fourth].map(({seen}) => seen));
  }
  assert.deepEqual(journeys[0]!.map(({status}) => status), [202, 202, 202, 202, 202, 429]);
  assert.equal(journeys[0]![0]!.body, '{"token":"TOKEN","expiresAt":"TIME","resendInSeconds":60}');
  assert.deepEqual(journeys[1], journeys[0]);
  assert.deepEqual(journeys[2], journeys[0]);
  const sent = (await mails()).map(mail => mail.email);
  assert.deepEqual([...new Set(sent)].sort(), ['new@example.test', email]);
  assert.equal(sent.length, 8);
  await asked({}, {target: pilot, peer: '192.0.2.2'});
  assert.equal((await mails()).length, 9, 'the pilot owner is emailed');
});

test('the same browser gets the same code again, with the tries it has left', async () => {
  const first = await asked();
  await db.pool.query('UPDATE cloud_email_codes SET attempts=7');
  await later(61);
  const again = await asked({token: first.token});
  assert.equal(again.token, first.token);
  assert.equal(again.resendInSeconds, 60);
  assert.equal(Date.parse(again.expiresAt), Date.parse(first.expiresAt) - 61_000, 'the code keeps its own end');
  const [one, two] = await mails();
  assert.equal(two!.code, one!.code);
  const {rows} = await db.pool.query('SELECT attempts FROM cloud_email_codes');
  assert.deepEqual(rows, [{attempts: 7}]);
});

test('asking again within 60 seconds sends nothing and says how long is left', async () => {
  const first = await asked();
  await later(20);
  const again = await asked({token: first.token});
  assert.equal(again.token, first.token);
  assert.ok(again.resendInSeconds > 30 && again.resendInSeconds <= 40, String(again.resendInSeconds));
  assert.equal((await mails()).length, 1);
});

test('two presses at once after the wait send one email', async () => {
  const {token} = await asked();
  await later(61);
  const blocker = await db.secondPool.connect();
  let both: Promise<Code[]> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM cloud_email_codes FOR UPDATE');
    both = Promise.all([asked({token}), asked({token})]);
    await waitingOnLocks(2);
  } finally { await blocker.query('COMMIT'); blocker.release(); }
  const replies = await both;
  assert.deepEqual(replies.map(reply => reply.token), [token, token]);
  assert.equal((await mails()).length, 2);
});

for (const [name, change] of [
  ['its 30 minutes are over', () => later(1801)],
  ['it had ten wrong tries', () => db.pool.query('UPDATE cloud_email_codes SET attempts=10')],
  ['it was accepted', () => db.pool.query('UPDATE cloud_email_codes SET proved_at=clock_timestamp()')],
  ['it was used', () => db.pool.query('UPDATE cloud_email_codes SET consumed_at=clock_timestamp()')],
] as const) test(`a code is replaced once ${name}`, async () => {
  const first = await asked();
  await change();
  const next = await asked({token: first.token});
  assert.notEqual(next.token, first.token);
  assert.equal((await mails()).length, 2);
});

test('a token never carries over to another address', async () => {
  const first = await asked(), other = await asked({email: 'other@example.test', token: first.token});
  assert.notEqual(other.token, first.token);
  assert.deepEqual((await mails()).map(mail => [mail.email, mail.token]), [[email, first.token], ['other@example.test', other.token]]);
});

test('a changed secret makes a new code, counted as new', async () => {
  const changed = createApp({rateKey: randomBytes(32).toString('hex')});
  const tokens = new Set<string>();
  // The counts are kept under the same secret, so the new one starts its own.
  let {token} = await asked();
  for (let i = 0; i < 3; i++) {
    tokens.add(token);
    if (i) await db.pool.query('UPDATE cloud_email_codes SET attempts=10');
    ({token} = await asked({token}, {target: changed}));
    assert.equal(tokens.has(token), false);
  }
  await refused(await ask({}, {target: changed}), 429, 'email_code_limited');
});

test('the fourth new code of the day is refused, and an email sent again is not one of the three', async () => {
  const {token} = await asked();
  await later(61);
  await asked({token});
  await asked(); await asked();
  await refused(await ask(), 429, 'email_code_limited');
  assert.equal((await mails()).length, 4);
  // The refusals above cost nothing, so the browser's own code can still be sent a fifth time.
  await refused(await ask(), 429, 'email_code_limited');
  await later(61);
  await asked({token});
  await later(61);
  await refused(await ask({token}), 429, 'email_code_limited');
  assert.equal((await mails()).length, 5);
  assert.equal((await asked({email: 'other@example.test'})).resendInSeconds, 60, 'another address has its own count');
});

test('the sixth email of the day for one connection and address is refused, however it was asked for', async () => {
  const {token} = await asked();
  for (let sent = 1; sent < 5; sent++) { await later(61); await asked({token}); }
  await later(61);
  await refused(await ask({token}), 429, 'email_code_limited');
  await refused(await ask(), 429, 'email_code_limited');
  assert.equal((await mails()).length, 5);
});

test('one connection at its limit, another still gets a code, until the address has had ten', async () => {
  for (let i = 0; i < 3; i++) await asked();
  for (let i = 0; i < 3; i++) await refused(await ask(), 429, 'email_code_limited');
  for (const peer of ['192.0.2.2', '192.0.2.3']) for (let i = 0; i < 3; i++) await asked({}, {peer});
  const {token} = await asked({}, {peer: '192.0.2.4'});
  assert.equal((await mails()).length, 10);
  await refused(await ask({}, {peer: '192.0.2.5'}), 429, 'email_code_limited');
  await later(61);
  await refused(await ask({token}, {peer: '192.0.2.4'}), 429, 'email_code_limited');
  assert.equal((await mails()).length, 10);
  await asked({email: 'other@example.test'}, {peer: '192.0.2.5'});
});

test('the counts start again at midnight UTC', async t => {
  for (let i = 0; i < 3; i++) await asked();
  await refused(await ask(), 429, 'email_code_limited');
  // This connection finds the test's own clock before the real one, set to just after the next midnight.
  await db.pool.query(`CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT pg_catalog.clock_timestamp()
    +(date_trunc('day',pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')+interval '1 day 1 second'-pg_catalog.clock_timestamp() AT TIME ZONE 'UTC') $$`);
  const pool = new Pool({connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${db.schema},pg_catalog`});
  t.after(() => pool.end());
  await db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at+interval '1 day',expires_at=expires_at+interval '1 day'");
  await asked({}, {target: createApp({}, undefined, pool)});
  assert.equal((await db.pool.query('SELECT max(created_at)-min(created_at)>interval \'0\' AS moved FROM cloud_email_codes')).rows[0].moved, true);
});

test('five requests an hour for each connection, new and repeated together, with today\'s sign-up requests', async () => {
  const limited = createApp({signupLimits: undefined});
  assert.equal((await post('/signup/request', {email: 'other@example.test'}, {target: limited})).status, 202);
  const {token} = await asked({}, {target: limited});
  for (let i = 0; i < 3; i++) await asked({token}, {target: limited});
  const reply = await ask({token}, {target: limited});
  assert.ok(Number(reply.headers.get('retry-after')) > 3500);
  await refused(reply, 429, 'signup_rate_limited');
  await asked({}, {target: limited, peer: '192.0.2.2'});
});

test('the browser check comes first, and its twenty tries count with today\'s', async () => {
  let action = 'email_code', checks = 0;
  const checked = createApp({turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}},
    async () => { checks++; return Response.json({success: action !== 'refuse', hostname: 'cloud.example.test', action}); });
  await refused(await ask({}, {target: checked}), 400, 'browser_check_failed');
  assert.equal(checks, 0);
  for (action of ['refuse', 'signup']) await refused(await ask({turnstileToken: randomUUID()}, {target: checked}), 400, 'browser_check_failed');
  assert.equal(await count('cloud_email_codes'), 0);
  action = 'email_code';
  const turnstileToken = randomUUID();
  await asked({turnstileToken}, {target: checked});
  await refused(await ask({turnstileToken}, {target: checked}), 400, 'browser_check_failed');
  action = 'signup';
  for (let i = 4; i < 20; i++) assert.equal((await post('/signup/request', {email: `n${i}@example.test`, turnstileToken: randomUUID()}, {target: checked})).status, 202);
  action = 'email_code';
  await refused(await ask({turnstileToken: randomUUID()}, {target: checked}), 429, 'rate_limited');
  await asked({turnstileToken: randomUUID()}, {target: checked, peer: '192.0.2.2'});
});

test('only a live request can ask, and an ended one is told so', async () => {
  const live = box;
  for (const [setupPairing, error] of [
    [undefined, 'invalid_input'], ['x', 'invalid_input'], [{...live, extra: 'x'}, 'invalid_input'],
    [{...live, requestId: randomUUID()}, 'pairing_unavailable'], [{...live, state: 'x'.repeat(43)}, 'pairing_unavailable'],
    [{...live, codeChallenge: 'x'.repeat(43)}, 'pairing_unavailable'],
  ] as const) await refused(await ask({setupPairing}), 400, error);
  await db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
  await refused(await ask(), 400, 'pairing_expired');
  box = await openBox();
  assert.equal((await post('/pairing/cancel', {requestId: box.requestId, state: box.state})).status, 200);
  await refused(await ask(), 400, 'pairing_expired');
  assert.equal(await count('cloud_email_codes'), 0);
  assert.equal((await mails()).length, 0);
});

test('a request that somebody signed in to cannot ask', async () => {
  await account();
  await db.pool.query(`INSERT INTO cloud_sessions(token_hash,csrf_hash,account_id,created_at,last_seen_at,absolute_expires_at)
    SELECT $1,$1,id,clock_timestamp(),clock_timestamp(),clock_timestamp()+interval '1 hour' FROM cloud_accounts`, ['a'.repeat(64)]);
  await db.pool.query('UPDATE setup_pairing_attempts SET cloud_account_id=(SELECT account_id FROM cloud_sessions),cloud_session_id=(SELECT id FROM cloud_sessions),cloud_security_revision=0');
  await refused(await ask(), 400, 'pairing_unavailable');
});

test('a request with other fields, or from another page, is refused', async () => {
  for (const body of [{email: 'nobody'}, {token: 'short'}, {token: 7}, {locale: 'fr'}, {password: 'x'} as Ask]) await refused(await ask(body), 400, 'invalid_input');
  await refused(await ask({}, {headers: {origin: 'https://other.example.test'}}), 403, 'forbidden');
  assert.equal((await app.request(origin + '/api/account/email-code/request', {}, {incoming: {socket: {remoteAddress: '192.0.2.1'}}} as HttpBindings)).status, 405);
  await refused(await post('/email-code/other', {}), 404, 'not_found');
  await refused(await ask({}, {target: createApp({demoPairing: false, preparationPairing: false})}), 404, 'not_found');
});

test('neither the code nor the token is logged, or stored where it can be read', async t => {
  const logged: unknown[] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, method, (...args: unknown[]) => { logged.push(args); });
  const {token} = await asked();
  await later(61); await asked({token});
  const {code} = (await mails())[0]!;
  assert.deepEqual(logged, []);
  const {rows: tables} = await db.pool.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema()');
  for (const {tablename} of tables) {
    const {rows} = await db.pool.query(`SELECT to_jsonb(r)-'created_at'-'sent_at'-'expires_at'-'available_at' AS kept, r::text AS text FROM ${tablename} r`);
    assert.equal(rows.some(row => row.text.includes(token)), false, tablename);
    assert.equal(rows.some(row => JSON.stringify(row.kept).includes(code)), false, tablename);
  }
  const stored = (await db.pool.query('SELECT token_hash,code_hash FROM cloud_email_codes')).rows[0];
  const digests = [token, code, db.rateKey].map(value => createHash('sha256').update(value).digest('hex'));
  assert.equal(stored.token_hash, digests[0]);
  assert.equal(digests.includes(stored.code_hash), false, 'the code is stored only together with its token');
});

test('the token alone makes no account, and neither do token and code, through any route there is today', async () => {
  const {token} = await asked(), {code} = (await mails())[0]!;
  await refused(await post('/signup/complete', {token, password}), 400, 'link_unavailable');
  await refused(await post('/password-reset/complete', {token, password}), 400, 'link_unavailable');
  await refused(await post('/login/email', {challengeToken: token, code}), 401, 'credentials_invalid');
  await refused(await post('/login/email', {challengeToken: token, code, setupPairing: box}), 401, 'credentials_invalid');
  await refused(await post('/login', {email, password}), 401, 'credentials_invalid');
  assert.deepEqual([await count('cloud_accounts'), await count('cloud_sessions')], [0, 0]);
});

// Checking the code.
const check = (body: Record<string, unknown>, options?: Parameters<typeof post>[2]) => post('/email-code/check', {setupPairing: box, ...body}, options);
const attempts = async () => (await db.pool.query('SELECT attempts FROM cloud_email_codes ORDER BY created_at')).rows.map(row => row.attempts);
/** A code asked for from this browser, with the six digits that only the email shows. */
async function emailed(address = email, options?: Parameters<typeof post>[2]) {
  const {token} = await asked({email: address}, options);
  const mail = (await mails()).find(item => item.token === token);
  return {token, code: mail!.code};
}
const wrongFor = (code: string, step = 1) => ((Number(code) + step) % 1_000_000).toString().padStart(6, '0');
async function proved(address = email, options?: Parameters<typeof post>[2]) {
  const {token, code} = await emailed(address, options), reply = await check({token, code}, options);
  assert.equal(reply.status, 200, await reply.clone().text());
  return {token, code};
}
async function says(reply: Response, status: number, body: unknown) {
  assert.deepEqual([reply.status, await reply.json()], [status, body]);
}
const savedPasskey = () => db.pool.query(`WITH person AS (INSERT INTO cloud_passkey_users(account_id,user_handle) SELECT id,sha256($2::text::bytea) FROM cloud_accounts RETURNING account_id)
  INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up) SELECT $1,account_id,$2,$3,0,'multiDevice',true FROM person`, [randomUUID(), randomBytes(32).toString('base64url'), Buffer.from([1, 2, 3])]);

test('the right code says whether the address has an account, and whether that has a passkey', async () => {
  await says(await check(await emailed('new@example.test')), 200, {email: 'new@example.test', account: false});
  await account();
  await says(await check(await emailed()), 200, {email, account: true, passkey: false});
  await savedPasskey();
  await says(await check(await emailed()), 200, {email, account: true, passkey: true});
});

test('until the right code is entered, every address gets the same answers after the same wait', async () => {
  await account();
  await savedPasskey();
  const pilot = createApp({signupEmail: email}), journeys = [];
  for (const [address, target] of [[email, app], ['new@example.test', app], ['stranger@example.test', pilot]] as const) {
    const {token} = await asked({email: address}, {target}), known = (await mails()).find(mail => mail.token === token)?.code;
    const seen = [], wrong = wrongFor(known ?? '000000');
    for (const [path, body, before] of [['check', {code: wrong}, 0], ['check', {}, 1], ['password', {password}, 1],
      ['check', {code: wrong}, 9], ['check', {code: wrong}, 10], ['check', {}, 10], ['password', {password}, 10]] as const) {
      await db.pool.query('UPDATE cloud_email_codes SET attempts=$1', [before]);
      const started = performance.now(), reply = await post(`/email-code/${path}`, {token, setupPairing: box, ...body}, {target});
      assert.ok(performance.now() - started >= 295, `${address} must wait as long as the others`);
      const headers = Object.fromEntries(reply.headers); delete headers.date;
      seen.push({status: reply.status, body: await reply.text(), headers});
    }
    journeys.push(seen);
  }
  const wrong = '{"error":"email_code_invalid"}', ended = '{"error":"email_code_ended"}';
  assert.deepEqual(journeys[0]!.map(({status, body}) => [status, body]), [wrong, wrong, wrong, ended, ended, ended, ended].map(body => [400, body]));
  assert.deepEqual(journeys[1], journeys[0]);
  assert.deepEqual(journeys[2], journeys[0]);
});

test('ten wrong tries end the code, whoever sends them, and a resend gives none back', async () => {
  const {token, code} = await emailed();
  for (let i = 1; i <= 6; i++) await refused(await check({token, code: wrongFor(code, i)}, {peer: `192.0.2.${i}`}), 400, 'email_code_invalid');
  await later(61);
  assert.equal((await asked({token})).token, token);
  for (let i = 7; i <= 9; i++) await refused(await check({token, code: wrongFor(code, i)}), 400, 'email_code_invalid');
  await refused(await check({token, code: wrongFor(code)}), 400, 'email_code_ended');
  await refused(await check({token, code}), 400, 'email_code_ended');
  assert.deepEqual(await attempts(), [10]);
});

test('no refusal carries the address', async () => {
  await account();
  const {token, code} = await emailed(), live = box, bodies: string[] = [];
  const refusal = async (body: Record<string, unknown>) => { const reply = await check(body); assert.equal(reply.status, 400); bodies.push(await reply.text()); };
  await refusal({token, code: wrongFor(code)});
  await refusal({token});
  await refusal({token, code, email});
  await refusal({token, code, setupPairing: {...live, state: 'x'.repeat(43)}});
  assert.equal((await check({token, code})).status, 200);
  await refusal({token, setupPairing: {...live, state: 'x'.repeat(43)}});
  await db.pool.query('UPDATE cloud_email_codes SET consumed_at=clock_timestamp()');
  await refusal({token});
  await db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
  await refusal({token});
  box = await openBox();
  const late = await emailed();
  await later(1801);
  await refusal(late);
  assert.deepEqual(bodies, ['email_code_invalid', 'email_code_invalid', 'invalid_input', 'pairing_unavailable', 'pairing_unavailable', 'email_code_ended', 'pairing_expired', 'email_code_ended']
    .map(error => JSON.stringify({error})));
});

test('the right code still works on the tenth try', async () => {
  const {token, code} = await emailed();
  await db.pool.query('UPDATE cloud_email_codes SET attempts=9');
  await says(await check({token, code}), 200, {email, account: false});
});

test('tries sent at once cannot pass ten', async () => {
  const {token, code} = await emailed(), blocker = await db.secondPool.connect();
  let all: Promise<Response[]> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('UPDATE cloud_email_codes SET attempts=7');
    all = Promise.all(Array.from({length: 6}, (_, i) => check({token, code: wrongFor(code, i + 1)})));
    await waitingOnLocks(6);
  } finally { await blocker.query('COMMIT'); blocker.release(); }
  const bodies = (await Promise.all((await all).map(reply => reply.json()))).map(body => body.error).sort();
  assert.deepEqual(bodies, [...Array(4).fill('email_code_ended'), ...Array(2).fill('email_code_invalid')]);
  assert.deepEqual(await attempts(), [10]);
  await refused(await check({token, code}), 400, 'email_code_ended');
});

test('an accepted token gives the same answer again without its code, until its 30 minutes end', async () => {
  const {token} = await proved();
  await says(await check({token}), 200, {email, account: false});
  await says(await check({token, code: '000000'}), 200, {email, account: false});
  assert.deepEqual(await attempts(), [0]);
  await later(1801);
  await refused(await check({token}), 400, 'email_code_ended');
});

test('a code that is over, used, unknown or for another token is refused', async () => {
  const first = await emailed(), second = await emailed('other@example.test');
  if (first.code !== second.code) await refused(await check({token: first.token, code: second.code}), 400, 'email_code_invalid');
  await refused(await check({token: 'x'.repeat(43), code: first.code}), 400, 'email_code_ended');
  await db.pool.query('UPDATE cloud_email_codes SET proved_at=clock_timestamp(),consumed_at=clock_timestamp()');
  await refused(await check(first), 400, 'email_code_ended');
  await db.pool.query('UPDATE cloud_email_codes SET proved_at=NULL,consumed_at=NULL');
  await later(1801);
  await refused(await check(first), 400, 'email_code_ended');
});

test('only a live request can check, and a malformed check spends no try', async () => {
  const {token, code} = await emailed();
  for (const body of [{code}, {token: 'short', code}, {token, code: '12345'}, {token, code: 123456}, {token, code, extra: 'x'}, {token, code, setupPairing: undefined}])
    await refused(await check(body), 400, 'invalid_input');
  await refused(await check({token, code: wrongFor(code)}, {headers: {origin: 'https://other.example.test'}}), 403, 'forbidden');
  await refused(await check({token, code: wrongFor(code), setupPairing: {...box, state: 'x'.repeat(43)}}), 400, 'pairing_unavailable');
  await db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
  await refused(await check({token, code}), 400, 'pairing_expired');
  assert.deepEqual((await db.pool.query('SELECT attempts,proved_at FROM cloud_email_codes')).rows, [{attempts: 0, proved_at: null}]);
});

test('a request that ends while the check waits refuses it, spends no try, and leaves the code for the next box', async () => {
  const {token, code} = await emailed(), blocker = await db.secondPool.connect();
  let reply: ReturnType<typeof check> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM cloud_email_codes FOR UPDATE');
    reply = check({token, code});
    await waitingOnLocks(1);
    await blocker.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
  } finally { await blocker.query('COMMIT'); blocker.release(); }
  await refused(await reply, 400, 'pairing_expired');
  assert.deepEqual((await db.pool.query('SELECT attempts,proved_at FROM cloud_email_codes')).rows, [{attempts: 0, proved_at: null}]);
  box = await openBox();
  await says(await check({token, code}), 200, {email, account: false});
});

// The password that follows the code.
const finish = (body: Record<string, unknown>, options?: Parameters<typeof post>[2]) => post('/email-code/password', {setupPairing: box, password, ...body}, options);
const made = async () => [await count('cloud_accounts'), await count('cloud_credentials'), await count('cloud_sessions')];
function sessionOf(reply: Response) {
  const cookie = reply.headers.getSetCookie().map(item => item.split(';')[0]!).join('; ');
  return {cookie, 'x-csrf-token': /__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!};
}
const counted = (limits: AccountHttpConfig['signupLimits'], extra?: Parameters<typeof createApp>[3]) =>
  createApp({signupLimits: {requestsPerHour: 1000, ...limits}}, undefined, undefined, extra);

test('for a new address the password makes the account and signs in, and the code covers its first passkey', async () => {
  const {token, code} = await proved();
  await refused(await finish({token, locale: 'fr'}), 400, 'invalid_input');
  const reply = await finish({token});
  assert.equal(reply.status, 201, await reply.clone().text());
  const headers = sessionOf(reply), {rows} = await db.pool.query('SELECT account_id,email,email_verified_at IS NOT NULL AS verified FROM cloud_credentials');
  assert.deepEqual(await reply.json(), {accountId: rows[0].account_id, setupTied: false});
  assert.deepEqual([rows[0].email, rows[0].verified], [email, true]);
  assert.deepEqual((await db.pool.query('SELECT locale FROM account_alert_preferences')).rows, []);
  await refused(await post('/passkeys/registration/options', {}, {headers}), 403, 'proof_required');
  assert.equal((await post('/passkeys/registration/options', {setupPairing: box}, {headers})).status, 200);
  await refused(await check({token, code}), 400, 'email_code_ended');
  await refused(await finish({token}), 400, 'email_code_ended');
  assert.deepEqual(await made(), [1, 1, 1]);
});

test('a token whose code was not entered makes no account, and a proved one makes none through an older route', async () => {
  const {token} = await asked();
  await refused(await finish({token}), 400, 'email_code_invalid');
  await refused(await finish({token: 'x'.repeat(43)}), 400, 'email_code_ended');
  assert.deepEqual(await attempts(), [0]);
  await db.pool.query('UPDATE cloud_email_codes SET proved_at=clock_timestamp()');
  await refused(await post('/signup/complete', {token, password}), 400, 'link_unavailable');
  await refused(await post('/password-reset/complete', {token, password}), 400, 'link_unavailable');
  assert.deepEqual(await made(), [0, 0, 0]);
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request('link@example.test');
  await refused(await finish({token: (await signupVerification(db, 'link@example.test')).token}), 400, 'email_code_ended');
  await later(1801);
  await refused(await finish({token}), 400, 'email_code_ended');
  assert.deepEqual(await made(), [0, 0, 0]);
});

test('two password sends at once make one account', async () => {
  const {token} = await proved(), blocker = await db.secondPool.connect();
  let both: Promise<Response[]> | undefined;
  try {
    await blocker.query('BEGIN');
    await blocker.query('SELECT 1 FROM cloud_email_codes FOR UPDATE');
    both = Promise.all([finish({token}), finish({token})]);
    await waitingOnLocks(2);
  } finally { await blocker.query('COMMIT'); blocker.release(); }
  const replies = (await both).sort((a, b) => a.status - b.status);
  assert.equal(replies[0]!.status, 201);
  assert.deepEqual(replies[1]!.headers.getSetCookie(), []);
  await refused(replies[1]!, 400, 'email_code_ended');
  assert.deepEqual(await made(), [1, 1, 1]);
});

test('a connection at its accounts for the day is refused, counted with sign-up links, and the token stays good', async () => {
  const target = counted({accountsPerConnectionPerDay: 1}), signup = new SignupStore(db.pool, db.outbox);
  await signup.request('first@one.example.test');
  const link = (await signupVerification(db, 'first@one.example.test')).token;
  const {token} = await proved('second@two.example.test');
  assert.equal((await post('/signup/complete', {token: link, password}, {target})).status, 201);
  await refused(await finish({token}, {target}), 429, 'signup_rate_limited');
  assert.deepEqual(await made(), [1, 1, 0]);
  await says(await check({token}, {target}), 200, {email: 'second@two.example.test', account: false});
  assert.equal((await finish({token}, {target, peer: '192.0.2.2'})).status, 201);
});

test('an email domain at its accounts for the day is refused from any connection, and the token stays good', async () => {
  const target = counted({accountsPerDomainPerDay: 1}), {token: first} = await proved('first@venue.example.test'), {token} = await proved('second@venue.example.test');
  assert.equal((await finish({token: first}, {target})).status, 201);
  await refused(await finish({token}, {target, peer: '192.0.2.2'}), 429, 'signup_domain_limited');
  assert.deepEqual(await made(), [1, 1, 1]);
  assert.equal((await finish({token: (await proved('third@other.example.test')).token}, {target})).status, 201);
  assert.equal((await finish({token}, {peer: '192.0.2.2'})).status, 201);
});

test('a leaked or too short password makes nothing, and another one then works', async () => {
  const target = createApp({}, undefined, undefined, {passwordScreening: {check: async tried => tried === password ? 'compromised' : 'acceptable'}});
  const {token} = await proved();
  await refused(await finish({token}, {target}), 400, 'password_compromised');
  await refused(await finish({token, password: 'short'}, {target}), 400, 'invalid_input');
  assert.deepEqual(await made(), [0, 0, 0]);
  assert.equal((await finish({token, password: 'Another long café password'}, {target})).status, 201);
});

test('accounts made with a code count towards the warning to Waitron', async t => {
  const warn = t.mock.method(console, 'warn', () => {}), target = counted({operatorWarningThreshold: 1});
  for (const [i, calls] of [0, 1, 1].entries()) {
    assert.equal((await finish({token: (await proved(`owner@venue-${i}.example.test`)).token}, {target})).status, 201);
    assert.equal(warn.mock.callCount(), calls);
  }
});

test('an address off the pilot list makes no account, even with a code from before the list', async () => {
  const {token} = await proved('stranger@example.test');
  await refused(await finish({token}, {target: createApp({signupEmail: email})}), 400, 'email_code_ended');
  assert.deepEqual(await made(), [0, 0, 0]);
});

for (const existing of [false, true]) test(`a request that is wrong or over ${existing ? 'signs nobody in' : 'makes no account'}, and the token works for the next one`, async () => {
  if (existing) await account();
  const {token} = await proved(), before = await made();
  await refused(await finish({token, setupPairing: {...box, codeChallenge: 'x'.repeat(43)}}), 400, 'pairing_unavailable');
  await db.pool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
  await refused(await finish({token}), 400, 'pairing_expired');
  assert.deepEqual(await made(), before);
  box = await openBox();
  assert.equal((await finish({token})).status, existing ? 200 : 201);
});

test('a request that ends while the password is checked makes no account', async () => {
  const target = createApp({}, undefined, undefined, {passwordScreening: {async check() {
    await db.secondPool.query("UPDATE setup_pairing_attempts SET started_at=started_at-interval '1 hour',expires_at=expires_at-interval '1 hour'");
    return 'acceptable';
  }}});
  await refused(await finish({token: (await proved()).token}, {target}), 400, 'pairing_expired');
  assert.deepEqual(await made(), [0, 0, 0]);
});

test('a wrong password for an existing account keeps the token, and the right one signs in without a second email', async () => {
  await account();
  const {token} = await proved();
  await refused(await finish({token, password: 'Another long café password'}), 401, 'credentials_invalid');
  await says(await check({token}), 200, {email, account: true, passkey: false});
  const reply = await finish({token});
  assert.equal(reply.status, 200, await reply.clone().text());
  assert.equal((await reply.json()).setupTied, false);
  await refused(await finish({token}), 400, 'email_code_ended');
  assert.deepEqual(await made(), [1, 1, 1]);
  assert.equal((await db.pool.query("SELECT 1 FROM email_outbox WHERE kind='sign_in_check'")).rowCount, 0);
});

test('an account disabled after its code was accepted is refused, and the token stays unused', async () => {
  await account();
  const {token} = await proved();
  await db.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp()');
  const reply = await finish({token});
  assert.deepEqual(reply.headers.getSetCookie(), []);
  await refused(reply, 401, 'credentials_invalid');
  assert.deepEqual((await db.pool.query('SELECT consumed_at FROM cloud_email_codes')).rows, [{consumed_at: null}]);
  assert.deepEqual(await made(), [1, 1, 0]);
  await db.pool.query('UPDATE cloud_accounts SET disabled_at=NULL');
  assert.equal((await finish({token})).status, 200, 'only the disabling refused it');
});

test('two password sends at once sign in to an existing account once', async () => {
  await account();
  const {token} = await proved(), replies = await Promise.all([finish({token}), finish({token})]);
  assert.deepEqual(replies.map(reply => reply.status).sort(), [200, 400]);
  assert.deepEqual(await made(), [1, 1, 1]);
});

test('passwords count with sign-ins for the connection, and a refused person keeps the token', async () => {
  await account();
  const {token} = await proved();
  for (let i = 0; i < 9; i++) assert.equal((await post('/login', {email: `n${i}@example.test`, password})).status, 401);
  await refused(await finish({token, password: 'Another long café password'}), 401, 'credentials_invalid');
  const reply = await finish({token});
  assert.ok(Number(reply.headers.get('retry-after')) > 0);
  await refused(reply, 429, 'rate_limited');
  assert.equal((await finish({token}, {peer: '192.0.2.2'})).status, 200);
});

test('passwords count with sign-ins for the address, whatever the connection', async () => {
  await account();
  const {token} = await proved();
  assert.equal((await post('/login', {email, password: 'Another long café password'}, {peer: '192.0.2.2'})).status, 401);
  await db.pool.query('UPDATE account_rate_limits SET attempts=29');
  await refused(await finish({token, password: 'Another long café password'}, {peer: '192.0.2.3'}), 401, 'credentials_invalid');
  await refused(await finish({token}, {peer: '192.0.2.4'}), 429, 'rate_limited');
  await says(await check({token}, {peer: '192.0.2.4'}), 200, {email, account: true, passkey: false});
});

test('passwords count with sign-ins for the account, also after its address changed', async () => {
  await account();
  const target = createApp({}, undefined, undefined, {factor: {keys: null, policy: {...emailLoginPolicy, loginAccount: {limit: 1, windowSeconds: 900}}}});
  assert.equal((await post('/login', {email, password}, {target})).status, 202);
  await db.pool.query("UPDATE cloud_credentials SET email='moved@example.test'");
  const {token} = await proved('moved@example.test');
  await refused(await finish({token}, {target, peer: '192.0.2.2'}), 429, 'rate_limited');
  assert.equal((await finish({token}, {peer: '192.0.2.2'})).status, 200);
});

test('passwords count with sign-ins under the account limit for each address too', async () => {
  await account();
  const target = createApp({}, undefined, undefined, {factor: {keys: null, policy: {...emailLoginPolicy, loginAccount: {limit: 2, windowSeconds: 900}}}});
  const {token} = await proved();
  assert.equal((await post('/login', {email, password}, {target})).status, 202);
  assert.equal((await finish({token, password: 'Another long café password'}, {target})).status, 401);
  await refused(await finish({token}, {target, peer: '192.0.2.2'}), 429, 'rate_limited');
  assert.equal((await finish({token}, {peer: '192.0.2.2'})).status, 200);
});

test('a malformed password step is refused', async () => {
  const {token} = await proved();
  for (const body of [{token: 'short'}, {token, password: 7}, {token, password: 'é'.repeat(513)}, {token, setupPairing: undefined}, {token, email}])
    await refused(await finish(body), 400, 'invalid_input');
  await refused(await finish({token}, {headers: {origin: 'https://other.example.test'}}), 403, 'forbidden');
  assert.deepEqual(await made(), [0, 0, 0]);
});

test('neither code, token nor password is logged, repeated in an answer or stored where it can be read', async t => {
  const logged: unknown[] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, method, (...args: unknown[]) => { logged.push(args); });
  const {token, code} = await emailed();
  const replies = [await check({token, code: wrongFor(code)}), await check({token, code}), await finish({token, password: 'short'}), await finish({token}), await finish({token})];
  const {token: again, code: second} = await proved();
  replies.push(await finish({token: again, password: 'Another long café password'}), await finish({token: again}));
  assert.deepEqual(replies.map(reply => reply.status), [400, 200, 400, 201, 400, 401, 200]);
  assert.deepEqual(logged, []);
  const secrets = [token, again, password];
  for (const reply of replies) { const body = await reply.text(); for (const secret of [...secrets, code, second]) assert.equal(body.includes(secret), false, body); }
  const {rows: tables} = await db.pool.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema()');
  for (const {tablename} of tables) {
    const {rows} = await db.pool.query(`SELECT to_jsonb(r) AS kept, r::text AS text FROM ${tablename} r`);
    for (const row of rows) {
      for (const secret of secrets) assert.equal(row.text.includes(secret), false, tablename);
      assert.equal(Object.values(row.kept).some(value => value === code || value === second), false, tablename);
    }
  }
});

test('a code entered before the password keeps the device name, for a new account and for one that exists', async () => {
  const headers = {'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'};
  for (const status of [201, 200]) {
    if (status === 200) await db.pool.query('DELETE FROM cloud_sessions');
    const {token} = await proved();
    assert.equal((await finish({token}, {headers})).status, status);
    assert.deepEqual((await db.pool.query('SELECT signed_in_on FROM cloud_sessions')).rows, [{signed_in_on: 'safari/iphone'}]);
    box = await openBox();
  }
});
