import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {addVirtualAuthenticator, prepareBrowserActionWindow} from './fixtures.ts';
import {returned, setup} from './setup-request-fixture.ts';
import {apps, atFirstMethod, c, count, device, emails, field, fillAppCode, fillWrongAppCode, focused, heading, minute, press, reachFirstMethod, redLines, unused} from './connect-method-fixture.ts';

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
  // The ordinary sign-in asks this browser for a passkey; the pages of a waiting box do not.
  await Promise.all([page.waitForRequest('**/passkeys/authentication/options'), page.goto(f.origin + '/login')]);
  calls.length = 0;
  await reachFirstMethod(kit, opened);
  assert.equal(calls.includes('/passkeys/authentication/options'), false);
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
