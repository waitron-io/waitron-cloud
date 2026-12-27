import assert from 'node:assert/strict';
import {test} from 'node:test';
import {failedReturn, logIn, losePasskeyAnswer, redLineFocused, reloadWithoutSession, tooMany} from './connect-dropout-fixture.ts';
import {completeBrowserEmail} from './fixtures.ts';
import {password as fixturePassword, returned, setup, toPassword} from './setup-request-fixture.ts';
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

test('an accepted passkey, two failed returns with a reload between them: Back from the password page still reaches the box', async t => {
  const {page, calls, c} = await atKnownAccount(t, {passkey: true});
  await page.route('**/pairing/authorize', route => route.abort(), {times: 2});
  await press(page, c.passkeySignIn);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  const second = page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
  await page.reload();
  await second;
  await page.getByRole('button', {name: c.continue, exact: true, disabled: false}).waitFor();
  calls.length = 0;
  await press(page, c.connectAppBack);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, ['/pairing/authorize']);
});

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

test('on the password page of a waiting box, a new visitor whose session was not read and whose accepted code lost its answer goes on to the first method', async t => {
  const {f, page, openLink, calls, email, c} = await atKnownAccount(t);
  await openLink(page);
  await toPassword(page, c);
  await reloadWithoutSession(page, 1);
  calls.length = 0;
  await logIn(page, c, email);
  await page.route('**/login/email', async route => { await route.fetch(); await route.abort(); }, {times: 1});
  await completeBrowserEmail(f, page, email);
  await heading(page, c.connectTitle);
  assert.deepEqual(calls.slice(0, 3), ['/login', '/login/email', '/pairing/authorize']);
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

for (const where of ['password page of a waiting box', 'password page after an emailed code'] as const)
  test(`on the ${where}, a new visitor whose session cannot be read signs in once, with what was typed`, async t => {
    const unproved = where === 'password page of a waiting box', {page, openLink, calls, email, c} = await atKnownAccount(t);
    if (unproved) { await openLink(page); await toPassword(page, c); }
    await page.locator(unproved ? 'input[name=email]' : '.connect-email').waitFor();
    await reloadWithoutSession(page);
    if (unproved) await page.locator('input[name=email]').fill(email);
    const password = page.locator('input[name=password]');
    await password.fill(fixturePassword);
    let send!: () => void;
    const held = new Promise<void>(resolve => { send = resolve; });
    const [first, signIn] = unproved ? ['/login', '/login'] : ['/pairing/authorize', '/email-code/password'];
    await page.route(`**/api/account${first}`, async route => { await held; await route.continue(); });
    calls.length = 0;
    const answered = page.waitForResponse(`**/api/account${first}`), sent = page.waitForRequest(`**/api/account${signIn}`);
    await page.locator('#submit').evaluate(button => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
    await page.waitForFunction(() => (document.querySelector('#submit') as HTMLElement & {disabled: boolean}).disabled);
    if (unproved) assert.equal(await page.locator('input[name=email]').inputValue(), email);
    else assert.equal(await password.inputValue(), fixturePassword);
    send();
    assert.equal((await answered).status(), unproved ? 202 : 401);
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.email, body.password], [unproved ? email : undefined, fixturePassword]);
    if (unproved) await page.locator('input[name=factorProof]').waitFor(); else await page.locator('.connect-email').waitFor({state: 'detached'});
    assert.deepEqual(calls.slice(0, 2), unproved ? ['/login'] : ['/pairing/authorize', '/email-code/password']);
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
