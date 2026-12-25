import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {translations, type Copy, type Locale} from '../src/locale.ts';
import {addVirtualAuthenticator, completeBrowserEmail, contextSignIn} from './fixtures.ts';
import {password as fixturePassword, returned, setup, type SetupFixture} from './setup-request-fixture.ts';

const chosen = 'A password chosen after the code';
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true}).waitFor();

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
  return {...kit, ...opened, ...first, email, accountEmail: kit.email, c, link};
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

const count = async (f: SetupFixture, table: string, where = 'true') =>
  (await f.db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
const passwordField = (page: Page) => page.locator('wt-input[name=password]');
async function sendPassword(page: Page, c: Copy, value = chosen) {
  await page.locator('input[name=password]').fill(value);
  await press(page, c.continue);
}
/** `04`: the address has no account yet. */
async function atNewPassword(t: Parameters<typeof setup>[0], locale: Locale = 'en') {
  const kit = await codeEntered(t, {locale}), {context, page, url, c} = kit;
  const device = await addVirtualAuthenticator(context, page);
  t.after(() => device.close());
  await page.goto(url);
  await heading(page, c.connectCreateTitle);
  return kit;
}

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a new owner chooses one password, adds a passkey and is back at the box, with one email`, async t => {
    const {f, page, calls, token, email, c} = await atNewPassword(t, locale);
    await page.waitForFunction(() => document.querySelector('wt-input[name=password]')?.shadowRoot?.activeElement?.matches('input'));
    assert.deepEqual(await page.locator('main p').filter({hasText: /\S/}).allTextContents(), [email, c.passwordHelp]);
    assert.deepEqual(await page.locator('main input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).autocomplete)), ['username', 'new-password']);
    assert.equal(await passwordField(page).getByText(c.password, {exact: true}).count(), 1);
    await page.locator('input[name=password]').fill(chosen);
    await page.keyboard.press('Enter');
    await heading(page, c.connectTitle);
    const left = await kept(page);
    assert.deepEqual([left.includes(token), left.includes(email)], [false, false]);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual([await count(f, 'cloud_credentials', "email='ana@example.test'"), await count(f, 'email_outbox', "kind<>'verification'")], [1, 1]);
    assert.deepEqual(calls.filter(path => /login|email-code/.test(path)), ['/email-code/check', '/email-code/password']);
  });

test('a reload on the new password shows the same page, and its password still makes the account', async t => {
  const {page, email, c} = await atNewPassword(t);
  await page.reload();
  await heading(page, c.connectCreateTitle);
  await page.getByText(email, {exact: true}).waitFor();
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
});

test('a password of 14 characters is refused under its field, and nothing is sent', async t => {
  const {page, calls, c} = await atNewPassword(t);
  await sendPassword(page, c, 'a'.repeat(14));
  await passwordField(page).getByText(c.passwordHelp, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), calls.includes('/email-code/password')], [[], false]);
  await sendPassword(page, c, 'á'.repeat(600));
  await passwordField(page).getByText(c.passwordLong, {exact: true}).waitFor();
  assert.equal(calls.includes('/email-code/password'), false);
});

for (const [name, reply, sentence] of [
  ['a leaked password', {status: 400, json: {error: 'password_compromised'}}, 'passwordCompromised'],
  ['five new accounts from this connection', {status: 429, headers: {'retry-after': '40000'}, json: {error: 'signup_rate_limited'}}, 'signupConnectionLimited'],
  ['five new accounts from this email provider', {status: 429, headers: {'retry-after': '40000'}, json: {error: 'signup_domain_limited'}}, 'signupDomainLimited'],
  ['too many tries', {status: 429, headers: {'retry-after': '30'}, json: {error: 'rate_limited'}}, 'limited'],
  ['a request someone else took', {status: 400, json: {error: 'pairing_unavailable'}}, 'connectTaken'],
  ['a service that is down', {status: 503, json: {error: 'temporarily_unavailable'}}, 'requestFailed'],
  ['a proxy that lets nobody in', {status: 403, body: 'closed'}, 'requestFailed'],
] as const)
  test(`the new password's page says only what happened and stays: ${name}`, async t => {
    const {page, c} = await atNewPassword(t);
    await page.route('**/email-code/password', route => route.fulfill(reply), {times: 1});
    await sendPassword(page, c);
    await page.getByText(c[sentence], {exact: true}).waitFor();
    const underField = sentence === 'passwordCompromised';
    assert.deepEqual([await redLines(page), await passwordField(page).getByText(c[sentence], {exact: true}).count()], underField ? [[], 1] : [[c[sentence]], 0]);
    assert.equal(await page.getByText(c.cooldown, {exact: false}).count(), sentence === 'limited' ? 1 : 0);
    if (sentence === 'limited') return;
    assert.equal(await page.locator('input[name=password]').inputValue(), chosen);
    await press(page, c.continue);
    await heading(page, c.connectTitle);
  });

test('a new password that never reached Cloud can be sent again', async t => {
  const {page, c} = await atNewPassword(t);
  await page.route('**/api/account/**', route => route.abort('internetdisconnected'));
  await sendPassword(page, c);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await page.unroute('**/api/account/**');
  await press(page, c.continue);
  await heading(page, c.connectTitle);
});

test('a new account whose reply is cut short goes on to its first passkey', async t => {
  const {f, page, token, c} = await atNewPassword(t);
  f.loseAccountReply('/email-code/password', 'body');
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  assert.equal((await kept(page)).includes(token), false);
  await press(page, c.passkeyAdd);
  assert.ok((await returned(page)).get('code'));
});

for (const lost of ['whole', 'behind a failing service'] as const)
  test(`a new account whose reply is lost ${lost} says that the code is no longer valid, and the chosen password then signs in`, async t => {
    const {f, page, token, email, c} = await atNewPassword(t);
    if (lost === 'whole') f.loseAccountReply('/email-code/password');
    else await page.route('**/email-code/password', async route => {
      // Cloud makes the account, but neither its answer nor its cookies arrive.
      const {method, headers, postData} = {method: route.request().method(), headers: route.request().headers(), postData: route.request().postData()};
      assert.equal((await fetch(route.request().url(), {method, headers: {...headers, origin: f.origin}, body: postData})).status, 201);
      await route.fulfill({status: 502, body: ''});
    });
    await sendPassword(page, c);
    await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
    assert.equal(await count(f, 'cloud_credentials', "email='ana@example.test'"), 1);
    assert.equal((await kept(page)).includes(token), false);
    await press(page, c.factorRestart);
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill(chosen);
    await press(page, c.login);
    await completeBrowserEmail(f, page, email);
    await heading(page, c.connectTitle);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
  });

test('an account of somebody else that is signed in here is never taken for the new one', async t => {
  const {f, context, page, url, email, accountEmail, c} = await codeEntered(t);
  assert.equal((await contextSignIn(f, context, accountEmail, fixturePassword)).status(), 200);
  await page.goto(url);
  await heading(page, c.connectCreateTitle);
  await page.route('**/email-code/password', route => route.abort('internetdisconnected'), {times: 1});
  await sendPassword(page, c);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await page.getByText(email, {exact: true}).waitFor();
  await press(page, c.continue);
  await heading(page, c.connectTitle);
  const {accountId} = await page.evaluate(async () => (await fetch('/api/account/session')).json()) as {accountId: string};
  assert.equal(await count(f, 'cloud_credentials', `email='ana@example.test' AND account_id='${accountId}'`), 1);
});

test('the new password page returns to the box when its hour ends, and when it is cancelled', async t => {
  const {page, requestId, expire, link, token, c} = await atNewPassword(t);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
  const next = await link();
  await page.goto(next.url);
  await heading(page, c.connectCreateTitle);
  await expire(next.requestId);
  await sendPassword(page, c);
  assert.equal((await returned(page)).get('error'), 'expired');
  await page.goto(next.url.split('?')[0]!);
  assert.deepEqual([next.requestId === requestId, (await kept(page)).includes(token), (await kept(page)).includes(next.token)], [false, false, false]);
});
