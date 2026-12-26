import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import axe from 'axe-core';
import type {Page} from 'playwright';
import {translations} from '../src/locale.ts';
import {ana, asks, atBox, button, emailField, openBox} from './connect-box-fixture.ts';
import {count, heading, holdPasskeys, press, redLines} from './connect-password-fixture.ts';
import {contextSignIn} from './fixtures.ts';
import {changeRecord, outsideRecord, readRecord, writeRecord} from './setup-record-fixture.ts';
import {password, returned, setup, type SetupFixture} from './setup-request-fixture.ts';
import {interceptTurnstile} from './turnstile-fixture.ts';

const minute = 60_000;
const codeField = (page: Page) => page.locator('input[name=emailedCode]');
const codeFocused = (page: Page) => page.waitForFunction(() => document.querySelector('wt-input[name=emailedCode]')?.shadowRoot?.activeElement?.matches('input'));
const mailed = async (f: SetupFixture) => {
  const {rows} = await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='email_code' ORDER BY created_at DESC LIMIT 1");
  return (f.db.outbox.open(rows[0]) as {code: string}).code;
};
const mails = (f: SetupFixture) => count(f, 'email_outbox', "kind='email_code'");
const another = (code: string) => code === '418205' ? '418206' : '418205';
/** The end of Cloud's own minute. */
const minutePassed = (f: SetupFixture) => f.db.pool.query("UPDATE cloud_email_codes SET sent_at=sent_at-interval '61 seconds'");
const fieldSays = async (page: Page, sentence: string) => {
  await page.locator('wt-input[name=emailedCode]').getByText(sentence, {exact: true}).waitFor();
  await codeFocused(page);
  assert.deepEqual(await redLines(page), []);
};
/** `03`, as after Continue on `02`. */
async function atCode(...options: Parameters<typeof atBox>) {
  const kit = await atBox(...options), checks: Record<string, unknown>[] = [];
  kit.page.on('request', request => { if (request.url().endsWith('/email-code/check')) checks.push(request.postDataJSON()); });
  if (options[1]?.browserCheck) await kit.page.getByRole('button', {name: /stand-in|simulación/}).click();
  const sent = asks(kit.page);
  await press(kit.page, kit.c.continue);
  await heading(kit.page, kit.c.checkEmail);
  return {...kit, checks, sent};
}

test('the right code opens the page for a new password on a full load, and Back asks for the same code again', async t => {
  const {page, f, checks, requestId, sent} = await atCode(t, {locale: 'es'});
  await page.getByText('Hemos enviado un código a ana@example.test.', {exact: true}).waitFor();
  await codeFocused(page);
  assert.deepEqual([await codeField(page).getAttribute('inputmode'), await codeField(page).getAttribute('autocomplete')], ['numeric', 'one-time-code']);
  assert.equal(await page.getByLabel('Código del correo').count(), 1);
  await page.evaluate(() => { (window as unknown as {same: boolean}).same = true; });
  const code = await mailed(f);
  await codeField(page).fill(` ${code.slice(0, 3)} ${code.slice(3)} `);
  // Two presses at once.
  await button(page, 'Continuar').evaluate((element: HTMLElement) => { element.click(); element.click(); });
  await heading(page, translations.es.connectCreateTitle);
  assert.deepEqual([page.url(), await page.evaluate(() => 'same' in window)], [f.origin + '/login', false]);
  const record = (await readRecord(page))!, typed = checks.filter(check => check.code);
  assert.deepEqual([record.step, record.email], ['proved', ana]);
  assert.deepEqual([typed.length, typed[0]!.code, typed[0]!.token, (typed[0]!.setupPairing as {requestId: string}).requestId], [1, code, record.token, requestId]);
  assert.equal((await outsideRecord(page)).includes(record.token!), false);

  await page.goBack();
  await heading(page, 'Revisa tu correo');
  assert.equal(await codeField(page).inputValue(), '');
  await codeField(page).fill(code);
  await codeField(page).press('Enter');
  await heading(page, translations.es.connectCreateTitle);
  assert.deepEqual([sent.length, await mails(f)], [1, 1]);
});

test('the right code of an address with an account opens the page that says so', async t => {
  const {page, f, c, email} = await atCode(t);
  await press(page, c.changeEmail);
  await emailField(page).fill(email);
  await press(page, c.continue);
  await page.getByText(`We sent a code to ${email}.`, {exact: true}).waitFor();
  await codeField(page).fill(await mailed(f));
  await press(page, c.continue);
  await heading(page, c.connectKnownTitle);
  await page.locator('.connect-email').filter({hasText: email}).waitFor();
});

test('a code that is empty, malformed, wrong or ended is marked under its field', async t => {
  const {page, f, checks} = await atCode(t, {locale: 'es'}), refused = 'Este código no es correcto o ya no es válido.';
  await press(page, 'Continuar');
  await fieldSays(page, 'Introduce tu código.');
  await codeField(page).fill('12345');
  assert.equal(await page.getByText('Introduce tu código.', {exact: true}).count(), 0);
  await press(page, 'Continuar');
  await fieldSays(page, refused);
  await codeField(page).fill('12345a');
  await press(page, 'Continuar');
  await fieldSays(page, refused);
  assert.equal(checks.length, 0);
  const code = await mailed(f);
  await codeField(page).fill(another(code));
  assert.equal(await page.getByText(refused, {exact: true}).count(), 0);
  await press(page, 'Continuar');
  await fieldSays(page, refused);
  assert.deepEqual([checks.length, await codeField(page).inputValue()], [1, another(code)]);
  await f.db.pool.query('UPDATE cloud_email_codes SET attempts=10');
  await codeField(page).fill(code);
  await press(page, 'Continuar');
  await fieldSays(page, refused);
  assert.deepEqual([checks.length, (await readRecord(page))!.step], [2, 'code']);
});

test('another code waits for the seconds left, also after a reload, and is sent in the language of the box', async t => {
  const kit = await setup(t), {f} = kit, {page} = await kit.open(), c = translations.es, sent = asks(page);
  const resend = page.getByRole('button', {name: /^Enviar otro código/}), seconds = async () => Number(/(\d+) s$/.exec((await resend.textContent())!.trim())?.[1]);
  await openBox(page, (await kit.start()).authorizationUrl, {box: 'box-cfac', email: ana, lang: 'es'});
  await page.clock.install();
  await page.reload();
  await press(page, c.continue);
  await heading(page, 'Revisa tu correo');
  assert.ok(await seconds() > 50 && await seconds() <= 60);
  assert.equal(await resend.isDisabled(), true);
  await page.clock.fastForward(20_000);
  await page.waitForFunction(() => /en (3\d|40) s$/.test(document.querySelector('.connect-ways button')!.textContent!.trim()));
  await page.reload();
  await heading(page, 'Revisa tu correo');
  assert.ok(await seconds() > 20 && await seconds() <= 40, 'the seconds left');
  await page.clock.fastForward(41_000);
  await button(page, 'Enviar otro código').and(page.locator(':enabled')).waitFor();
  assert.equal(sent.length, 1);

  const {token} = (await readRecord(page))!, code = await mailed(f);
  await minutePassed(f);
  await codeField(page).fill('418');
  await resend.evaluate((element: HTMLElement) => { element.click(); element.click(); });
  await page.getByRole('status').filter({hasText: 'Revisa también la carpeta de spam.'}).waitFor();
  assert.deepEqual([sent.length, sent[1]!.token, sent[1]!.email, sent[1]!.locale, await mails(f)], [2, token, ana, 'es', 2]);
  assert.ok(await seconds() > 50);
  assert.equal(await resend.isDisabled(), true);
  assert.deepEqual([await codeField(page).inputValue(), await mailed(f)], ['418', code], 'the same code, so what was typed stays');
  await codeField(page).fill(code);
  await press(page, c.continue);
  await heading(page, c.connectCreateTitle);
});

test('a new code replaces an ended one and empties the field', async t => {
  const {page, f, c} = await atCode(t);
  await f.db.pool.query('UPDATE cloud_email_codes SET attempts=10');
  await codeField(page).fill(await mailed(f));
  await press(page, c.continue);
  await fieldSays(page, c.connectCodeWrong);
  await changeRecord(page, {resendAt: Date.now()});
  await page.reload();
  await codeField(page).fill('418');
  const before = (await readRecord(page))!.token;
  await press(page, 'Send another code');
  await page.getByText('Check your spam folder too.', {exact: true}).waitFor();
  await codeFocused(page);
  assert.equal(await codeField(page).inputValue(), '');
  assert.notEqual((await readRecord(page))!.token, before);
  await codeField(page).fill(await mailed(f));
  await press(page, c.continue);
  await heading(page, c.connectCreateTitle);
});

test('the browser check starts only once another code is asked for, and the code then goes by itself', async t => {
  const {page, f, c, sent} = await atCode(t, {browserCheck: true}), verify = button(page, 'Verify (stand-in)'), resend = page.getByRole('button', {name: /^Send another code/});
  await page.clock.install();
  await page.reload();
  await heading(page, c.checkEmail);
  await page.clock.fastForward(minute);
  await resend.and(page.locator(':enabled')).waitFor();
  assert.deepEqual([await page.locator('turnstile-widget').count(), await page.evaluate(() => 'turnstile' in window), sent.length], [0, false, 1]);
  await minutePassed(f);
  await resend.click();
  await verify.waitFor();
  const [top, check, checking, change] = await Promise.all([resend, verify, page.getByText(c.browserChecking), button(page, c.changeEmail)].map(part => part.boundingBox()));
  assert.ok(top!.y < check!.y && check!.y < change!.y);
  assert.ok(checking!.y - check!.y - check!.height >= 8, 'the line under the check does not touch it');
  assert.deepEqual([sent.length, await resend.isDisabled(), await button(page, c.continue).isEnabled()], [1, true, true]);

  const failed = async () => {
    await page.locator('.form-message').filter({hasText: c.browserCheckFailed}).waitFor();
    assert.deepEqual([await redLines(page), await button(page, c.retry).count(), await page.getByText(c.browserCheckNotice).count(), await page.locator('turnstile-widget').count(), await resend.isEnabled()],
      [[c.browserCheckFailed], 0, 0, 0, true]);
    await resend.click();
    await verify.waitFor();
    assert.deepEqual([await redLines(page), await resend.isDisabled()], [[], true]);
  };
  await verify.dispatchEvent('error-fixture');
  await failed();
  await page.route('**/email-code/request', route => route.fulfill({status: 400, json: {error: 'browser_check_failed'}}), {times: 1});
  await verify.click();
  await failed();
  // A number of its own: Cloud takes each proof once, and the stand-in counts afresh on every page.
  await verify.click();
  await page.getByText(c.connectCheckSpam, {exact: true}).waitFor();
  assert.match(String(sent[2]!.turnstileToken), /^email_code-proof-\d+$/);
  assert.deepEqual([sent.length, await page.locator('turnstile-widget').count(), await redLines(page), await mails(f)], [3, 0, [], 2]);
});

test("a page of the code that came without Cloudflare's key says that the check failed, and the next press loads the page again", async t => {
  const {page, c, sent} = await atCode(t, {browserCheck: true});
  await changeRecord(page, {resendAt: Date.now()});
  await page.route('**/connect-box', async route => {
    const reply = await route.fetch();
    await route.fulfill({response: reply, body: (await reply.text()).replace(/<meta name="turnstile-site-key"[^>]*>/, '')});
  }, {times: 1});
  await page.reload();
  await press(page, c.connectResend);
  await page.locator('.form-message').filter({hasText: c.browserCheckFailed}).waitFor();
  assert.deepEqual([await button(page, c.retry).count(), await page.getByText(c.browserCheckNotice).count()], [0, 0]);
  await Promise.all([page.waitForEvent('load'), press(page, c.connectResend)]);
  await heading(page, c.checkEmail);
  assert.deepEqual(await redLines(page), []);
  await press(page, c.connectResend);
  await button(page, 'Verify (stand-in)').waitFor();
  assert.equal(sent.length, 1);
});

test('while checking a code is limited, another one can still be asked for, with its browser check', async t => {
  const {page, c, sent} = await atCode(t, {browserCheck: true});
  await page.clock.install();
  await page.reload();
  await heading(page, c.checkEmail);
  await page.clock.fastForward(minute);
  await page.route('**/email-code/check', route => route.fulfill({status: 429, json: {error: 'rate_limited'}, headers: {'retry-after': '30'}}), {times: 1});
  await codeField(page).fill('418205');
  await press(page, c.continue);
  await page.getByText(/^You can try again in \d+ seconds\.$/).waitFor();
  await press(page, c.connectResend);
  // The stand-in counts afresh on every page, and Cloud takes each proof once.
  await page.route('**/email-code/request', route => route.fulfill({status: 202, json: {token: 'a'.repeat(43), expiresAt: new Date(Date.now() + minute).toISOString(), resendInSeconds: 60}}), {times: 1});
  await button(page, 'Verify (stand-in)').click();
  await page.getByText(c.connectCheckSpam, {exact: true}).waitFor();
  assert.deepEqual([sent.length, await button(page, c.continue).isDisabled()], [2, true]);
});

test('a refusal of another code stands on the red line, and the code already sent still works', async t => {
  const {page, f, c} = await atCode(t, {locale: 'es'}), resend = page.getByRole('button', {name: /^Enviar otro código/}), code = await mailed(f);
  await page.clock.install();
  await page.reload();
  await heading(page, c.checkEmail);
  await page.clock.fastForward(minute);
  await codeField(page).fill(code);
  for (const [status, body, sentence, wait] of [
    [429, {error: 'email_code_limited'}, 'Hoy no se pueden enviar más códigos a esta dirección.'],
    [429, {error: 'signup_rate_limited'}, 'Demasiadas solicitudes desde esta conexión a internet.'],
    [403, {}, 'Ahora no se pueden enviar códigos.'], [502, {}, c.requestFailed],
    [400, {error: 'pairing_unavailable'}, 'Esta solicitud ya no está disponible.'],
    [429, {}, 'Demasiadas solicitudes.', 2],
    [429, {error: 'rate_limited'}, 'Demasiadas solicitudes.', 30],
  ] as const) {
    await page.route('**/email-code/request', route => route.fulfill({status, json: body, headers: wait ? {'retry-after': String(wait)} : {}}), {times: 1});
    await resend.click();
    await page.locator('.form-message').filter({hasText: sentence}).waitFor();
    assert.deepEqual([await redLines(page), await codeField(page).inputValue(), await button(page, 'Continuar').isEnabled()], [[sentence], code, true]);
    assert.equal(await page.getByText('Revisa también la carpeta de spam.').count(), 0);
  }
  assert.match((await resend.textContent())!.trim(), /^Enviar otro código en (2\d|30) s$/);
  assert.equal(await resend.isDisabled(), true, 'only the refused button waits');
  await press(page, 'Continuar');
  await heading(page, c.connectCreateTitle);
});

test('a code that cannot be checked stays in its field with the reason on the red line', async t => {
  const {page, f, c} = await atCode(t), code = await mailed(f);
  await codeField(page).fill(code);
  for (const [status, body, sentence] of [[400, {error: 'pairing_unavailable'}, c.connectTaken], [403, {}, c.requestFailed], [502, {}, c.requestFailed], [0, {}, c.requestFailed],
    [429, {}, c.limited], [429, {error: 'rate_limited'}, c.limited]] as const) {
    await page.route('**/email-code/check', route => status ? route.fulfill({status, json: body, headers: status === 429 ? {'retry-after': '2'} : {}}) : route.abort(), {times: 1});
    await Promise.all([page.waitForRequest('**/email-code/check'), press(page, c.continue)]);
    await button(page, c.pairSetupBack).and(page.locator(':enabled')).waitFor();
    await page.locator('.form-message').filter({hasText: sentence}).waitFor();
    assert.deepEqual([await redLines(page), await codeField(page).inputValue(), new URL(page.url()).pathname], [[sentence], code, '/connect-box']);
  }
  assert.equal(await button(page, c.continue).isDisabled(), true);
  await page.getByText(/^You can try again in \d seconds?\.$/).waitFor();
  await button(page, c.continue).and(page.locator(':enabled')).click();
  await heading(page, c.connectCreateTitle);
});

test('a sign-in still open in the browser leaves the page and the typed code alone', async t => {
  const {page, context, f, email, calls, c} = await atCode(t);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  let answerSession!: () => void;
  const session = new Promise<void>(resolve => { answerSession = resolve; });
  await page.route('**/api/account/session', async route => { await session; await route.continue(); }, {times: 1});
  await page.reload();
  await codeField(page).fill('418');
  calls.length = 0;
  await Promise.all([page.waitForResponse('**/api/account/session'), answerSession()]);
  await page.waitForTimeout(500);
  assert.deepEqual([await codeField(page).inputValue(), await page.locator('h1').textContent(), calls.includes('/pairing/authorize')], ['418', c.checkEmail, false]);
});

/** Moves this device's clock past the hour, and Cloud says that the request is still live. */
async function correctClock(page: Page) {
  const corrected = page.waitForResponse('**/pairing/cancel');
  await page.clock.fastForward(61 * minute);
  assert.ok((await (await corrected).json()).remainingMs > 0);
  await page.waitForTimeout(500);
}

test('a corrected clock leaves the page and the typed code alone, also with a sign-in still open in the browser', async t => {
  const {page, context, f, email, calls, c} = await atCode(t);
  await page.clock.install();
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  await Promise.all([page.waitForResponse('**/api/account/session'), page.reload()]);
  await codeField(page).fill('418');
  calls.length = 0;
  await correctClock(page);
  assert.deepEqual([await codeField(page).inputValue(), await page.locator('h1').textContent(), calls.includes('/pairing/authorize')], ['418', c.checkEmail, false]);
  // That sign-in may hold the request, so it goes first once somebody signs in.
  await press(page, c.changeEmail);
  await Promise.all([page.waitForRequest('**/passkeys/authentication/options'), press(page, c.passkeySignIn)]);
  assert.deepEqual(calls.filter(path => /authorize|options/.test(path)), ['/pairing/authorize', '/passkeys/authentication/options']);
});

test('a corrected clock leaves the emailed code of the ordinary sign-in alone too', async t => {
  const {page, context, f, email, calls, c} = await atBox(t);
  await page.clock.install();
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  let answerSession!: () => void;
  const session = new Promise<void>(resolve => { answerSession = resolve; });
  await page.route('**/api/account/session', async route => { await session; await route.continue(); }, {times: 1});
  await page.goto(f.origin + '/login');
  await emailField(page).fill(email);
  await page.locator('input[name=password]').fill(password);
  await press(page, c.login);
  await heading(page, c.emailCheckTitle);
  await Promise.all([page.waitForResponse('**/api/account/session'), answerSession()]);
  await page.locator('input[name=factorProof]').fill('418');
  calls.length = 0;
  await correctClock(page);
  assert.deepEqual([await page.locator('input[name=factorProof]').inputValue(), await page.locator('h1').textContent(), calls.includes('/pairing/authorize')], ['418', c.emailCheckTitle, false]);
});

test("the box's link pressed again keeps the code's page and its end, and another box's link starts afresh", async t => {
  const {page, f, c, authorizationUrl, requestId, expire, start} = await atCode(t), first = (await readRecord(page))!;
  await page.clock.install();
  await page.reload();
  await page.clock.fastForward(50 * minute);
  const again = (link: string, box: string) => page.goto(link + '#' + new URLSearchParams({box, email: 'eva@example.test'}));
  await again(authorizationUrl, 'box-0000');
  await heading(page, c.pairSetupSignIn);
  const {resendAt: _, ...kept} = (await readRecord(page))!, {resendAt: __, ...before} = first;
  assert.deepEqual(kept, before);
  await page.goto(f.origin + '/connect-box');
  await page.getByText(`We sent a code to ${ana}.`, {exact: true}).waitFor();

  await again((await start()).authorizationUrl, 'box-1111');
  await page.goto(f.origin + '/connect-box');
  await page.locator('.connect-box-name').filter({hasText: 'box-1111'}).waitFor();
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  assert.equal(JSON.stringify(await readRecord(page)).includes(first.token!) || (await outsideRecord(page)).includes(first.token!), false);

  await again(authorizationUrl, 'box-cfac');
  await page.goto(f.origin + '/connect-box');
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  await expire(requestId);
  await codeField(page).fill('418205');
  await press(page, c.continue);
  assert.equal((await returned(page)).get('error'), 'expired', 'a press after the hour');
});

test('a request taken meanwhile leaves the ordinary sign-in, which says so once', async t => {
  const {page, f, start, c} = await atBox(t);
  await page.clock.install();
  await page.route('**/pairing/cancel', route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
  for (const asked of [false, true]) {
    await openBox(page, (await start()).authorizationUrl);
    if (asked) { await press(page, c.continue); await heading(page, c.checkEmail); }
    await page.clock.fastForward(61 * minute);
    await page.waitForURL(f.origin + '/login');
    await heading(page, c.login);
    assert.deepEqual([await redLines(page), await readRecord(page), await button(page, c.pairSetupBack).count()], [['The request to connect Waitron is no longer available.'], null, 0]);
    await page.reload();
    await heading(page, c.login);
    assert.deepEqual(await redLines(page), []);
  }
});

test('the page of the code passes accessibility checks in both languages and themes, at both widths', async t => {
  const kit = await setup(t, {browserCheck: true}), output = process.env.CONNECT_BOX_PICTURES;
  if (output) await mkdir(output, {recursive: true});
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
    const {context, page} = await kit.open(await kit.f.browser.newContext({locale, colorScheme, viewport: {width, height: width === 390 ? 844 : 800}})), c = translations[locale];
    await holdPasskeys(t, context, page);
    await interceptTurnstile(page);
    const check = async (name: string) => {
      if (output) await page.screenshot({path: `${output}/${name}-${locale}-${width}-${colorScheme}.png`});
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations.map(({id}) => id)), [], `${name} ${locale} ${colorScheme} ${width}`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    let wait = 60;
    await page.route('**/email-code/request', route => route.fulfill({status: 202, json: {token: 'a'.repeat(43), expiresAt: new Date(Date.now() + minute).toISOString(), resendInSeconds: wait}}));
    await page.route('**/email-code/check', route => route.fulfill({status: 400, json: {error: 'email_code_invalid'}}));
    const verify = page.getByRole('button', {name: /stand-in|simulación/});
    await openBox(page, (await kit.start()).authorizationUrl, {box: 'box-cfac', email: 'ana@elolivo.example'});
    await verify.waitFor();
    await check('02-check');
    await verify.click();
    await press(page, c.continue);
    await codeFocused(page);
    await check('03');
    await press(page, c.changeEmail);
    wait = 0;
    await verify.click();
    await press(page, c.continue);
    await codeField(page).fill('418205');
    await press(page, c.continue);
    await fieldSays(page, c.connectCodeWrong);
    await check('10');
    await page.reload();
    await press(page, c.connectResend);
    await verify.waitFor();
    await check('03-check');
    await verify.dispatchEvent('error-fixture');
    await page.locator('.form-message').filter({hasText: c.browserCheckFailed}).waitFor();
    await check('03-check-failed');
    await press(page, c.connectResend);
    await page.route('**/email-code/request', route => route.fulfill({status: 429, json: {error: 'signup_rate_limited'}}), {times: 1});
    await verify.click();
    await page.locator('.form-message').filter({hasText: c.connectConnectionLimited}).waitFor();
    await check('03-connection-limited');
    await press(page, c.connectResend);
    await page.route('**/email-code/request', route => route.fulfill({status: 429, json: {error: 'email_code_limited'}}), {times: 1});
    await verify.click();
    await page.locator('.form-message').filter({hasText: c.connectCodesLimited}).waitFor();
    await check('03-refused');
    wait = 60;
    await press(page, c.connectResend);
    await verify.click();
    await page.getByText(c.connectCheckSpam, {exact: true}).waitFor();
    await check('03-again');
    await writeRecord(page, kit.f.origin, {taken: true} as never);
    await page.goto(kit.f.origin + '/login');
    await page.locator('.form-message').filter({hasText: c.connectTakenBefore}).waitFor();
    await check('login-taken');
    await context.close();
  }
});
