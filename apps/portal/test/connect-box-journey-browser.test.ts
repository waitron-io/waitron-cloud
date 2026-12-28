import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Page} from 'playwright';
import {translations, type Locale} from '../src/locale.ts';
import {ana, asks, atBox, button, emailField, everyLook, openBox} from './connect-box-fixture.ts';
import {atKnownAccount, atNewPassword, chosen, count, forgot, heading, holdPasskeys, kept, knownAccount, passwordFocused, press, redLines, sendPassword} from './connect-password-fixture.ts';
import {dropReturn, otherAccount, tooMany} from './connect-dropout-fixture.ts';
import {completeBrowserEmail, contextSignIn, prepareBrowserActionWindow, shownTexts} from './fixtures.ts';
import {changeRecord, outsideRecord, readRecord} from './setup-record-fixture.ts';
import {emailedCode, password, returned, sendLogin, setup, toPassword} from './setup-request-fixture.ts';

const buttonNames = async (page: Page) => (await page.locator('main wt-form-actions > wt-button').allTextContents()).map(text => text.trim());
/** Nobody is told how long the box's request lasts. */
async function namesNoTime(page: Page) {
  const text = (await shownTexts(page)).join('\n');
  assert.ok(text.includes('box-cfac'));
  assert.doesNotMatch(text.replaceAll('box-cfac', '').replaceAll('ana@elolivo.example', ''), /\d|minut|hour|hora/i);
}
async function atPassword(t: Parameters<typeof setup>[0], locale: Locale = 'en') {
  const kit = await atBox(t, {locale});
  await toPassword(kit.page, kit.c);
  kit.calls.length = 0;
  return kit;
}

test("the box's link opens the first page without a call from the sign-in page, and Back does not return to it", async t => {
  const {f, open, start} = await setup(t), {page} = await open(), from: string[] = [], c = translations.en;
  page.on('request', request => { if (request.url().includes('/api/')) from.push(new URL(request.frame().url()).pathname); });
  await page.goto(f.origin + '/app.css');
  await page.goto((await start()).authorizationUrl + '#' + new URLSearchParams({box: 'box-cfac', email: ana}));
  await button(page, c.connectUsePassword).waitFor();
  assert.deepEqual([page.url(), await emailField(page).inputValue(), await page.locator('.connect-box-name strong').textContent()], [f.origin + '/connect-box', ana, 'box-cfac']);
  await page.waitForTimeout(300);
  assert.ok(from.length > 0 && from.every(path => path === '/connect-box'), from.join());
  await page.goBack();
  assert.equal(page.url(), f.origin + '/app.css');
});

test('a new owner goes from the link to the box with one email and one password typed', async t => {
  const {page, f, calls, redeem, c} = await atBox(t), before = await count(f, 'email_outbox'), typed: string[] = [];
  page.on('request', request => { if (request.postData()?.includes(chosen)) typed.push(new URL(request.url()).pathname); });
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  await page.locator('input[name=emailedCode]').fill(await emailedCode(f));
  await press(page, c.continue);
  await heading(page, c.connectCreateTitle);
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await press(page, c.passkeyAdd);
  const answer = await redeem((await returned(page)).get('code')!);
  assert.deepEqual([await count(f, 'email_outbox') - before, typed, calls.filter(path => path.startsWith('/login'))], [1, ['/api/account/email-code/password'], []]);
  assert.deepEqual([answer.state, 'accountEmail' in answer && answer.accountEmail], ['account_bound', ana]);
});

test("a box's link for one account, opened with another account's passkey, tells the box the account that signed in", async t => {
  const {f, page, url, redeem, email, c} = await knownAccount(t, {passkey: true}), invited = await otherAccount(f);
  await openBox(page, url, {box: 'box-cfac', email: invited.email});
  assert.equal(await emailField(page).inputValue(), invited.email);
  await press(page, c.passkeySignIn);
  const answer = await redeem((await returned(page)).get('code')!);
  assert.deepEqual([answer.state, 'accountEmail' in answer && answer.accountEmail], ['account_bound', email]);
});

test("the password page names the box, fills in the owner's address, and offers no passkey and no sign-up", async t => {
  const {page, calls, f, c} = await atPassword(t, 'es');
  await passwordFocused(page);
  assert.deepEqual([page.url(), await page.title(), await page.locator('h1').textContent()], [f.origin + '/login', 'Conectar Waitron · Waitron Cloud', 'Conectar Waitron']);
  assert.equal((await page.locator('.connect-box-name').textContent())!.trim(), 'Vas a conectar el servidor box-cfac.');
  assert.deepEqual([await emailField(page).inputValue(), await emailField(page).isEditable(), await emailField(page).getAttribute('autocomplete')], [ana, true, 'username']);
  assert.deepEqual(await buttonNames(page), ['Volver', 'Continuar']);
  assert.deepEqual(await page.locator('main a').allTextContents(), ['¿Has olvidado tu contraseña?']);
  assert.equal(await button(page, c.pairSetupBack).count(), 1);
  assert.equal((await outsideRecord(page)).includes(ana), false);
  // A browser that prefers passkeys is not asked for one here.
  await page.evaluate(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  await page.reload();
  await passwordFocused(page);
  await page.waitForTimeout(500);
  assert.deepEqual(calls, []);
  assert.deepEqual(await buttonNames(page), ['Volver', 'Continuar']);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

test('the address edited on the password page is the one that is sent, and Back keeps it', async t => {
  const {page, f, calls, email, c} = await atPassword(t);
  const sent: {email: string}[] = [];
  page.on('request', request => { if (request.url().endsWith('/api/account/login')) sent.push(request.postDataJSON()); });
  await emailField(page).fill('eva@example.test');
  await press(page, c.connectAppBack);
  await page.waitForURL(f.origin + '/connect-box');
  await heading(page, c.pairSetupSignIn);
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  await toPassword(page, c);
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  await emailField(page).fill(email);
  await sendPassword(page, c, password);
  await completeBrowserEmail(f, page, email);
  await heading(page, c.connectTitle);
  assert.deepEqual([sent.map(({email}) => email), calls.filter(path => path.startsWith('/passkeys/authentication'))], [[email], []]);
});

test('a wrong password and an unknown address get the same page, word for word, with the address kept', async t => {
  const {page, email, c} = await atPassword(t, 'es'), pages: string[] = [];
  for (const address of [email, 'nobody@example.test']) {
    await emailField(page).fill(address);
    await sendPassword(page, c, 'A wrong synthetic password');
    await page.locator('.form-message').filter({hasText: 'El correo o la contraseña no son correctos.'}).waitFor();
    assert.deepEqual(await redLines(page), [c.credentials]);
    assert.deepEqual([await emailField(page).inputValue(), await page.locator('input[name=password]').inputValue()], [address, '']);
    pages.push(await page.locator('main').innerText());
    assert.equal(await emailField(page).getAttribute('aria-invalid') === 'true', false);
  }
  assert.equal(pages[0], pages[1]);
});

test('an empty address or password is marked under its field, and nothing is sent', async t => {
  const {page, calls, c} = await atPassword(t);
  await emailField(page).fill('ana@');
  await press(page, c.continue);
  await page.getByText(c.emailError, {exact: true}).waitFor();
  await page.getByText(c.requiredPassword, {exact: true}).waitFor();
  assert.deepEqual([calls, await redLines(page)], [[], []]);
});

test('too many tries, no connection and a request that was taken are said on the red line', async t => {
  const {page, calls, c} = await atPassword(t), row = page.locator('wt-form-actions').filter({has: button(page, c.continue)});
  for (const reply of [undefined, {status: 400, json: {error: 'something_new'}}]) {
    await page.route('**/api/account/login', route => reply ? route.fulfill(reply) : route.abort(), {times: 1});
    const answered = reply ? page.waitForResponse('**/api/account/login') : page.waitForEvent('requestfailed', request => request.url().endsWith('/api/account/login'));
    await sendPassword(page, c, password);
    await answered;
    await row.locator('.form-message').filter({hasText: /\S/}).waitFor();
    assert.deepEqual(await redLines(page), [c.requestFailed]);
  }
  await page.route('**/api/account/login', route => route.fulfill(tooMany(30)), {times: 1});
  await sendPassword(page, c, password);
  await row.locator('.form-message').filter({hasText: c.limited}).waitFor();
  assert.deepEqual([await redLines(page), await button(page, c.continue).isDisabled(), await button(page, c.connectAppBack).isEnabled()], [[c.limited], true, true]);
  await page.getByText(/^You can try again in \d+ seconds\.$/).waitFor();
  await page.route('**/pairing/cancel', route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
  await press(page, c.pairSetupBack);
  await page.locator('.form-message').filter({hasText: c.connectTaken}).waitFor();
  assert.equal(calls.at(-1), '/pairing/cancel');
  // Learnt after the hour, the page becomes the ordinary sign-in.
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 61 * 60_000; document.dispatchEvent(new Event('visibilitychange')); });
  await heading(page, c.login);
  assert.deepEqual([await redLines(page), await readRecord(page)], [[c.connectTakenBefore], null]);
});

test('a reload and a forgotten password lead back to the same page with the address', async t => {
  const {page, f, c} = await atPassword(t);
  await emailField(page).fill('eva@example.test');
  await page.reload();
  await passwordFocused(page);
  assert.deepEqual([await emailField(page).inputValue(), await buttonNames(page)], ['eva@example.test', [c.connectAppBack, c.continue]]);
  await forgot(page, c);
  await heading(page, c.forgot);
  assert.equal(await emailField(page).inputValue(), 'eva@example.test');
  await page.goBack();
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([page.url(), await emailField(page).inputValue(), await page.locator('.connect-box-name strong').textContent()], [f.origin + '/login', 'eva@example.test', 'box-cfac']);
});

test('a session that ends before the first passkey asks for the password on this page, with the address of the emailed code', async t => {
  const {page, f, email, c} = await atNewPassword(t, 'es');
  await changeRecord(page, {box: 'box-cfac', email: 'other@example.test'});
  await page.reload();
  await heading(page, c.connectCreateTitle);
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await f.db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
  await press(page, c.passkeyAdd);
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([await emailField(page).inputValue(), await buttonNames(page), (await page.locator('.connect-box-name').textContent())!.trim()],
    [email, ['Volver', 'Continuar'], 'Vas a conectar el servidor box-cfac.']);
  await sendPassword(page, c, chosen);
  await completeBrowserEmail(f, page, email, 'es');
  await heading(page, c.connectTitle);
});

test('a session that runs out on the page of the app asks for the password on this page, with the address', async t => {
  const {page, f, c} = await atNewPassword(t, 'es');
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await press(page, c.connectUseApp);
  await heading(page, c.connectAppTitle);
  await f.db.pool.query("UPDATE cloud_sessions SET last_seen_at=last_seen_at-interval '31 minutes'");
  await page.locator('input[name=factorConfirmation]').fill('123456');
  await press(page, c.continue);
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([new URL(page.url()).pathname, await emailField(page).inputValue(), await buttonNames(page)], ['/login', ana, ['Volver', 'Continuar']]);
  await page.getByText('Tu sesión ha caducado.', {exact: true}).waitFor();
});

test('a session that ran out is said above the address', async t => {
  const {page, f, c} = await atNewPassword(t, 'es');
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await f.db.pool.query("UPDATE cloud_sessions SET last_seen_at=last_seen_at-interval '31 minutes'");
  await press(page, c.passkeyAdd);
  const notice = page.getByText('Tu sesión ha caducado.', {exact: true});
  await notice.waitFor();
  assert.ok((await notice.boundingBox())!.y < (await emailField(page).boundingBox())!.y);
  assert.equal(await emailField(page).inputValue(), ana);
});

test('starting again after a code step shows the same page', async t => {
  const {page, email, c} = await atPassword(t);
  await emailField(page).fill(email);
  await sendPassword(page, c, password);
  await heading(page, c.emailCheckTitle);
  await press(page, c.factorRestart);
  await page.locator('input[name=password]').waitFor();
  assert.deepEqual([await emailField(page).inputValue(), await buttonNames(page)], [email, [c.connectAppBack, c.continue]]);
});

test('another address after the emailed code opens the first page, and Back from the password page never opens the page of a code', async t => {
  const {page, f, email, token, c} = await atKnownAccount(t);
  await press(page, c.changeEmail);
  await page.waitForURL(f.origin + '/connect-box');
  await button(page, c.connectUsePassword).waitFor();
  assert.deepEqual([await emailField(page).inputValue(), (await kept(page)).includes(token)], [email, false]);
  await emailField(page).fill(ana);
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  await page.goto(f.origin + '/login');
  await page.locator('input[name=password]').waitFor();
  const sent = asks(page), held = (await readRecord(page))!.token;
  await press(page, c.connectAppBack);
  await button(page, c.connectUsePassword).waitFor();
  assert.equal(await emailField(page).inputValue(), ana);
  await press(page, c.continue);
  await heading(page, c.checkEmail);
  assert.match(held!, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(sent.map(({token}) => token), [held]);
});

test('a sign-in whose return to the box failed goes there by itself from the password page', async t => {
  const {page, url, f, c} = await knownAccount(t, {passkey: true});
  await openBox(page, url);
  await dropReturn(page);
  await press(page, c.passkeySignIn);
  await button(page, c.retry).and(page.locator(':enabled')).waitFor();
  await page.goto(f.origin + '/login');
  assert.ok((await returned(page)).get('code'));
});

test('a limit on the return that this page starts by itself stops nothing here', async t => {
  const {page, context, f, email, c} = await atPassword(t);
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  await page.route('**/pairing/authorize', route => route.fulfill(tooMany(30)), {times: 1});
  await Promise.all([page.waitForResponse('**/pairing/authorize'), page.reload()]);
  await button(page, c.continue).and(page.locator(':enabled')).waitFor();
  assert.deepEqual([await redLines(page), await page.getByText(c.cooldown, {exact: false}).count()], [[], 0]);
});

test('a passkey added after another session gave the account one leads to the first page of the box, which signs in with it', async t => {
  const {page, f, c} = await atNewPassword(t);
  // Cloud says what the account has before the passkey comes. With the passkey already there, the page asks to sign in again before the first press.
  const reads = Promise.all(['action-proof', 'passkeys'].map(read => page.waitForResponse('**/api/account/' + read)));
  await sendPassword(page, c);
  await heading(page, c.connectTitle);
  await reads;
  await f.db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) SELECT account_id,$1 FROM cloud_credentials WHERE email=$2', [Buffer.alloc(32, 7), ana]);
  await f.db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up)
    SELECT gen_random_uuid(),account_id,'b3RoZXI','\\x010203',0,'multiDevice',true FROM cloud_credentials WHERE email=$1`, [ana]);
  await press(page, c.passkeyAdd);
  await page.getByText(c.pairSetupSignInAgain, {exact: true}).waitFor();
  await prepareBrowserActionWindow(f, page);
  await press(page, c.passkeyAdd);
  await page.waitForURL(f.origin + '/connect-box');
  await press(page, c.passkeySignIn);
  assert.ok((await returned(page)).get('code'));
});

test('without a waiting box the ordinary sign-in is as before', async t => {
  const {f, open} = await setup(t), c = translations.en, {context, page} = await open();
  await holdPasskeys(t, context, page);
  await page.goto(f.origin + '/login');
  await heading(page, c.login);
  assert.deepEqual([await emailField(page).inputValue(), await buttonNames(page), await page.locator('main a').allTextContents()], ['', [c.login, c.passkeySignIn], [c.forgot, c.signup]]);
  for (const [reply, sentence] of [[undefined, c.unavailable], [{status: 400, json: {error: 'something_new'}}, c.invalid]] as const) {
    await page.route('**/api/account/login', route => reply ? route.fulfill(reply) : route.abort(), {times: 1});
    await sendLogin(page, c, ana);
    await page.getByText(sentence, {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [sentence]);
  }
});

test('the password page passes accessibility checks in both languages and themes, at both widths', async t => {
  const kit = await setup(t);
  await everyLook(t, kit, async (page, c, check) => {
    await openBox(page, (await kit.start()).authorizationUrl, {box: 'box-cfac', email: 'ana@elolivo.example'});
    await button(page, c.passkeySignIn).waitFor();
    await namesNoTime(page);
    await toPassword(page, c);
    await passwordFocused(page);
    await namesNoTime(page);
    await check('password');
    await page.route('**/api/account/login', route => route.fulfill({status: 401, json: {error: 'credentials_invalid'}}), {times: 1});
    await sendPassword(page, c, 'A wrong synthetic password');
    await page.getByText(c.credentials, {exact: true}).waitFor();
    await check('password-refused');
    await sendLogin(page, c, kit.email);
    await completeBrowserEmail(kit.f, page, kit.email, c === translations.es ? 'es' : 'en');
    await heading(page, c.connectTitle);
    await button(page, c.passkeyAdd).and(page.locator(':enabled')).waitFor();
    await kit.f.db.pool.query("UPDATE cloud_sessions SET last_seen_at=last_seen_at-interval '31 minutes'");
    await press(page, c.passkeyAdd);
    await page.getByText(c.sessionExpired, {exact: true}).waitFor();
    await check('password-ended');
  });
});
