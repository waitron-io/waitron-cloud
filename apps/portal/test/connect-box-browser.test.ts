import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {translations} from '../src/locale.ts';
import {ana, asks, atBox, button, emailField, openBox} from './connect-box-fixture.ts';
import {atKnownAccount, count, heading, holdPasskeys, press, redLines} from './connect-password-fixture.ts';
import {contextSignIn} from './fixtures.ts';
import {changeRecord, outsideRecord, readRecord, writeRecord} from './setup-record-fixture.ts';
import {password, returned, setup} from './setup-request-fixture.ts';

const minute = 60_000;

test("the box's link pressed again keeps the end, the address and the language picked meanwhile, and another box's link replaces them", async t => {
  const {f, open, start} = await setup(t), {page} = await open(), {en, es} = translations;
  const first = (await start()).authorizationUrl, sent = (box: string, email: string, lang: string) => '#' + new URLSearchParams({box, email, lang});
  await page.goto(first + sent('box-cfac', 'ana@example.test', 'es'));
  await heading(page, es.pairSetupSignIn);
  await page.getByRole('combobox', {name: es.language}).selectOption('en');
  await heading(page, en.pairSetupSignIn);
  const {expiresAt} = (await readRecord(page))!;
  await page.goto(first + sent('box-0000', 'eva@example.test', 'es'));
  await heading(page, en.pairSetupSignIn);
  const kept = (await readRecord(page))!;
  assert.deepEqual([kept.expiresAt, kept.box, kept.email, kept.locale], [expiresAt, 'box-cfac', 'ana@example.test', undefined]);
  assert.equal(page.url(), f.origin + '/login');
  await page.getByRole('link', {name: en.forgot, exact: true}).click();
  await heading(page, en.forgot);
  assert.equal(await page.locator('input[name=email]').inputValue(), 'ana@example.test');
  await page.goto((await start()).authorizationUrl + sent('box-1111', 'eva@example.test', 'es'));
  await heading(page, es.pairSetupSignIn);
  const next = (await readRecord(page))!;
  assert.deepEqual([next.expiresAt > expiresAt, next.box, next.email, next.locale], [true, 'box-1111', 'eva@example.test', 'es']);
});

test("the page shows the box's name and the owner's email, sends nothing before a press, and takes no markup from the link", async t => {
  const {page, calls, f, start} = await atBox(t, {locale: 'es'}), c = translations.es;
  await heading(page, 'Conectar Waitron');
  assert.equal((await page.locator('.connect-box-name').textContent())!.trim(), 'Vas a conectar el servidor box-cfac.');
  assert.equal(await page.locator('.connect-box-name strong').textContent(), 'box-cfac');
  assert.equal(await emailField(page).inputValue(), ana);
  assert.equal(await emailField(page).getAttribute('type'), 'email');
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1');
  assert.equal((await page.locator('.separator').textContent())!.trim(), '¿Ya tienes cuenta en Waitron Cloud?');
  assert.deepEqual(await page.locator('main wt-button').allTextContents().then(all => all.map(text => text.trim())), [c.continue, c.passkeySignIn, c.connectUsePassword]);
  assert.equal(await page.title(), 'Conectar Waitron · Waitron Cloud');
  assert.deepEqual(calls, []);
  assert.equal((await outsideRecord(page)).includes(ana), false);

  const hosts: string[] = [];
  page.on('request', request => hosts.push(new URL(request.url()).host));
  await openBox(page, (await start()).authorizationUrl, {box: '<img src=https://evil.example.test/x>', email: '<b>ana</b>@example.test'});
  assert.deepEqual([await page.locator('.connect-box-name').count(), await emailField(page).inputValue()], [0, '']);
  await page.waitForFunction(() => document.querySelector('wt-input[name=email]')?.shadowRoot?.activeElement?.matches('input'));
  assert.deepEqual([...new Set(hosts)], [new URL(f.origin).host]);
  assert.equal(await page.locator('main b, main img').count(), 0);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

test('without a waiting box, or where the tab can keep nothing, the page is the ordinary sign-in', async t => {
  const {f, start, open} = await setup(t), c = translations.en;
  const {page} = await open(), from: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/')) from.push(new URL(request.frame().url()).pathname); });
  await page.goto(f.origin + '/app.css');
  await page.goto(f.origin + '/connect-box');
  await heading(page, c.login);
  assert.equal(page.url(), f.origin + '/login');
  assert.equal(await button(page, c.pairSetupBack).count(), 0);
  assert.equal(from.includes('/connect-box'), false);
  await page.goBack();
  assert.equal(page.url(), f.origin + '/app.css');

  const blocked = (await open()).page;
  await blocked.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'QuotaExceededError'); }; });
  await blocked.goto((await start()).authorizationUrl);
  await heading(blocked, c.pairSetupSignIn);
  await blocked.goto(f.origin + '/connect-box');
  await heading(blocked, c.login);
  assert.equal(blocked.url(), f.origin + '/login');
});

test('an email that is empty or wrong is marked under the field and nothing is sent', async t => {
  const {page, calls, c} = await atBox(t);
  for (const wrong of ['', 'ana@', 'ana example.test']) {
    await emailField(page).fill(wrong);
    await press(page, c.continue);
    await page.getByText(c.emailError, {exact: true}).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('name')), 'email');
    await emailField(page).fill('ana');
    assert.equal(await page.getByText(c.emailError, {exact: true}).count(), 0);
  }
  assert.deepEqual([calls, await redLines(page)], [[], []]);
});

test('Continue emails one code, also after the other pages of the box, and the end of the hour does not move', async t => {
  const {page, f, c, email, requestId} = await atBox(t), sent = asks(page), mails = () => count(f, 'email_outbox', "kind='email_code'");
  const {expiresAt} = (await readRecord(page))!;
  assert.deepEqual([(await page.locator('.connect-box-name').textContent())!.trim(), await page.locator('.connect-box-name strong').textContent()], ['You are connecting box-cfac.', 'box-cfac']);
  await emailField(page).fill(' eva@example.test ');
  // Two presses at once.
  await button(page, c.continue).evaluate((element: HTMLElement) => { element.click(); element.click(); });
  await heading(page, c.checkEmail);
  await page.getByText('We sent a code to eva@example.test.', {exact: true}).waitFor();
  const record = (await readRecord(page))!;
  assert.deepEqual([record.email, record.step, record.box, record.expiresAt], ['eva@example.test', 'code', 'box-cfac', expiresAt]);
  assert.match(record.token!, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(record.resendAt! > Date.now() + 50_000 && record.resendAt! <= Date.now() + minute);
  assert.equal((await outsideRecord(page)).includes(record.token!), false);
  assert.deepEqual([sent.length, sent[0]!.email, sent[0]!.locale, sent[0]!.token, (sent[0]!.setupPairing as {requestId: string}).requestId], [1, 'eva@example.test', 'en', undefined, requestId]);
  await page.reload();
  await page.getByText('We sent a code to eva@example.test.', {exact: true}).waitFor();

  await press(page, c.changeEmail);
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  await page.reload();
  await heading(page, c.pairSetupSignIn);
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  await press(page, c.connectUsePassword);
  await page.waitForURL('**/login');
  await page.locator('input[name=password]').waitFor();
  await page.goto(f.origin + '/connect-box');
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  assert.deepEqual([sent.length, sent[1]!.token, await mails()], [2, record.token, 1]);

  // An address with an account gets the same page.
  await press(page, c.changeEmail);
  await emailField(page).fill(email);
  await press(page, c.connectUsePassword);
  await page.waitForURL('**/login');
  await page.goto(f.origin + '/connect-box');
  assert.equal(await emailField(page).inputValue(), email, 'what stood in the field when the page was left');
  await press(page, c.continue);
  await page.getByText(`We sent a code to ${email}.`, {exact: true}).waitFor();
  assert.equal(await mails(), 2);
  assert.equal((await readRecord(page))!.expiresAt, expiresAt);

  // A code that was already entered is not asked for again.
  await writeRecord(page, f.origin, {...(await readRecord(page))!, step: 'proved'});
  await page.goto(f.origin + '/connect-box');
  await press(page, c.changeEmail);
  assert.equal((await readRecord(page))!.token, undefined);
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  assert.equal(sent.at(-1)!.token, undefined);
});

test('a refused code is said above Continue, and the other two ways stay open', async t => {
  const {page, c} = await atBox(t, {locale: 'es'});
  for (const [status, body, sentence, wait] of [
    [429, {error: 'email_code_limited'}, 'Hoy no se pueden enviar más códigos a esta dirección.'],
    [429, {error: 'signup_rate_limited'}, 'Demasiadas solicitudes desde esta conexión a internet.'],
    [403, {}, 'Ahora no se pueden enviar códigos.'], [403, {error: 'forbidden'}, c.requestFailed],
    [400, {error: 'pairing_unavailable'}, 'Esta solicitud ya no está disponible.'], [502, {}, c.requestFailed], [202, {}, c.requestFailed],
    [429, {}, 'Demasiadas solicitudes.', 2],
    [429, {error: 'rate_limited'}, 'Demasiadas solicitudes.', 30],
  ] as const) {
    await page.route('**/email-code/request', route => route.fulfill({status, json: body, headers: wait ? {'retry-after': String(wait)} : {}}), {times: 1});
    await press(page, c.continue);
    await page.locator('.form-message').filter({hasText: sentence}).waitFor();
    assert.deepEqual(await redLines(page), [sentence]);
    const [field, line, submit] = await Promise.all([page.locator('wt-input[name=email]'), page.locator('.form-message').filter({hasText: sentence}), button(page, c.continue)].map(part => part.boundingBox()));
    assert.ok(line!.y >= field!.y + field!.height && line!.y + line!.height <= submit!.y, sentence);
    assert.equal(await emailField(page).inputValue(), ana);
    assert.deepEqual([await button(page, c.passkeySignIn).isEnabled(), await button(page, c.connectUsePassword).isEnabled()], [true, true]);
    assert.equal((await readRecord(page))!.step, undefined);
  }
  await page.getByText(/^Puedes volver a intentarlo en \d+ segundos\.$/).waitFor();
  assert.equal(await button(page, c.continue).isDisabled(), true, 'only the refused button waits');
});

test('the browser check stands above Continue, and its proof goes with the address', async t => {
  const {page, c} = await atBox(t, {browserCheck: true}), sent = asks(page), verify = button(page, 'Verify (stand-in)');
  await verify.waitFor();
  assert.equal(await button(page, c.continue).isDisabled(), true);
  assert.deepEqual([await button(page, c.passkeySignIn).isEnabled(), await button(page, c.connectUsePassword).isEnabled()], [true, true]);
  assert.ok((await verify.boundingBox())!.y < (await button(page, c.continue).boundingBox())!.y);
  await verify.dispatchEvent('error-fixture');
  await page.locator('.form-message').filter({hasText: c.browserCheckFailed}).waitFor();
  assert.equal(sent.length, 0);
  await press(page, c.retry);
  await verify.click();
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  assert.match(String(sent[0]!.turnstileToken), /^email_code-proof-\d+$/);
  assert.equal(await page.locator('turnstile-widget').count(), 0, 'no check on the page of the code');
  await press(page, c.changeEmail);
  await verify.waitFor();
  await press(page, c.connectUsePassword);
  await page.waitForURL('**/login');
  await page.locator('input[name=password]').waitFor();
  assert.equal(await page.evaluate(() => 'turnstile' in window), false, 'a full load: the outside script is not on the password page');
});

test('a passkey connects the box without an email; its refusals stand in its own row', async t => {
  const {page, url, c, f, calls, mails} = await atKnownAccount(t, {passkey: true}), passkey = button(page, c.passkeySignIn);
  await openBox(page, url);
  calls.length = 0;
  const row = page.locator('wt-form-actions').filter({has: passkey});
  for (const [status, body, sentence] of [[400, {error: 'pairing_unavailable'}, c.connectTaken], [401, {error: 'unauthenticated'}, c.passkeyNotAccepted], [429, {error: 'rate_limited'}, c.limited]] as const) {
    await page.route('**/passkeys/authentication/verify', route => route.fulfill({status, json: body, headers: status === 429 ? {'retry-after': '2'} : {}}), {times: 1});
    await passkey.click();
    await row.locator('.form-message').filter({hasText: sentence}).waitFor();
    assert.deepEqual(await redLines(page), [sentence]);
  }
  assert.deepEqual([await passkey.isDisabled(), await button(page, c.continue).isEnabled()], [true, true]);
  await button(page, c.passkeySignIn).and(page.locator(':enabled')).waitFor();
  await page.evaluate(() => {
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = async () => { navigator.credentials.get = get; throw new DOMException('Prompt cancelled', 'NotAllowedError'); };
  });
  await passkey.click();
  await page.getByRole('status').filter({hasText: c.passkeyCancelled}).waitFor();
  assert.deepEqual(await redLines(page), []);
  await page.waitForFunction(() => document.activeElement?.id === 'connect-passkey');

  // Accepted, but the return is lost: only the return is left, and a reload repeats it.
  await page.route('**/pairing/authorize', route => route.abort(), {times: 2});
  await passkey.click();
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  await heading(page, c.pairSetupSignIn);
  assert.deepEqual([await emailField(page).count(), await passkey.count(), await button(page, c.pairSetupBack).count()], [0, 0, 1]);
  const lost = page.waitForEvent('requestfailed', request => request.url().endsWith('/pairing/authorize'));
  await press(page, c.retry);
  await lost;
  await button(page, c.retry).and(page.locator(':enabled')).waitFor();
  await page.reload();
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual([calls.some(path => path.startsWith('/email-code')), await count(f, 'email_outbox')], [false, mails]);
});

test('a browser without passkeys gets no button for one', async t => {
  const {f, start, open} = await setup(t), c = translations.en, {page} = await open();
  await page.addInitScript(() => { Object.defineProperty(window, 'PublicKeyCredential', {value: undefined}); });
  await openBox(page, (await start()).authorizationUrl);
  await button(page, c.passkeySignIn).waitFor({state: 'detached'});
  await press(page, c.connectUsePassword);
  await page.waitForURL(f.origin + '/login');
});

test('the return that a sign-in still open in the browser starts by itself says when it is limited, and for how long', async t => {
  const {page, context, f, email, c} = await atBox(t);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  await page.route('**/pairing/authorize', route => route.fulfill({status: 429, json: {error: 'rate_limited'}, headers: {'retry-after': '30'}}), {times: 1});
  await page.reload();
  await page.getByText(/^You can try again in \d+ seconds\.$/).waitFor();
  assert.deepEqual([await redLines(page), await button(page, c.passkeySignIn).isDisabled(), await button(page, c.continue).isEnabled()], [[c.limited], true, true]);
});

test('a session found while a code is being asked for, or its page shows, does not take the box', async t => {
  const {page, context, f, email, calls, c} = await atBox(t);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  let answerSession!: () => void, answerAsk!: () => void;
  const session = new Promise<void>(resolve => { answerSession = resolve; }), ask = new Promise<void>(resolve => { answerAsk = resolve; });
  await page.route('**/api/account/session', async route => { await session; await route.continue(); }, {times: 1});
  await page.route('**/email-code/request', async route => { await ask; await route.fulfill({status: 429, json: {error: 'email_code_limited'}}); }, {times: 1});
  await page.reload();
  await Promise.all([page.waitForRequest('**/email-code/request'), press(page, c.continue)]);
  await Promise.all([page.waitForResponse('**/api/account/session'), answerSession()]);
  await page.waitForTimeout(300);
  answerAsk();
  await page.locator('.form-message').filter({hasText: c.connectCodesLimited}).waitFor();
  assert.equal(calls.includes('/pairing/authorize'), false);
  // That sign-in may hold the request, so it goes first once somebody signs in.
  await Promise.all([page.waitForRequest('**/passkeys/authentication/options'), press(page, c.passkeySignIn)]);
  assert.deepEqual(calls.filter(path => /authorize|options/.test(path)), ['/pairing/authorize', '/passkeys/authentication/options']);
  await page.reload();
  await button(page, c.continue).and(page.locator(':enabled')).waitFor();
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  calls.length = 0;
  await Promise.all([page.waitForResponse('**/api/account/session'), page.reload()]);
  await page.getByText(`We sent a code to ${ana}.`, {exact: true}).waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual([new URL(page.url()).pathname, calls.includes('/pairing/authorize')], ['/connect-box', false]);
});

test('a press after the hour goes back to the box, and a request that was taken leaves the ordinary sign-in', async t => {
  const {page, f, expire, requestId, start, calls, c} = await atBox(t);
  await page.clock.install();
  await page.reload();
  await page.clock.setSystemTime(Date.now() + 61 * minute);
  await expire(requestId);
  await press(page, c.continue);
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.equal(calls.includes('/email-code/request'), false);

  const other = await start();
  await openBox(page, other.authorizationUrl);
  await page.route('**/pairing/cancel', route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
  await page.clock.fastForward(61 * minute);
  await page.waitForURL(f.origin + '/login');
  await heading(page, c.login);
  assert.equal(await readRecord(page), null);
});

const broughtBack = () => { dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})); };

test('leaving by the logo is a full load, and a page the browser brings back reads the record again', async t => {
  const {page, f, c} = await atBox(t);
  await emailField(page).fill('eva@example.test');
  await page.evaluate(() => { (window as unknown as {same: boolean}).same = true; });
  await changeRecord(page, {email: 'ada@example.test'});
  await page.evaluate(broughtBack);
  await page.waitForFunction(() => !('same' in window) && !!document.querySelector('wt-input[name=email]'));
  assert.equal(await emailField(page).inputValue(), 'ada@example.test');
  await page.evaluate(() => { (window as unknown as {same: boolean}).same = true; });
  await page.locator('a.brand').click();
  await heading(page, c.login);
  assert.equal(await page.evaluate(() => 'same' in window), false);
  await page.goBack();
  await page.goBack();
  await heading(page, c.login);
  assert.equal(page.url(), f.origin + '/login', 'the box is forgotten, so its page is not shown again');
});

test('the ordinary sign-in that the browser brings back shows only the box that the tab still holds', async t => {
  const {page, f, start, open, c} = await atBox(t), next = await start();
  const mark = (on: Page) => on.evaluate(() => { (window as unknown as {same: boolean}).same = true; }), marked = (on: Page) => on.evaluate(() => 'same' in window);
  const restore = async (on: Page) => { await Promise.all([on.waitForResponse('**/api/account/session'), on.evaluate(broughtBack)]); await on.locator('input[name=password]').waitFor(); };
  const usePassword = async () => { await press(page, c.connectUsePassword); await page.waitForURL(f.origin + '/login'); await page.locator('input[name=password]').waitFor(); };
  await usePassword();
  await mark(page);
  await restore(page);
  assert.deepEqual([await marked(page), await page.locator('h1').textContent()], [true, c.pairSetupSignIn]);

  const query = new URL(next.authorizationUrl).searchParams;
  await changeRecord(page, {requestId: next.requestId, state: query.get('state')!, codeChallenge: query.get('code_challenge')!});
  await restore(page);
  assert.deepEqual([await marked(page), await page.locator('h1').textContent()], [false, c.pairSetupSignIn]);
  const cancel = page.waitForRequest('**/pairing/cancel');
  await press(page, c.pairSetupBack);
  assert.equal((await cancel).postDataJSON().requestId, next.requestId);
  await returned(page);

  await openBox(page, (await start()).authorizationUrl);
  await usePassword();
  await page.evaluate(() => sessionStorage.clear());
  await restore(page);
  await heading(page, c.login);
  assert.equal(await button(page, c.pairSetupBack).count(), 0);

  // Where the tab can keep nothing, only the open page knows the box.
  const blocked = (await open()).page;
  await blocked.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('Blocked', 'QuotaExceededError'); }; });
  await blocked.goto((await start()).authorizationUrl);
  await heading(blocked, c.pairSetupSignIn);
  await mark(blocked);
  await restore(blocked);
  assert.deepEqual([await marked(blocked), await blocked.locator('h1').textContent()], [true, c.pairSetupSignIn]);
});

test('the page passes accessibility checks in both languages and themes, at both widths', async t => {
  const kit = await setup(t), output = process.env.CONNECT_BOX_PICTURES;
  if (output) await mkdir(output, {recursive: true});
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
    const {context, page} = await kit.open(await kit.f.browser.newContext({locale, colorScheme, viewport: {width, height: width === 390 ? 844 : 800}})), c = translations[locale];
    await holdPasskeys(t, context, page);
    const check = async (name: string) => {
      if (output) await page.screenshot({path: `${output}/${name}-${locale}-${width}-${colorScheme}.png`});
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.map(({id}) => id)), [], `${name} ${locale} ${colorScheme} ${width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    await openBox(page, (await kit.start()).authorizationUrl, {box: 'box-cfac', email: 'ana@elolivo.example'});
    await button(page, c.passkeySignIn).waitFor();
    await check('02');
    await page.route('**/email-code/request', route => route.fulfill({status: 429, json: {error: 'email_code_limited'}}));
    await press(page, c.continue);
    await page.locator('.form-message').filter({hasText: c.connectCodesLimited}).waitFor();
    await check('11');
    await page.addInitScript(() => { Object.defineProperty(window, 'PublicKeyCredential', {value: undefined}); });
    await openBox(page, (await kit.start()).authorizationUrl, {});
    await button(page, c.passkeySignIn).waitFor({state: 'detached'});
    await check('02-no-name-no-passkeys');
    await context.close();
  }
});
