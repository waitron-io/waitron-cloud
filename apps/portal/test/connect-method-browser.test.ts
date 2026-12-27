import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations} from '../src/locale.ts';
import {addVirtualAuthenticator, mailFor, prepareBrowserActionWindow} from './fixtures.ts';
import {returned, setup, type SetupFixture} from './setup-request-fixture.ts';

const c = translations.en, minute = 60_000;
type Opened = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['open']>>;
const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
const heading = (page: Page, name: string) => page.getByRole('heading', {name, exact: true}).waitFor();
const count = async (f: SetupFixture, table: string, where = 'true') =>
  (await f.db.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`)).rows[0].n;
const apps = (f: SetupFixture) => count(f, 'cloud_authenticator_factors', 'secret_envelope IS NOT NULL');
const emails = (f: SetupFixture) => count(f, 'email_outbox', "kind='sign_in_check'");
const unused = (f: SetupFixture, minutes: number) =>
  f.db.pool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-$1*interval '1 minute'", [minutes]);

async function device(t: {after(fn: () => Promise<void>): void}, {context, page}: Opened) {
  const authenticator = await addVirtualAuthenticator(context, page);
  t.after(() => authenticator.close());
}
/** Signs in with the password and the emailed code, which leads to the first method. */
async function reachFirstMethod(kit: Awaited<ReturnType<typeof setup>>, {page}: Opened, beforeSignIn?: Promise<unknown>) {
  const request = await kit.start();
  await page.goto(request.authorizationUrl);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
  await beforeSignIn;
  await kit.signIn(page);
  await heading(page, c.connectTitle);
  await page.getByRole('button', {name: c.connectUseApp, exact: true, disabled: false}).waitFor();
  return request;
}
/** The page that offers the first passkey or app. */
async function atFirstMethod(t: Parameters<typeof setup>[0]) {
  const kit = await setup(t), opened = await kit.open();
  await device(t, opened);
  const {requestId} = await reachFirstMethod(kit, opened);
  return {...kit, ...opened, requestId};
}
const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
const field = (page: Page, name: string) => page.locator(`wt-input[name=${name}]`);
const focused = (page: Page, name: string) => page.locator(`input[name=${name}]`).evaluate(input => input.matches(':focus'));
/** A code that the page's key does not give. */
async function fillWrongAppCode(page: Page) {
  const right = actionTestTotp((await page.locator('.factor-secret').textContent())!);
  await page.locator('input[name=factorConfirmation]').fill(right.replace(/^./, first => String((Number(first) + 1) % 10)));
}
async function fillAppCode(page: Page) {
  await heading(page, c.connectAppTitle);
  const secret = await page.locator('.factor-secret').textContent();
  assert.ok(secret);
  await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
  return secret;
}

for (const requireEnrollment of [false, true])
  test(`the first passkey goes straight to the box${requireEnrollment ? ', where Cloud requires a method' : ''}`, async t => {
    const kit = await setup(t, {requireEnrollment}), opened = await kit.open(), {f} = kit, {page, calls} = opened;
    await device(t, opened);
    await reachFirstMethod(kit, opened);
    await page.reload();
    await heading(page, c.connectTitle);
    const loaded: string[] = [], drawn = new Set<string>();
    page.on('request', request => { if (request.isNavigationRequest()) loaded.push(new URL(request.url()).pathname); });
    page.on('console', message => { if (message.text().startsWith('drawn ')) drawn.add(message.text()); });
    await page.evaluate(() => new MutationObserver(() => console.log(`drawn ${document.querySelector('h1')?.textContent?.trim()}`))
      .observe(document.body, {childList: true, subtree: true, characterData: true}));
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual(loaded, ['/cloud/pairing/callback']);
    assert.deepEqual([...drawn], [`drawn ${c.connectTitle}`]);
    assert.equal(calls.some(path => path.startsWith('/passkeys/authentication')), false);
    assert.deepEqual([await count(f, 'cloud_passkeys'), await emails(f)], [1, 1]);
  });

test('a cancelled passkey prompt leaves the page as it was, and the next one connects', async t => {
  const kit = await setup(t), opened = await kit.open(), {page, calls} = opened;
  await device(t, opened);
  await page.addInitScript(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    let cancelled = false;
    navigator.credentials.create = options => {
      if (cancelled) return create(options);
      cancelled = true;
      return Promise.reject(new DOMException('Cancelled', 'NotAllowedError'));
    };
  });
  await reachFirstMethod(kit, opened);
  await press(page, c.passkeyAdd);
  await page.getByText(c.passkeyCancelled, {exact: true}).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'passkey-add');
  await heading(page, c.connectTitle);
  assert.equal(calls.includes('/passkeys/registration/verify'), false);
  await press(page, c.passkeyAdd);
  assert.ok((await returned(page)).get('code'));
});

test('the first app shows its key, then its recovery codes, and only their button goes to the box', async t => {
  const kit = await setup(t, {requireEnrollment: true}), opened = await kit.open(), {f} = kit, {context, page, calls} = opened;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.install();
  await device(t, opened);
  await reachFirstMethod(kit, opened);
  await press(page, c.connectUseApp);
  await heading(page, c.connectAppTitle);
  await press(page, c.connectAppBack);
  await heading(page, c.connectTitle);
  await press(page, c.connectUseApp);
  await heading(page, c.connectAppTitle);
  await press(page, c.connectAppCopy);
  await page.getByText(c.venueDnsCopied, {exact: true}).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await page.locator('.factor-secret').textContent());

  await page.clock.fastForward(2 * minute);
  calls.length = 0;
  const used = page.waitForRequest('**/session/activity');
  await page.locator('input[name=factorConfirmation]').press('1');
  await used;
  await fillAppCode(page);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  const codes = await page.locator('.factor-codes code').allTextContents();
  assert.equal(codes.length, 10);
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  const [download] = await Promise.all([page.waitForEvent('download'), press(page, c.connectCodesDownload)]);
  assert.equal(await readFile(await download.path(), 'utf8'), codes.join('\n') + '\n');
  await page.waitForTimeout(500);
  assert.equal(calls.includes('/pairing/authorize'), false);
  assert.equal(await page.locator('.factor-codes code').count(), 10);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual([await apps(f), await emails(f)], [1, 1]);
});

test('a tap on the recovery codes is reported as use', async t => {
  const kit = await setup(t), opened = await kit.open(), {page} = opened;
  await page.clock.install();
  await device(t, opened);
  await reachFirstMethod(kit, opened);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  await page.clock.fastForward(2 * minute);
  const used = page.waitForResponse('**/session/activity');
  await page.locator('h1').click();
  assert.equal((await used).status(), 200);
});

for (const method of ['passkey', 'app'] as const)
  test(`a session that ended before the ${method} was saved asks for a new sign-in, which carries on`, async t => {
    const kit = await atFirstMethod(t), {f, page} = kit;
    if (method === 'app') { await press(page, c.connectUseApp); await fillAppCode(page); }
    await unused(f, 31);
    await press(page, method === 'app' ? c.continue : c.passkeyAdd);
    await page.getByText(c.sessionExpired, {exact: true}).waitFor();
    assert.deepEqual([await count(f, 'cloud_passkeys'), await apps(f)], [0, 0]);
    await kit.signIn(page);
    await heading(page, c.connectTitle);
    await press(page, c.passkeyAdd);
    assert.ok((await returned(page)).get('code'));
  });

for (const step of ['passkey', 'app', 'app code', 'refused app code'] as const)
  test(`a session signed out elsewhere before the ${step} asks for a new sign-in, which carries on`, async t => {
    const kit = await atFirstMethod(t), {f, page} = kit;
    // The page reports use once a minute, which would notice the ended session before the press under test.
    const used = page.waitForResponse('**/session/activity');
    await page.locator('h1').click();
    await used;
    if (step.endsWith('app code')) { await press(page, c.connectUseApp); await fillAppCode(page); }
    const end = () => f.db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
    // Cloud words a session that ends while the code is checked like a wrong code.
    if (step === 'refused app code') await page.route('**/api/account/authenticator/activate', async route => {
      await end();
      await route.fulfill({status: 403, json: {error: 'credentials_invalid'}});
    }, {times: 1});
    else await end();
    await press(page, step === 'passkey' ? c.passkeyAdd : step === 'app' ? c.connectUseApp : c.continue);
    await heading(page, c.pairSetupSignIn);
    assert.deepEqual([await count(f, 'cloud_passkeys'), await apps(f)], [0, 0]);
    await kit.signIn(page);
    await heading(page, c.connectTitle);
    await press(page, c.connectUseApp);
    await fillAppCode(page);
    await press(page, c.continue);
    await press(page, c.factorCodesSaved);
    assert.ok((await returned(page)).get('code'));
  });

test('a page that waits for the first passkey returns to the box when the hour ends', async t => {
  const {f, page, requestId, expire} = await atFirstMethod(t);
  await expire(requestId);
  await press(page, c.passkeyAdd);
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.equal(await count(f, 'cloud_passkeys'), 0);
});

test('a device that cannot make a passkey starts with the app, without a way back to the passkey, and again after a new sign-in', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page} = opened, request = await kit.start();
  await page.addInitScript(() => { delete (window as {PublicKeyCredential?: unknown}).PublicKeyCredential; });
  await page.goto(request.authorizationUrl);
  await kit.signIn(page);
  await fillAppCode(page);
  assert.equal(await page.getByRole('button', {name: c.connectAppBack, exact: true}).count(), 0);
  await unused(f, 31);
  await press(page, c.continue);
  await page.getByText(c.sessionExpired, {exact: true}).waitFor();
  await kit.signIn(page);
  await fillAppCode(page);
  await press(page, c.continue);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
});

test('an app saved without its reply says that it is on, and its button goes to the box', async t => {
  const {f, page} = await atFirstMethod(t);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  await page.route('**/api/account/authenticator/activate', async route => {
    assert.equal((await route.fetch()).status(), 200);
    await route.abort();
  }, {times: 1});
  await press(page, c.continue);
  await page.locator('.connect p[role=status]').filter({hasText: c.factorOn}).waitFor();
  const lines = () => page.locator('.connect p').allTextContents();
  assert.deepEqual(await lines(), [c.factorOn, c.connectCodesLost]);
  assert.deepEqual(await redLines(page), []);
  assert.equal(await page.getByRole('button', {name: c.retry, exact: true}).count(), 0);
  assert.equal(await apps(f), 1);

  await page.route('**/api/account/pairing/authorize',
    route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 1});
  await press(page, c.continue);
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  assert.deepEqual([await redLines(page), (await lines()).slice(0, 2)], [[c.requestFailed], [c.factorOn, c.connectCodesLost]]);
  await press(page, c.continue);
  assert.ok((await returned(page)).get('code'));
});

for (const [saved, next, read] of [['app', 'app', 'lost'], ['app', 'passkey', 'lost'], ['passkey', 'passkey', 'lost'], ['passkey', 'app', 'lost'],
  ['app', 'app', 'early'], ['passkey', 'passkey', 'early']] as const)
  test(`${saved} saved, its reply lost and the next read ${read}: pressing ${next} goes on to the box`, async t => {
    const {f, page} = await atFirstMethod(t);
    if (saved === 'app') { await press(page, c.connectUseApp); await fillAppCode(page); }
    const reads: string[] = [];
    await page.route(saved === 'app' ? '**/api/account/authenticator/activate' : '**/api/account/passkeys/registration/verify', async route => {
      assert.ok((await route.fetch()).ok());
      await page.route(saved === 'app' ? '**/api/account/authenticator' : '**/api/account/passkeys', async list => {
        reads.push(read);
        if (read === 'lost') return list.abort();
        await list.fulfill({json: saved === 'app' ? {...await (await list.fetch()).json(), active: false} : {passkeys: []}});
      }, {times: 1});
      await route.abort();
    }, {times: 1});
    await press(page, saved === 'app' ? c.continue : c.passkeyAdd);
    await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
    await heading(page, c.connectTitle);
    assert.equal(reads.join(), read);
    assert.deepEqual([await count(f, 'cloud_passkeys'), await apps(f)], saved === 'app' ? [0, 1] : [1, 0]);

    if (read === 'lost') {
      const list = saved === 'app' ? 'authenticator' : 'passkeys';
      await page.route(`**/api/account/${list}`, route => { reads.push('lost again'); return route.abort(); }, {times: 1});
      await press(page, next === 'app' ? c.connectUseApp : c.passkeyAdd);
      await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
      assert.equal(reads.join(), 'lost,lost again');
    }
    await press(page, next === 'app' ? c.connectUseApp : c.passkeyAdd);
    if (saved === 'app') {
      await page.locator('.connect p[role=status]').filter({hasText: c.factorOn}).waitFor();
      await press(page, c.continue);
    }
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual([await count(f, 'cloud_passkeys'), await apps(f), await emails(f)], saved === 'app' ? [0, 1, 1] : [1, 0, 1]);
  });

test('an app switched on by a request that is answered as lapsed says that it is on', async t => {
  const {f, page} = await atFirstMethod(t);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  await page.route('**/api/account/authenticator/activate', async route => {
    assert.equal((await route.fetch()).status(), 200);
    await route.fulfill({status: 400, json: {error: 'setup_unavailable'}});
  }, {times: 1});
  await press(page, c.continue);
  await page.locator('.connect p[role=status]').filter({hasText: c.factorOn}).waitFor();
  await press(page, c.continue);
  assert.ok((await returned(page)).get('code'));
  assert.equal(await apps(f), 1);
});

for (const next of ['passkey', 'app', 'app code'] as const)
  test(`a passkey that another session added meanwhile leads from the ${next} button to the sign-in`, async t => {
    const kit = await atFirstMethod(t), {f, page} = kit;
    if (next === 'app code') { await press(page, c.connectUseApp); await fillAppCode(page); }
    await fetch(process.env.MAILPIT_TEST_URL! + '/api/v1/messages', {method: 'DELETE'});
    const other = await kit.open();
    t.after(() => other.context.close());
    await device(t, other);
    await other.page.goto(f.origin + '/login');
    await kit.signIn(other.page);
    await other.page.getByText(c.accountIntro, {exact: true}).waitFor();
    await prepareBrowserActionWindow(f, other.page);
    await press(other.page, c.passkeyAdd);
    await other.page.getByText(c.passkeyAdded, {exact: true}).waitFor();

    await press(page, next === 'app code' ? c.continue : next === 'app' ? c.connectUseApp : c.passkeyAdd);
    await page.getByText(c.pairSetupSignInAgain, {exact: true}).waitFor();
    assert.equal(await page.getByRole('button', {name: c.actionProofEmail, exact: true}).count(), 0);
    await page.locator('main').getByRole('link', {name: c.login, exact: true}).click();
    await page.getByRole('button', {name: c.passkeySignIn, exact: true}).waitFor();
    await press(page, c.pairSetupBack);
    assert.equal((await returned(page)).get('error'), 'access_denied');
    assert.deepEqual([await count(f, 'cloud_passkeys'), await apps(f)], [1, 0]);
  });

test('a reload on the app key starts again and can finish', async t => {
  const {f, page} = await atFirstMethod(t);
  await press(page, c.connectUseApp);
  const old = await fillAppCode(page);
  await page.reload();
  await heading(page, c.connectTitle);
  await press(page, c.connectUseApp);
  assert.notEqual(await fillAppCode(page), old);
  await press(page, c.continue);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
  assert.equal(await apps(f), 1);
});

test('a reload on the recovery codes goes on to the box by itself', async t => {
  const {f, page} = await atFirstMethod(t);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  await page.evaluate(() => location.reload());
  assert.ok((await returned(page)).get('code'));
  assert.equal(await apps(f), 1);
});

test('a session that ended on the recovery codes goes to the box as expired, and a browser that prefers passkeys is not asked for one meanwhile', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page, calls} = opened;
  await device(t, opened);
  await page.addInitScript(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  // A press on Log in before the first session check ends would skip the offer.
  await reachFirstMethod(kit, opened, page.waitForRequest('**/passkeys/authentication/options'));
  assert.ok(calls.includes('/passkeys/authentication/options'), 'the sign-in page asks this browser for a passkey');
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  calls.length = 0;
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  // An ended session is what makes a sign-in page ask again.
  await unused(f, 31);
  const checked = page.waitForResponse(response => response.url().endsWith('/api/account/session') && response.status() === 401);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await checked;
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.factor-codes code').count(), 10);
  assert.equal(calls.includes('/passkeys/authentication/options'), false);
  await press(page, c.factorCodesSaved);
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.equal(await apps(f), 1);
});

test('an account that already has a passkey connects the box with the password and the emailed code, and adds no method', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {context, page, calls} = opened;
  const first = await addVirtualAuthenticator(context, page);
  await page.goto(f.origin + '/login');
  await kit.signIn(page);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  await prepareBrowserActionWindow(f, page);
  await press(page, c.passkeyAdd);
  await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
  await first.close();
  await device(t, opened);
  await context.clearCookies();
  await fetch(process.env.MAILPIT_TEST_URL! + '/api/v1/messages', {method: 'DELETE'});

  const {requestId, authorizationUrl} = await kit.start(), saved = 'SELECT id,credential_id FROM cloud_passkeys';
  const before = (await f.db.pool.query(saved)).rows;
  await page.goto(authorizationUrl);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
  calls.length = 0;
  await kit.signIn(page);
  const answer = await returned(page);
  assert.ok(answer.get('code'));
  assert.deepEqual([answer.get('request_id'), answer.get('error')], [requestId, null]);
  assert.equal(before.length, 1);
  assert.deepEqual((await f.db.pool.query(saved)).rows, before);
  assert.equal(await apps(f), 0);
  assert.equal(calls.some(path => path.startsWith('/passkeys/registration') || path.startsWith('/authenticator')), false);
});

test('the app button works while its key loads, and the key page names its font and says what copying did', async t => {
  const {page} = await atFirstMethod(t);
  let send!: () => void;
  const held = new Promise<void>(resolve => { send = resolve; });
  await page.route('**/api/account/authenticator/begin', async route => { await held; await route.continue(); });
  await press(page, c.connectUseApp);
  await page.waitForFunction(() => document.querySelector<HTMLElement & {loading: boolean}>('#factor-enable')?.loading);
  assert.equal(await page.locator('#passkey-add').evaluate((button: HTMLElement & {loading: boolean}) => button.loading), false);
  send();
  await heading(page, c.connectAppTitle);
  assert.match(await page.locator('.factor-secret').evaluate(key => getComputedStyle(key).fontFamily), /^ui-monospace/);
  assert.equal(await page.locator('input[name=factorConfirmation]').getAttribute('inputmode'), 'numeric');
  const line = page.locator('.connect-copied');
  assert.deepEqual(await line.evaluate(p => [getComputedStyle(p).display, p.getBoundingClientRect().height]), ['block', 0]);
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('No')); });
  await press(page, c.connectAppCopy);
  await line.filter({hasText: /\S/}).waitFor();
  assert.equal(await line.textContent(), c.connectCopyFailed);
});

test('a wrong app code is said under its field, and the same key still connects', async t => {
  const {page} = await atFirstMethod(t);
  await press(page, c.connectUseApp);
  const key = await fillAppCode(page);
  await fillWrongAppCode(page);
  await press(page, c.continue);
  await field(page, 'factorConfirmation').getByText(c.connectCodeWrong, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), await focused(page, 'factorConfirmation'), await page.locator('.factor-secret').textContent()], [[], true, key]);
  assert.ok(await page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width));
  await page.locator('input[name=factorConfirmation]').press('1');
  assert.equal(await page.getByText(c.connectCodeWrong, {exact: true}).count(), 0);
  await fillAppCode(page);
  await press(page, c.continue);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
});

/** The app-code page of a second box, for an account whose app was made while the first one connected. */
async function atAppCode(t: Parameters<typeof setup>[0], clockAhead = 0) {
  const kit = await atFirstMethod(t), {context, page, email} = kit;
  await press(page, c.connectUseApp);
  const secret = await fillAppCode(page);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  const codes = await page.locator('.factor-codes code').allTextContents();
  await press(page, c.factorCodesSaved);
  await returned(page);
  await context.clearCookies();
  if (clockAhead) await page.clock.install({time: Date.now() + clockAhead});
  await page.goto((await kit.start()).authorizationUrl);
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill('A synthetic setup owner password');
  await press(page, c.login);
  await heading(page, c.factorTitle);
  const send = async (code: string) => { await page.locator('input[name=factorProof]').fill(code); await press(page, c.factorVerify); };
  const right = () => actionTestTotp(secret, 1), wrong = () => right().replace(/^./, first => String((Number(first) + 1) % 10));
  return {...kit, send, codes, right, wrong};
}
test('a wrong app code at sign-in is said under its field, and the right one then connects the box', async t => {
  const {page, send, right} = await atAppCode(t);
  await send(right().replace(/^./, first => String((Number(first) + 1) % 10)));
  await field(page, 'factorProof').getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await page.waitForFunction(() => document.querySelector('wt-input[name=factorProof]')?.shadowRoot?.activeElement?.matches('input'));
  assert.deepEqual(await redLines(page), []);
  await send(right());
  assert.ok((await returned(page)).get('code'));
});
test('while a box connects, a malformed app or recovery code gets the same sentence as a wrong one, and nothing is sent', async t => {
  const {page, calls, send} = await atAppCode(t), input = field(page, 'factorProof');
  calls.length = 0;
  for (const [kind, malformed] of [['totp', '12345'], ['recovery', 'ABC']] as const) {
    await page.locator('main select').selectOption(kind);
    await send(malformed);
    await input.locator('[aria-invalid=true]').waitFor();
    assert.deepEqual([await input.getByText(c.connectCodeWrong, {exact: true}).count(), await input.getByText(c.factorCodeInvalid, {exact: true}).count()], [1, 0], kind);
    await page.locator('input[name=factorProof]').fill('1');
    await input.getByText(c.connectCodeWrong, {exact: true}).waitFor({state: 'detached'});
  }
  assert.deepEqual(calls.filter(path => path.startsWith('/login')), []);
});
test('while a box connects, the app-code page has the red star on its field and the thin line above the cancel link', async t => {
  const {page} = await atAppCode(t), input = field(page, 'factorProof');
  assert.equal(await input.getByText(c.factorProof, {exact: true}).count(), 1);
  assert.equal(await input.evaluate((element: HTMLElement & {required: boolean}) => element.required), true);
  assert.deepEqual(await page.locator('form hr').evaluateAll(lines => lines.map(line => line.nextElementSibling?.querySelector('.text-button')?.textContent?.trim())), [c.pairSetupBack]);
});
test('the app-code page says that someone else took the request, also when cancelling is refused', async t => {
  const {page, send} = await atAppCode(t);
  for (const path of ['login/factor', 'pairing/cancel'])
    await page.route('**/api/account/' + path, route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
  await send('123456');
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(await redLines(page), [c.connectTaken]);
  await page.locator('input[name=factorProof]').fill('1');
  await Promise.all([page.waitForResponse('**/pairing/cancel'), press(page, c.pairSetupBack)]);
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.equal(await page.getByText(c.pairUnavailable, {exact: true}).count(), 0);
});

test('an app code refused five minutes after its page opened says that the sign-in has expired, whatever the device clock reads', async t => {
  const {page, send, wrong} = await atAppCode(t, 10 * minute);
  await send(wrong());
  await field(page, 'factorProof').getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await page.clock.setSystemTime(Date.now() + 15 * minute);
  await send(wrong());
  await page.locator('.form-message').filter({hasText: c.connectSignInExpired}).waitFor();
  assert.deepEqual([await redLines(page), await page.getByText(c.connectCodeWrong, {exact: true}).count()], [[c.connectSignInExpired], 0]);
  await press(page, c.factorRestart);
  await heading(page, c.pairSetupSignIn);
});
for (const [name, reply] of [['no connection', 0], ['a service that is down', 503]] as const)
  test(`the app-code page stays and says only what happened: ${name}, and the next press connects`, async t => {
    const {page, send, right} = await atAppCode(t);
    await page.route('**/api/account/**', route => reply ? route.fulfill({status: reply, json: {error: 'temporarily_unavailable'}}) : route.abort('internetdisconnected'));
    await send(right());
    await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
    await page.locator('#submit:not([loading])').waitFor();
    assert.deepEqual(await redLines(page), [c.requestFailed]);
    await heading(page, c.factorTitle);
    await page.unroute('**/api/account/**');
    await send(right());
    assert.ok((await returned(page)).get('code'));
  });
for (const next of ['answered', 'lost'] as const)
  test(`an app code whose reply is lost goes on to the box, with the next call ${next}`, async t => {
    const {f, page, calls, send, right} = await atAppCode(t);
    if (next === 'lost') await page.route('**/api/account/pairing/authorize', route => route.abort('internetdisconnected'), {times: 1});
    f.loseAccountReply('/login/factor', 'body');
    calls.length = 0;
    await send(right());
    if (next === 'lost') {
      await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
      await press(page, c.factorVerify);
    }
    assert.ok((await returned(page)).get('code'));
    assert.deepEqual(calls.filter(path => /login|pairing/.test(path)),
      ['/login/factor', '/pairing/authorize', ...next === 'lost' ? ['/pairing/authorize'] : []]);
  });
test('on the app-code page a refused recovery code stays in the field, and a refused app code does not', async t => {
  const {page, send, codes, wrong} = await atAppCode(t), input = page.locator('input[name=factorProof]');
  const refused = () => field(page, 'factorProof').getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await send(wrong());
  await refused();
  assert.equal(await input.inputValue(), '');
  await page.locator('main select').selectOption('recovery');
  await send('AB'.repeat(16));
  await refused();
  assert.equal(await input.inputValue(), 'AB'.repeat(16));
  await send(codes[0]!);
  assert.ok((await returned(page)).get('code'));
});

/** The same page in a browser that Cloud remembers, so this sign-in gave no emailed code. */
async function rememberedAtFirstMethod(t: Parameters<typeof setup>[0]) {
  const kit = await setup(t), opened = await kit.open(), {f, email} = kit, {context, page} = opened;
  await device(t, opened);
  const enter = async (field: string) => {
    await f.drainMail();
    const code = (await mailFor(email, 'Your Waitron Cloud verification code', f.mailEvidence)).match(/^([0-9]{6})$/m)?.[1];
    assert.ok(code);
    await page.locator(`input[name=${field}]`).fill(code);
    return code;
  };
  const password = async () => {
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill('A synthetic setup owner password');
    await press(page, c.login);
  };
  await page.goto(f.origin + '/login');
  await password();
  await page.locator('input[name=rememberBrowser]').check();
  await enter('factorProof');
  await page.locator('#submit').click();
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  await context.clearCookies({name: 'cloud_session'});
  await fetch(process.env.MAILPIT_TEST_URL! + '/api/v1/messages', {method: 'DELETE'});
  await page.goto((await kit.start()).authorizationUrl);
  await password();
  await heading(page, c.connectTitle);
  assert.equal(await emails(f), 1);
  return {...kit, ...opened, enter};
}
const buttons = async (page: Page) => (await page.locator('.connect wt-button, .connect .text-button').allTextContents()).map(text => text.trim());

for (const [first, then] of [['passkey', 'passkey'], ['app', 'app'], ['app', 'passkey']] as const)
  test(`a remembered browser that presses the ${first} is asked only for one emailed code, then connects with the ${then}`, async t => {
    const {f, page, enter} = await rememberedAtFirstMethod(t);
    await press(page, first === 'app' ? c.connectUseApp : c.passkeyAdd);
    await heading(page, c.actionProofTitle);
    assert.deepEqual([await buttons(page), (await page.locator('.connect p').allTextContents()).filter(Boolean)], [[c.actionProofEmail, c.pairSetupBack], []]);
    assert.equal(await page.getByRole('heading', {name: c.actionProofTitle}).evaluate(title => getComputedStyle(title).fontSize), '20px');
    assert.equal(await page.locator('wt-button', {hasText: c.actionProofEmail}).getAttribute('variant'), 'primary');
    await press(page, c.actionProofEmail);
    await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'actionProofCode');
    await page.getByRole('textbox', {name: c.emailCode}).waitFor();
    assert.deepEqual(await buttons(page), [c.factorVerify, c.pairSetupBack]);
    await press(page, c.factorVerify);
    await field(page, 'actionProofCode').getByText(c.factorCodeRequired, {exact: true}).waitFor();
    const code = await enter('actionProofCode');
    await page.locator('input[name=actionProofCode]').fill(code.replace(/^./, digit => String((Number(digit) + 1) % 10)));
    await page.locator('input[name=actionProofCode]').press('Enter');
    await field(page, 'actionProofCode').getByText(c.connectCodeWrong, {exact: true}).waitFor();
    assert.deepEqual([await redLines(page), await focused(page, 'actionProofCode')], [[], true]);
    await enter('actionProofCode');
    await press(page, c.factorVerify);
    if (first === 'app') {
      await fillAppCode(page);
      if (then === 'app') { await press(page, c.continue); await press(page, c.factorCodesSaved); }
      else { await press(page, c.connectAppBack); await press(page, c.passkeyAdd); }
    }
    assert.ok((await returned(page)).get('code'));
    assert.equal(await emails(f), 2);
  });

test('a limit on the emailed code keeps its sentence and its wait, and a reload offers both methods again', async t => {
  const {f, page, enter} = await rememberedAtFirstMethod(t);
  await press(page, c.connectUseApp);
  await page.route('**/api/account/action-proof/email', route =>
    route.fulfill({status: 429, headers: {'retry-after': '2'}, json: {error: 'rate_limited'}}), {times: 1});
  await press(page, c.actionProofEmail);
  await page.locator('.form-message').filter({hasText: c.limited}).waitFor();
  await page.getByText(c.cooldown).waitFor();
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).isEnabled(), true);
  await page.route('**/api/account/action-proof/email', route => route.abort(), {times: 1});
  await press(page, c.actionProofEmail);
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  await page.reload();
  await press(page, c.passkeyAdd);
  await press(page, c.actionProofEmail);
  await page.locator('input[name=actionProofCode]').waitFor();
  const dead = await enter('actionProofCode');
  await f.db.pool.query('UPDATE cloud_sign_in_checks SET attempts=attempt_limit WHERE consumed_at IS NULL');
  await press(page, c.factorVerify);
  await field(page, 'actionProofCode').getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await fetch(process.env.MAILPIT_TEST_URL! + '/api/v1/messages', {method: 'DELETE'});
  await press(page, c.actionProofEmail);
  await page.getByRole('button', {name: c.actionProofEmail, exact: true}).waitFor({state: 'detached'});
  assert.deepEqual([await redLines(page), await page.getByText(c.connectCodeWrong).count()], [[], 0]);
  assert.notEqual(await enter('actionProofCode'), dead);
  await press(page, c.factorVerify);
  assert.ok((await returned(page)).get('code'));
});

for (const step of ['request', 'check'] as const)
  test(`a passkey that another session added before the ${step} of the emailed code leads to the sign-in`, async t => {
    const {f, page, enter} = await rememberedAtFirstMethod(t);
    await press(page, c.connectUseApp);
    await heading(page, c.actionProofTitle);
    if (step === 'check') { await press(page, c.actionProofEmail); await page.locator('input[name=actionProofCode]').waitFor(); await enter('actionProofCode'); }
    await f.db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) SELECT account_id,$1 FROM cloud_credentials ON CONFLICT DO NOTHING', [Buffer.alloc(32, 7)]);
    await f.db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up)
      SELECT gen_random_uuid(),account_id,'b3RoZXI','\\x010203',0,'multiDevice',true FROM cloud_credentials`);
    await press(page, step === 'check' ? c.factorVerify : c.actionProofEmail);
    await page.getByText(c.pairSetupSignInAgain, {exact: true}).waitFor();
    await page.locator('main').getByRole('link', {name: c.login, exact: true}).waitFor();
    assert.deepEqual([await page.getByText(c.connectCodeWrong).count(), await page.locator('input[name=actionProofCode]').count()], [0, 0]);
  });

test('a session that ended before the emailed code was checked asks for a new sign-in, not another code', async t => {
  const {f, page, enter} = await rememberedAtFirstMethod(t);
  await press(page, c.passkeyAdd);
  await press(page, c.actionProofEmail);
  await page.locator('input[name=actionProofCode]').waitFor();
  await enter('actionProofCode');
  await f.db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
  await press(page, c.factorVerify);
  await heading(page, c.pairSetupSignIn);
});

test('a request someone else took leaves the page as it is, with nothing saved', async t => {
  const {f, page, calls, requestId} = await atFirstMethod(t);
  await f.db.pool.query(`UPDATE setup_pairing_attempts SET cloud_account_id=s.account_id,cloud_session_id=s.id,cloud_security_revision=0,
    credential_hash=repeat('a',64) FROM cloud_sessions s WHERE setup_pairing_attempts.id=$1`, [requestId]);
  await press(page, c.passkeyAdd);
  await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
  assert.deepEqual(await redLines(page), [c.connectTaken]);
  await heading(page, c.connectTitle);
  await page.waitForTimeout(500);
  assert.equal(page.url(), f.origin + '/login');
  assert.equal(calls.includes('/pairing/cancel'), false);
  assert.equal(await count(f, 'cloud_passkeys'), 0);

  // Once the hour is over Cloud is asked, and the page stops waiting for the box.
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61 * 60_000; document.dispatchEvent(new Event('visibilitychange')); });
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor({state: 'detached'});
  assert.deepEqual([await redLines(page), calls.includes('/pairing/cancel')], [[c.connectTakenBefore], true]);
});

test('a return that fails after the passkey is saved is tried again without a second passkey', async t => {
  const {f, page} = await atFirstMethod(t);
  await page.route('**/api/account/pairing/authorize',
    route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 1});
  await press(page, c.passkeyAdd);
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.passkeyAdd, exact: true}).count(), 0);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.equal(await count(f, 'cloud_passkeys'), 1);
});

for (const [name, path, reply, sentence] of [
  ['no connection when the passkey is pressed', 'passkeys/registration/options', 0, c.requestFailed],
  ['no connection while the passkey is saved', 'passkeys/registration/verify', 0, c.requestFailed],
  ['too many passkey requests', 'passkeys/registration/options', 429, c.limited],
  ['no connection when the app is pressed', 'authenticator/begin', 0, c.requestFailed],
  ['no connection when the app code is sent', 'authenticator/activate', 0, c.requestFailed],
  ['too many app codes sent', 'authenticator/activate', 429, c.limited],
  ['no connection when cancelling', 'pairing/cancel', 0, c.requestFailed],
  ['too many cancellations', 'pairing/cancel', 429, c.limited],
  ['too many returns', 'pairing/authorize', 429, c.limited],
  ['a cancelled request that the box already used', 'pairing/cancel', 400, c.connectTaken],
  ['a saved passkey whose request the box already used', 'pairing/authorize', 400, c.connectTaken],
  ['a saved passkey whose request another sign-in took', 'pairing/authorize', 403, c.connectTaken],
] as const)
  test(`the page says only what happened: ${name}`, async t => {
    const {page} = await atFirstMethod(t);
    await page.route(`**/api/account/${path}`, route => reply ? route.fulfill({status: reply, headers: {'retry-after': '2'},
      json: {error: {400: 'pairing_unavailable', 403: 'permission_denied', 429: 'rate_limited'}[reply]}}) : route.abort());
    if (path.startsWith('authenticator')) await press(page, c.connectUseApp);
    else await press(page, path === 'pairing/cancel' ? c.pairSetupBack : c.passkeyAdd);
    if (path.endsWith('activate')) { await fillAppCode(page); await press(page, c.continue); }
    await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
    await page.waitForTimeout(200);
    assert.deepEqual(await redLines(page), [sentence]);
    if (reply !== 429) return;
    const main = page.locator('.connect wt-button[variant=primary]');
    assert.equal(await main.evaluate((button: HTMLElement & {disabled: boolean}) => button.disabled), true);
    if (path === 'pairing/cancel') assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).isDisabled(), true);
    await page.getByText(c.cooldown).waitFor({state: 'detached'});
    assert.equal(await main.evaluate((button: HTMLElement & {disabled: boolean}) => button.disabled), false);
  });

test('a first check without a connection can be tried again', async t => {
  const kit = await setup(t), opened = await kit.open(), {page} = opened;
  await device(t, opened);
  await page.route('**/api/account/action-proof', route => route.abort(), {times: 1});
  await page.goto((await kit.start()).authorizationUrl);
  await kit.signIn(page);
  await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
  assert.deepEqual(await redLines(page), [c.requestFailed]);
  await press(page, c.retry);
  await press(page, c.passkeyAdd);
  assert.ok((await returned(page)).get('code'));
});

test('a device without passkeys that cannot open the app says both, and nothing about a password', async t => {
  const kit = await setup(t), {page} = await kit.open();
  await page.addInitScript(() => { delete (window as {PublicKeyCredential?: unknown}).PublicKeyCredential; });
  await page.route('**/api/account/authenticator/begin', route => route.abort(), {times: 1});
  await page.goto((await kit.start()).authorizationUrl);
  await kit.signIn(page);
  await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
  assert.deepEqual([await redLines(page), await page.locator('.connect p[role=status]').allTextContents()], [[c.requestFailed], [c.connectNoPasskeys]]);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
});

test('a device that refuses to make a passkey keeps its own sentence, and cancelling tells the box so', async t => {
  const {page} = await atFirstMethod(t);
  await page.evaluate(() => { navigator.credentials.create = () => Promise.reject(new DOMException('No', 'NotSupportedError')); });
  await press(page, c.passkeyAdd);
  await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
  assert.deepEqual(await redLines(page), [c.passkeyUnavailable]);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

for (const spent of ['lapsed', 'had too many wrong codes'] as const)
  test(`an app key that ${spent} is replaced by a new one, whose tries start afresh`, async t => {
    const {f, page} = await atFirstMethod(t);
    await press(page, c.connectUseApp);
    const old = await fillAppCode(page);
    if (spent === 'lapsed') await f.db.pool.query("UPDATE cloud_factor_enrolments SET created_at=created_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes'");
    else {
      await f.db.pool.query('UPDATE cloud_factor_enrolments SET attempts=attempt_limit-1');
      await fillWrongAppCode(page);
      await press(page, c.continue);
      await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
      await fillAppCode(page);
    }
    await press(page, c.continue);
    await page.locator('.form-message').filter({hasText: /\S/}).waitFor();
    assert.deepEqual(await redLines(page), [c.connectNewKey]);
    assert.notEqual(await page.locator('.factor-secret').textContent(), old);
    assert.equal(await count(f, 'cloud_factor_enrolments', 'consumed_at IS NULL AND attempts=0'), 1);
    await fillWrongAppCode(page);
    await press(page, c.continue);
    await page.getByText(c.connectCodeWrong, {exact: true}).waitFor();
    await fillAppCode(page);
    await press(page, c.continue);
    await press(page, c.factorCodesSaved);
    assert.ok((await returned(page)).get('code'));
  });
