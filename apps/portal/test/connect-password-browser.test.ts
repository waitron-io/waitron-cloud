import assert from 'node:assert/strict';
import {test} from 'node:test';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import {SignupStore} from '@waitron-cloud/registration';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations, type Copy} from '../src/locale.ts';
import {completeBrowserEmail, contextSignIn, mailFor} from './fixtures.ts';
import {password as fixturePassword, returned, setup} from './setup-request-fixture.ts';
import {outsideRecord, readRecord} from './setup-record-fixture.ts';
import {atKnownAccount, atNewPassword, buttons, chosen, codeEntered, count, forgotten, heading, holdPasskeys, kept, loseAnswer, losses, passwordField, passwordFocused, press, redLines, sendPassword, spend, usePassword} from './connect-password-fixture.ts';

/** The token is gone, and the address is in the record alone. */
async function onlyInRecord(page: Page, token: string, email: string) {
  assert.deepEqual([(await kept(page)).includes(token), (await readRecord(page))?.email, (await outsideRecord(page)).includes(email)], [false, email, false]);
}

declare global { interface Window {axe: typeof axe;} }

for (const [name, change] of [
  ['already used', spend],
  ['30 minutes old', "UPDATE cloud_email_codes SET created_at=created_at-interval '31 minutes',expires_at=expires_at-interval '31 minutes'"],
] as const)
  test(`a token ${name} says that the emailed code is no longer valid, and its button leads to today's sign-in`, async t => {
    const {f, page, openProved, token, email, c} = await codeEntered(t);
    await f.db.pool.query(change);
    await openProved(page);
    await page.getByText(c.connectCodeEnded, {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [c.connectCodeEnded]);
    await onlyInRecord(page, token, email);
    await press(page, c.factorRestart);
    await page.getByLabel(c.email, {exact: false}).waitFor();
    assert.equal(await page.locator('input[name=email]').inputValue(), '');
    assert.equal(await page.getByRole('link', {name: c.signup, exact: true}).count(), 1);
    await press(page, c.pairSetupBack);
    assert.equal((await returned(page)).get('error'), 'access_denied');
    await forgotten(page, f.origin, email);
  });

test('a token whose code was never entered opens the ordinary form, and no page of an entered code', async t => {
  const {page, calls, openProved, c} = await codeEntered(t, {enter: false});
  await openProved(page);
  await heading(page, c.pairSetupSignIn);
  assert.deepEqual([await page.locator('input[name=email]').count(), await page.locator('input[name=password]').count()], [1, 1]);
  assert.deepEqual([await page.locator('.connect-email').count(), calls.filter(path => path.startsWith('/email-code'))], [0, []]);
});

test('without the token the sign-in page of a waiting box is as before', async t => {
  const {page, url, calls, c} = await codeEntered(t);
  await page.goto(url);
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([await page.locator('h1').textContent(), await page.locator('input[name=email]').count()], [c.pairSetupSignIn, 1]);
  assert.equal(calls.some(path => path.startsWith('/email-code')), false);
});

test('without a connection the check can be tried again', async t => {
  const {page, openProved, c} = await codeEntered(t);
  await page.route('**/email-code/check', route => route.abort(), {times: 1});
  await openProved(page);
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
  const {page, openProved, requestId, expire} = await codeEntered(t);
  await expire(requestId);
  await openProved(page);
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('no address holds the token, and only the calls about the code carry it', async t => {
  const {page, openProved, token} = await codeEntered(t);
  const seen: {url: string; referer: string; page: string}[] = [], carrying: string[] = [], logged: string[] = [];
  page.on('console', message => { logged.push(message.text()); });
  await page.route('**/api/account/**', async route => {
    const request = route.request();
    seen.push({url: request.url(), referer: request.headers().referer ?? '', page: await page.evaluate(() => location.href)});
    if (request.postData()?.includes(token)) carrying.push(new URL(request.url()).pathname);
    await route.continue();
  });
  await Promise.all([page.waitForResponse('**/email-code/check'), openProved(page)]);
  assert.ok(seen.length);
  for (const call of seen) {
    assert.equal(call.page.endsWith('/login'), true, call.page);
    assert.equal(JSON.stringify(call).includes(token), false);
  }
  assert.deepEqual([...new Set(carrying)], ['/api/account/email-code/check']);
  assert.equal(logged.join().includes(token), false);
  assert.equal(await page.evaluate(() => location.hash + location.search), '');
});

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a new owner chooses one password, adds a passkey and is back at the box, with one email`, async t => {
    const {f, page, calls, token, email, c} = await atNewPassword(t, locale);
    await passwordFocused(page);
    assert.deepEqual(await page.locator('main p').filter({hasText: /\S/}).allTextContents(), [email, c.passwordHelp]);
    assert.deepEqual(await page.locator('main input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).autocomplete)), ['username', 'new-password']);
    assert.equal(await passwordField(page).getByText(c.password, {exact: true}).count(), 1);
    await page.locator('input[name=password]').fill(chosen);
    await page.keyboard.press('Enter');
    await heading(page, c.connectTitle);
    await onlyInRecord(page, token, email);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
    await forgotten(page, f.origin, email);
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

test('another address in the record changes nothing: the page names the one that Cloud gives, and the new account is for that one', async t => {
  const {f, page, openProved, token, email, c} = await atNewPassword(t), other = 'victim@example.test';
  await openProved(page, {email: other});
  await heading(page, c.connectCreateTitle);
  await page.getByText(email, {exact: true}).waitFor();
  assert.equal(await page.locator('input[name=username]').inputValue(), email);
  assert.equal(await page.getByText(other, {exact: false}).count(), 0);
  const left = await kept(page), outside = await outsideRecord(page);
  assert.deepEqual([(await readRecord(page))?.token, (await readRecord(page))?.email], [token, email]);
  assert.deepEqual([outside.includes(token), outside.includes(email), left.includes(other)], [false, false, false]);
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

for (const lost of losses)
  test(`a new account whose reply is lost ${lost} says that the emailed code is no longer valid, and the chosen password then signs in`, async t => {
    const {f, page, token, email, c} = await atNewPassword(t);
    await loseAnswer(f, page, lost, 201);
    await sendPassword(page, c);
    await page.getByText(c.connectCodeEnded, {exact: true}).waitFor();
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
  const {f, context, page, openProved, email, accountEmail, c} = await codeEntered(t);
  await holdPasskeys(t, context, page);
  assert.equal((await contextSignIn(f, context, accountEmail, fixturePassword)).status(), 200);
  await openProved(page);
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
    const {f, context, page, calls, openProved, email, accountEmail, c} = await codeEntered(t);
    await holdPasskeys(t, context, page);
    assert.equal((await contextSignIn(f, context, accountEmail, fixturePassword)).status(), 200);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    if (first === 'held back') await page.route('**/api/account/session', async route => { await held; await route.continue(); }, {times: 1});
    else await page.route('**/api/account/session', route => route.abort('internetdisconnected'), {times: first === 'failed once' ? 1 : 2});
    await openProved(page);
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
  await page.getByText(c.connectPasswordRefused, {exact: true}).waitFor();
  await heading(page, c.connectKnownTitle);
  const field = page.locator('input[name=password]');
  assert.deepEqual([await redLines(page), await field.inputValue(), await field.getAttribute('autocomplete')], [[c.connectPasswordRefused], '', 'current-password']);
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
  await next.openProved(page);
  await heading(page, c.connectCreateTitle);
  await expire(next.requestId);
  await sendPassword(page, c);
  assert.equal((await returned(page)).get('error'), 'expired');
  await page.goto(next.url.split('?')[0]!);
  assert.deepEqual([next.requestId === requestId, (await kept(page)).includes(token), (await kept(page)).includes(next.token)], [false, false, false]);
});

for (const locale of ['en', 'es'] as const)
  test(`${locale}: an account with only a password adds its first passkey after it, without a second email`, async t => {
    const {f, page, calls, token, email, mails, c} = await atKnownAccount(t, {}, locale);
    assert.deepEqual((await page.locator('main').getByRole('link').allTextContents()), [c.forgot]);
    await passwordFocused(page);
    assert.deepEqual(await page.locator('main input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).autocomplete)), ['username', 'current-password']);
    assert.deepEqual(await buttons(page), [[c.continue, 'primary'], ['', 'ghost']]);
    await sendPassword(page, c, fixturePassword);
    await heading(page, c.connectTitle);
    await onlyInRecord(page, token, email);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
    await forgotten(page, f.origin, email);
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
    if (passkey) await press(page, c.connectUsePassword);
    assert.equal(await passwordField(page).getByRole('button', {name: c.show, exact: true}).count(), 1);
    await silent();
    await sendPassword(page, c, 'A wrong password entirely');
    await page.getByText(c.connectPasswordRefused, {exact: true}).waitFor();
    await silent();
    // Without a passkey the page is the one of an account that has only a password.
    if (!passkey) assert.deepEqual(first.split('\n').map(line => line.trim()).filter(Boolean),
      [c.connectKnownTitle, 'EMAIL', c.continue, c.forgot, c.changeEmail, c.pairSetupBack].map(line => line === 'EMAIL' ? first.split('\n').map(l => l.trim()).filter(Boolean)[1] : line));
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
  await (await link()).openProved(page);
  await heading(page, c.connectKnownTitle);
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
  assert.deepEqual(await buttons(page), [[c.connectAppBack, 'secondary'], [c.continue, 'primary'], ['', 'ghost']]);
  await press(page, c.connectAppBack);
  assert.deepEqual(await buttons(page), [[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']]);
});

test('a wrong or missing password is refused, and the right one then goes on', async t => {
  const {page, calls, c} = await atKnownAccount(t);
  await press(page, c.continue);
  await passwordField(page).getByText(c.requiredPassword, {exact: true}).waitFor();
  assert.equal(calls.includes('/email-code/password'), false);
  await sendPassword(page, c, 'A wrong password entirely');
  await page.getByText(c.connectPasswordRefused, {exact: true}).waitFor();
  const field = page.locator('input[name=password]');
  assert.deepEqual([await redLines(page), await field.inputValue(), await field.getAttribute('aria-invalid') === 'true'], [[c.connectPasswordRefused], '', false]);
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

test('a device without passkeys asks at once for the password of an account that has one', async t => {
  const {page, openProved, c} = await atKnownAccount(t, {passkey: true});
  await page.addInitScript(() => { Reflect.deleteProperty(window, 'PublicKeyCredential'); });
  await page.goto('about:blank');
  await openProved(page);
  await page.getByText(c.connectNoPasskeys, {exact: true}).waitFor();
  await passwordFocused(page);
  assert.deepEqual(await buttons(page), [[c.continue, 'primary'], ['', 'ghost']]);
  const [email, line, field] = await page.locator('main :is(.connect-email, p[role=status], wt-input[name=password])').evaluateAll(all => all.map(part => part.getBoundingClientRect().top));
  assert.ok(email! < line! && line! < field!, [email, line, field].join());
  await sendPassword(page, c, fixturePassword);
  assert.ok((await returned(page)).get('code'));
});

/** From the next load, the browser says whether it has passkeys only when `answerSupport` is called, and the page's clock stands still. */
async function holdSupport(page: Page, supported: boolean) {
  const now = Date.now();
  await page.clock.install({time: now});
  await page.clock.pauseAt(now + 1000);
  await page.addInitScript(supported => {
    const answer = new Promise(resolve => { Object.assign(window, {answer: () => resolve(Object.fromEntries(['userVerifyingPlatformAuthenticator', 'passkeyPlatformAuthenticator', 'hybridTransport', 'conditionalGet'].map(name => [name, supported])))}); });
    Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {value: () => answer});
  }, supported);
}
const answerSupport = (page: Page) => page.evaluate(() => (window as unknown as {answer(): void}).answer());

for (const passkeys of [true, false])
  test(`the page of an account with a passkey waits for the browser to say that it has ${passkeys ? '' : 'no '}passkeys`, async t => {
    const {page, openProved, c} = await atKnownAccount(t, {passkey: true});
    await holdSupport(page, passkeys);
    await page.goto('about:blank');
    const checked = page.waitForResponse('**/email-code/check');
    await openProved(page);
    await (await checked).finished();
    await page.waitForTimeout(300);
    assert.deepEqual([await page.locator('wt-spinner').count(), await buttons(page), await page.locator('main input').count()], [1, [], 0]);
    await answerSupport(page);
    await heading(page, c.connectKnownTitle);
    assert.deepEqual([await buttons(page), await page.getByText(c.connectNoPasskeys, {exact: true}).count()],
      passkeys ? [[[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']], 0] : [[[c.continue, 'primary'], ['', 'ghost']], 1]);
  });

test('a browser that never says whether it has passkeys still offers the passkey and the password', async t => {
  const {page, openProved, c} = await atKnownAccount(t, {passkey: true});
  await holdSupport(page, true);
  await page.goto('about:blank');
  const checked = page.waitForResponse('**/email-code/check');
  await openProved(page);
  await (await checked).finished();
  await page.locator('wt-spinner').waitFor();
  await page.clock.fastForward(2000);
  await page.getByRole('button', {name: c.connectUsePassword, exact: true}).waitFor({timeout: 10_000});
  assert.deepEqual([await page.locator('wt-spinner').count(), await buttons(page)], [0, [[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']]]);
  await usePassword(page, c);
  assert.ok((await returned(page)).get('code'));
});

test('a cancellation that failed while the browser was asked about passkeys stays on the page after its answer', async t => {
  const {page, openProved, c} = await atKnownAccount(t, {passkey: true});
  await holdSupport(page, true);
  await page.route('**/pairing/cancel', route => route.abort(), {times: 1});
  await page.goto('about:blank');
  const checked = page.waitForResponse('**/email-code/check');
  await openProved(page);
  await (await checked).finished();
  await press(page, c.pairSetupBack);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  assert.equal(await page.locator('wt-spinner').count(), 1);
  await answerSupport(page);
  await heading(page, c.connectKnownTitle);
  assert.deepEqual([await redLines(page), await buttons(page)], [[c.requestFailed], [[c.passkeySignIn, 'primary'], [c.connectUsePassword, 'secondary']]]);
});

for (const name of ['new', 'known'] as const)
  test(`cancelling on the ${name} account's password page only dims Continue, and Continue then shows its own progress`, async t => {
    const {page, c} = await (name === 'new' ? atNewPassword(t) : atKnownAccount(t));
    const state = () => page.locator('#submit').evaluate(button => { const {disabled, loading} = button as HTMLElement & {disabled: boolean; loading: boolean}; return {disabled, loading}; });
    let answer!: () => void, send!: () => void;
    const held = new Promise<void>(resolve => { answer = resolve; }), sent = new Promise<void>(resolve => { send = resolve; });
    await page.route('**/pairing/cancel', async route => { await held; await route.abort(); }, {times: 1});
    const asked = page.waitForRequest('**/pairing/cancel');
    await press(page, c.pairSetupBack);
    await asked;
    assert.deepEqual(await state(), {disabled: true, loading: false});
    answer();
    await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
    await page.route('**/email-code/password', async route => { await sent; await route.continue(); }, {times: 1});
    const tried = page.waitForRequest('**/email-code/password');
    await sendPassword(page, c, name === 'new' ? chosen : fixturePassword);
    await tried;
    assert.deepEqual(await state(), {disabled: true, loading: true});
    send();
    await heading(page, c.connectTitle);
  });

test('a sign-in whose reply is cut short still goes to the box', async t => {
  const {f, page, c} = await atKnownAccount(t, {passkey: true});
  f.loseAccountReply('/email-code/password', 'body');
  await usePassword(page, c);
  assert.ok((await returned(page)).get('code'));
});

test('a sign-in whose reply is lost whole says that the emailed code is no longer valid, and leaves the way to start again', async t => {
  const {f, page, c} = await atKnownAccount(t, {app: true});
  f.loseAccountReply('/email-code/password');
  await sendPassword(page, c, fixturePassword);
  await page.getByText(c.connectCodeEnded, {exact: true}).waitFor();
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

const forgot = (page: Page, c: Copy) => page.getByRole('link', {name: c.forgot, exact: true}).click();
for (const [name, leave, field] of [
  ['another address', (page: Page, c: Copy) => press(page, c.changeEmail), 'password'],
  ['a forgotten password', forgot, 'email'],
] as const)
  test(`${name} leads to today's page, and the token is forgotten and the address stays in the record alone`, async t => {
    const {f, page, token, email, c} = await atKnownAccount(t, {passkey: true});
    await leave(page, c);
    await page.locator(`input[name=${field}]`).waitFor();
    await onlyInRecord(page, token, email);
    assert.equal(await page.locator('input[name=email]').inputValue(), field === 'email' ? email : '');
    await page.goto(f.origin + '/login');
    await page.locator('input[name=password]').waitFor();
    await press(page, c.pairSetupBack);
    await returned(page);
    await forgotten(page, f.origin, email);
  });

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a forgotten password keeps the waiting box and fills in the address, which is sent only when asked`, async t => {
    const {f, page, calls, email, signIn, c} = await atKnownAccount(t, {}, locale);
    const sent: string[] = [];
    page.on('request', request => { sent.push(decodeURIComponent(`${request.url()} ${request.headers().referer} ${request.postData()}`)); });
    calls.length = 0;
    await forgot(page, c);
    await heading(page, c.forgot);
    assert.equal(await page.locator('input[name=email]').inputValue(), email);
    assert.equal(page.url(), f.origin + '/forgot-password');
    await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual([calls, sent.filter(request => request.includes(email))], [[], []]);
    await press(page, c.sendReset);
    await heading(page, c.checkEmail);
    assert.deepEqual([calls, sent.filter(request => request.includes(email)).length], [['/password-reset/request'], 1]);
    assert.equal(await page.getByText(c.pairSetupEmail, {exact: true}).count(), 0);
    await page.getByRole('link', {name: c.login, exact: true}).click();
    await heading(page, c.pairSetupSignIn);
    await signIn(page);
    await heading(page, c.connectTitle);
  });

test('the page for a forgotten password can still cancel and return to the box, also after a reload', async t => {
  const {page, requestId, c} = await atKnownAccount(t);
  await forgot(page, c);
  await heading(page, c.forgot);
  await page.reload();
  await press(page, c.pairSetupBack);
  const back = await returned(page);
  assert.deepEqual([back.get('error'), back.get('request_id')], ['access_denied', requestId]);
});

test('a password reset from its email in the same tab leads back to the sign-in of the waiting box', async t => {
  const {f, page, email, c} = await atKnownAccount(t);
  await forgot(page, c);
  await press(page, c.sendReset);
  await heading(page, c.checkEmail);
  await f.drainMail();
  const link = (await mailFor(email, 'Reset your Waitron Cloud password', f.mailEvidence)).match(/http:\/\/localhost:[^\s]+/)?.[0];
  assert.ok(link);
  await page.goto(link);
  await heading(page, c.reset);
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  await page.locator('input[name=password]').fill(chosen);
  await press(page, c.savePassword);
  await page.getByText(c.resetReady, {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  await page.getByRole('link', {name: c.login, exact: true}).click();
  await page.locator('input[name=password]').waitFor();
  assert.equal(await page.locator('h1').textContent(), c.pairSetupSignIn);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
});

test('without a waiting box the page for a forgotten password starts empty and offers no way back to one', async t => {
  const {f, page, c} = await codeEntered(t);
  await page.goto(f.origin + '/login');
  await forgot(page, c);
  await heading(page, c.forgot);
  assert.equal(await page.locator('input[name=email]').inputValue(), '');
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
});

for (const [locale, title, link, passkey] of [
  ['en', 'You already have a Waitron Cloud account', 'Forgot your password?', 'With a passkey, next time you will sign in with your face, your fingerprint or the device PIN.'],
  ['es', 'Ya tienes cuenta en Waitron Cloud', '¿Has olvidado tu contraseña?', 'Con una llave de acceso, la próxima vez entrarás con tu cara, tu huella o el PIN del dispositivo.'],
] as const)
  test(`${locale}: the pages name the Waitron Cloud account and say what a passkey is`, async t => {
    const {page, c} = await atKnownAccount(t, {}, locale);
    assert.equal((await page.locator('h1').innerText()).replaceAll('\u00a0', ' '), title);
    assert.deepEqual(await page.locator('main').getByRole('link').allTextContents(), [link]);
    await sendPassword(page, c, fixturePassword);
    await page.getByText(passkey, {exact: true}).waitFor();
  });

for (const [browser, hash, shown] of [['ca-ES', '', 'es'], ['gl-ES', '', 'es'], ['eu-ES', '', 'es'], ['en-GB', '', 'en'], ['ca-ES', '#lang=en', 'en'], ['en-GB', '#lang=es', 'es']] as const)
  test(`a box that sends ${hash || 'no language'} opens ${shown} pages and emails in a ${browser} browser`, async t => {
    const {f, open, start} = await setup(t), {page} = await open(await f.browser.newContext({locale: browser}));
    const c = translations[shown];
    await page.goto((await start()).authorizationUrl + hash);
    await heading(page, c.pairSetupSignIn);
    assert.equal(await page.locator('html').getAttribute('lang'), shown);
    await forgot(page, c);
    await page.locator('input[name=email]').fill('ana@example.test');
    const asked = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/password-reset/request'));
    await press(page, c.sendReset);
    assert.equal((await asked).postDataJSON().locale, shown);
  });

for (const [browser, sent, other] of [['ca-ES', 'en', 'es'], ['en-GB', 'es', 'en']] as const) {
  const atBox = async (t: Parameters<typeof setup>[0], saved?: string) => {
    const {f, open, start} = await setup(t), {page} = await open(await f.browser.newContext({locale: browser}));
    const signIn = async (lang: 'en' | 'es') => {
      await heading(page, translations[lang].pairSetupSignIn);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
    };
    const pick = (lang: string) => page.getByRole('combobox', {name: /^(Language|Idioma)$/}).selectOption(lang);
    if (saved) {
      await page.goto(f.origin + '/login');
      await page.evaluate(value => localStorage.setItem('cloud.locale', value), saved);
    }
    await page.goto((await start()).authorizationUrl + '#lang=' + sent);
    await signIn(sent);
    return {page, start, signIn, pick};
  };
  test(`the language ${sent} of a box stays after a reload in a ${browser} browser, and the next box does not inherit it`, async t => {
    const {page, start, signIn} = await atBox(t);
    await page.reload();
    await signIn(sent);
    await forgot(page, translations[sent]);
    await page.getByRole('link', {name: translations[sent].login, exact: true}).click();
    await signIn(sent);
    await page.reload();
    await signIn(sent);
    await page.goto((await start()).authorizationUrl);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test(`the language ${sent} of a box stays after a reload where ${other} was picked before in a ${browser} browser`, async t => {
    const {page, signIn} = await atBox(t, other);
    await page.reload();
    await signIn(sent);
  });
  test(`a language picked by hand stays after a reload where the box sent ${sent}`, async t => {
    const {page, signIn, pick} = await atBox(t);
    await pick(other);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test(`a language picked on the page for a forgotten password stays on the sign-in where the box sent ${sent}`, async t => {
    const {page, signIn, pick} = await atBox(t);
    await forgot(page, translations[sent]);
    await heading(page, translations[sent].forgot);
    await pick(other);
    await page.goBack();
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  if (sent !== 'es') continue;
  test('the language of an emailed link does not replace the one picked by hand on the sign-in of a box', async t => {
    const {page, signIn, pick} = await atBox(t);
    await forgot(page, translations[sent]);
    await heading(page, translations[sent].forgot);
    await pick(other);
    await heading(page, translations[other].forgot);
    await page.goto(new URL(`/signup#token=${'A'.repeat(43)}&lang=es`, page.url()).href);
    await page.locator('html[lang=es]').waitFor({state: 'attached'});
    await page.goto(new URL('/login', page.url()).href);
    await signIn(other);
    await page.reload();
    await signIn(other);
  });
  test('the page for a new password opens in the language of a waiting box', async t => {
    const {page} = await atBox(t);
    await page.goto(new URL('/reset-password', page.url()).href);
    await heading(page, translations[sent].reset);
    assert.equal(await page.locator('html').getAttribute('lang'), sent);
  });
}

test('a browser that prefers passkeys is not asked for one until its button is pressed', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.evaluate(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  calls.length = 0;
  await page.reload();
  await heading(page, c.connectKnownTitle);
  await page.waitForTimeout(500);
  assert.equal(calls.some(path => path.startsWith('/passkeys')), false);
});

for (const locale of ['en', 'es'] as const)
  test(`${locale}: the heading of a new password keeps "Waitron Cloud" on one line`, async t => {
    const {page, openProved, c} = await codeEntered(t, {locale});
    await openProved(page);
    await heading(page, c.connectCreateTitle);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({width, height: 812});
      const name = await page.locator('h1').evaluate(title => {
        const text = [...title.childNodes].find(node => node.textContent!.includes('Waitron'))!, from = text.textContent!.indexOf('Waitron');
        const range = document.createRange();
        range.setStart(text, from); range.setEnd(text, from + 'Waitron Cloud'.length);
        return [range.toString().replace(/\s/g, ' '), new Set([...range.getClientRects()].map(part => part.top)).size];
      });
      assert.deepEqual(name, ['Waitron Cloud', 1], String(width));
    }
  });

test('a long address does not widen the page', async t => {
  const long = 'administracion@restaurantelacasadelabuela.es', {page, openProved, c} = await codeEntered(t, {address: long});
  await openProved(page);
  await heading(page, c.connectCreateTitle);
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height: 640});
    await page.getByText(long, {exact: true}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
  }
});

for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const)
  test(`${locale} ${colorScheme}: the pages after the code fit a phone and pass accessibility checks`, async t => {
    const {context, page, openProved, c} = await codeEntered(t, {locale});
    await holdPasskeys(t, context, page);
    await page.setViewportSize({width: 375, height: 812});
    await page.emulateMedia({colorScheme});
    const check = async (name: string) => {
      await page.evaluate(axe.source);
      const problems = await page.evaluate(async () => (await window.axe.run(document)).violations.map(found => ({id: found.id, nodes: found.nodes.map(node => node.target)})));
      assert.deepEqual(problems, [], name);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    };
    await openProved(page);
    await heading(page, c.connectCreateTitle);
    await check('new password');
    await sendPassword(page, c, 'short');
    await check('new password refused');
    let answer: object = {status: 200, json: {email: 'ana@example.test', account: true, passkey: true}};
    await page.route('**/email-code/check', route => route.fulfill(answer));
    await page.reload();
    await heading(page, c.connectKnownTitle);
    await check('known account');
    answer = {status: 200, json: {email: 'ana@example.test', account: true, passkey: false}};
    await page.reload();
    await passwordFocused(page);
    await check('known account with only a password');
    answer = {status: 200, json: {email: 'ana@example.test', account: true, passkey: true}};
    await page.reload();
    await page.route('**/email-code/password', route => route.fulfill({status: 401, json: {error: 'credentials_invalid'}}));
    await usePassword(page, c);
    await page.getByText(c.connectPasswordRefused, {exact: true}).waitFor();
    await check('password refused');
    await page.addInitScript(() => { Reflect.deleteProperty(window, 'PublicKeyCredential'); });
    await page.reload();
    await page.getByText(c.connectNoPasskeys, {exact: true}).waitFor();
    await check('known account in a browser without passkeys');
    answer = {status: 400, json: {error: 'email_code_ended'}};
    await page.reload();
    await page.getByText(c.connectCodeEnded, {exact: true}).waitFor();
    await check('ended');
  });
