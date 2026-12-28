import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {translations} from '../src/locale.ts';
import {dropReturn, failedReturn, otherAccount} from './connect-dropout-fixture.ts';
import {heading, holdPasskeys, knownAccount, press} from './connect-password-fixture.ts';
import {contextSignIn, prepareBrowserActionWindow} from './fixtures.ts';
import {password, redirectUri, returned, setup} from './setup-request-fixture.ts';

type Test = Parameters<typeof knownAccount>[0];
const session = '**/api/account/session', options = '**/passkeys/authentication/options';
const prompts = '/passkeys/authentication/options', checks = '/passkeys/authentication/verify', returns = '/pairing/authorize';

/** Cloud answers this request at once, and the page hears it when let go. */
async function hold(t: Test, page: Page, url: string, change?: object) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  t.after(async () => release());
  await page.route(url, async route => {
    const response = await route.fetch(), json = await response.json() as object;
    await held;
    await route.fulfill({response, json: {...json, ...change}});
  }, {times: 1});
  return async () => {
    const heard = page.waitForResponse(url);
    release();
    await heard;
    await page.waitForTimeout(300);
  };
}
/** The browser puts the page away and brings it back from its memory. */
const restore = (page: Page) => page.evaluate(() => {
  for (const type of ['pagehide', 'pageshow']) dispatchEvent(new PageTransitionEvent(type, {persisted: true}));
});
/** The page hears who is signed in now. */
async function hearSession(page: Page, how: () => Promise<unknown>) {
  const [heard] = await Promise.all([page.waitForResponse(session), how()]);
  assert.equal(heard.status(), 200);
  await page.waitForTimeout(300);
}
const lookAgain = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** This device holds the account's passkey. */
async function device(t: Test, signedIn: boolean) {
  const kit = await knownAccount(t, {passkey: true}), {f, context, page, calls, email, c} = kit;
  if (signedIn) assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  /** The button is busy, and Cloud is asked for nothing yet. */
  const pressEarly = async () => {
    calls.length = 0;
    await press(page, c.passkeySignIn);
    await page.locator('wt-button[loading]').waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(calls, []);
  };
  return {...kit, pressEarly};
}

for (const signedIn of [true, false])
  test(`a press on the passkey button before the page knows that ${signedIn ? 'this browser is' : 'nobody is'} signed in signs in, asking once`, async t => {
    const {f, page, c, calls, pressEarly} = await device(t, signedIn);
    const answer = await hold(t, page, session);
    await page.goto(f.origin + '/login');
    await heading(page, c.login);
    await pressEarly();
    await answer();
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
    assert.deepEqual(calls.filter(path => path.startsWith('/passkeys')), [prompts, checks]);
  });

test('a press before the first session answer goes on after the box has refused that session', async t => {
  const {page, openLink, calls, pressEarly} = await device(t, true);
  const answer = await hold(t, page, session), answerReturn = await hold(t, page, '**/pairing/authorize');
  await openLink(page);
  await page.waitForURL('**/connect-box');
  await pressEarly();
  await answer();
  await answerReturn();
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, [returns, prompts, checks, returns]);
});

test('a press before the first session answer asks for no passkey when that session goes back to the box', async t => {
  const {page, openLink, calls, pressEarly, c} = await device(t, false);
  await openLink(page);
  await page.waitForURL('**/connect-box');
  await dropReturn(page);
  await press(page, c.passkeySignIn);
  await page.getByRole('button', {name: c.retry, exact: true, disabled: false}).waitFor();
  const answer = await hold(t, page, session);
  await page.reload();
  await pressEarly();
  await answer();
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls, [returns]);
});

test('a press before a session check that fails still signs in', async t => {
  const {f, page, c, calls, pressEarly} = await device(t, true);
  let fail!: () => void;
  const held = new Promise<void>(resolve => { fail = resolve; });
  t.after(async () => fail());
  await page.route(session, async route => { await held; await route.abort(); }, {times: 1});
  await page.goto(f.origin + '/login');
  await heading(page, c.login);
  await pressEarly();
  fail();
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.deepEqual(calls.filter(path => path.startsWith('/passkeys')), [prompts, checks]);
});

test('an account that takes over after the page knew that nobody was signed in drops the passkey for good', async t => {
  const {f, context, page, c, calls} = await device(t, false), other = await otherAccount(f);
  const answerOptions = await hold(t, page, options);
  await Promise.all([page.waitForResponse(session), page.goto(f.origin + '/login')]);
  await heading(page, c.login);
  calls.length = 0;
  await Promise.all([page.waitForRequest(options), press(page, c.passkeySignIn)]);
  assert.equal((await contextSignIn(f, context, other.email, password)).status(), 200);
  const read = page.waitForResponse(session);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal((await read).status(), 200);
  await answerOptions();
  assert.deepEqual([calls, new URL(page.url()).pathname], [[prompts], '/login']);
  const now = await context.request.get(f.origin + '/api/account/session');
  const {rows} = await f.db.pool.query('SELECT account_id FROM cloud_credentials WHERE email=$1', [other.email]);
  assert.equal((await now.json() as {accountId: string}).accountId, rows[0].account_id);
});

test('leaving the page before the first session answer drops the press for good', async t => {
  const {f, page, c, calls, pressEarly} = await device(t, true);
  const answer = await hold(t, page, session);
  await page.goto(f.origin + '/login');
  await heading(page, c.login);
  await pressEarly();
  await page.getByRole('link', {name: c.forgot, exact: true}).click();
  await heading(page, c.forgot);
  await answer();
  assert.deepEqual([calls, new URL(page.url()).pathname], [[], '/forgot-password']);
});

test('a first session answer that asks for a first sign-in method drops the press for good', async t => {
  const {f, page, c, calls, pressEarly} = await device(t, true);
  const answer = await hold(t, page, session, {enrollmentRequired: true});
  await page.goto(f.origin + '/login');
  await heading(page, c.login);
  await pressEarly();
  await answer();
  await page.getByRole('button', {name: c.passkeySignIn, exact: true}).waitFor({state: 'detached'});
  await page.getByRole('button', {name: c.factorEnable, exact: true}).waitFor();
  assert.deepEqual(calls, []);
});

test('a page brought back from the browser\'s memory, once or again, drops the press that was waiting and takes the next one', async t => {
  const {f, page, c, calls, pressEarly} = await device(t, true);
  const answer = await hold(t, page, session);
  await page.goto(f.origin + '/login');
  await heading(page, c.login);
  await pressEarly();
  await hearSession(page, () => restore(page));
  await answer();
  assert.equal(calls.length, 0);
  const answerAgain = await hold(t, page, session);
  await restore(page);
  await pressEarly();
  await hearSession(page, () => restore(page));
  const answerOptions = await hold(t, page, options);
  await Promise.all([page.waitForRequest(options), press(page, c.passkeySignIn)]);
  await answerAgain();
  assert.equal(await page.locator('wt-button[loading]').count(), 1);
  await answerOptions();
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.deepEqual(calls.filter(path => path.startsWith('/passkeys')), [prompts, checks]);
});

for (const change of ['the person leaves the page', 'another account takes over', 'the page is brought back from the browser\'s memory'] as const)
  test(`a press that waits for the return to the box is dropped when ${change}`, async t => {
    const {f, context, page, openProved, c, calls, pressEarly} = await device(t, true), other = await otherAccount(f);
    const answer = await hold(t, page, session), answerReturn = await hold(t, page, '**/pairing/authorize');
    await openProved(page);
    await heading(page, c.connectKnownTitle);
    await pressEarly();
    await Promise.all([page.waitForRequest('**/pairing/authorize'), answer()]);
    if (change === 'the person leaves the page') {
      await page.getByRole('link', {name: c.forgot, exact: true}).click();
      await heading(page, c.forgot);
    } else if (change === 'another account takes over') {
      assert.equal((await contextSignIn(f, context, other.email, password)).status(), 200);
      await hearSession(page, () => lookAgain(page));
    } else await hearSession(page, () => restore(page));
    await answerReturn();
    assert.deepEqual(calls, [returns]);
  });

test('a press before the first session answer asks for no passkey once the box has stopped waiting', async t => {
  const {page, openLink, requestId, expire, calls, pressEarly} = await device(t, false);
  await page.clock.install();
  const answer = await hold(t, page, session), answerEnd = await hold(t, page, '**/pairing/cancel');
  await openLink(page);
  await page.waitForURL('**/connect-box');
  await pressEarly();
  await expire(requestId);
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await Promise.all([page.waitForRequest('**/pairing/cancel'), lookAgain(page)]);
  await answer();
  await answerEnd();
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.deepEqual(calls, ['/pairing/cancel']);
});

test('a passkey saved while the page is brought back again is listed', async t => {
  const {f, context, page, email, c} = await knownAccount(t);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  await page.goto(f.origin + '/account');
  await page.getByText(c.passkeyNone, {exact: true}).waitFor();
  await hearSession(page, () => restore(page));
  await prepareBrowserActionWindow(f, page);
  const saving = '**/passkeys/registration/verify', answerSave = await hold(t, page, saving);
  await Promise.all([page.waitForRequest(saving), press(page, c.passkeyAdd)]);
  await hearSession(page, () => restore(page));
  await answerSave();
  assert.deepEqual([await page.locator('.passkey-list li').count(), await page.getByText(c.passkeyNone, {exact: true}).count()], [1, 0]);
});

test('a first passkey saved on the sign-in page while the page is brought back again is still said to be added', async t => {
  const kit = await setup(t, {requireEnrollment: true}), {f, email} = kit, {context, page} = await kit.open(), c = translations.en;
  await holdPasskeys(t, context, page);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  await page.goto(f.origin + '/login');
  await page.getByRole('button', {name: c.factorEnable, exact: true}).waitFor();
  await hearSession(page, () => restore(page));
  await prepareBrowserActionWindow(f, page);
  const saving = '**/passkeys/registration/verify', answerSave = await hold(t, page, saving);
  await Promise.all([page.waitForRequest(saving), press(page, c.passkeyAdd)]);
  await hearSession(page, () => restore(page));
  await answerSave();
  await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
});

test('a press after a password whose answer is lost still signs in', async t => {
  const {f, page, c, calls, email} = await device(t, false);
  const login = '**/api/account/login';
  let lose!: () => void;
  const held = new Promise<void>(resolve => { lose = resolve; });
  t.after(async () => lose());
  await page.route(login, async route => { await held; await route.abort(); }, {times: 1});
  await Promise.all([page.waitForResponse(session), page.goto(f.origin + '/login')]);
  await heading(page, c.login);
  // The first return from memory also stops a password being sent; a later one does not.
  await Promise.all([page.waitForResponse(session), restore(page)]);
  await page.waitForTimeout(300);
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await Promise.all([page.waitForRequest(login), press(page, c.login)]);
  const answer = await hold(t, page, session);
  await restore(page);
  await press(page, c.passkeySignIn);
  await Promise.all([page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/login')), lose()]);
  await page.waitForTimeout(300);
  await answer();
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.deepEqual(calls.filter(path => path.startsWith('/passkeys')), [prompts, checks]);
});

test('a press made for a box is dropped when someone else takes the request, and the page keeps saying so', async t => {
  const {page, openProved, calls, c, pressEarly} = await device(t, false);
  await page.clock.install();
  const answer = await hold(t, page, session);
  await page.route('**/pairing/cancel', route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}), {times: 1});
  await openProved(page);
  await heading(page, c.connectKnownTitle);
  await pressEarly();
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await Promise.all([page.waitForResponse('**/pairing/cancel'), lookAgain(page)]);
  await page.getByText(c.connectTakenBefore, {exact: true}).waitFor();
  await answer();
  assert.equal(await page.getByText(c.connectTakenBefore, {exact: true}).count(), 1);
  assert.deepEqual(calls.filter(path => path.startsWith('/passkeys')), []);
});

for (const accepted of [true, false])
  test(`a press waits for the return to a box that Cloud says still waits, whatever this device's clock says, and asks for ${accepted ? 'no passkey when it succeeds' : 'the passkey when it is refused'}`, async t => {
    const {page, openProved, calls, c, pressEarly} = await device(t, true);
    await page.clock.install();
    const answer = await hold(t, page, session), answerEnd = await hold(t, page, '**/pairing/cancel');
    await openProved(page);
    await heading(page, c.connectKnownTitle);
    await pressEarly();
    await page.clock.setSystemTime(Date.now() + 61 * 60_000);
    await Promise.all([page.waitForRequest('**/pairing/cancel'), lookAgain(page)]);
    await answer();
    // The answer to a sign-in that may connect the box.
    if (accepted) await page.route('**/pairing/authorize', route => {
      const {requestId, state} = route.request().postDataJSON() as {requestId: string; state: string};
      return route.fulfill({json: {returnUrl: `${redirectUri}?${new URLSearchParams({request_id: requestId, state, code: 'c'.repeat(43)})}`}});
    }, {times: 1});
    const answerReturn = accepted ? async () => {} : await hold(t, page, '**/pairing/authorize');
    await Promise.all([page.waitForRequest('**/pairing/authorize'), answerEnd()]);
    assert.deepEqual(calls, ['/pairing/cancel', returns]);
    await answerReturn();
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual(calls, ['/pairing/cancel', returns, ...accepted ? [] : [prompts, checks, returns]]);
  });

const waits = {
  'the hour is over': 'Cloud says whether the box still waits',
  'the hour was over on opening': 'the session found goes back to the box',
  'the return had no answer': 'an unanswered return to the box is tried again',
} as const;
for (const reason of Object.keys(waits) as (keyof typeof waits)[])
  for (const change of ['another account takes over', 'the page is brought back from the browser\'s memory', 'the person leaves the page'] as const) {
    // The other two waits end by themselves when the person leaves.
    if (change === 'the person leaves the page' && reason !== 'the hour was over on opening') continue;
    test(`a press that waits until ${waits[reason]} is dropped when ${change}`, async t => {
      const {f, context, page, openProved, c, calls} = await device(t, true), other = await otherAccount(f);
      const cancel = '**/pairing/cancel', authorize = '**/pairing/authorize';
      if (reason === 'the hour is over') await page.clock.install();
      if (reason === 'the return had no answer') await dropReturn(page);
      const opening = reason === 'the hour was over on opening', answerOpening = opening ? await hold(t, page, cancel) : undefined;
      const opened = reason === 'the return had no answer' ? failedReturn(page) : page.waitForResponse(opening ? session : authorize);
      await openProved(page, opening ? {expiresAt: Date.now() - 1000} : {});
      await opened;
      await heading(page, c.connectKnownTitle);
      const button = page.getByRole('button', {name: c.passkeySignIn, exact: true, disabled: false});
      await button.waitFor();
      const waited = reason === 'the hour is over' ? cancel : authorize, answer = await hold(t, page, waited);
      calls.length = 0;
      if (reason === 'the hour is over') await page.clock.setSystemTime(Date.now() + 61 * 60_000);
      const asked = page.waitForRequest(waited);
      await button.click();
      await answerOpening?.();
      await asked;
      if (change === 'another account takes over') {
        assert.equal((await contextSignIn(f, context, other.email, password)).status(), 200);
        await hearSession(page, () => lookAgain(page));
      } else if (change === 'the person leaves the page') {
        await page.getByRole('link', {name: c.forgot, exact: true}).click();
        await heading(page, c.forgot);
      } else await hearSession(page, () => restore(page));
      await answer();
      assert.deepEqual(calls, [waited.slice(2)]);
      if (change !== 'the person leaves the page') await button.waitFor();
    });
  }
