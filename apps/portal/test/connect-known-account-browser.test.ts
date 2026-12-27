import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {password as fixturePassword, returned} from './setup-request-fixture.ts';
import {atKnownAccount, atNewPassword, buttons, chosen, count, forgotten, heading, kept, loseAnswer, losses, onlyInRecord, passwordField, passwordFocused, press, redLines, sendPassword, usePassword} from './connect-password-fixture.ts';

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

test('a browser that prefers passkeys is not asked for one until its button is pressed', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.evaluate(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  calls.length = 0;
  await page.reload();
  await heading(page, c.connectKnownTitle);
  await page.waitForTimeout(500);
  assert.equal(calls.some(path => path.startsWith('/passkeys')), false);
});
