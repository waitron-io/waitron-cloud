import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {translations, type Locale} from '../src/locale.ts';
import {returned, setup} from './setup-request-fixture.ts';

const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
const spend = 'UPDATE cloud_email_codes SET consumed_at=clock_timestamp()';
/** Every place in the tab that could still hold the token or the email. */
const kept = (page: Page) => page.evaluate(() => [location.href, JSON.stringify(history.state), ...Object.values(sessionStorage), ...Object.values(localStorage)].join(' '));

/** The address a right emailed code leads to. The account in the fixture has only a password. */
async function codeEntered(t: Parameters<typeof setup>[0], {account = false, locale = 'en' as Locale, enter = true} = {}) {
  const kit = await setup(t, {locale}), {f} = kit, c = translations[locale];
  const email = account ? kit.email : 'ana@example.test';
  async function link() {
    const {authorizationUrl, requestId} = await kit.start(), query = new URL(authorizationUrl).searchParams;
    const setupPairing = {requestId, state: query.get('state'), codeChallenge: query.get('code_challenge')};
    const post = async (path: string, body: object) => {
      const reply = await fetch(`${f.origin}/api/account/email-code/${path}`, {method: 'POST',
        headers: {origin: f.origin, 'content-type': 'application/json'}, body: JSON.stringify({...body, setupPairing})});
      assert.ok(reply.ok, await reply.clone().text());
      return reply.json();
    };
    const {token} = await post('request', {email, locale}) as {token: string};
    const {rows} = await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='email_code' ORDER BY created_at DESC LIMIT 1");
    if (enter) await post('check', {token, code: (f.db.outbox.open(rows[0]) as {code: string}).code});
    return {token, requestId, url: `${authorizationUrl}#${new URLSearchParams({email_token: token, email})}`};
  }
  const opened = await kit.open(), first = await link();
  return {...kit, ...opened, ...first, email, c, link};
}

for (const [name, change] of [
  ['already used', spend],
  ['30 minutes old', "UPDATE cloud_email_codes SET created_at=created_at-interval '31 minutes',expires_at=expires_at-interval '31 minutes'"],
] as const)
  test(`a token ${name} says that the code is no longer valid, and its button leads to today's sign-in`, async t => {
    const {f, page, url, token, email, c} = await codeEntered(t);
    await f.db.pool.query(change);
    await page.goto(url);
    await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [c.connectCodeWrong]);
    const left = await kept(page);
    assert.deepEqual([left.includes(token), left.includes(email)], [false, false]);
    await press(page, c.factorRestart);
    await page.getByLabel(c.email, {exact: false}).waitFor();
    assert.equal(await page.locator('input[name=email]').inputValue(), '');
    assert.equal(await page.getByRole('link', {name: c.signup, exact: true}).count(), 1);
    await press(page, c.pairSetupBack);
    assert.equal((await returned(page)).get('error'), 'access_denied');
  });

test('a token whose code was never entered opens no password page', async t => {
  const {page, url, c} = await codeEntered(t, {enter: false});
  await page.goto(url);
  await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
  assert.equal(await page.locator('input').count(), 0);
});

test('without the token the sign-in page of a waiting box is as before', async t => {
  const {page, url, calls, c} = await codeEntered(t);
  await page.goto(url.split('#')[0]!);
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([await page.locator('h1').textContent(), await page.locator('input[name=email]').count()], [c.pairSetupSignIn, 1]);
  assert.equal(calls.some(path => path.startsWith('/email-code')), false);
});

test('without a connection the check can be tried again', async t => {
  const {page, url, c} = await codeEntered(t);
  await page.route('**/email-code/check', route => route.abort(), {times: 1});
  await page.goto(url);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  const again = page.waitForResponse('**/email-code/check');
  await press(page, c.retry);
  assert.equal((await again).status(), 200);
});

test('a request that ended before the check goes back to the box as expired', async t => {
  const {page, url, requestId, expire} = await codeEntered(t);
  await expire(requestId);
  await page.goto(url);
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('the token and the email leave the address before the page sends anything, and only the calls about the code carry the token', async t => {
  const {page, url, token} = await codeEntered(t);
  const seen: {url: string; referer: string; page: string}[] = [], carrying: string[] = [], logged: string[] = [];
  page.on('console', message => { logged.push(message.text()); });
  await page.route('**/api/account/**', async route => {
    const request = route.request();
    seen.push({url: request.url(), referer: request.headers().referer ?? '', page: await page.evaluate(() => location.href)});
    if (request.postData()?.includes(token)) carrying.push(new URL(request.url()).pathname);
    await route.continue();
  });
  await Promise.all([page.waitForResponse('**/email-code/check'), page.goto(url)]);
  assert.ok(seen.length);
  for (const call of seen) {
    assert.equal(call.page.endsWith('/login'), true, call.page);
    assert.equal(JSON.stringify(call).includes(token), false);
  }
  assert.deepEqual([...new Set(carrying)], ['/api/account/email-code/check']);
  assert.equal(logged.join().includes(token), false);
  // Back from another site must not bring the address with the token back either.
  assert.equal(await page.evaluate(() => location.hash + location.search), '');
});
