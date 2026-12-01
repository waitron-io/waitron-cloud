import assert from 'node:assert/strict';
import {generateKeyPairSync, verify} from 'node:crypto';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {createSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import {initializeConsole, ConsoleAuth} from '../src/worldwide/auth.ts';
import {createConsoleApp} from '../src/worldwide/app.ts';
import {CountryReadiness} from '../src/worldwide/countries.ts';
import {createGitHubDispatch} from '../src/worldwide/github-dispatch.ts';
import {worldwideDatabase} from './worldwide-fixture.ts';
const direct={incoming:{socket:{remoteAddress:'192.0.2.123'}}} as never;
const releaseSha = 'a'.repeat(40);

test('configured deployment requires a console session, origin, CSRF, valid release and write allowance', async t => {
  const db = await worldwideDatabase();
  t.after(() => db.close());
  await initializeConsole(db.pool);
  const origin = 'https://console.example.test';
  const auth = new ConsoleAuth(db.pool, origin);
  await auth.admin('create', 'Admin');
  const id = (await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id;
  const session = await transaction(db.pool, client => createSession(client, id));
  const cookie = `__Host-cloud_session=${session.token}`;
  const headers = {origin, cookie, 'x-csrf-token': session.csrfToken, 'content-type': 'application/json'};
  const sent: unknown[] = [];
  const options = {
    auth, rateKey: 'ab'.repeat(32), countries: new CountryReadiness({ES: 'https://es.example.test'}),
    async dispatchRelease(release: unknown) {
      sent.push(release);
      return 'https://github.com/waitron-io/waitron-cloud/actions/runs/123';
    },
  };
  const app = createConsoleApp(options);
  const body = {country: 'es', release_sha: releaseSha};
  const send = (overrides = {}, input: unknown = body) => app.request(origin + '/api/console/deploy', {
    method: 'POST', headers: {...headers, ...overrides}, body: JSON.stringify(input),
  }, direct);

  const view = await app.request(origin + '/api/console/session', {headers: {cookie}}, direct);
  assert.equal((await view.json()).deployEnabled, true);
  assert.equal((await send({cookie: ''})).status, 401);
  assert.equal((await send({origin: 'https://other.example.test'})).status, 403);
  assert.equal((await send({'x-csrf-token': ''})).status, 403);
  for (const invalid of [{...body, country: 'ES'}, {...body, country: 'gb'}, {...body, release_sha: 'abc'}]) {
    assert.equal((await send({}, invalid)).status, 400);
  }
  assert.deepEqual(sent, []);
  const started = await send();
  assert.equal(started.status, 200);
  assert.deepEqual(await started.json(), {runUrl: 'https://github.com/waitron-io/waitron-cloud/actions/runs/123'});

  // Five refusals and the accepted write count toward the same allowance.
  for (let n = 0; n < 14; n++) assert.equal((await send({'x-csrf-token': ''})).status, 403);
  assert.equal((await send()).status, 429);
  assert.deepEqual(sent, [body]);
});

test('GitHub dispatch requests scoped credentials and reports only a confirmed run', async t => {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const diagnostics: unknown[][] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => diagnostics.push(args));
  const requests: {method?: string; target?: string; authorization?: string; version?: string; body: unknown}[] = [];
  let tokenStatus = 201;
  let dispatchStatus = 200;
  let dispatchBody: object = {workflow_run_id: 123, html_url: 'https://other.example.test/'};
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    requests.push({method: req.method, target: req.url, authorization: req.headers.authorization,
      version: String(req.headers['x-github-api-version']), body: text ? JSON.parse(text) : null});
    if (req.url === '/app/installations/456/access_tokens') {
      res.writeHead(tokenStatus, {'content-type': 'application/json'}).end('{"token":"synthetic-installation"}');
    } else if (dispatchStatus === 302) {
      res.writeHead(302, {location: '/unexpected'}).end();
    } else if (dispatchStatus !== 0) {
      res.writeHead(dispatchStatus, {'content-type': 'application/json'}).end(JSON.stringify(dispatchBody));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => {server.close(() => resolve()); server.closeAllConnections();}));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const dispatch = createGitHubDispatch({clientId: 'Iv1.synthetic', installationId: '456',
    privateKey: privateKey.export({format: 'pem', type: 'pkcs8'}).toString()}, (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.github.com');
    return fetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init);
  });
  const release = {country: 'es', release_sha: releaseSha};
  const tokenPath = '/app/installations/456/access_tokens';
  const dispatchPath = '/repos/waitron-io/waitron-cloud/actions/workflows/country-release.yml/dispatches';

  await t.test('posts the reviewed release and constructs the canonical run link', async () => {
    assert.equal(await dispatch(release), 'https://github.com/waitron-io/waitron-cloud/actions/runs/123');
    const [token, run] = requests;
    assert.equal(requests.length, 2);
    assert.equal(token!.target, tokenPath);
    assert.equal(token!.method, 'POST');
    assert.deepEqual(token!.body, {repositories: ['waitron-cloud'], permissions: {actions: 'write'}});
    const [header, payload, signature] = token!.authorization!.slice('Bearer '.length).split('.');
    assert.equal(JSON.parse(Buffer.from(header!, 'base64url').toString()).alg, 'RS256');
    assert.equal(JSON.parse(Buffer.from(payload!, 'base64url').toString()).iss, 'Iv1.synthetic');
    assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature!, 'base64url')));
    assert.deepEqual(run, {method: 'POST', target: dispatchPath, authorization: 'Bearer synthetic-installation',
      version: '2026-03-10', body: {ref: 'main', inputs: release}});
  });

  for (const [name, status, body] of [
    ['no run details', 204, {}],
    ['provider refusal', 422, {workflow_run_id: 123, message: 'private-provider-diagnostics'}],
    ['invalid run ID', 200, {workflow_run_id: '../other'}],
    ['oversized reply', 200, {workflow_run_id: 123, message: 'x'.repeat(65536)}],
    ['redirect', 302, {}],
    ['timeout', 0, {}],
  ] as const) {
    await t.test(`refuses ${name} without retrying`, async () => {
      requests.length = 0;
      diagnostics.length = 0;
      dispatchStatus = status;
      dispatchBody = body;
      await assert.rejects(() => dispatch(release), {message: 'unavailable'});
      assert.deepEqual(requests.map(request => request.target), [tokenPath, dispatchPath]);
      if (status === 422) assert.deepEqual(diagnostics, [['Console GitHub workflow dispatch failed: HTTP 422']]);
      if (status === 0) assert.deepEqual(diagnostics, [['Console GitHub workflow dispatch failed: timed out']]);
    });
  }

  await t.test('refuses to dispatch after GitHub rejects the installation token request', async () => {
    requests.length = 0;
    diagnostics.length = 0;
    tokenStatus = 403;
    await assert.rejects(() => dispatch(release), {message: 'unavailable'});
    assert.deepEqual(requests.map(request => request.target), [tokenPath]);
    assert.deepEqual(diagnostics, [['Console GitHub installation token failed: HTTP 403']]);
  });
});

test('console health needs an admin session; country authority routes are absent and writes require origin and CSRF', async t => {
  const db = await worldwideDatabase(); t.after(() => db.close()); await initializeConsole(db.pool);
  const origin = 'https://console.example.test'; const auth = new ConsoleAuth(db.pool, origin);
  await auth.admin('create','Admin');
  const id = (await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id;
  const session = await transaction(db.pool, client => createSession(client,id));
  const countries = new CountryReadiness({ES:'https://es.example.test'}, async () => new Response('{"status":"ready"}'));
  const app = createConsoleApp({auth,countries,rateKey:'ab'.repeat(32)});
  const cookie = `__Host-cloud_session=${session.token}`;
  const send = (path: string, headers: Record<string,string> = {}, method='GET') => app.request(origin+path,{method,headers},direct);
  assert.equal((await send('/api/console/countries')).status,401);
  assert.equal((await send('/api/console/countries',{cookie:'__Host-cloud_session='+'c'.repeat(43)})).status,401);
  const response = await send('/api/console/countries',{cookie});
  assert.equal(response.status,200); assert.deepEqual(await response.json(),[{countryCode:'ES',origin:'https://es.example.test',status:'ready'}]);
  assert.equal(response.headers.get('cache-control'),'no-store');
  for (const path of ['/api/account/signup','/api/account/operator/venues','/api/console/deploy']) assert.equal((await send(path,{cookie})).status,404);
  assert.equal((await send('/api/console/signout',{cookie,origin:'https://evil.example.test','x-csrf-token':session.csrfToken},'POST')).status,403);
  assert.equal((await send('/api/console/signout',{cookie,origin},'POST')).status,403);
  assert.equal((await send('/api/console/signout',{cookie,origin,'x-csrf-token':session.csrfToken},'POST')).status,204);
  assert.equal((await send('/api/console/session',{cookie})).status,401);
  assert.equal((await app.request('https://wrong.example.test/',{},direct)).status,403);
});
test('console serves its own external entry under CSP and rate-limits unauthenticated ceremonies', async t => {
  const db = await worldwideDatabase(); t.after(() => db.close()); await initializeConsole(db.pool);
  const origin = 'https://console.example.test'; const auth = new ConsoleAuth(db.pool,origin);
  const app = createConsoleApp({auth,rateKey:'ab'.repeat(32),countries:new CountryReadiness({ES:'https://es.example.test'}),
    assets:new Map([['/worldwide.js',{body:new TextEncoder().encode('console.log(1)'),contentType:'text/javascript'}]])});
  const page = await app.request(origin+'/',{},direct); assert.equal(page.status,200);
  assert.match(await page.text(),/src="\/worldwide.js"/); assert.match(page.headers.get('content-security-policy')!,/script-src 'self'/);
  assert.equal((await app.request(origin+'/app.js',{},direct)).status,404);
  for(let n=0;n<20;n++) assert.equal((await app.request(origin+'/api/console/signin/options',{method:'POST',headers:{origin}},direct)).status,200);
  const limited = await app.request(origin+'/api/console/signin/options',{method:'POST',headers:{origin}},direct);
  assert.equal(limited.status,429); assert.ok(Number(limited.headers.get('retry-after'))>0);
});
test('the loopback TLS proxy preserves separate caller allowances; other peers cannot forge them', async t => {
  const db=await worldwideDatabase();t.after(()=>db.close());await initializeConsole(db.pool);
  const origin='https://console.example.test';const auth=new ConsoleAuth(db.pool,origin);
  const app=createConsoleApp({auth,countries:new CountryReadiness({ES:'https://es.example.test'}),rateKey:'ab'.repeat(32)});
  const send=(forwarded:string,peer='127.0.0.1')=>app.request(origin+'/api/console/signin/options',
    {method:'POST',headers:{origin,'x-forwarded-for':forwarded}}, {incoming:{socket:{remoteAddress:peer}}} as never);
  for(let n=0;n<20;n++) assert.equal((await send('198.51.100.1')).status,200);
  assert.equal((await send('198.51.100.1')).status,429);
  assert.equal((await send('198.51.100.2')).status,200);
  for(let n=0;n<20;n++) assert.equal((await send(`203.0.113.${n}`,'192.0.2.1')).status,200);
  assert.equal((await send('203.0.113.99','192.0.2.1')).status,429);
});
