import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {setImmediate as settle} from 'node:timers/promises';
import {PortalSession, type SessionState} from '../src/session.ts';

const now = Date.parse('2030-01-01T12:00:00Z');
const expiresAt = '2030-01-01T12:30:00Z';
const owner = {accountId: 'current-owner', expiresAt};
type Reply = {status?: number; body?: unknown; raw?: string; retry?: string; delay?: number} | 'network';
const activity = {isTrusted: true, type: 'keydown'} as Event;

function fixture(t: TestContext) {
  t.mock.timers.enable({apis: ['Date', 'setTimeout'], now});
  const clockStart = Date.now(); t.mock.method(performance, 'now', () => Date.now() - clockStart);
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible', cookie: '__Host-cloud_csrf=session-proof',
  });
  const location = {protocol: 'https:'};
  const restore: Array<() => void> = [];
  for (const [name, value] of [['document', document], ['location', location]] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    restore.push(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const replies: Reply[] = [];
  const requests: Array<{url: string; init: RequestInit}> = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown, init?: RequestInit) => {
    assert.ok(init);
    requests.push({url: String(url), init});
    assert.ok(replies.length, 'every request needs an explicit HTTP outcome');
    const reply = replies.shift()!;
    if (reply === 'network') throw new TypeError('Connection lost');
    if (reply.delay) await new Promise<void>(resolve => setTimeout(resolve, reply.delay));
    return new Response(reply.status === 204 ? null : reply.raw ?? JSON.stringify(reply.body), {
      status: reply.status ?? 200, headers: reply.retry ? {'Retry-After': reply.retry} : {},
    });
  });
  const changes: SessionState[] = [];
  const session = new PortalSession(state => changes.push(structuredClone(state)));
  t.after(() => {session.dispose(); for (const reset of restore) reset();});
  return {session, replies, requests, changes, document, location};
}

const malformed: Array<[string, Reply]> = [
  ['null', {body: null}],
  ['array', {body: []}],
  ['empty account', {body: {...owner, accountId: ''}}],
  ['numeric account', {body: {...owner, accountId: 42}}],
  ['missing account', {body: {expiresAt}}],
  ['missing expiry', {body: {accountId: owner.accountId}}],
  ['invalid expiry', {body: {...owner, expiresAt: 'later'}}],
  ['numeric expiry', {body: {...owner, expiresAt: now + 1_800_000}}],
  ['numeric email', {body: {...owner, email: 42}}],
  ['empty email', {body: {...owner, email: ''}}],
  ['invalid JSON', {raw: '{unfinished'}],
  ['empty body', {raw: ''}],
  ['empty 204', {status: 204}],
];

for (const [label, reply] of malformed) for (const boundary of ['passive', 'activity'] as const) {
  test(`session ${boundary} HTTP rejects ${label} and can recover on a later read`, async t => {
    const {session, replies, requests, changes} = fixture(t);
    if (boundary === 'activity') {
      replies.push({body: owner});
      await session.check();
      assert.deepEqual(session.state, {kind: 'authenticated', ...owner});
    }
    replies.push(reply);
    if (boundary === 'activity') await session.activity(activity);
    else await session.check();
    assert.deepEqual(session.state, {kind: 'unavailable'});
    assert.equal(session.retryAt, 0);
    assert.deepEqual(changes.at(-1), {kind: 'unavailable'});
    assert.equal(requests.at(-1)!.url, '/api/account/session' + (boundary === 'activity' ? '/activity' : ''));
    replies.push({body: owner});
    await session.check();
    assert.deepEqual(session.state, {kind: 'authenticated', ...owner});
    assert.deepEqual(changes.at(-1), {kind: 'authenticated', ...owner});
    assert.equal(replies.length, 0);
  });
}

for (const boundary of ['passive', 'activity'] as const) {
  for (const [label, retry, wait] of [
    ['seconds', '30', 30_000],
    ['HTTP date', 'Tue, 01 Jan 2030 12:00:30 GMT', 30_000],
  ] as const) test(`session ${boundary} HTTP respects a ${label} retry wait before another read`, async t => {
    const {session, replies, requests, document} = fixture(t);
    replies.push({body: owner});
    await session.check();
    replies.push({status: 429, body: {error: 'rate_limited'}, retry});
    if (boundary === 'activity') await session.activity(activity);
    else await session.check();
    assert.deepEqual(session.state, {kind: 'unavailable'});
    assert.equal(session.retryAt, now + wait);
    await session.check({fresh: true});
    document.dispatchEvent(new Event('visibilitychange'));
    await session.activity(activity);
    assert.equal(requests.length, 2, 'explicit and visibility reads must respect the server wait');
    t.mock.timers.tick(wait - 1);
    await session.check();
    assert.equal(requests.length, 2);
    t.mock.timers.tick(1);
    replies.push({body: owner});
    await session.check();
    assert.deepEqual(session.state, {kind: 'authenticated', ...owner});
    assert.equal(session.retryAt, 0);
    assert.equal(requests.length, 3);
  });

  for (const code of ['session_expired', 'unauthenticated', 'private-server-detail']) {
    test(`session ${boundary} HTTP 401 ${code} ends authentication with only the recognised expiry flag`, async t => {
      const {session, replies, changes} = fixture(t);
      replies.push({body: owner});
      await session.check();
      replies.push({status: 401, body: {error: code}});
      if (boundary === 'activity') await session.activity(activity);
      else await session.check();
      const expected = code === 'session_expired' ? {kind: 'anonymous', expired: true} : {kind: 'anonymous'};
      assert.deepEqual(session.state, expected);
      assert.deepEqual(changes.at(-1), expected);
      assert.equal(JSON.stringify(session.state).includes('private-server-detail'), false);
    });
  }
}

for (const [label, reply] of [
  ['network failure', 'network'],
  ['JSON success instead of acknowledgement', {body: {status: 'completed'}}],
  ['session-shaped success', {body: owner}],
  ['empty 200', {raw: ''}],
  ['invalid JSON', {raw: '{unfinished'}],
  ['permission refusal', {status: 403, body: {error: 'forbidden'}}],
  ['server refusal with retry', {status: 503, body: {error: 'temporarily_unavailable'}, retry: '30'}],
] satisfies Array<[string, Reply]>) {
  test(`logout HTTP ${label} cannot claim the account signed out`, async t => {
    const {session, replies, requests, changes} = fixture(t);
    replies.push({body: owner});
    await session.check();
    replies.push({body: owner}, reply);
    assert.equal(await session.logout(), false);
    assert.deepEqual(session.state, {kind: 'authenticated', ...owner});
    assert.equal(changes.some(state => state.kind === 'anonymous'), false);
    assert.equal(session.retryAt, label === 'server refusal with retry' ? now + 30_000 : 0);
    assert.deepEqual(requests.map(request => request.url), [
      '/api/account/session', '/api/account/session', '/api/account/logout',
    ], 'an uncertain write must not be replayed');
    t.mock.timers.tick(label === 'server refusal with retry' ? 30_000 : 0);
    replies.push({body: owner}, {status: 204});
    assert.equal(await session.logout(), true);
    assert.deepEqual(session.state, {kind: 'anonymous'});
    assert.equal(requests.length, 5);
  });
}

test('an unavailable session preflight refuses logout before any cookie-changing request', async t => {
  const {session, replies, requests, changes} = fixture(t);
  replies.push({status: 503, body: {error: 'temporarily_unavailable'}, retry: '30'});
  assert.equal(await session.logout(), false);
  assert.deepEqual(session.state, {kind: 'unavailable'});
  assert.equal(session.retryAt, now + 30_000);
  assert.deepEqual(changes, [{kind: 'unavailable'}]);
  assert.deepEqual(requests.map(request => request.url), ['/api/account/session']);
});

const transient = {status: 503, body: {error: 'temporarily_unavailable'}, retry: '1'};

test('a browser without combined abort signals can still read its session', async t => {
  const {session, replies, requests} = fixture(t);
  const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
  Object.defineProperty(AbortSignal, 'any', {...any, value: undefined});
  t.after(() => Object.defineProperty(AbortSignal, 'any', any));
  replies.push({body: owner});
  await session.check();
  assert.deepEqual(session.state, {kind: 'authenticated', ...owner});
  assert.equal(requests.length, 1);
});

for (const [label, reply, elapsed, kind] of [
  ['recovers', {body: owner}, 0, 'authenticated'],
  ['stops after the second 503', transient, 0, 'unavailable'],
  ['ignores a late success', {body: owner, delay: 14_001}, 14_001, 'unavailable'],
] as const) test(`passive session retry ${label}`, async t => {
  const {session, replies, requests, changes} = fixture(t);
  replies.push(transient, reply);
  const check = session.check();
  await settle();
  assert.equal(session.check(), check, 'callers share the pending check during the retry wait');
  t.mock.timers.tick(999);
  await settle();
  assert.equal(requests.length, 1);
  assert.deepEqual(changes, []);
  t.mock.timers.tick(1);
  await settle();
  t.mock.timers.tick(elapsed);
  await settle();
  assert.deepEqual(requests.map(({url, init}) => [url, init.method, init.credentials]), [
    ['/api/account/session', 'GET', 'same-origin'], ['/api/account/session', 'GET', 'same-origin'],
  ]);
  assert.deepEqual(changes, [kind === 'authenticated' ? {kind, ...owner} : {kind}]);
  assert.equal(session.waiting, label === 'stops after the second 503' ? 1 : 0);
  await check;
});

test('a different 503 code keeps its manual cooldown', async t => {
  const {session, replies, requests} = fixture(t);
  replies.push({status: 503, body: {error: 'rate_limited'}, retry: '1'});
  void session.check();
  await settle();
  assert.equal(session.state.kind, 'unavailable');
  assert.equal(session.waiting, 1);
  assert.equal(requests.length, 1);
});

test('disposing the portal aborts a passive check during the retry wait', async t => {
  const {session, replies, requests, changes} = fixture(t);
  replies.push(transient);
  let finished = false;
  const check = session.check().then(() => {finished = true;});
  await settle();
  session.dispose();
  assert.equal(requests[0]!.init.signal?.aborted, false, 'disposal leaves the first read to finish');
  await settle();
  assert.equal(finished, true, 'disposal releases callers without advancing the retry timer');
  t.mock.timers.tick(1000);
  await check;
  assert.equal(requests.length, 1);
  assert.deepEqual(changes, []);
});

test('logout keeps its pending preflight when a fresh session check starts', async t => {
  const {session, replies, requests, changes} = fixture(t);
  replies.push(transient, {body: owner, delay: 2000}, {body: owner}, {status: 204});
  const logout = session.logout();
  await settle();
  const fresh = session.check({fresh: true});
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(await logout, true);
  t.mock.timers.tick(1000);
  await fresh;
  assert.deepEqual(requests.map(({init}) => init.method), ['GET', 'GET', 'GET', 'POST']);
  assert.deepEqual(changes, [{kind: 'authenticated', ...owner}, {kind: 'anonymous'}]);
});

for (const [label, protocol, cookie, token] of [
  ['secure cookie', 'https:', 'cloud_csrf=insecure; __Host-cloud_csrf=session-proof', 'session-proof'],
  ['local cookie', 'http:', '__Host-cloud_csrf=secure; cloud_csrf=local-proof', 'local-proof'],
  ['duplicate secure cookie', 'https:', '__Host-cloud_csrf=one; __Host-cloud_csrf=two', ''],
  ['missing secure cookie', 'https:', 'cloud_csrf=insecure', ''],
] as const) test(`session activity and logout HTTP use the ${label} without renewing passive reads`, async t => {
  const {session, replies, requests, document, location} = fixture(t);
  document.cookie = cookie; location.protocol = protocol;
  replies.push({body: owner}, {body: owner}, {body: owner}, {status: 204});
  await session.check();
  await session.activity(activity);
  assert.equal(await session.logout(), true);
  assert.deepEqual(session.state, {kind: 'anonymous'});
  assert.deepEqual(requests.map(request => [request.url, request.init.method]), [
    ['/api/account/session', 'GET'], ['/api/account/session/activity', 'POST'],
    ['/api/account/session', 'GET'], ['/api/account/logout', 'POST'],
  ]);
  for (const {init} of requests) assert.equal(init.credentials, 'same-origin');
  for (const index of [1, 3]) {
    const init = requests[index]!.init;
    assert.equal(init.body, '{}');
    assert.deepEqual(init.headers, {'Content-Type': 'application/json', 'X-CSRF-Token': token});
  }
  assert.deepEqual(requests[0]!.init.headers, {});
  assert.deepEqual(requests[2]!.init.headers, {});
});

for(const [status,cause] of [[408,'Interrupted'],[413,'Size'],[415,'Format']] as const)test(`logout body refusal ${status} keeps the session and server delay`,async t=>{
 const {session,replies,requests}=fixture(t);
 replies.push({body:owner},{body:owner},{status,body:{error:'invalid_input'},retry:'2'});
 await session.check();assert.equal(await session.logout(),false);
 assert.equal(session.logoutCause,cause);assert.equal(session.state.kind,'authenticated');assert.equal(session.waiting,2);
 assert.equal(requests.filter(r=>r.url.endsWith('/logout')).length,1);
 assert.equal(await session.logout(),false);assert.equal(requests.length,3);
 t.mock.timers.tick(2000);replies.push({body:owner},{status:204});assert.equal(await session.logout(),true);
 assert.equal(session.logoutCause,undefined);assert.equal(session.state.kind,'anonymous');assert.equal(replies.length,0);
});
