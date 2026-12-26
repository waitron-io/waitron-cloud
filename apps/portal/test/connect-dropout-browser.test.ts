import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {contextSignIn} from './fixtures.ts';
import {password as fixturePassword, returned, setup} from './setup-request-fixture.ts';
import {atKnownAccount, press, redLines, usePassword} from './connect-password-fixture.ts';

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
