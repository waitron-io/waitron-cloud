import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {completeBrowserEmail, contextSignIn} from './fixtures.ts';
import type {Copy} from '../src/locale.ts';
import {password as fixturePassword, returned, setup, type SetupFixture} from './setup-request-fixture.ts';
import {atKnownAccount, heading, press, redLines, sendPassword, usePassword} from './connect-password-fixture.ts';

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
/** Another account in the same browser's reach, with the same password as the fixture's. */
async function otherAccount(f: SetupFixture) {
  const other = {id: randomUUID(), email: `other-${randomUUID()}@example.test`};
  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [other.id]);
  await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())', [other.id, other.email, await hashSecret(fixturePassword)]);
  return other;
}
const holder = async (f: SetupFixture, requestId: string) =>
  (await f.db.pool.query('SELECT cloud_account_id,cloud_session_id,code_hash FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows;
async function logIn(page: Page, c: Copy, email: string, password = fixturePassword) {
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill(password);
  await press(page, c.login);
}
const redLineFocused = (page: Page) => page.waitForFunction(() => document.activeElement?.shadowRoot?.activeElement?.hasAttribute('data-error'));
const tooMany = (seconds: number) => ({status: 429, headers: {'retry-after': String(seconds)}, json: {error: 'rate_limited'}});
/** The password page after a passkey that Cloud accepted, whose answer and return were both lost. */
async function atPasswordAfterLostPasskey(t: Parameters<typeof setup>[0]) {
  const kit = await atKnownAccount(t, {passkey: true}), {page, calls, c} = kit;
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  await losePasskeyAnswer(page);
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await press(page, c.connectUsePassword);
  await page.locator('input[name=password]').waitFor();
  calls.length = 0;
  return kit;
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

for (const [name, reload] of [['', false], [' and a reload that cannot read the session', true]] as const)
  test(`on the ordinary sign-in, after a failed return${name}, another account's address and a wrong password are what is used`, async t => {
    const {f, page, requestId, calls, c} = await atFailedReturn(t), other = await otherAccount(f), first = await holder(f, requestId);
    if (reload) await reloadWithoutSession(page, 1);
    calls.length = 0;
    await logIn(page, c, other.email, 'A wrong synthetic password');
    await page.getByText(c.credentials, {exact: true}).waitFor();
    assert.deepEqual([calls, await redLines(page), await holder(f, requestId), new URL(page.url()).pathname], [['/login'], [c.credentials], first, '/login']);
    await press(page, c.passkeySignIn);
    assert.ok((await returned(page)).get('code'));
  });

test('on the ordinary sign-in, the emailed code of another account after a failed return is what is used', async t => {
  const {f, page, requestId, calls, c} = await atFailedReturn(t), other = await otherAccount(f), first = await holder(f, requestId);
  await logIn(page, c, other.email);
  await completeBrowserEmail(f, page, other.email);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual([calls, await holder(f, requestId), new URL(page.url()).pathname], [['/login', '/login/email'], first, '/login']);
});

test('on the ordinary sign-in, the right password of the same account after a failed return asks for the emailed code, and the passkey still reaches the box', async t => {
  const {page, calls, email, c} = await atFailedReturn(t);
  await logIn(page, c, email);
  await heading(page, c.emailCheckTitle);
  assert.deepEqual([calls, await redLines(page)], [['/login'], []]);
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = failedReturn(page);
  await press(page, c.factorRestart);
  await failed;
  calls.length = 0;
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('on the ordinary sign-in, the emailed code of the same account after a failed return is refused, and starting again reaches the box', async t => {
  const {f, page, calls, email, c} = await atFailedReturn(t);
  await logIn(page, c, email);
  await completeBrowserEmail(f, page, email);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/login', '/login/email']);
  await press(page, c.factorRestart);
  assert.ok((await returned(page)).get('code'));
});

test('on the ordinary sign-in, a limit on the repeated return shows its wait and stops the passkey, not the password', async t => {
  const {page, calls, c} = await atFailedReturn(t);
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(6)), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  const off = (name: string) => page.getByRole('button', {name, exact: true}).isDisabled();
  assert.deepEqual([calls, await redLines(page), await page.getByText(c.cooldown, {exact: false}).count(), await off(c.passkeySignIn), await off(c.login)],
    [['/pairing/authorize'], [c.limited], 1, true, false]);
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize', '/pairing/authorize']);
});

const passkeyRow = async (page: Page) => (await page.locator('.passkey-signin .form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
/** The person comes back to this tab, and the page asks again who is signed in. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

for (const [name, reload] of [['', false], [' and a reload whose return fails too', true]] as const)
  test(`on the ordinary sign-in, after a failed return${name}, another account's code step survives reading the email in another tab`, async t => {
    const {f, page, requestId, calls, c} = await atFailedReturn(t), other = await otherAccount(f), first = await holder(f, requestId);
    if (reload) {
      await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
      const failed = failedReturn(page);
      await page.reload();
      await failed;
      calls.length = 0;
    }
    await logIn(page, c, other.email);
    await heading(page, c.emailCheckTitle);
    const code = page.locator('input[name=factorProof]');
    await code.fill('123');
    await page.route('**/api/account/session', route => route.abort(), {times: 1});
    const dropped = page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/session'));
    await comeBack(page);
    await dropped;
    const read = page.waitForResponse('**/api/account/session');
    await comeBack(page);
    assert.equal((await read).status(), 200);
    assert.equal(await code.inputValue(), '123');
    await completeBrowserEmail(f, page, other.email);
    await page.getByText(c.connectTaken, {exact: true}).waitFor();
    assert.deepEqual([calls, await holder(f, requestId)], [['/login', '/login/email'], first]);
  });

test('on the ordinary sign-in, a session read while another password is being sent does not go back to the box, and the passkey still does', async t => {
  const {f, page, calls, c} = await atFailedReturn(t), other = await otherAccount(f);
  await reloadWithoutSession(page, 1);
  calls.length = 0;
  let send!: () => void;
  const held = new Promise<void>(resolve => { send = resolve; });
  await page.route('**/api/account/login', async route => { await held; await route.continue(); }, {times: 1});
  const sent = page.waitForRequest('**/api/account/login');
  await logIn(page, c, other.email, 'A wrong synthetic password');
  await sent;
  const read = page.waitForResponse('**/api/account/session');
  await comeBack(page);
  assert.equal((await read).status(), 200);
  send();
  await page.getByText(c.credentials, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/login']);
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/login', '/pairing/authorize']);
});

test('on the ordinary sign-in, another account\'s code is not stopped by the limit on the earlier return, and once lost is sent again', async t => {
  const {f, page, requestId, calls, c} = await atFailedReturn(t), other = await otherAccount(f), first = await holder(f, requestId);
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(40)), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  calls.length = 0;
  await logIn(page, c, other.email);
  await heading(page, c.emailCheckTitle);
  assert.deepEqual([await page.getByRole('button', {name: c.factorVerify, exact: true}).isDisabled(), await page.getByText(c.cooldown, {exact: false}).count()], [false, 0]);
  await page.route('**/login/email', route => route.abort(), {times: 1});
  await completeBrowserEmail(f, page, other.email);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await redLineFocused(page);
  assert.match(await page.locator('input[name=factorProof]').inputValue(), /^\d{6}$/);
  assert.deepEqual([calls, await redLines(page)], [['/login', '/login/email'], [c.requestFailed]]);
  await press(page, c.factorVerify);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual([calls, await holder(f, requestId)], [['/login', '/login/email', '/login/email'], first]);
});

test('on the ordinary sign-in, a new visitor whose session was not read and whose accepted code lost its answer goes on to the first method', async t => {
  const {f, page, url, calls, email, c} = await atKnownAccount(t);
  await page.goto(url.split('#')[0]!);
  await page.locator('input[name=email]').waitFor();
  await reloadWithoutSession(page, 1);
  calls.length = 0;
  await logIn(page, c, email);
  await page.route('**/login/email', async route => { await route.fetch(); await route.abort(); }, {times: 1});
  await completeBrowserEmail(f, page, email);
  await heading(page, c.connectTitle);
  assert.deepEqual(calls.slice(0, 3), ['/login', '/login/email', '/pairing/authorize']);
});

test('on the ordinary sign-in, after a wrong password the passkey says its own dropout or limit, in its own row', async t => {
  const {page, calls, email, c} = await atFailedReturn(t);
  await logIn(page, c, email, 'A wrong synthetic password');
  await page.getByText(c.credentials, {exact: true}).waitFor();
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(2)), {times: 1});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  for (const said of [c.requestFailed, c.limited]) {
    await press(page, c.passkeySignIn);
    await page.locator('.passkey-signin').getByText(said, {exact: true}).waitFor();
    assert.deepEqual([await passkeyRow(page), await redLines(page), await page.locator('input[name=email]').inputValue()], [[said], [said], email]);
  }
  assert.deepEqual(calls, ['/login', '/pairing/authorize', '/pairing/authorize']);
});

for (const [name, status, first, next] of [['a limit', 429, 'limited', 'limited'], ['a busy service', 503, 'pairUnavailable', 'requestFailed']] as const)
  test(`on the ordinary sign-in, ${name} on the first return, and on the one after a reload, is said by the passkey`, async t => {
    const {page, url, c} = await atKnownAccount(t, {passkey: true});
    await page.goto(url.split('#')[0]!);
    await page.locator('input[name=email]').waitFor();
    await page.route('**/pairing/authorize', route => route.fulfill({...tooMany(3), status}), {times: 2});
    const pressed = c[first], reloaded = c[next];
    await press(page, c.passkeySignIn);
    await page.getByText(c.cooldown, {exact: false}).waitFor();
    assert.deepEqual([await passkeyRow(page), await redLines(page)], [[pressed], [pressed]]);
    await redLineFocused(page);
    await page.reload();
    await page.getByText(c.cooldown, {exact: false}).waitFor();
    assert.deepEqual([await passkeyRow(page), await redLines(page), await page.evaluate(() => !!document.activeElement?.shadowRoot?.activeElement?.hasAttribute('data-error'))], [[reloaded], [reloaded], false]);
    await press(page, c.passkeySignIn);
    assert.ok((await returned(page)).get('code'));
  });

for (const [name, seconds] of [['a limit', 4], ['a dropout', 0], ['a service that is down', 0]] as const)
  test(`on the password page, ${name} on the repeated return says so and keeps the password, and the next press reaches the box`, async t => {
    const {page, calls, c} = await atPasswordAfterLostPasskey(t);
    await page.route('**/pairing/authorize', route => seconds ? route.fulfill(tooMany(seconds)) : name === 'a dropout' ? route.abort() : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 1});
    await sendPassword(page, c, fixturePassword);
    const said = seconds ? c.limited : c.requestFailed;
    await page.getByText(said, {exact: true}).waitFor();
    await redLineFocused(page);
    const off = (label: string) => page.getByRole('button', {name: label, exact: true}).isDisabled();
    assert.deepEqual([calls, await redLines(page), await page.locator('input[name=password]').inputValue(), await page.getByText(c.cooldown, {exact: false}).count(), await off(c.continue), await off(c.connectAppBack)],
      [['/pairing/authorize'], [said], fixturePassword, seconds ? 1 : 0, !!seconds, false]);
    await press(page, c.continue);
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual(calls, ['/pairing/authorize', '/pairing/authorize']);
  });

test('on the recovery step whose answer was lost, a limit and then a dropout on the return are said, and the next press reaches the box', async t => {
  const {f, page, calls, codes, c} = await atKnownAccount(t, {passkey: true, codes: true});
  await usePassword(page, c);
  await heading(page, c.factorRecovery);
  f.loseAccountReply('/login/recovery', 'body');
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(4)), {times: 1});
  calls.length = 0;
  await page.locator('input[name=factorProof]').fill(codes[0]!);
  await press(page, c.factorVerify);
  await page.getByText(c.cooldown, {exact: false}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.factorVerify, exact: true}).isDisabled(), true);
  const failed = failedReturn(page);
  await press(page, c.factorVerify);
  await failed;
  await redLineFocused(page);
  assert.deepEqual([await redLines(page), await page.locator('input[name=factorProof]').inputValue()], [[c.requestFailed], codes[0]]);
  await press(page, c.factorVerify);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/login/recovery', ...Array(3).fill('/pairing/authorize')]);
});

test('on the ordinary sign-in, once the request is gone after a failed return, the passkey signs in to the account', async t => {
  const {f, page, requestId, calls, c} = await atFailedReturn(t);
  await page.clock.install();
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  const cancel = page.getByRole('button', {name: c.pairSetupBack, exact: true});
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await cancel.waitFor({state: 'detached'});
  calls.length = 0;
  await press(page, c.passkeySignIn);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.deepEqual(calls.slice(0, 2), ['/passkeys/authentication/options', '/passkeys/authentication/verify']);
});

test('trying the check again says a limit on the repeated return, waits, and then reaches the box', async t => {
  const {page, calls, c} = await atPasswordAfterLostPasskey(t);
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = failedReturn(page);
  await page.reload();
  await failed;
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  calls.length = 0;
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(4)), {times: 1});
  await press(page, c.retry);
  await page.getByText(c.limited, {exact: true}).waitFor();
  assert.deepEqual([calls, await redLines(page), await page.getByRole('button', {name: c.retry, exact: true}).isDisabled()], [['/pairing/authorize'], [c.limited], true]);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize', '/pairing/authorize']);
});

test('on the ordinary sign-in, a failed return is tried again only for the account that signed in, and a final refusal only once', async t => {
  const {f, context, page, requestId, calls, c} = await atFailedReturn(t);
  const other = await otherAccount(f), first = await holder(f, requestId);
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
  assert.deepEqual([await holder(f, requestId), new URL(page.url()).pathname], [first, '/login']);
});

test('on the ordinary sign-in, a failed return is never tried for the next box', async t => {
  const {page, requestId, link, c} = await atFailedReturn(t), next = await link();
  const asked: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/pairing/authorize')) asked.push(request.postDataJSON().requestId); });
  // The page first tries the session it finds, and a press made before that is dropped.
  const tried = page.waitForResponse('**/pairing/authorize');
  await page.goto(next.url.split('#')[0]!);
  assert.equal((await tried).status(), 403);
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

for (const where of ['ordinary sign-in', 'password page'] as const)
  test(`on the ${where}, a new visitor whose session cannot be read signs in once, with what was typed`, async t => {
    const ordinary = where === 'ordinary sign-in', {page, url, calls, email, c} = await atKnownAccount(t);
    if (ordinary) await page.goto(url.split('#')[0]!);
    await page.locator(ordinary ? 'input[name=email]' : '.connect-email').waitFor();
    await reloadWithoutSession(page);
    if (ordinary) await page.getByLabel(c.email).fill(email); else await press(page, c.connectUsePassword);
    const password = page.locator('input[name=password]');
    await password.fill(fixturePassword);
    let send!: () => void;
    const held = new Promise<void>(resolve => { send = resolve; });
    const [first, signIn] = ordinary ? ['/login', '/login'] : ['/pairing/authorize', '/email-code/password'];
    await page.route(`**/api/account${first}`, async route => { await held; await route.continue(); });
    calls.length = 0;
    const answered = page.waitForResponse(`**/api/account${first}`), sent = page.waitForRequest(`**/api/account${signIn}`);
    await page.locator('#submit').evaluate(button => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
    await page.waitForFunction(() => (document.querySelector('#submit') as HTMLElement & {disabled: boolean}).disabled);
    if (ordinary) assert.equal(await page.locator('input[name=email]').inputValue(), email);
    else assert.equal(await password.inputValue(), fixturePassword);
    send();
    assert.equal((await answered).status(), ordinary ? 202 : 401);
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.email, body.password], [ordinary ? email : undefined, fixturePassword]);
    if (ordinary) await page.locator('input[name=factorProof]').waitFor(); else await page.locator('.connect-email').waitFor({state: 'detached'});
    assert.deepEqual(calls.slice(0, 2), ordinary ? ['/login'] : ['/pairing/authorize', '/email-code/password']);
    assert.equal(calls.filter(path => path === signIn).length, 1);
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
