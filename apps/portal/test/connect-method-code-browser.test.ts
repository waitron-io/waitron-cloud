import {openAccountSettings} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {forgetMail, mailFor} from './fixtures.ts';
import {returned, sendLogin, setup} from './setup-request-fixture.ts';
import {atFirstMethod, c, count, device, emails, field, fillAppCode, fillWrongAppCode, focused, heading, minute, press, redLines} from './connect-method-fixture.ts';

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
  await sendLogin(page, c, email);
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
  const password = () => sendLogin(page, c, email);
  await page.goto(f.origin + '/login');
  await password();
  await page.locator('input[name=rememberBrowser]').check();
  await enter('factorProof');
  await page.locator('#submit').click();
  await openAccountSettings(page, c);
  await context.clearCookies({name: 'cloud_session'});
  await forgetMail(email);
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
  const {f, page, email, enter} = await rememberedAtFirstMethod(t);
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
  await page.route('**/api/account/action-proof/email', route => route.abort(), {times: 1});
  await press(page, c.actionProofEmail);
  await page.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.actionProofEmail, exact: true}).isVisible(), true);
  await forgetMail(email);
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
