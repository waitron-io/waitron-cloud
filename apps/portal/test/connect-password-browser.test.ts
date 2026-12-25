import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import {SignupStore} from '@waitron-cloud/registration';
import {createAccountRecoveryCodes} from '../../../packages/registration/src/account-recovery-codes.ts';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations, type Copy, type Locale} from '../src/locale.ts';
import {addVirtualAuthenticator, completeBrowserEmail, contextSignIn, prepareBrowserActionWindow} from './fixtures.ts';
import {password as fixturePassword, returned, setup, type SetupFixture} from './setup-request-fixture.ts';

declare global { interface Window {axe: typeof axe;} }
const chosen = 'A password chosen after the code';
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true}).waitFor();

const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
const spend = 'UPDATE cloud_email_codes SET consumed_at=clock_timestamp()';
/** Every place in the tab that could still hold the token or the email. */
const kept = (page: Page) => page.evaluate(() => [location.href, JSON.stringify(history.state), ...Object.values(sessionStorage), ...Object.values(localStorage)].join(' '));

/** The address a right emailed code leads to. The account in the fixture has only a password. */
async function codeEntered(t: Parameters<typeof setup>[0], {account = false, locale = 'en' as Locale, enter = true, address = 'ana@example.test'} = {}) {
  const kit = await setup(t, {locale}), {f} = kit, c = translations[locale];
  const email = account ? kit.email : address;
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
    return {token, requestId, url: `${authorizationUrl}#${new URLSearchParams({email_token: token})}`};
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
  let send!: () => void;
  const held = new Promise<void>(resolve => { send = resolve; });
  await page.route('**/email-code/check', async route => { await held; await route.continue(); });
  await press(page, c.retry);
  await page.locator('wt-spinner').waitFor();
  assert.deepEqual(await redLines(page), []);
  send();
  await heading(page, c.connectCreateTitle);
});

test('a request that ended before the check goes back to the box as expired', async t => {
  const {page, url, requestId, expire} = await codeEntered(t);
  await expire(requestId);
  await page.goto(url);
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('the token leaves the address before the page sends anything, and only the calls about the code carry the token', async t => {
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
  // The address stays wiped after the check.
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

test('an address in the link changes nothing: the page names the one that Cloud gives, and the new account is for that one', async t => {
  const {f, page, url, token, email, c} = await atNewPassword(t), other = 'victim@example.test';
  await page.goto('about:blank');
  await page.goto(`${url}&email=${encodeURIComponent(other)}`);
  await heading(page, c.connectCreateTitle);
  await page.getByText(email, {exact: true}).waitFor();
  assert.equal(await page.locator('input[name=username]').inputValue(), email);
  assert.equal(await page.getByText(other, {exact: false}).count(), 0);
  const left = await kept(page);
  assert.deepEqual([left.includes(token), left.includes(email), left.includes(other)], [true, false, false]);
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await press(page, c.passkeyAdd);
  assert.ok((await returned(page)).get('code'));
  const {rows} = await f.db.pool.query('SELECT c.email FROM cloud_passkeys p JOIN cloud_credentials c USING(account_id)');
  assert.deepEqual([rows, await count(f, 'cloud_credentials', `email='${other}'`)], [[{email}], 0]);
});

test('a password of 14 characters is refused under its field, and nothing is sent', async t => {
  const {page, calls, c} = await atNewPassword(t);
  await sendPassword(page, c, 'a'.repeat(14));
  await passwordField(page).getByText(c.passwordHelp, {exact: true}).waitFor();
  assert.equal(await page.getByText(c.passwordHelp, {exact: true}).count(), 1);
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

/** Cloud answers the password, but neither its answer nor its cookies arrive. */
async function loseAnswer(f: SetupFixture, page: Page, lost: 'whole' | 'behind a failing service', status: number) {
  if (lost === 'whole') f.loseAccountReply('/email-code/password');
  else await page.route('**/email-code/password', async route => {
    const {method, headers, postData} = {method: route.request().method(), headers: route.request().headers(), postData: route.request().postData()};
    assert.equal((await fetch(route.request().url(), {method, headers: {...headers, origin: f.origin}, body: postData})).status, status);
    await route.fulfill({status: 502, body: ''});
  }, {times: 1});
}
const losses = ['whole', 'behind a failing service'] as const;
for (const lost of losses)
  test(`a new account whose reply is lost ${lost} says that the code is no longer valid, and the chosen password then signs in`, async t => {
    const {f, page, token, email, c} = await atNewPassword(t);
    await loseAnswer(f, page, lost, 201);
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

for (const first of ['held back', 'failed once', 'failed twice'] as const)
  test(`with the first session check ${first}, an account of somebody else is never taken for the new one, and two presses send one password`, async t => {
    const {f, context, page, calls, url, email, accountEmail, c} = await codeEntered(t);
    assert.equal((await contextSignIn(f, context, accountEmail, fixturePassword)).status(), 200);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    if (first === 'held back') await page.route('**/api/account/session', async route => { await held; await route.continue(); }, {times: 1});
    else await page.route('**/api/account/session', route => route.abort('internetdisconnected'), {times: first === 'failed once' ? 1 : 2});
    await page.goto(url);
    await heading(page, c.connectCreateTitle);
    let send!: () => void;
    const sent = new Promise<void>(resolve => { send = resolve; });
    await page.route('**/email-code/password', async route => { await sent; await route.abort('internetdisconnected'); }, {times: 1});
    await page.locator('input[name=password]').fill(chosen);
    await page.evaluate(() => { for (let i = 0; i < 2; i++) document.querySelector('form')!.dispatchEvent(new Event('submit', {cancelable: true})); });
    await page.waitForFunction(() => (document.querySelector('#submit') as HTMLElement & {loading?: boolean}).loading === true);
    if (first === 'held back') assert.equal(calls.includes('/email-code/password'), false);
    release(); send();
    await page.getByText(c.requestFailed, {exact: true}).waitFor();
    await heading(page, c.connectCreateTitle);
    await page.getByText(email, {exact: true}).waitFor();
    assert.equal(calls.filter(path => path === '/email-code/password').length, 1);
    await press(page, c.continue);
    await heading(page, c.connectTitle);
    const {accountId} = await page.evaluate(async () => (await fetch('/api/account/session')).json()) as {accountId: string};
    assert.equal(await count(f, 'cloud_credentials', `email='ana@example.test' AND account_id='${accountId}'`), 1);
  });

test('an account made for the address meanwhile asks for its own password', async t => {
  const {f, page, email, c} = await atNewPassword(t), signup = new SignupStore(f.db.pool, f.db.outbox);
  await signup.request(email);
  await signup.completeAccount((await signupVerification(f.db, email)).token, {password: fixturePassword});
  await sendPassword(page, c);
  await page.getByText(c.credentials, {exact: true}).waitFor();
  await heading(page, c.connectKnownTitle);
  const field = page.locator('input[name=password]');
  assert.deepEqual([await redLines(page), await field.inputValue(), await field.getAttribute('autocomplete')], [[c.credentials], '', 'current-password']);
  await sendPassword(page, c, fixturePassword);
  await heading(page, c.connectTitle);
});

test('a request that the box already used is said when the hour ends, on the ordinary sign-in', async t => {
  const {f, page, requestId, token, c} = await atNewPassword(t);
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61 * 60_000; document.dispatchEvent(new Event('visibilitychange')); });
  await page.locator('input[name=email]').waitFor();
  assert.deepEqual([await redLines(page), (await kept(page)).includes(token)], [[c.connectTaken], false]);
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

type Methods = {passkey?: boolean; app?: boolean; codes?: boolean};
/** `12`: the address has an account. The device holds its passkey, when it has one. */
async function atKnownAccount(t: Parameters<typeof setup>[0], {passkey = false, app = false, codes = false}: Methods = {}, locale: Locale = 'en') {
  const kit = await codeEntered(t, {account: true, locale}), {f, context, page, email, c} = kit;
  const device = await addVirtualAuthenticator(context, page);
  t.after(() => device.close());
  let saved: string[] = [], secret = '';
  if (passkey || app) {
    assert.equal((await contextSignIn(f, context, email, fixturePassword, locale)).status(), 200);
    await page.goto(`${f.origin}/account`);
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
    if (passkey) {
      await prepareBrowserActionWindow(f, page);
      await press(page, c.passkeyAdd);
      await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
    }
    if (app) {
      await prepareBrowserActionWindow(f, page);
      await press(page, c.factorEnable);
      secret = (await page.locator('.factor-secret').textContent())!;
      await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
      await press(page, c.factorActivate);
      await heading(page, c.factorCodesTitle);
      saved = await page.locator('.factor-codes code').allTextContents();
    }
    await context.clearCookies();
  }
  if (codes) {
    const client = await f.db.pool.connect();
    try { saved = await createAccountRecoveryCodes(client, (await client.query('SELECT account_id FROM cloud_credentials WHERE email=$1', [email])).rows[0].account_id); }
    finally { client.release(); }
  }
  const mails = await count(f, 'email_outbox');
  kit.calls.length = 0;
  await page.goto(kit.url);
  await heading(page, c.connectKnownTitle);
  return {...kit, codes: saved, secret, mails};
}
const buttons = (page: Page) => page.locator('main wt-button').evaluateAll(all => all.map(button => [button.textContent!.trim(), button.getAttribute('variant')]));
async function usePassword(page: Page, c: Copy, value = fixturePassword) {
  await press(page, c.connectUsePassword);
  await sendPassword(page, c, value);
}

for (const locale of ['en', 'es'] as const)
  test(`${locale}: an account with only a password adds its first passkey after it, without a second email`, async t => {
    const {f, page, calls, token, email, mails, c} = await atKnownAccount(t, {}, locale);
    assert.deepEqual(await buttons(page), [[c.connectUsePassword, 'primary']]);
    assert.deepEqual((await page.locator('main').getByRole('link').allTextContents()), [c.ownerRecoveryLost]);
    await press(page, c.connectUsePassword);
    await page.waitForFunction(() => document.querySelector('wt-input[name=password]')?.shadowRoot?.activeElement?.matches('input'));
    assert.deepEqual(await page.locator('main input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).autocomplete)), ['username', 'current-password']);
    assert.deepEqual(await buttons(page), [[c.continue, 'primary']]);
    await sendPassword(page, c, fixturePassword);
    await heading(page, c.connectTitle);
    const left = await kept(page);
    assert.deepEqual([left.includes(token), left.includes(email)], [false, false]);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
    assert.equal(await count(f, 'email_outbox'), mails);
    assert.deepEqual(calls.filter(path => /login|email-code/.test(path)), ['/email-code/check', '/email-code/password']);
  });

test('an account with a passkey connects the box with it in one press', async t => {
  const {f, page, calls, mails, token, c} = await atKnownAccount(t, {passkey: true});
  assert.deepEqual(await buttons(page), [[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']]);
  const rows = await page.locator('.connect-ways > *').evaluateAll(all => all.map(way => { const {left, height} = way.getBoundingClientRect(); return [left, height]; }));
  assert.ok(rows.length === 2 && rows[0]![0] === rows[1]![0] && rows.every(([, height]) => height! >= 44), JSON.stringify(rows));
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual([await count(f, 'email_outbox'), calls.includes('/email-code/password')], [mails, false]);
  await page.goto(f.origin + '/login');
  assert.equal((await kept(page)).includes(token), false);
});

for (const [name, methods, next] of [
  ['a passkey', {passkey: true}, 'box'], ['a passkey and unused codes', {passkey: true, codes: true}, 'recovery'],
  ['an app', {app: true}, 'app'], ['a passkey and an app', {passkey: true, app: true}, 'app'],
] as const)
  test(`with ${name} the password leads to ${next === 'box' ? 'the box' : `the ${next} code`}, and no page says so before the password is right`, async t => {
    const {f, page, codes, secret, mails, c} = await atKnownAccount(t, methods);
    const passkey = 'passkey' in methods;
    const hints = [c.factorTitle, c.factorTotp, c.factorRecovery, c.connectUseApp, c.connectRecoveryHelp, c.factorLoginHelp, c.connectAppCode].map(text => text.toLowerCase());
    const silent = async () => {
      const text = (await page.locator('main').innerText()).toLowerCase();
      assert.deepEqual([hints.filter(hint => text.includes(hint)), /authenticator|recovery|\bapp\b|\bcodes?\b/.test(text)], [[], false], text);
    };
    await silent();
    const first = await page.locator('main').innerText();
    await press(page, c.connectUsePassword);
    await silent();
    await sendPassword(page, c, 'A wrong password entirely');
    await page.getByText(c.credentials, {exact: true}).waitFor();
    await silent();
    // Without a passkey the page is the one of an account that has only a password.
    if (!passkey) assert.deepEqual(first.split('\n').map(line => line.trim()).filter(Boolean),
      [c.connectKnownTitle, 'EMAIL', c.connectUsePassword, c.ownerRecoveryLost, c.changeEmail, c.pairSetupBack].map(line => line === 'EMAIL' ? first.split('\n').map(l => l.trim()).filter(Boolean)[1] : line));
    await sendPassword(page, c, fixturePassword);
    if (next !== 'box') {
      await heading(page, next === 'app' ? c.factorTitle : c.factorRecovery);
      await page.locator('input[name=factorProof]').fill(next === 'app' ? actionTestTotp(secret, 1) : codes[0]!);
      await press(page, c.factorVerify);
    }
    assert.ok((await returned(page)).get('code'));
    assert.equal(await count(f, 'email_outbox'), mails);
  });

test('a new owner who chose the app, and connects a second box later, has typed two passwords, not three', async t => {
  const {page, context, link, c} = await atNewPassword(t);
  let typed = 0;
  const type = async () => { typed++; await sendPassword(page, c); };
  await type();
  await heading(page, c.connectTitle);
  await press(page, c.connectUseApp);
  await heading(page, c.connectAppTitle);
  const secret = (await page.locator('.factor-secret').textContent())!;
  await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
  await press(page, c.continue);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
  await context.clearCookies();
  await page.goto((await link()).url);
  await press(page, c.connectUsePassword);
  await type();
  await page.locator('input[name=factorProof]').fill(actionTestTotp(secret, 1));
  await press(page, c.factorVerify);
  assert.ok((await returned(page)).get('code'));
  assert.equal(typed, 2);
});

test('a reload on a known account shows the same page, and Back returns from the password to the passkey', async t => {
  const {page, email, c} = await atKnownAccount(t, {passkey: true});
  await page.reload();
  await heading(page, c.connectKnownTitle);
  await page.getByText(email, {exact: true}).waitFor();
  await press(page, c.connectUsePassword);
  assert.deepEqual(await buttons(page), [[c.connectAppBack, 'secondary'], [c.continue, 'primary']]);
  await press(page, c.connectAppBack);
  assert.deepEqual(await buttons(page), [[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']]);
});

test('a wrong or missing password is refused, and the right one then goes on', async t => {
  const {page, calls, c} = await atKnownAccount(t);
  await press(page, c.connectUsePassword);
  await press(page, c.continue);
  await passwordField(page).getByText(c.requiredPassword, {exact: true}).waitFor();
  assert.equal(calls.includes('/email-code/password'), false);
  await sendPassword(page, c, 'A wrong password entirely');
  await page.getByText(c.credentials, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), await page.locator('input[name=password]').inputValue()], [[c.credentials], '']);
  await sendPassword(page, c, fixturePassword);
  await heading(page, c.connectTitle);
});

test('a closed passkey prompt says so, a refused passkey says so, and the password still works', async t => {
  const {page, c} = await atKnownAccount(t, {passkey: true});
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = () => { navigator.credentials.get = get; return Promise.reject(new DOMException('Closed', 'NotAllowedError')); };
  });
  await press(page, c.passkeySignIn);
  await page.getByText(c.passkeyCancelled, {exact: true}).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'connect-passkey');
  assert.deepEqual(await redLines(page), []);
  await page.route('**/passkeys/authentication/verify', route => route.fulfill({status: 401, json: {error: 'credentials_invalid'}}), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.passkeyNotAccepted, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), await page.getByText(c.passkeyCancelled, {exact: true}).count()], [[c.passkeyNotAccepted], 0]);
  await page.route('**/passkeys/authentication/options', route => route.abort(), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await usePassword(page, c);
  assert.ok((await returned(page)).get('code'));
});

test('a passkey accepted without a way back to the box says so, forgets the token, and tries only the way back again', async t => {
  const {page, calls, token, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), (await kept(page)).includes(token)], [[c.requestFailed], false]);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.equal(calls.filter(path => path === '/passkeys/authentication/verify').length, 1);
});

for (const [name, arrives] of [['is lost', true], ['never reached Cloud', false]] as const)
  for (const next of ['passkey', 'password'] as const)
    test(`a dropout after which the passkey ${name} and the return fails: the ${next} then reaches the box`, async t => {
      const {page, c} = await atKnownAccount(t, {passkey: true});
      await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
      await page.route('**/passkeys/authentication/verify', async route => { if (arrives) await route.fetch(); await route.abort(); }, {times: 1});
      await press(page, c.passkeySignIn);
      await page.getByText(c.requestFailed, {exact: true}).waitFor();
      if (next === 'passkey') await press(page, c.passkeySignIn); else await usePassword(page, c);
      assert.ok((await returned(page)).get('code'));
    });

test('an accepted passkey, two failed returns with a reload between them: the next press still reaches the box', async t => {
  const {page, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 2});
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  const second = page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
  await page.reload();
  await second;
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
});

test('on the ordinary sign-in of a waiting box, an accepted passkey whose return failed reaches the box on the next press', async t => {
  const {page, url, c} = await atKnownAccount(t, {passkey: true});
  await page.goto(url.split('#')[0]!);
  await page.locator('input[name=email]').waitFor();
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
  await press(page, c.passkeySignIn);
  await failed;
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
});

const failedReturn = (page: Page) => page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
/** Cloud answers the passkey, but the page never sees the answer. */
const losePasskeyAnswer = (page: Page) =>
  page.route('**/passkeys/authentication/verify', async route => { await route.fetch(); await route.abort(); }, {times: 1});
/** The ordinary sign-in of a waiting box, after a passkey that Cloud accepted and a return that failed. */
async function atFailedReturn(t: Parameters<typeof setup>[0]) {
  const kit = await atKnownAccount(t, {passkey: true}), {page, url, calls, c} = kit;
  await page.goto(url.split('#')[0]!);
  await page.locator('input[name=email]').waitFor();
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = failedReturn(page);
  await press(page, c.passkeySignIn);
  await failed;
  await page.getByRole('button', {name: c.passkeySignIn, exact: true, disabled: false}).waitFor();
  calls.length = 0;
  return kit;
}
async function reloadWithoutSession(page: Page, times?: number) {
  await page.route('**/api/account/session', route => route.abort(), {times});
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/session'));
  await page.reload();
  await failed;
}

test('a lost passkey answer, two failed returns with a reload between them: trying the check again reaches the box', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 2});
  await losePasskeyAnswer(page);
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  const second = failedReturn(page);
  await page.reload();
  await second;
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  calls.length = 0;
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('on the ordinary sign-in, a failed return and a reload that cannot read the session: the next passkey press reaches the box', async t => {
  const {page, calls, c} = await atFailedReturn(t);
  await reloadWithoutSession(page, 1);
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('on the ordinary sign-in, an email and password after a failed return go to the box with the earlier sign-in', async t => {
  const {page, calls, email, c} = await atFailedReturn(t);
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill(fixturePassword);
  await press(page, c.login);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('on the ordinary sign-in, a failed return is tried again only for the account that signed in, and a final refusal only once', async t => {
  const {f, context, page, requestId, calls, c} = await atFailedReturn(t);
  const other = {id: randomUUID(), email: `other-${randomUUID()}@example.test`};
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [other.id]);
  await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())', [other.id, other.email, await hashSecret(fixturePassword)]);
  const holder = async () => (await f.db.pool.query('SELECT cloud_account_id,cloud_session_id,code_hash FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows;
  const first = await holder();
  assert.equal((await contextSignIn(f, context, other.email, fixturePassword)).status(), 200);
  const tried = page.waitForResponse('**/pairing/authorize');
  await press(page, c.passkeySignIn);
  assert.equal((await tried).status(), 403);
  await page.getByText(c.pairUnavailable, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/pairing/authorize', '/passkeys/authentication/options', '/passkeys/authentication/verify']);
  calls.length = 0;
  const again = page.waitForResponse('**/passkeys/authentication/verify');
  await press(page, c.passkeySignIn);
  assert.equal((await again).status(), 400);
  await page.getByText(c.pairUnavailable, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/passkeys/authentication/options', '/passkeys/authentication/verify']);
  assert.deepEqual([await holder(), new URL(page.url()).pathname], [first, '/login']);
});

test('on the ordinary sign-in, a failed return is never tried for the next box', async t => {
  const {page, requestId, link, c} = await atFailedReturn(t), next = await link();
  const asked: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/pairing/authorize')) asked.push(request.postDataJSON().requestId); });
  await page.goto(next.url.split('#')[0]!);
  await press(page, c.passkeySignIn);
  assert.equal((await returned(page)).get('request_id'), next.requestId);
  assert.ok(asked.length > 0 && asked.every(id => id === next.requestId && id !== requestId), asked.join());
});

test('on the ordinary sign-in, a request that ended after the failed return goes back to the box as expired', async t => {
  const {page, requestId, expire, c} = await atFailedReturn(t);
  await expire(requestId);
  await press(page, c.passkeySignIn);
  assert.equal((await returned(page)).get('error'), 'expired');
});

for (const way of ['passkey', 'password'] as const)
  test(`without a waiting box, a ${way} sign-in whose session cannot be read asks nothing about a box`, async t => {
    const {f, page, email, calls, c} = await atKnownAccount(t, {passkey: true});
    await page.goto(`${f.origin}/signup`);
    await page.evaluate(() => sessionStorage.clear());
    await page.route('**/api/account/session', route => route.abort(), {times: 1});
    await page.goto(`${f.origin}/login`);
    calls.length = 0;
    if (way === 'passkey') {
      await press(page, c.passkeySignIn);
      await page.getByText(c.accountIntro, {exact: true}).waitFor();
      assert.deepEqual(calls.slice(0, 2), ['/passkeys/authentication/options', '/passkeys/authentication/verify']);
    } else {
      await page.getByLabel(c.email).fill(email);
      await page.locator('input[name=password]').fill(fixturePassword);
      await press(page, c.login);
      await page.locator('input[name=factorProof]').waitFor();
      assert.deepEqual(calls, ['/login']);
    }
    assert.equal(calls.some(path => path.startsWith('/pairing/')), false);
  });

test('a new visitor whose session cannot be read signs in after one refused return, with what was typed', async t => {
  const {page, url, calls, email, c} = await atKnownAccount(t);
  await page.goto(url.split('#')[0]!);
  await page.locator('input[name=email]').waitFor();
  await reloadWithoutSession(page);
  let send!: () => void;
  const held = new Promise<void>(resolve => { send = resolve; });
  await page.route('**/pairing/authorize', async route => { await held; await route.continue(); });
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill(fixturePassword);
  calls.length = 0;
  const refused = page.waitForResponse('**/pairing/authorize'), login = page.waitForRequest('**/api/account/login');
  await page.locator('#submit').evaluate(button => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
  await page.waitForFunction(() => (document.querySelector('#submit') as HTMLElement & {disabled: boolean}).disabled);
  assert.deepEqual([await page.locator('input[name=email]').inputValue(), await page.locator('input[name=password]').inputValue()], [email, fixturePassword]);
  send();
  assert.equal((await refused).status(), 401);
  const {email: sentEmail, password: sentPassword} = (await login).postDataJSON();
  assert.deepEqual([sentEmail, sentPassword], [email, fixturePassword]);
  await page.locator('input[name=factorProof]').waitFor();
  assert.deepEqual(calls, ['/pairing/authorize', '/login']);
});

test('a limit on the return after a lost passkey answer shows its wait and stops the passkey until it is over', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/authorize', route => route.fulfill({status: 429, headers: {'retry-after': '6'}, json: {error: 'rate_limited'}}), {times: 1});
  await losePasskeyAnswer(page);
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  const off = (name: string) => page.getByRole('button', {name, exact: true}).isDisabled();
  assert.deepEqual([await page.getByText(c.cooldown, {exact: false}).count(), await off(c.passkeySignIn), await off(c.connectUsePassword)], [1, true, false]);
  calls.length = 0;
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('a limit on the cancellation leaves the passkey usable', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/cancel', route => route.fulfill({status: 429, headers: {'retry-after': '40'}, json: {error: 'rate_limited'}}), {times: 1});
  calls.length = 0;
  await press(page, c.pairSetupBack);
  await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/cancel', '/passkeys/authentication/options', '/passkeys/authentication/verify', '/pairing/authorize']);
});

test('a limit stops only the button it refused, and its wait shows only there', async t => {
  const {page, c} = await atKnownAccount(t, {passkey: true});
  const limited = {status: 429, headers: {'retry-after': '40'}, json: {error: 'rate_limited'}};
  const off = () => page.locator('main').getByRole('button').evaluateAll(all => all.filter(button => (button as HTMLButtonElement).disabled).map(button => (button.getRootNode() as ShadowRoot).host?.textContent!.trim() ?? button.textContent!.trim()));
  const waits = () => page.getByText(c.cooldown, {exact: false}).count();
  await page.route('**/email-code/password', route => route.fulfill(limited), {times: 1});
  await usePassword(page, c);
  await page.getByText(c.limited, {exact: true}).waitFor();
  assert.deepEqual([await off(), await waits()], [[c.continue], 1]);
  await press(page, c.connectAppBack);
  assert.deepEqual([await off(), await waits(), await redLines(page)], [[], 0, []]);
  await page.route('**/passkeys/authentication/options', route => route.fulfill(limited), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  assert.deepEqual([await off(), await waits()], [[c.passkeySignIn], 1]);
  await press(page, c.connectUsePassword);
  assert.deepEqual([await off(), await waits()], [[c.continue], 1]);
  await press(page, c.changeEmail);
  await page.locator('input[name=email]').waitFor();
});

test('a limit on the passkey leaves the password usable', async t => {
  const {page, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/passkeys/authentication/options', route => route.fulfill({status: 429, headers: {'retry-after': '40'}, json: {error: 'rate_limited'}}), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  await usePassword(page, c);
  assert.ok((await returned(page)).get('code'));
});

test('a device without passkeys offers the password of an account that has one', async t => {
  const {page, url, c} = await atKnownAccount(t, {passkey: true});
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'PublicKeyCredential'); });
  await page.goto('about:blank');
  await page.goto(url);
  await page.getByText(c.connectNoPasskeys, {exact: true}).waitFor();
  assert.deepEqual(await buttons(page), [[c.connectUsePassword, 'primary']]);
});

test('a sign-in whose reply is cut short still goes to the box', async t => {
  const {f, page, c} = await atKnownAccount(t, {passkey: true});
  f.loseAccountReply('/email-code/password', 'body');
  await usePassword(page, c);
  assert.ok((await returned(page)).get('code'));
});

test('a sign-in whose reply is lost whole says that the code is no longer valid, and leaves the way to start again', async t => {
  const {f, page, c} = await atKnownAccount(t, {app: true});
  f.loseAccountReply('/email-code/password');
  await usePassword(page, c);
  await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await press(page, c.factorRestart);
  await page.locator('input[name=email]').waitFor();
});

for (const lost of losses)
  test(`a sign-in that took the request and whose reply is lost ${lost} says that the request is taken, and cancelling tells the box`, async t => {
    const {f, page, c} = await atKnownAccount(t, {passkey: true});
    await loseAnswer(f, page, lost, 200);
    await usePassword(page, c);
    await page.getByText(c.connectTaken, {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [c.connectTaken]);
    await press(page, c.pairSetupBack);
    assert.equal((await returned(page)).get('error'), 'access_denied');
  });

for (const [name, leave, field] of [
  ['another address', (page: Page, c: Copy) => press(page, c.changeEmail), 'password'],
  ['a lost sign-in method', (page: Page, c: Copy) => page.getByRole('link', {name: c.ownerRecoveryLost, exact: true}).click(), 'email'],
] as const)
  test(`${name} leads to today's page, and the token and its email are forgotten`, async t => {
    const {f, page, token, email, c} = await atKnownAccount(t, {passkey: true});
    await leave(page, c);
    await page.locator(`input[name=${field}]`).waitFor();
    const left = await kept(page);
    assert.deepEqual([left.includes(token), left.includes(email), await page.locator('input[name=email]').inputValue()], [false, false, '']);
    await page.goto(f.origin + '/login');
    await page.locator('input[name=password]').waitFor();
  });

test('a browser that prefers passkeys is not asked for one until its button is pressed', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.evaluate(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  calls.length = 0;
  await page.reload();
  await heading(page, c.connectKnownTitle);
  await page.waitForTimeout(500);
  assert.equal(calls.some(path => path.startsWith('/passkeys')), false);
});

test('a long address does not widen the page', async t => {
  const long = 'administracion@restaurantelacasadelabuela.es', {page, url, c} = await codeEntered(t, {address: long});
  await page.goto(url);
  await heading(page, c.connectCreateTitle);
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 640});
    await page.getByText(long, {exact: true}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
});

for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const)
  test(`${locale} ${colorScheme}: the pages after the code fit a phone and pass accessibility checks`, async t => {
    const kit = await codeEntered(t, {locale}), {page, url, c} = kit;
    await page.setViewportSize({width: 375, height: 812});
    await page.emulateMedia({colorScheme});
    const check = async (name: string) => {
      await page.evaluate(axe.source);
      const problems = await page.evaluate(async () => (await window.axe.run(document)).violations.map(found => ({id: found.id, nodes: found.nodes.map(node => node.target)})));
      assert.deepEqual(problems, [], name);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    };
    await page.goto(url);
    await heading(page, c.connectCreateTitle);
    await check('new password');
    await sendPassword(page, c, 'short');
    await check('new password refused');
    let answer: object = {status: 200, json: {email: 'ana@example.test', account: true, passkey: true}};
    await page.route('**/email-code/check', route => route.fulfill(answer));
    await page.reload();
    await heading(page, c.connectKnownTitle);
    await check('known account');
    await page.route('**/email-code/password', route => route.fulfill({status: 401, json: {error: 'credentials_invalid'}}));
    await usePassword(page, c);
    await page.getByText(c.credentials, {exact: true}).waitFor();
    await check('password refused');
    answer = {status: 400, json: {error: 'email_code_ended'}};
    await page.reload();
    await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
    await check('ended');
  });
