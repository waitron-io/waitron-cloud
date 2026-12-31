import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { request, type ClientRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startAccountServer } from '../src/server.ts';
import {contactPortalAssets,portalErrorResponse,portalResponse} from '../src/portal.ts';
import { database } from './fixtures.ts';
let db: Awaited<ReturnType<typeof database>>;
before(async () => { db = await database(); });
after(async () => { await db.close(); });
const assets = new Map([
  ['/index.html', {body: Buffer.from('<!doctype html><head><title>Cloud</title></head>'), contentType: 'text/html; charset=utf-8'}],
  ['/app.js', {body: Buffer.from('/* portal */'), contentType: 'text/javascript; charset=utf-8'}],
  ['/app.css', {body: Buffer.from('body {}'), contentType: 'text/css; charset=utf-8'}],
]);
async function host() {
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox,
    config: {portalOrigin: 'http://localhost', production: false, rateKey: db.rateKey, trustedProxyIps: []},
    port: 0, portalAssets: assets});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  return {...running, port: address.port};
}
function send(port: number, path: string, method = 'GET', host = 'localhost', stall = false, headers: Record<string, string> = {}) {
  let req: ClientRequest;
  const result = new Promise<{status: number; headers: import('node:http').IncomingHttpHeaders; body: string}>((resolve, reject) => {
    req = request({host: '127.0.0.1', port, path, method,
      headers: {host, origin: 'http://localhost', 'content-type': 'application/json', ...headers}}, res => {
      let body = ''; res.on('data', data => {body += data;});
      res.on('end', () => resolve({status: res.statusCode!, headers: res.headers, body}));
      res.on('error', reject);
    });
    req.on('error', reject);
    if (stall) req.write('{'); else req.end();
  });
  void result.catch(() => {});
  return {result, abort() { req.destroy(); }};
}
test('a paid-plan refresh serves the portal only with test payment methods enabled', async () => {
  const request = new Request('https://portal.test/account/billing/paid-plan');
  assert.equal(portalResponse(request, assets).status, 404);
  const response = portalResponse(request, assets, true);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), assets.get('/index.html')!.body.toString());
});

test('portal serves only named documents and assets with host, method and security checks', async () => {
  const running = await host();
  try {
    const id = 'a169dbea-9e97-49f7-81ca-37804ec6663d';
    const venue = '/account/venues/' + id;
    const sections = ['backups', 'remote-access', 'details', 'email', 'translation', 'reports', 'requests', 'diagnostics', 'remove'];
    const business = '/account/business';
    for (const path of [business, business + '/' + id, venue, ...sections.map(section => venue + '/' + section), '/account/remote-access/' + id,
      '/', '/signup', '/login', '/connect-box', '/receive-business', '/forgot-password', '/reset-password', '/account', '/account/settings', '/account/settings/alerts', '/account/venues', '/account/remote-access', '/account/billing', '/signup?token=old', '/reset-password?token=old']) {
      const res = await send(running.port, path).result;
      assert.equal(res.status, 200, path); assert.match(res.headers['content-type']!, /text\/html/);
      assert.equal(res.headers['cache-control'], 'no-store'); assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.match(String(res.headers['content-security-policy']), /script-src 'self'/);
      assert.match(String(res.headers['content-security-policy']), /frame-ancestors 'none'/);
      const head = await send(running.port, path, 'HEAD').result;
      assert.equal(head.status, 200, path); assert.equal(head.body, '');
    }
    for (const [path, mime] of [['/app.js', 'text/javascript'], ['/app.css', 'text/css']]) {
      const res = await send(running.port, path!).result;
      assert.equal(res.status, 200); assert.ok(String(res.headers['content-type']).startsWith(mime!));
    }
    for (const path of [venue + '/unknown', venue + '/details/extra', venue + '/email/extra', venue + '/backup', venue + '/backups/', venue + '/remote-access/', venue + '/remote-access/details', '/account/venues/' + id.slice(1),
      '/account/remote-access/' + id + '/remove', '/account/remote-access/' + id + '/backups', '/account/backups',
      business + '/', business + '/' + id.slice(1), business + '/' + id + '/details', '/account/unknown', '/account/venues/', '/account/settings/', '/account/settings/alerts/extra', '/account/setting', '/index.html', '/package.json', '/%2e%2e/package.json', '/app.js.map'])
      assert.equal((await send(running.port, path).result).status, 404, path);
    const missing = await send(running.port, '/missing').result;
    assert.equal(missing.status, 404); assert.match(missing.headers['content-type']!, /text\/html/);
    assert.match(missing.body, /Page not found/); assert.match(missing.body, /Return to Waitron Cloud/);
    const missingEs = await send(running.port, '/missing', 'GET', 'localhost', false, {'accept-language': 'es-ES,es;q=0.9'}).result;
    assert.equal(missingEs.status, 404); assert.match(missingEs.body, /Página no encontrada/);
    assert.match(missingEs.body, /Volver a Waitron Cloud/);
    const preferredEs = await send(running.port, '/missing', 'GET', 'localhost', false, {'accept-language': 'en-GB;q=0.2, es;q=0.9'}).result;
    assert.match(preferredEs.body, /Página no encontrada/);
    for (const [languages, text] of [['ca-ES-valencia, en;q=0.8', /Página no encontrada/], ['gl', /Página no encontrada/], ['eu-ES, en;q=0.5', /Página no encontrada/], ['en, ca;q=0.9', /Page not found/]] as const)
      assert.match((await send(running.port, '/missing', 'GET', 'localhost', false, {'accept-language': languages}).result).body, text, languages);
    const refusedEs = await send(running.port, '/missing', 'GET', 'localhost', false, {'accept-language': 'es;q=0, en;q=0.5'}).result;
    assert.match(refusedEs.body, /Page not found/);
    const rejectedQuery = await send(running.port, '/login?token=secret').result;
    assert.equal(rejectedQuery.status, 400); assert.match(rejectedQuery.body, /address is not valid/i);
    assert.equal((await send(running.port, '/connect-box?box=box-cfac').result).status, 400);
    const wrongMethod = await send(running.port, '/login', 'POST').result;
    assert.equal(wrongMethod.status, 405); assert.match(wrongMethod.body, /cannot be opened this way/i);
    assert.equal(wrongMethod.headers.allow, 'GET, HEAD');
    assert.equal((await send(running.port, '/', 'GET', 'evil.example').result).status, 403);
    assert.equal((await send(running.port, '/api/account/session?x=1').result).status, 400);
  } finally { await running.close(); }
});
test('portal traffic spends neither database limits nor the eight account slots', async () => {
  await db.pool.query('TRUNCATE account_rate_limits');
  const running = await host(); const pending: ReturnType<typeof send>[] = [];
  try {
    for (let i = 0; i < 8; i++) pending.push(send(running.port, '/api/account/signup/request', 'POST', 'localhost', true));
    const deadline = Date.now() + 3000;
    while (Number((await db.pool.query('SELECT sum(attempts) AS n FROM account_rate_limits')).rows[0].n) < 8) {
      assert.ok(Date.now() < deadline); await delay(20);
    }
    const before = (await db.pool.query('SELECT * FROM account_rate_limits ORDER BY key')).rows;
    for (const path of ['/', '/app.js', '/app.css', '/missing'])
      assert.equal((await send(running.port, path).result).status, path === '/missing' ? 404 : 200);
    assert.deepEqual((await db.pool.query('SELECT * FROM account_rate_limits ORDER BY key')).rows, before);
    const busy = await send(running.port, '/api/account/session').result;
    assert.equal(busy.status, 503); assert.match(String(busy.headers['content-security-policy']), /script-src 'self'/);
  } finally { pending.forEach(p => p.abort()); await running.close(); }
});

test('portal unavailability remains retryable and translated without an application request', async () => {
  const response = portalErrorResponse(new Request('http://localhost/', {headers: {'accept-language': 'es'}}), 503);
  assert.equal(response.status, 503); assert.equal(response.headers.get('retry-after'), '1');
  assert.match(response.headers.get('content-security-policy')!, /style-src 'self' 'unsafe-inline'/);
  assert.match(await response.text(), /Servicio no disponible/);
});

for (const path of ['/fiscal-allocations', '/account/staff-email']) test(`retired ${path} uses the ordinary translated missing page for GET and HEAD`, async () => {
  const running = await host();
  try {
    for (const locale of ['en', 'es']) for (const method of ['GET', 'HEAD']) {
      const headers = {'accept-language': locale};
      const missing = await send(running.port, '/missing', method, 'localhost', false, headers).result;
      const retired = await send(running.port, path, method, 'localhost', false, headers).result;
      assert.equal(retired.status, 404);
      assert.equal(retired.status, missing.status);
      assert.equal(retired.body, missing.body);
      if (method === 'HEAD') assert.equal(retired.body, '');
      for (const name of ['cache-control', 'referrer-policy', 'x-content-type-options', 'content-security-policy', 'content-type', 'content-length', 'set-cookie'])
        assert.deepEqual(retired.headers[name], missing.headers[name], name);
    }
  } finally {await running.close();}
});

test('the Turnstile key and policy are added only to email request documents', async () => {
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox, portalAssets: assets, port: 0,
    config: {portalOrigin: 'http://localhost', production: false, rateKey: db.rateKey, trustedProxyIps: [],
      turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}}});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  const port = address.port;
  try {
    for (const path of ['/signup', '/forgot-password', '/connect-box']) {
      const res = await send(port, path).result;
      const head = await send(port, path, 'HEAD').result;
      assert.match(res.body, /<meta name="turnstile-site-key" content="test-site">/);
      assert.doesNotMatch(res.body, /test-secret/);
      assert.match(String(res.headers['content-security-policy']), /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
      assert.match(String(res.headers['content-security-policy']), /frame-src https:\/\/challenges\.cloudflare\.com(?:;|$)/);
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(Number(head.headers['content-length']), Buffer.byteLength(res.body));
    }
    for (const path of ['/login', '/signup?token=old', '/reset-password', '/account/billing', '/app.js']) {
      const res = await send(port, path).result;
      assert.doesNotMatch(res.body, /turnstile-site-key|test-secret/);
      assert.doesNotMatch(String(res.headers['content-security-policy']), /cloudflare/);
    }
  } finally {await running.close();}
});

const company = {name: 'Synthetic "A&B" $& SL', address: '1 <Synthetic> Street', taxNumber: 'B00000000', registerEntry: 'Synthetic register'};
async function contactPortal(config: Partial<Parameters<typeof startAccountServer>[0]['config']>, check: (get: (path: string, method?: string) => ReturnType<typeof send>['result']) => Promise<void>) {
  const running = await startAccountServer({pool: db.pool, outbox: db.outbox, portalAssets: assets, port: 0,
    config: {portalOrigin: 'http://localhost', production: false, rateKey: db.rateKey, trustedProxyIps: [], ...config}});
  const address = running.server.address(); assert.ok(address && typeof address !== 'string');
  try {await check((path, method) => send(address.port, path, method).result);}
  finally {await running.close();}
}
const pageTags = (body: string) => [body.includes('<meta name="report-page" content="true">'), body.includes('<meta name="contact-page" content="true">')];
const contactDetails = (body: string) => {
  const content = /<meta name="contact-details" content="([^"]*)">/.exec(body)?.[1];
  assert.ok(content === undefined || !/[<>]/.test(content));
  return content && JSON.parse(content.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(code)));
};

test('the report and contact pages are served, linked and described only as their settings allow', async () => {
  const contactEmail = 'contact@example.test';
  const production = {production: true, portalOrigin: 'https://localhost'};
  for (const [config, report, contact, details] of [
    [{}, false, false, undefined], [{company}, false, false, undefined],
    [{contactEmail}, true, true, {email: contactEmail}], [{contactEmail, company}, true, true, {email: contactEmail, company}],
  ] as const) await contactPortal(config, async get => {
    for (const path of ['/', '/account']) {
      const page = await get(path);
      assert.deepEqual(pageTags(page.body), [report, contact]); assert.equal(contactDetails(page.body), undefined);
    }
    const reportPage = await get('/report'), contactPage = await get('/contact');
    assert.deepEqual([reportPage.status, contactPage.status], [report ? 200 : 404, contact ? 200 : 404]);
    assert.equal(contactDetails(reportPage.body), undefined); assert.deepEqual(contactDetails(contactPage.body), details);
    if (!contact) return;
    for (const path of ['/report', '/contact']) {
      const page = await get(path);
      assert.deepEqual(pageTags(page.body), [report, contact]);
      assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
      assert.doesNotMatch(String(page.headers['content-security-policy']), /cloudflare/);
      assert.equal((await get(path + '?menu=x')).status, 400);
    }
  });
  const served = contactPortalAssets(assets, {...production, contactEmail});
  assert.deepEqual([...served.forms.keys()], ['/report']);
  assert.deepEqual(pageTags(Buffer.from(served.assets.get('/index.html')!.body).toString()), [true, false]);
  assert.deepEqual([...contactPortalAssets(assets, {...production, contactEmail, company}).forms.keys()], ['/report', '/contact']);
});

test('the human check is on both forms, and nowhere new', async () => {
  await contactPortal({contactEmail: 'contact@example.test', turnstile: {siteKey: 'test-site', secretKey: 'test-secret'}}, async get => {
    for (const path of ['/report', '/contact', '/signup']) {
      const page = await get(path);
      assert.match(page.body, /<meta name="turnstile-site-key" content="test-site">/);
      assert.deepEqual(pageTags(page.body), [true, true]);
      assert.match(String(page.headers['content-security-policy']), /script-src 'self' https:\/\/challenges\.cloudflare\.com;/);
      assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
    }
    assert.ok(contactDetails((await get('/contact')).body)); assert.doesNotMatch((await get('/login')).body, /turnstile-site-key/);
  });
});
