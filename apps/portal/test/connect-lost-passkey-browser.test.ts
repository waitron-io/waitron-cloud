import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Page, Route} from 'playwright';
import {createAccountRecoveryCodes} from '../../../packages/registration/src/account-recovery-codes.ts';
import {translations, type Locale} from '../src/locale.ts';
import {completeBrowserEmail} from './fixtures.ts';
import {returned, setup} from './setup-request-fixture.ts';

const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).click();
const field = (page: Page) => page.locator('wt-input[name=factorProof]');
const redLines = async (page: Page) =>
  (await page.locator('.form-message').allTextContents()).map(text => text.trim()).filter(Boolean);
const recovery = '**/api/account/login/recovery';

/** The sign-in page of a waiting box, for an owner whose passkey is not on this device. */
async function lostPasskey(t: Parameters<typeof setup>[0], {codes = true, locale = 'en' as Locale, clockAhead = 0} = {}) {
  const kit = await setup(t, {locale}), {f} = kit, opened = await kit.open(), {page} = opened, c = translations[locale];
  await f.db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) SELECT account_id,$1 FROM cloud_credentials ON CONFLICT DO NOTHING', [Buffer.alloc(32, 7)]);
  await f.db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up)
    SELECT gen_random_uuid(),account_id,'bG9zdA','\\x010203',0,'multiDevice',true FROM cloud_credentials`);
  const client = await f.db.pool.connect();
  let saved: string[] = [];
  try {
    if (codes) saved = await createAccountRecoveryCodes(client, (await client.query('SELECT account_id FROM cloud_credentials')).rows[0].account_id);
  } finally { client.release(); }
  const request = await kit.start();
  if (clockAhead) await page.clock.install({time: Date.now() + clockAhead});
  await page.goto(request.authorizationUrl);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true}).waitFor();
  const unused = async () => (await f.db.pool.query('SELECT count(*)::int AS n FROM cloud_factor_recovery_codes WHERE consumed_at IS NULL')).rows[0].n;
  return {...kit, ...opened, ...request, c, codes: saved, unused};
}
/** Password and emailed code are right; the page now asks for a recovery code. */
async function atRecoveryCode(t: Parameters<typeof setup>[0], locale: Locale = 'en', clockAhead = 0) {
  const kit = await lostPasskey(t, {locale, clockAhead}), {page, c} = kit;
  await kit.signIn(page);
  await page.getByRole('heading', {name: c.factorRecovery, exact: true}).waitFor();
  const send = async (code: string) => { await page.locator('input[name=factorProof]').fill(code); await press(page, c.factorVerify); };
  return {...kit, send};
}
/** The field has the red star, and the same thin line as on the other connecting pages parts the cancel link from the rest. */
async function marksFieldAndCancel(page: Page) {
  assert.equal(await field(page).evaluate((input: HTMLElement & {required: boolean}) => input.required), true);
  const line = await page.locator('form hr').evaluate(hr => {
    const {borderTopWidth, borderTopStyle, borderBottomWidth, marginTop} = getComputedStyle(hr);
    return [borderTopWidth, borderTopStyle, borderBottomWidth, marginTop, !!hr.nextElementSibling?.querySelector('.text-button')];
  });
  assert.deepEqual(line, ['1px', 'solid', '0px', '4px', true]);
}
/** The password is right; the page now asks for the emailed code. */
async function atEmailedCode(t: Parameters<typeof setup>[0], locale: Locale = 'en') {
  const kit = await lostPasskey(t, {codes: false, locale}), {page, email, c} = kit;
  await page.getByLabel(c.email).fill(email);
  await page.locator('input[name=password]').fill('A synthetic setup owner password');
  await press(page, c.login);
  await page.getByRole('heading', {name: c.emailCheckTitle, exact: true}).waitFor();
  return kit;
}
const focused = (page: Page) => page.waitForFunction(() =>
  document.querySelector('wt-input[name=factorProof]')?.shadowRoot?.activeElement?.matches('input'));

test('with only a passkey, the emailed code connects the box, and its page offers no recovery code', async t => {
  const {page, calls, signIn, c} = await lostPasskey(t, {codes: false});
  let seen: unknown;
  await page.route('**/api/account/login/email', async route => {
    seen = await page.evaluate(() => ({choices: document.querySelectorAll('main select').length, text: document.querySelector('main')!.textContent}));
    await route.continue();
  });
  await signIn(page);
  assert.ok((await returned(page)).get('code'));
  const {choices, text} = seen as {choices: number; text: string};
  assert.deepEqual([choices, text.includes(c.emailCheckHelp), text.includes(c.emailOrRecoveryHelp)], [0, true, false]);
  assert.deepEqual(calls.filter(path => !path.startsWith('/session')), ['/login', '/login/email', '/pairing/authorize']);
});

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a recovery code is asked for only after the password and the emailed code, and a wrong one is said under its field`, async t => {
    const {page, calls, codes, send, unused, c} = await atRecoveryCode(t, locale);
    assert.deepEqual(calls.filter(path => path.startsWith('/login')), ['/login', '/login/email']);
    assert.equal(await field(page).getByText(c.factorRecovery, {exact: true}).count(), 1);
    assert.equal(await page.locator('main select').count(), 0);
    assert.deepEqual(await page.locator('main p').filter({hasText: /\S/}).allTextContents(), [c.connectRecoveryHelp]);
    await marksFieldAndCancel(page);
    for (const wrong of ['AB'.repeat(16), '123456']) {
      await send(wrong);
      await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor();
      await focused(page);
      assert.deepEqual(await redLines(page), []);
      await page.locator('input[name=factorProof]').press('End');
      await page.keyboard.type('1');
      await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor({state: 'detached'});
    }
    await send('');
    await field(page).getByText(c.factorCodeRequired, {exact: true}).waitFor();
    assert.equal(await unused(), 10);
    await send(codes[0]!.toLowerCase().match(/.{8}/g)!.join('-'));
    assert.ok((await returned(page)).get('code'));
    assert.equal(await unused(), 9);
  });

test('without a connection the page says so and keeps the code, and the next press connects', async t => {
  const {page, codes, send, c} = await atRecoveryCode(t);
  await page.route('**/api/account/**', route => route.abort('internetdisconnected'));
  await send(codes[0]!);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  assert.deepEqual(await redLines(page), [c.requestFailed]);
  assert.equal(await page.locator('input[name=factorProof]').inputValue(), codes[0]);
  await page.unroute('**/api/account/**');
  await press(page, c.factorVerify);
  assert.ok((await returned(page)).get('code'));
});

for (const step of ['recovery', 'email'] as const)
  test(`a sign-in with the ${step === 'email' ? 'emailed' : 'recovery'} code whose reply is lost goes on to the box`, async t => {
    const kit = await lostPasskey(t, {codes: step === 'recovery'}), {f, page, c} = kit;
    if (step === 'email') f.loseAccountReply('/login/email', 'body');
    await kit.signIn(page);
    if (step === 'recovery') {
      await page.getByRole('heading', {name: c.factorRecovery, exact: true}).waitFor();
      f.loseAccountReply('/login/recovery', 'body');
      await page.locator('input[name=factorProof]').fill(kit.codes[0]!);
      await press(page, c.factorVerify);
    }
    assert.ok((await returned(page)).get('code'));
  });

test('a request that ended on the recovery step goes back to the box as expired, and spends no code', async t => {
  const {page, codes, send, expire, requestId, unused} = await atRecoveryCode(t);
  await expire(requestId);
  await send(codes[0]!);
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.equal(await unused(), 10);
});

for (const [name, reply, sentence] of [
  ['too many tries', {status: 429, headers: {'retry-after': '30'}, json: {error: 'rate_limited'}}, 'limited'],
  ['a request someone else took', {status: 400, json: {error: 'pairing_unavailable'}}, 'connectTaken'],
  ['a service that is down', {status: 503, json: {error: 'temporarily_unavailable'}}, 'requestFailed'],
] as const)
  test(`the recovery step says only what happened: ${name}`, async t => {
    const {page, codes, send, c} = await atRecoveryCode(t);
    await page.route(recovery, (route: Route) => route.fulfill(reply));
    await send(codes[0]!);
    await page.getByText(c[sentence], {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [c[sentence]]);
    assert.equal(await page.getByText(c.cooldown, {exact: false}).count(), sentence === 'limited' ? 1 : 0);
    assert.equal(await page.locator('#submit').evaluate((button: HTMLElement & {disabled: boolean}) => button.disabled), sentence === 'limited');
  });

test('Start sign-in again leaves the recovery step for the sign-in, and cancelling tells the box', async t => {
  const {page, c} = await atRecoveryCode(t);
  await press(page, c.factorRestart);
  await page.getByRole('heading', {name: c.pairSetupSignIn, exact: true}).waitFor();
  assert.equal(await field(page).count(), 0);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

for (const locale of ['en', 'es'] as const)
  test(`${locale}: the emailed-code page says that someone else took the request, and nothing more`, async t => {
    const {page, signIn, c} = await lostPasskey(t, {codes: false, locale});
    await page.route('**/api/account/login/email', route => route.fulfill({status: 400, json: {error: 'pairing_unavailable'}}));
    await signIn(page);
    await page.getByText(c.connectTaken, {exact: true}).waitFor();
    assert.deepEqual(await redLines(page), [c.connectTaken]);
  });

for (const step of ['emailed', 'recovery'] as const)
  for (const [name, reply, sentence] of [
    ['a request the box already used', undefined, 'connectTaken'],
    ['no connection', 'abort', 'requestFailed'],
  ] as const)
    test(`a refused cancellation on the ${step}-code page says only what happened: ${name}`, async t => {
      const kit = await lostPasskey(t, {codes: step === 'recovery'}), {f, page, requestId, c} = kit;
      if (step === 'emailed') await page.route('**/api/account/login/email', route => route.fulfill({status: 401, json: {error: 'credentials_invalid'}}));
      await kit.signIn(page);
      await page.getByRole('heading', {name: step === 'emailed' ? c.emailCheckTitle : c.factorRecovery, exact: true}).waitFor();
      await page.locator('#submit:not([loading])').waitFor();
      if (reply) await page.route('**/api/account/pairing/cancel', route => route.abort());
      else await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
      await press(page, c.pairSetupBack);
      await page.getByText(c[sentence], {exact: true}).waitFor();
      assert.equal(await page.getByText(c.pairUnavailable, {exact: true}).count(), 0);
    });

test('a request the box already used is said on the recovery step when the hour ends, and the code still signs in', async t => {
  const kit = await lostPasskey(t), {f, page, requestId, codes, c} = kit;
  await page.clock.install();
  await kit.signIn(page);
  await page.getByRole('heading', {name: c.factorRecovery, exact: true}).waitFor();
  await f.db.pool.query('UPDATE setup_pairing_attempts SET redeemed_at=clock_timestamp() WHERE id=$1', [requestId]);
  await page.clock.setSystemTime(Date.now() + 61 * 60_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText(c.connectTaken, {exact: true}).waitFor();
  assert.deepEqual(await redLines(page), [c.connectTaken]);
  await page.locator('input[name=factorProof]').fill(codes[0]!);
  await press(page, c.factorVerify);
  await page.getByText(c.accountIntro, {exact: true}).waitFor();
});

for (const step of ['recovery', 'email'] as const)
  test(`when the reply to the ${step === 'email' ? 'emailed' : 'recovery'} code and the next call are both lost, the page's own button goes on to the box`, async t => {
    const kit = await lostPasskey(t, {codes: step === 'recovery'}), {f, page, c} = kit;
    await page.route('**/api/account/pairing/authorize', route => route.abort('internetdisconnected'), {times: 1});
    f.loseAccountReply(step === 'email' ? '/login/email' : '/login/recovery', 'body');
    await kit.signIn(page);
    if (step === 'recovery') {
      await page.getByRole('heading', {name: c.factorRecovery, exact: true}).waitFor();
      await page.locator('input[name=factorProof]').fill(kit.codes[0]!);
      await press(page, c.factorVerify);
      await page.getByText(c.requestFailed, {exact: true}).waitFor();
      await press(page, c.factorVerify);
    } else {
      await page.getByText(c.pairSetupSignInAgain, {exact: true}).waitFor();
      await page.locator('main').getByRole('link', {name: c.login, exact: true}).click();
    }
    assert.ok((await returned(page)).get('code'));
  });

for (const locale of ['en', 'es'] as const)
  test(`${locale}: a malformed or wrong emailed code is said under its field, and the right one connects`, async t => {
    const {f, page, email, c} = await atEmailedCode(t, locale);
    assert.equal(await field(page).getByText(c.emailCode, {exact: true}).count(), 1);
    await marksFieldAndCancel(page);
    for (const wrong of ['12345', '000000']) {
      await page.locator('input[name=factorProof]').fill(wrong);
      await press(page, c.factorVerify);
      await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor();
      await focused(page);
      assert.deepEqual(await redLines(page), []);
      await page.keyboard.type('1');
      await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor({state: 'detached'});
    }
    await completeBrowserEmail(f, page, email, locale);
    assert.ok((await returned(page)).get('code'));
  });

test('a code refused five minutes after the recovery step opened says that the sign-in has expired, whatever the device clock reads', async t => {
  const {page, send, c} = await atRecoveryCode(t, 'en', 10 * 60_000);
  await send('AB'.repeat(16));
  await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor();
  await page.clock.setSystemTime(Date.now() + 15 * 60_000);
  await send('CD'.repeat(16));
  await page.getByText(c.connectSignInExpired, {exact: true}).waitFor();
  assert.deepEqual([await redLines(page), await page.getByText(c.connectCodeWrong, {exact: true}).count()], [[c.connectSignInExpired], 0]);
  await press(page, c.factorRestart);
  await page.getByRole('heading', {name: c.pairSetupSignIn, exact: true}).waitFor();
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

test('the first page of a waiting box says nothing about sign-in methods', async t => {
  const {page, c} = await lostPasskey(t);
  // A browser without passkeys, such as CI's, says so beside its passkey button.
  assert.deepEqual((await page.locator('form .help').allTextContents()).filter(text => text !== c.passkeyUnsupported), []);
});

/** Cloud has tied the sign-in to the request, but the call for the return code got no answer. */
async function atRetry(t: Parameters<typeof setup>[0]) {
  const kit = await lostPasskey(t, {codes: false}), {page, c} = kit;
  await page.route('**/api/account/pairing/authorize', route => route.abort('internetdisconnected'), {times: 1});
  await kit.signIn(page);
  await page.getByRole('button', {name: c.retry, exact: true}).waitFor();
  return kit;
}
test('a confirmed sign-in whose return fails can be tried again without a new sign-in', async t => {
  const {page, calls, c} = await atRetry(t);
  await page.getByRole('heading', {name: c.pairSetupSignIn, exact: true}).waitFor();
  assert.deepEqual([await redLines(page), await page.locator('input').count()], [[c.requestFailed], 0]);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.equal(calls.filter(path => path === '/login').length, 1);
});
test('a confirmed sign-in on its way to the box asks to wait, not to try again', async t => {
  const {page, signIn, c} = await lostPasskey(t, {codes: false});
  let send!: () => void;
  const held = new Promise<void>(resolve => { send = resolve; });
  await page.route('**/api/account/pairing/authorize', async route => { await held; await route.continue(); });
  await signIn(page);
  const button = page.locator('.connect wt-button[variant=primary]');
  await button.waitFor();
  const label = (await button.textContent())!.trim();
  send();
  assert.equal(label, c.wait);
  assert.ok((await returned(page)).get('code'));
});
test('a retry whose session has ended goes back to the box as expired', async t => {
  const {f, page, c} = await atRetry(t);
  await f.db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
  await press(page, c.retry);
  assert.equal((await returned(page)).get('error'), 'expired');
});

test('when the whole reply to the recovery code is lost, the page can still cancel', async t => {
  const {f, page, codes, send, unused, c} = await atRecoveryCode(t);
  f.loseAccountReply('/login/recovery');
  await send(codes[0]!);
  // The browser sends a request again when its connection closes without a reply, and Cloud has already used the code.
  await field(page).getByText(c.connectCodeWrong, {exact: true}).waitFor();
  assert.equal(await unused(), 9);
  await press(page, c.pairSetupBack);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});

test('once Cloud has answered that a sign-in is not tied to the request, the next press does not ask again', async t => {
  const {page, calls, codes, send, c} = await atRecoveryCode(t);
  await page.route(recovery, route => route.abort('internetdisconnected'), {times: 1});
  await send(codes[0]!);
  await page.getByText(c.requestFailed, {exact: true}).waitFor();
  await press(page, c.factorVerify);
  assert.ok((await returned(page)).get('code'));
  assert.deepEqual(calls.filter(path => /recovery|pairing/.test(path)), ['/login/recovery', '/pairing/authorize', '/login/recovery', '/pairing/authorize']);
});
