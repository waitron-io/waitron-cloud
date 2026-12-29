import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations} from '../src/locale.ts';
import {addVirtualAuthenticator, prepareBrowserActionWindow} from './fixtures.ts';
import {returned, setup, toPassword} from './setup-request-fixture.ts';

const c = translations.en, password = 'A synthetic setup owner password';
const minute = 60_000;

/** The page that the box's link opens. A browser without passkeys, such as CI's, has no button for one there. */
const firstPage = (page: Page) => page.getByRole('button', {name: c.connectUsePassword, exact: true}).waitFor();
const passkeyButton = (page: Page) => page.getByRole('button', {name: c.passkeySignIn, exact: true});

test('a second sign-in never ends the first one\'s request; once it has ended the page returns to the box', async t => {
  const {f, start, expire, open, signIn} = await setup(t);
  async function person() {
    const opened = await open(), authenticator = await addVirtualAuthenticator(opened.context, opened.page);
    t.after(() => authenticator.close());
    const proofs: {status: number; freshUntil?: string | null}[] = [];
    opened.page.on('response', async response => {
      if (new URL(response.url()).pathname !== '/api/account/action-proof') return;
      const proof: typeof proofs[number] = {status: response.status()};
      proofs.push(proof);
      proof.freshUntil = (await response.json().catch(() => undefined))?.freshUntil;
    });
    await opened.page.goto(f.origin + '/login');
    await signIn(opened.page);
    await opened.page.getByText(c.accountIntro, {exact: true}).waitFor();
    await prepareBrowserActionWindow(f, opened.page);
    await opened.page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
    await opened.page.getByText(c.passkeyAdded, {exact: true}).waitFor().catch(async error => {
      const text = (selector: string) => opened.page.locator(selector).innerText({timeout: 1000}).catch(() => 'unavailable');
      console.error('Passkey not added', {proofs, proof: await text('.action-proof'), passkeys: await text('.passkeys')});
      throw error;
    });
    await opened.context.clearCookies();
    return opened;
  }
  const first = await person(), second = await person();
  const request = await start();
  await second.page.goto(request.authorizationUrl);
  await first.page.goto(request.authorizationUrl);
  await passkeyButton(first.page).click();
  assert.ok((await returned(first.page)).get('code'));

  const refused = second.page.waitForResponse('**/passkeys/authentication/verify');
  await passkeyButton(second.page).click();
  const reply = await refused;
  assert.deepEqual([reply.status(), await reply.json()], [400, {error: 'pairing_unavailable'}]);
  await second.page.getByRole('alert').filter({hasText: c.connectTaken}).waitFor();
  assert.deepEqual(await formMessages(second.page), [c.connectTaken]);
  await second.page.waitForTimeout(1000);
  assert.equal(second.page.url(), f.origin + '/connect-box');
  assert.equal(second.calls.includes('/pairing/cancel'), false);
  await first.page.goto(request.authorizationUrl);
  assert.ok((await returned(first.page)).get('code'), 'the first sign-in still connects');

  await expire(request.requestId);
  await passkeyButton(second.page).click();
  assert.equal((await returned(second.page)).get('error'), 'expired');
  assert.equal(second.calls.filter(path => path === '/pairing/cancel').length, 1);

  await first.page.goto(request.authorizationUrl);
  assert.equal((await returned(first.page)).get('error'), 'expired', 'a refused return goes back too');

  const cancelled = await start();
  await second.page.goto(cancelled.authorizationUrl);
  await f.db.pool.query('UPDATE setup_pairing_attempts SET cancelled_at=clock_timestamp() WHERE id=$1', [cancelled.requestId]);
  await passkeyButton(second.page).click();
  assert.equal((await returned(second.page)).get('error'), 'access_denied');
});

test('a passkey is added when the page was still reading the identity check as the test opened its window', async t => {
  const {f, open, signIn} = await setup(t);
  const {context, page} = await open(), authenticator = await addVirtualAuthenticator(context, page);
  t.after(() => authenticator.close());
  let answered!: () => void;
  const read = new Promise<void>(resolve => { answered = resolve; });
  await page.route('**/api/account/action-proof', async route => {
    const response = await route.fetch();
    assert.equal((await response.json()).freshUntil, null);
    answered();
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.fulfill({response});
  }, {times: 1});
  await page.goto(f.origin + '/login');
  await signIn(page);
  await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
  await read;
  await prepareBrowserActionWindow(f, page);
  await page.locator('.action-window wt-button[slot=cancel]').click();
  await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
  await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
});

test('an open page returns to the box by itself after 60 minutes, and not before', async t => {
  const {f, start, expire, open} = await setup(t);
  const {page, calls} = await open(), {requestId, authorizationUrl} = await start();
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await page.clock.fastForward(59 * minute);
  await page.waitForTimeout(300);
  assert.equal(page.url(), f.origin + '/connect-box');
  assert.equal(calls.includes('/pairing/cancel'), false);
  await expire(requestId);
  await page.clock.fastForward(minute);
  assert.equal((await returned(page)).get('error'), 'expired');
});

for (const event of ['pageshow', 'visibilitychange'] as const)
  test(`a page that slept through the hour returns to the box on ${event}`, async t => {
    const {start, expire, open} = await setup(t);
    const {page} = await open(), {requestId, authorizationUrl} = await start();
    await page.clock.install();
    await page.goto(authorizationUrl);
    await firstPage(page);
    await expire(requestId);
    // The wall clock moves without running the page's timers, as on a sleeping phone.
    await page.clock.setSystemTime(Date.now() + 61 * minute);
    await page.evaluate(name => { (name === 'pageshow' ? window : document).dispatchEvent(new Event(name)); }, event);
    assert.equal((await returned(page)).get('error'), 'expired');
  });

for (const form of ['address', 'password'] as const)
  test(`a reload after the hour returns to the box, and an ended request is never sent from the page of the ${form}`, async t => {
    const {f, start, expire, open} = await setup(t);
    const {context, page, calls} = await open(), {requestId, authorizationUrl} = await start();
    const device = await addVirtualAuthenticator(context, page);
    t.after(() => device.close());
    await page.clock.install();
    await page.goto(authorizationUrl);
    await firstPage(page);
    if (form === 'password') await toPassword(page, c);
    await expire(requestId);
    await page.route('**/api/account/pairing/cancel',
      route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 2});
    await page.clock.setSystemTime(Date.now() + 61 * minute);
    calls.length = 0;
    await page.reload();
    const refusal = page.locator('.form-message').filter({hasText: c.requestFailed});
    await refusal.waitFor();
    const send = async () => {
      await page.getByLabel(c.email).fill('owner@example.test');
      if (form === 'password') await page.locator('input[name=password]').fill(password);
      await page.getByRole('button', {name: c.continue, exact: true}).click();
    };
    await send();
    await page.waitForFunction(() => !document.querySelector('wt-button[loading]'));
    await refusal.waitFor();
    assert.equal(page.url(), f.origin + (form === 'password' ? '/login' : '/connect-box'));
    if (form === 'password') await send(); else await passkeyButton(page).click();
    assert.equal((await returned(page)).get('error'), 'expired');
    assert.deepEqual(calls, Array(3).fill('/pairing/cancel'));
    await page.goto(f.origin + '/login');
    await passkeyButton(page).waitFor();
    assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0, 'a returned request is forgotten');
  });

const cancels = (calls: string[]) => calls.filter(path => path === '/pairing/cancel').length;
const formMessages = async (page: Page) => (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
async function clockForward(page: Page) {
  await page.clock.setSystemTime(Date.now() + 61 * minute);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test('a clock corrected forward never ends a live request: the page stays, signs in, and returns at the real end', async t => {
  const {f, start, expire, open} = await setup(t);
  const {page, calls} = await open(), {requestId, authorizationUrl} = await start();
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await toPassword(page, c);
  await page.getByLabel(c.email).fill('owner@example.test');
  const asked = page.waitForResponse('**/pairing/cancel');
  await clockForward(page);
  const answer = await asked;
  await page.waitForTimeout(500);
  assert.equal(page.url(), f.origin + '/login');
  assert.deepEqual(Object.keys(await answer.json()), ['remainingMs']);
  assert.deepEqual(await formMessages(page), []);
  assert.equal(await page.getByLabel(c.email).inputValue(), 'owner@example.test');
  const row = (await f.db.pool.query('SELECT cancelled_at FROM setup_pairing_attempts WHERE id=$1', [requestId])).rows[0];
  assert.equal(row.cancelled_at, null);

  await page.reload();
  await page.locator('input[name=password]').waitFor();
  await page.waitForTimeout(500);
  assert.equal(cancels(calls), 1, 'the corrected end survives a reload');
  await page.getByLabel(c.email).fill('owner@example.test');
  await page.locator('input[name=password]').fill(password);
  const signedIn = page.waitForResponse('**/api/account/login');
  await page.getByRole('button', {name: c.continue, exact: true}).click();
  assert.equal((await signedIn).status(), 401);

  await expire(requestId);
  await page.clock.fastForward(61 * minute);
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('a press on a page whose clock is wrong still sends the sign-in', async t => {
  const {start, open} = await setup(t);
  const {page, calls} = await open(), {authorizationUrl} = await start();
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await toPassword(page, c);
  await page.clock.setSystemTime(Date.now() + 61 * minute);
  await page.getByLabel(c.email).fill('owner@example.test');
  await page.locator('input[name=password]').fill(password);
  const signedIn = page.waitForResponse('**/api/account/login');
  await page.getByRole('button', {name: c.continue, exact: true}).click();
  assert.equal((await signedIn).status(), 401);
  assert.equal(cancels(calls), 1);
});

for (const seen of [true, false]) test(`a clock moved back a month does not stop the page returning within the hour, ${seen ? 'page shown again' : 'nothing else happens'}`, async t => {
  const {start, expire, open} = await setup(t);
  const {page, calls} = await open(), {requestId, authorizationUrl} = await start();
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await page.clock.setSystemTime(Date.now() - 30 * 24 * 60 * minute);
  if (seen) {
    await page.evaluate(() => {
      const scheduled = setTimeout, seen: number[] = [];
      Object.assign(window, {seen});
      window.setTimeout = ((fn: () => void, delay: number) => { seen.push(delay); return scheduled(fn, delay); }) as typeof setTimeout;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const delays = await page.evaluate(() => (window as unknown as {seen: number[]}).seen);
    assert.ok(delays.length > 0 && Math.max(...delays) <= 60 * minute, String(delays));
  }
  assert.equal(cancels(calls), 0);
  await expire(requestId);
  await page.clock.fastForward(61 * minute);
  assert.equal((await returned(page)).get('error'), 'expired');
});

for (const [failure, answer, sentence] of [['no network', undefined, c.requestFailed], ['429', 429, c.limited], ['503', 503, c.requestFailed]] as const)
  test(`a return that failed by itself is tried again by itself: ${failure}`, async t => {
    const {f, start, expire, open} = await setup(t);
    const {page, calls} = await open(), {requestId, authorizationUrl} = await start();
    await page.clock.install();
    await page.goto(authorizationUrl);
    await firstPage(page);
    await expire(requestId);
    await page.route('**/api/account/pairing/cancel', route => answer
      ? route.fulfill({status: answer, json: {error: answer === 429 ? 'rate_limited' : 'temporarily_unavailable'}}) : route.abort(), {times: 2});
    await clockForward(page);
    await page.locator('.form-message').filter({hasText: sentence}).waitFor();
    await page.getByLabel(c.email).focus();
    await page.clock.fastForward(20_000);
    await page.waitForTimeout(300);
    assert.equal(cancels(calls), 1);
    const again = page.waitForEvent('requestfinished', request => request.url().endsWith('/pairing/cancel')).catch(() => undefined);
    const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/cancel')).catch(() => undefined);
    await page.clock.fastForward(11_000);
    await Promise.race([again, failed]);
    await page.waitForTimeout(300);
    assert.equal(cancels(calls), 2);
    assert.equal(page.url(), f.origin + '/connect-box');
    assert.deepEqual(await formMessages(page), [sentence]);
    assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).isEnabled(), true);
    assert.equal(await page.getByLabel(c.email).evaluate(input => input.matches(':focus')), true, 'a retry leaves the person where they were');
    await page.clock.fastForward(31_000);
    assert.equal((await returned(page)).get('error'), 'expired');
  });

test('a return refused as unavailable is not tried again by itself', async t => {
  const {f, start, open} = await setup(t);
  const {page, calls} = await open(), {requestId, authorizationUrl} = await start();
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await f.db.pool.query('UPDATE setup_pairing_attempts SET state=$2 WHERE id=$1', [requestId, randomBytes(32).toString('base64url')]);
  await clockForward(page);
  await page.locator('.form-message').filter({hasText: c.connectTakenBefore}).waitFor();
  await page.clock.fastForward(5 * minute);
  await page.waitForTimeout(300);
  assert.equal(cancels(calls), 1);
});

test('pressing Cancel and return to Waitron still cancels a live request', async t => {
  const {start, open} = await setup(t);
  const {page} = await open(), {authorizationUrl} = await start();
  await page.goto(authorizationUrl);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).click();
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

async function fillAuthenticatorCode(page: Page) {
  await page.getByRole('heading', {name: c.connectTitle, exact: true}).waitFor();
  await page.getByRole('button', {name: c.connectUseApp, exact: true}).click();
  const secret = await page.locator('.factor-secret').textContent();
  assert.ok(secret);
  await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
}

test('the recovery codes stay on screen after the hour until their button is pressed', async t => {
  const {start, expire, open, signIn} = await setup(t);
  const {context, page, calls} = await open(), {requestId, authorizationUrl} = await start();
  const device = await addVirtualAuthenticator(context, page);
  t.after(() => device.close());
  await page.clock.install();
  await page.goto(authorizationUrl);
  await signIn(page);
  await fillAuthenticatorCode(page);
  await page.getByRole('button', {name: c.continue, exact: true}).click();
  await page.locator('.factor-codes').waitFor();
  await expire(requestId);
  await page.clock.fastForward(61 * minute);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.factor-codes code').count(), 10);
  assert.equal(calls.includes('/pairing/cancel'), false);
  await page.getByRole('button', {name: c.factorCodesSaved, exact: true}).click();
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('a request someone else used is forgotten after the hour, and signing in then works', async t => {
  const {f, start, open, signIn} = await setup(t);
  const {page, calls} = await open(), {requestId, authorizationUrl} = await start(), cancelBodies: unknown[] = [];
  page.on('request', request => { if (request.url().endsWith('/pairing/cancel')) cancelBodies.push(request.postDataJSON().onlyIfEnded); });
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await clockForward(page);
  await page.locator('.form-message').filter({hasText: c.connectTakenBefore}).waitFor();
  assert.deepEqual(await formMessages(page), [c.connectTakenBefore]);
  assert.equal(await page.getByRole('button', {name: c.pairSetupBack, exact: true}).count(), 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('cloud.setupPairing')), null);
  await signIn(page);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  assert.equal(cancels(calls), 1);
  assert.deepEqual(cancelBodies, ['true']);
});

for (const ending of ['restored', 'stopped'] as const)
  test(`a page leaving for a box that does not answer takes no presses until it is ${ending}`, async t => {
    const {start, expire, open, signIn} = await setup(t);
    const {context, page, calls} = await open(), {requestId, authorizationUrl} = await start();
    const device = await addVirtualAuthenticator(context, page);
    t.after(() => device.close());
    await page.route('https://box.example.test/**', () => { /* The box never answers. */ });
    let asked = 0;
    await page.route('**/api/account/pairing/cancel', route => asked++ ? route.abort() : route.continue());
    await page.clock.install();
    await page.goto(authorizationUrl);
    await signIn(page);
    await fillAuthenticatorCode(page);
    const seen: string[] = [], both = new Promise<void>(resolve => page.on('console', message => {
      if (message.text().startsWith('reachable ') && seen.push(message.text()) === 2) resolve();
    }));
    // Playwright cannot run code in a page that is leaving, so the page presses and looks for itself.
    await page.getByRole('button', {name: c.continue, exact: true}).evaluate((button, restored) => {
      (window as unknown as {navigation: EventTarget}).navigation.addEventListener('navigate', () => {
        const reachable = () => {
          const heading = document.querySelector('h1')!, box = heading.getBoundingClientRect();
          console.log('reachable ' + (document.elementFromPoint(box.left + 5, box.top + 5) === heading));
        };
        document.querySelector('h1')!.scrollIntoView();
        setTimeout(() => { reachable(); (button as HTMLElement).click(); }, 300);
        setTimeout(() => {
          if (restored) window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
          setTimeout(reachable, 300);
        }, 1500);
      }, {once: true});
    }, ending === 'restored');
    await expire(requestId);
    const leaving = page.waitForRequest('https://box.example.test/**');
    await clockForward(page);
    await leaving;
    await both;
    assert.equal(calls.includes('/authenticator/activate'), false);
    assert.deepEqual(seen, ['reachable false', `reachable ${ending === 'restored'}`]);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.stopLoading');
    await page.getByRole('button', {name: c.connectAppBack, exact: true}).click({trial: true});
  });

test('a signed-in page whose clock is wrong returns once Cloud says the request is live', async t => {
  const {f, start, open, signIn} = await setup(t);
  const {context, page} = await open(), authenticator = await addVirtualAuthenticator(context, page);
  t.after(() => authenticator.close());
  await page.clock.install();
  await page.goto(f.origin + '/login');
  await signIn(page);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  await prepareBrowserActionWindow(f, page);
  await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
  await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
  await context.clearCookies();
  const {authorizationUrl} = await start();
  // The tab opened 56 minutes ago; a clock 5 minutes fast then puts it past the hour.
  await page.clock.setSystemTime(Date.now() - 56 * minute);
  await page.route('**/api/account/pairing/authorize', route => route.abort(), {times: 1});
  await page.goto(authorizationUrl);
  await passkeyButton(page).click();
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  await page.clock.setSystemTime(Date.now() + 5 * minute);
  let sessionRead!: () => void;
  const session = new Promise<void>(resolve => { sessionRead = resolve; });
  page.on('response', response => { if (response.url().endsWith('/api/account/session')) sessionRead(); });
  await page.route('**/api/account/pairing/cancel', async route => {
    await session;
    await new Promise(resolve => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.reload();
  assert.ok((await returned(page)).get('code'));
});

test('only a press that fails to return moves the focus', async t => {
  const {start, expire, open} = await setup(t);
  const {context, page} = await open(), {requestId, authorizationUrl} = await start();
  const device = await addVirtualAuthenticator(context, page);
  t.after(() => device.close());
  await page.clock.install();
  await page.goto(authorizationUrl);
  await firstPage(page);
  await expire(requestId);
  await page.route('**/api/account/pairing/cancel', route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}));
  const messageFocused = () => page.locator('.form-message').evaluate(line => line.matches(':focus'));
  await clockForward(page);
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  await page.waitForTimeout(300);
  assert.equal(await messageFocused(), false, 'the attempt the page makes by itself leaves the focus alone');
  await passkeyButton(page).click();
  await page.waitForFunction(() => !document.querySelector('wt-button[loading]'));
  await page.waitForTimeout(300);
  assert.equal(await messageFocused(), true);
});

test('a browser that prefers passkeys keeps the recovery codes on screen and offers a passkey afterwards', async t => {
  const {f, open, signIn} = await setup(t);
  const {context, page, calls} = await open(), authenticator = await addVirtualAuthenticator(context, page);
  t.after(() => authenticator.close());
  await page.addInitScript(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  await page.goto(f.origin + '/login');
  await signIn(page);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
  await prepareBrowserActionWindow(f, page);
  await page.getByRole('button', {name: c.factorEnable, exact: true}).click();
  const secret = await page.locator('.factor-secret').textContent();
  assert.ok(secret);
  await page.locator('input[name=factorConfirmation]').fill(actionTestTotp(secret));
  calls.length = 0;
  const checked = page.waitForResponse(response => response.url().endsWith('/api/account/session') && response.status() === 401);
  await page.getByRole('button', {name: c.factorActivate, exact: true}).click();
  await checked;
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.factor-codes code').count(), 10);
  assert.equal(calls.includes('/passkeys/authentication/options'), false);
  const offered = page.waitForRequest('**/passkeys/authentication/options');
  await page.getByRole('button', {name: c.factorCodesSaved, exact: true}).click();
  await offered;
});
