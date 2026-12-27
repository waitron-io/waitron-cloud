import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {failedReturn, logIn, losePasskeyAnswer, redLineFocused, reloadWithoutSession, tooMany} from './connect-dropout-fixture.ts';
import {atKnownAccount, heading, press, redLines} from './connect-password-fixture.ts';
import {completeBrowserEmail, contextSignIn} from './fixtures.ts';
import {password as fixturePassword, returned, setup, toPassword, type SetupFixture} from './setup-request-fixture.ts';

type Test = Parameters<typeof setup>[0];
const enabled = (page: Page, name: string) => page.getByRole('button', {name, exact: true, disabled: false}).waitFor();
const off = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).isDisabled();
const path = (page: Page) => new URL(page.url()).pathname;

/** The box's first page, on a device that holds the account's passkey. */
async function atFirstPage(t: Test) {
  const kit = await atKnownAccount(t, {passkey: true}), {page, openLink, calls} = kit;
  await openLink(page);
  await page.waitForURL('**/connect-box');
  await page.locator('input[name=email]').waitFor();
  calls.length = 0;
  return kit;
}
/** The page that only tries the return again: Cloud accepted the passkey, and the return was lost. */
async function atRetry(t: Test) {
  const kit = await atFirstPage(t), {page, calls, c} = kit;
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  await press(page, c.passkeySignIn);
  await enabled(page, c.retry);
  calls.length = 0;
  return kit;
}
/** The first page still, because the passkey's answer was lost as well as the return. */
async function atLostPasskey(t: Test) {
  const kit = await atFirstPage(t), {page, calls, c} = kit;
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  await losePasskeyAnswer(page);
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await enabled(page, c.passkeySignIn);
  calls.length = 0;
  return kit;
}
/** The password page after that, whose own return on loading is lost, or limited for some seconds. */
async function atPassword(t: Test, limited = 0) {
  const kit = await atLostPasskey(t), {page, calls, c} = kit;
  await page.route('**/pairing/authorize', route => limited ? route.fulfill(tooMany(limited)) : route.abort(), {times: 1});
  const tried = limited ? page.waitForResponse('**/pairing/authorize') : failedReturn(page);
  await toPassword(page, c);
  await tried;
  await enabled(page, c.continue);
  assert.deepEqual([path(page), calls, await redLines(page)], ['/login', ['/pairing/authorize'], []]);
  calls.length = 0;
  return kit;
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
/** What the row of this button says. */
const rowOf = async (page: Page, name: string) => (await page.locator('wt-form-actions').filter({has: page.getByRole('button', {name, exact: true})})
  .locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
/** The person comes back to this tab, and the page asks again who is signed in. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test("on the box's first page, an accepted passkey whose return failed reaches the box on the next press", async t => {
  const {page, calls, c} = await atRetry(t);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test("on the box's first page, a failed return and a reload that cannot read the session: the next passkey press reaches the box", async t => {
  const {page, calls, c} = await atRetry(t);
  await reloadWithoutSession(page, 1);
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

for (const [name, reload] of [['', false], [' and a reload that cannot read the session', true]] as const)
  test(`on the password page, after a failed return${name}, another account's address and a wrong password are what is used`, async t => {
    const {f, page, requestId, calls, c} = await atPassword(t), other = await otherAccount(f), first = await holder(f, requestId);
    if (reload) await reloadWithoutSession(page, 1);
    calls.length = 0;
    await logIn(page, c, other.email, 'A wrong synthetic password');
    await page.getByText(c.credentials, {exact: true}).waitFor();
    assert.deepEqual([calls, await redLines(page), await holder(f, requestId), path(page)], [['/login'], [c.credentials], first, '/login']);
    await press(page, c.connectAppBack);
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual(calls, ['/login', '/pairing/authorize']);
  });

test('on the password page, the emailed code of another account after a failed return is what is used', async t => {
  const {f, page, requestId, calls, c} = await atPassword(t), other = await otherAccount(f), first = await holder(f, requestId);
  await logIn(page, c, other.email);
  await completeBrowserEmail(f, page, other.email);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual([calls, await holder(f, requestId), path(page)], [['/login', '/login/email'], first, '/login']);
});

test('on the password page, the right password of the same account after a failed return asks for the emailed code, and Back still reaches the box', async t => {
  const {page, calls, email, c} = await atPassword(t);
  await logIn(page, c, email);
  await heading(page, c.emailCheckTitle);
  assert.deepEqual([calls, await redLines(page)], [['/login'], []]);
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = failedReturn(page);
  await press(page, c.factorRestart);
  await failed;
  calls.length = 0;
  await press(page, c.connectAppBack);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

test('on the password page, the emailed code of the same account after a failed return is refused, and starting again reaches the box', async t => {
  const {f, page, calls, email, c} = await atPassword(t);
  await logIn(page, c, email);
  await completeBrowserEmail(f, page, email);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/login', '/login/email']);
  await press(page, c.factorRestart);
  assert.ok((await returned(page)).get('code'));
});

test("on the box's first page, a limit on the repeated return shows its wait and stops the passkey, not the other two ways", async t => {
  const {page, calls, c} = await atLostPasskey(t);
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(6)), {times: 1});
  await press(page, c.passkeySignIn);
  await page.getByText(c.limited, {exact: true}).waitFor();
  assert.deepEqual([calls, await redLines(page), await page.getByText(c.cooldown, {exact: false}).count(), await off(page, c.passkeySignIn), await off(page, c.connectUsePassword), await off(page, c.continue)],
    [['/pairing/authorize'], [c.limited], 1, true, false, false]);
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize', '/pairing/authorize']);
});

for (const [name, reload] of [['', false], [' and a reload whose return fails too', true]] as const)
  test(`on the password page, after a failed return${name}, another account's code step survives reading the email in another tab`, async t => {
    const {f, page, requestId, calls, c} = await atPassword(t), other = await otherAccount(f), first = await holder(f, requestId);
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

test('on the password page, a session read while another password is being sent does not go back to the box, and Back still does', async t => {
  const {f, page, calls, c} = await atPassword(t), other = await otherAccount(f);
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
  await press(page, c.connectAppBack);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/login', '/pairing/authorize']);
});

test('on the password page, another account\'s code is not stopped by the limit on the earlier return, and once lost is sent again', async t => {
  const {f, page, requestId, calls, c} = await atPassword(t, 40), other = await otherAccount(f), first = await holder(f, requestId);
  await logIn(page, c, other.email);
  await heading(page, c.emailCheckTitle);
  assert.deepEqual([await off(page, c.factorVerify), await page.getByText(c.cooldown, {exact: false}).count()], [false, 0]);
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

test('on the password page, a wrong password after a failed return is said above Continue, and the email is kept', async t => {
  const {page, calls, email, c} = await atPassword(t);
  await logIn(page, c, email, 'A wrong synthetic password');
  await page.getByText(c.credentials, {exact: true}).waitFor();
  assert.deepEqual([await rowOf(page, c.continue), await redLines(page), await page.locator('input[name=email]').inputValue(), calls], [[c.credentials], [c.credentials], email, ['/login']]);
});

test('after a wrong password and Back, the passkey says its own dropout or limit, in its own row', async t => {
  const {page, calls, email, c} = await atPassword(t);
  await logIn(page, c, email, 'A wrong synthetic password');
  await page.getByText(c.credentials, {exact: true}).waitFor();
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  const failed = failedReturn(page);
  await press(page, c.connectAppBack);
  await failed;
  await enabled(page, c.passkeySignIn);
  assert.deepEqual([path(page), await redLines(page), await page.locator('input[name=email]').inputValue()], ['/connect-box', [], email]);
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(2)), {times: 1});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 1});
  for (const said of [c.requestFailed, c.limited]) {
    await press(page, c.passkeySignIn);
    await page.getByText(said, {exact: true}).waitFor();
    assert.deepEqual([await rowOf(page, c.passkeySignIn), await redLines(page), await page.locator('input[name=email]').inputValue()], [[said], [said], email]);
  }
  assert.deepEqual(calls, ['/login', ...Array(3).fill('/pairing/authorize')]);
});

for (const [name, status, said] of [['a limit', 429, 'limited'], ['a busy service', 503, 'requestFailed']] as const)
  test(`on the box's first page, ${name} on the first return is said by the button that tries it again, and on the one after a reload by the passkey`, async t => {
    const {page, c} = await atFirstPage(t);
    await page.route('**/pairing/authorize', route => route.fulfill({...tooMany(3), status}), {times: 2});
    await press(page, c.passkeySignIn);
    await page.getByText(c.cooldown, {exact: false}).waitFor();
    assert.deepEqual([await rowOf(page, c.retry), await redLines(page), await off(page, c.retry)], [[c[said]], [c[said]], true]);
    await redLineFocused(page);
    await page.reload();
    await page.getByText(c.cooldown, {exact: false}).waitFor();
    assert.deepEqual([await rowOf(page, c.passkeySignIn), await redLines(page), await page.evaluate(() => !!document.activeElement?.shadowRoot?.activeElement?.hasAttribute('data-error'))], [[c[said]], [c[said]], false]);
    await press(page, c.passkeySignIn);
    assert.ok((await returned(page)).get('code'));
  });

test("on the box's first page, once the request is gone after a failed return, the ordinary sign-in says so and the passkey signs in to the account", async t => {
  const {f, page, requestId, calls, c} = await atLostPasskey(t);
  await page.clock.install();
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await comeBack(page);
  await page.waitForURL('**/login');
  await page.getByText(c.connectTakenBefore, {exact: true}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  calls.length = 0;
  await press(page, c.passkeySignIn);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.deepEqual(calls.slice(0, 2), ['/passkeys/authentication/options', '/passkeys/authentication/verify']);
});

test("on the box's first page, a failed return is tried again only for the account that signed in, and a final refusal only once", async t => {
  const {f, context, page, requestId, calls, c} = await atLostPasskey(t);
  const other = await otherAccount(f), first = await holder(f, requestId);
  assert.equal((await contextSignIn(f, context, other.email, fixturePassword)).status(), 200);
  const tried = page.waitForResponse('**/pairing/authorize');
  await press(page, c.passkeySignIn);
  assert.equal((await tried).status(), 403);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/pairing/authorize', '/passkeys/authentication/options', '/passkeys/authentication/verify']);
  calls.length = 0;
  const again = page.waitForResponse('**/passkeys/authentication/verify');
  await press(page, c.passkeySignIn);
  assert.equal((await again).status(), 400);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(calls, ['/passkeys/authentication/options', '/passkeys/authentication/verify']);
  assert.deepEqual([await holder(f, requestId), path(page)], [first, '/connect-box']);
});

test("on the box's first page, a failed return is never tried for the next box", async t => {
  const {page, requestId, link, c} = await atLostPasskey(t), next = await link();
  const asked: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/pairing/authorize')) asked.push(request.postDataJSON().requestId); });
  // The page first tries the session it finds, and a press made before that is dropped.
  const tried = page.waitForResponse('**/pairing/authorize');
  await page.goto(next.url);
  assert.equal((await tried).status(), 403);
  await press(page, c.passkeySignIn);
  assert.equal((await returned(page)).get('request_id'), next.requestId);
  assert.ok(asked.length > 0 && asked.every(id => id === next.requestId && id !== requestId), asked.join());
});

test("on the box's first page, a request that ended after the failed return goes back to the box as expired", async t => {
  const {page, requestId, expire, c} = await atLostPasskey(t);
  await expire(requestId);
  await press(page, c.passkeySignIn);
  assert.equal((await returned(page)).get('error'), 'expired');
});
