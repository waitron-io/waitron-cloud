import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {actionTestTotp} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {translations} from '../src/locale.ts';
import {addVirtualAuthenticator, mailFor} from './fixtures.ts';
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
async function reachFirstMethod(kit: Awaited<ReturnType<typeof setup>>, {page}: Opened) {
  const request = await kit.start();
  await page.goto(request.authorizationUrl);
  await kit.signIn(page);
  await heading(page, c.connectTitle);
  await page.getByRole('button', {name: c.connectUseApp, exact: true, disabled: false}).waitFor();
  return request;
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
  await heading(page, c.connectTitle);
  assert.equal(calls.includes('/passkeys/registration/verify'), false);
  await press(page, c.passkeyAdd);
  assert.ok((await returned(page)).get('code'));
});

test('the first app shows its key, then its recovery codes, and only their button goes to the box', async t => {
  const kit = await setup(t, {requireEnrollment: true}), opened = await kit.open(), {f} = kit, {context, page, calls} = opened;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.install();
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
  assert.equal(await page.getByRole('button', {name: c.connectCancel, exact: true}).count(), 0);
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
    const kit = await setup(t), opened = await kit.open(), {f} = kit, {page} = opened;
    await device(t, opened);
    await reachFirstMethod(kit, opened);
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

test('a session that ended on the recovery codes goes to the box as expired', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page} = opened;
  await reachFirstMethod(kit, opened);
  await press(page, c.connectUseApp);
  await fillAppCode(page);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
  await unused(f, 31);
  const checked = page.waitForResponse(response => response.url().endsWith('/api/account/session') && response.status() === 401);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await checked;
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.factor-codes code').count(), 10);
  await press(page, c.factorCodesSaved);
  assert.equal((await returned(page)).get('error'), 'expired');
  assert.equal(await apps(f), 1);
});

test('a device that cannot make a passkey starts with the app, without a way back to the passkey', async t => {
  const kit = await setup(t), opened = await kit.open(), {page} = opened, request = await kit.start();
  await page.addInitScript(() => { delete (window as {PublicKeyCredential?: unknown}).PublicKeyCredential; });
  await page.goto(request.authorizationUrl);
  await kit.signIn(page);
  await fillAppCode(page);
  assert.equal(await page.getByRole('button', {name: c.connectAppBack, exact: true}).count(), 0);
  await press(page, c.continue);
  await press(page, c.factorCodesSaved);
  assert.ok((await returned(page)).get('code'));
});

test('an app set-up that lapsed shows its sentence with a new key', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page} = opened;
  await reachFirstMethod(kit, opened);
  await press(page, c.connectUseApp);
  const old = await fillAppCode(page);
  await f.db.pool.query("UPDATE cloud_factor_enrolments SET created_at=created_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes'");
  await press(page, c.continue);
  await page.locator('.form-message').filter({hasText: c.factorSetupUnavailable}).waitFor();
  assert.notEqual(await fillAppCode(page), old);
  await press(page, c.continue);
  await heading(page, c.factorCodesTitle);
});

for (const method of ['passkey', 'app'] as const)
  test(`a remembered browser is asked for one emailed code before the first ${method}`, async t => {
    const kit = await setup(t), opened = await kit.open(), {f, email} = kit, {context, page} = opened;
    await device(t, opened);
    await page.goto(f.origin + '/login');
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill('A synthetic setup owner password');
    await press(page, c.login);
    await page.locator('input[name=rememberBrowser]').check();
    const enter = async (field: string) => {
      await f.drainMail();
      const code = (await mailFor(email, 'Your Waitron Cloud verification code', f.mailEvidence)).match(/^([0-9]{6})$/m)?.[1];
      assert.ok(code);
      await page.locator(`input[name=${field}]`).fill(code);
    };
    await enter('factorProof');
    await page.locator('#submit').click();
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
    await context.clearCookies({name: 'cloud_session'});
    await fetch(process.env.MAILPIT_TEST_URL! + '/api/v1/messages', {method: 'DELETE'});

    await page.goto((await kit.start()).authorizationUrl);
    await page.getByLabel(c.email).fill(email);
    await page.locator('input[name=password]').fill('A synthetic setup owner password');
    await press(page, c.login);
    await heading(page, c.connectTitle);
    assert.equal(await emails(f), 1);
    await press(page, method === 'app' ? c.connectUseApp : c.passkeyAdd);
    await press(page, c.actionProofEmail);
    await page.locator('input[name=actionProofCode]').waitFor();
    await enter('actionProofCode');
    await press(page, c.factorVerify);
    if (method === 'app') { await fillAppCode(page); await press(page, c.continue); await press(page, c.factorCodesSaved); }
    assert.ok((await returned(page)).get('code'));
    assert.equal(await emails(f), 2);
  });

test('a request someone else took leaves the page as it is, with nothing saved', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page, calls} = opened;
  await device(t, opened);
  const {requestId} = await reachFirstMethod(kit, opened);
  await f.db.pool.query(`UPDATE setup_pairing_attempts SET cloud_account_id=s.account_id,cloud_session_id=s.id,cloud_security_revision=0,
    credential_hash=repeat('a',64) FROM cloud_sessions s WHERE setup_pairing_attempts.id=$1`, [requestId]);
  await press(page, c.passkeyAdd);
  await page.locator('.form-message').filter({hasText: c.pairUnavailable}).waitFor();
  await heading(page, c.connectTitle);
  await page.waitForTimeout(500);
  assert.equal(page.url(), f.origin + '/login');
  assert.equal(calls.includes('/pairing/cancel'), false);
  assert.equal(await count(f, 'cloud_passkeys'), 0);
});

test('a return that fails after the passkey is saved is tried again without a second passkey', async t => {
  const kit = await setup(t), opened = await kit.open(), {f} = kit, {page} = opened;
  await device(t, opened);
  await reachFirstMethod(kit, opened);
  await page.route('**/api/account/pairing/authorize',
    route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}), {times: 1});
  await press(page, c.passkeyAdd);
  await page.locator('.form-message').filter({hasText: c.pairUnavailable}).waitFor();
  assert.equal(await page.getByRole('button', {name: c.passkeyAdd, exact: true}).count(), 0);
  await press(page, c.retry);
  assert.ok((await returned(page)).get('code'));
  assert.equal(await count(f, 'cloud_passkeys'), 1);
});

test('cancelling on the passkey page tells the box so', async t => {
  const kit = await setup(t), opened = await kit.open(), {page} = opened;
  await reachFirstMethod(kit, opened);
  await press(page, c.connectCancel);
  assert.equal((await returned(page)).get('error'), 'access_denied');
});
