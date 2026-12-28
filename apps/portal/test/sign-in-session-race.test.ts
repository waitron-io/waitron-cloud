import {prepareBrowserActionWindow} from './fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {completeBrowserEmail,addVirtualAuthenticator, contextSignIn, startPortalFixture, mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';
import {hearSession, otherAccount} from './connect-dropout-fixture.ts';
import {password as setupPassword, setup} from './setup-request-fixture.ts';

const password = 'A real session race account password';
const rule = {limit: 1000, windowSeconds: 60};
const factor = {keys: {activeKeyId: 'race', keys: {race: 'ac'.repeat(32)}}, policy: {
  loginLifetimeMs: 300_000, pendingLifetimeMs: 300_000, challengeAttempts: 10, enrolmentAttempts: 10,
  loginAccount: rule, completeIp: rule, completeAccount: rule, completeChallenge: rule, manageIp: rule, manageAccount: rule,
}};
function totp(secret: string) {
  const bits = [...secret].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const time = Buffer.alloc(8); time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)))).update(time).digest();
  return ((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}
function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return {promise, resolve};
}
for (const mode of ['password after removal', 'passkey after lost regeneration'] as const) {
  test(`a delayed ended-session read preserves ${mode}`, async () => {
    const f = await startPortalFixture(undefined, undefined, factor);
    const context = await f.browser.newContext(); const page = await context.newPage(); page.setDefaultTimeout(7000);
    const virtual = await addVirtualAuthenticator(context, page);
    const owner = {id: randomUUID(), email: `race-${randomUUID()}@example.test`}, c = translations.en;
    const sessionEntered = latch(), sessionRelease = latch(), loginEntered = latch(), loginRelease = latch();
    async function login() {
      await page.locator('input[name=email]').fill(owner.email); await page.locator('input[name=password]').fill(password);
      await page.getByRole('button', {name: c.login, exact: true}).click();
    }
    try {
      await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [owner.id]);
      await f.db.pool.query('INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,$2,$3,clock_timestamp())', [owner.id, owner.email, await hashSecret(password)]);
      await page.goto(`${f.origin}/login`); await login(); await completeBrowserEmail(f,page,owner.email); await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page);
       await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click(); await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
       await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: c.factorEnable, exact: true}).click();
      const secret = await page.locator('.factor-secret').textContent(); assert.ok(secret);
       await page.locator('input[name=factorConfirmation]').fill(totp(secret));
      await page.getByRole('button', {name: c.factorActivate, exact: true}).click(); await page.locator('.factor-codes').waitFor();
      const codes = await page.locator('.factor-codes code').allTextContents(); assert.equal(codes.length, 10);
      await page.getByRole('button', {name: c.factorCodesSaved, exact: true}).click(); await login(); await page.getByText(c.factorLoginHelp, {exact: true}).waitFor();
      await page.getByLabel(c.factorProofType).selectOption('recovery'); await page.locator('input[name=factorProof]').fill(codes[0]!);
      await page.getByRole('button', {name: c.factorVerify, exact: true}).click(); await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page); await page.getByText(c.factorOn, {exact: true}).waitFor();
      const lost = mode === 'passkey after lost regeneration'; let reads = 0;
      await page.route('**/api/account/session', async route => {
        reads++;
        if (reads !== (lost ? 2 : 1)) { await route.continue(); return; }
        const response = await route.fetch(); assert.equal(response.status(), 401, 'the changed factor really ended the session');
        sessionEntered.resolve(); await sessionRelease.promise; await route.fulfill({response});
      });
      if (lost) f.loseAccountReply('/authenticator/regenerate');

      await page.getByRole('button', {name: lost ? c.factorRegenerate : c.factorRemove, exact: true}).click();
      await page.getByText(lost ? c.factorChangeUncertain : c.factorRemoved, {exact: true}).waitFor(); await sessionEntered.promise;
      assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL', [owner.id])).rows[0].count, '0');
      const path = lost ? '/api/account/passkeys/authentication/options' : '/api/account/login';
      await page.route(`**${path}`, async route => {
        loginEntered.resolve(); await loginRelease.promise; await route.continue();
      });
      if (lost) await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click(); else await login();
      await loginEntered.promise;
      const sessionDone = page.waitForResponse('**/api/account/session'); sessionRelease.resolve(); await (await sessionDone).finished();
      // Let the response's application callback run before releasing the new sign-in.
      await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const emailReply=lost?undefined:page.waitForResponse('**/api/account/login');
      loginRelease.resolve();
      if(emailReply){
        const response=await emailReply;assert.equal(response.status(),202);assert.equal((await response.json() as {emailRequired:boolean}).emailRequired,true);
        await page.getByText(c.emailOrRecoveryHelp,{exact:true}).waitFor();assert.equal((await context.cookies()).some(cookie=>cookie.name==='cloud_session'),false);
        await f.drainMail();const message=await mailFor(owner.email,'Your Waitron Cloud verification code',f.mailEvidence);
        const code=message.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
        await page.locator('input[name=factorProof]').fill(code);await page.getByRole('button',{name:c.factorVerify,exact:true}).click();
      }
      await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page);
      assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_sessions WHERE account_id=$1 AND ended_at IS NULL', [owner.id])).rows[0].count, '1');
      assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_authenticator_factors WHERE account_id=$1 AND secret_envelope IS NOT NULL', [owner.id])).rows[0].count, lost ? '1' : '0');
    } finally {
      sessionRelease.resolve(); loginRelease.resolve(); await virtual.close(); await context.close(); await f.close();
    }
  });
}
for (const signedIn of [false, true]) for (const [moment, first] of [['while the password is on its way', 'session'], ['after the password was accepted', 'password']] as const)
  test(`where passkeys are preferred, a first session check that ends ${moment} does not undo the press on Log in, when ${signedIn ? 'this browser is' : 'nobody is'} signed in`, async t => {
    const {f, email, open} = await setup(t), {context, page, calls} = await open(), c = translations.en;
    const virtual = await addVirtualAuthenticator(context, page);
    t.after(() => virtual.close());
    await page.addInitScript(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
    if (signedIn) assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
    const session = latch(), password = latch();
    await page.route('**/api/account/session', async route => { const response = await route.fetch(); await session.promise; await route.fulfill({response}); }, {times: 1});
    await page.route('**/api/account/login', async route => { const response = await route.fetch(); await password.promise; await route.fulfill({response}); });
    await page.goto(f.origin + '/login');
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(setupPassword);
    const pressed = page.waitForRequest('**/api/account/login');
    await page.getByRole('button', {name: c.login, exact: true}).click();
    await pressed;
    const emailCode = page.getByRole('heading', {name: c.emailCheckTitle, exact: true});
    if (first === 'session') {
      const checked = page.waitForResponse('**/api/account/session');
      session.resolve(); await checked;
      await page.waitForTimeout(300);
      password.resolve();
    } else {
      password.resolve(); await emailCode.waitFor();
      const checked = page.waitForResponse('**/api/account/session');
      session.resolve(); await checked;
      await page.waitForTimeout(300);
    }
    await emailCode.waitFor();
    assert.equal(calls.some(path => path.startsWith('/passkeys')), false);
    await completeBrowserEmail(f, page, email);
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
  });
const sessionPath = '**/api/account/session';
const changeSession = (page: Page, change: object) => page.route(sessionPath, async route => {
  const response = await route.fetch();
  await route.fulfill({response, json: {...await response.json() as object, ...change}});
}, {times: 1});
for (const end of ['goes through', 'is refused', 'loses that session', 'loses that session after another failed check', 'must first add a sign-in method'] as const)
  test(`after a first session check that failed, a session found during a password sign-in leaves the page working when the sign-in ${end}`, async t => {
    const {f, email, open} = await setup(t), {context, page, calls} = await open(), c = translations.en, reply = latch(), login = '**/api/account/login';
    const lost = end.startsWith('loses'), codeSent = lost || end === 'goes through';
    t.after(async () => reply.resolve());
    assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
    await page.route(sessionPath, route => route.abort(), {times: 1});
    await page.route(login, async route => { const response = await route.fetch(); await reply.promise; await route.fulfill({response}); });
    await Promise.all([page.waitForEvent('requestfailed'), page.goto(f.origin + '/login')]);
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(end === 'is refused' ? 'Not the password of this account' : setupPassword);
    await Promise.all([page.waitForRequest(login), page.getByRole('button', {name: c.login, exact: true}).click()]);
    const codePage = page.getByRole('heading', {name: c.emailCheckTitle, exact: true}), refused = page.getByText(c.credentials, {exact: true});
    if (end.startsWith('must')) await changeSession(page, {enrollmentRequired: true});
    await hearSession(page);
    if (end.startsWith('must')) return page.getByRole('button', {name: c.factorEnable, exact: true, disabled: false}).waitFor();
    const fail = () => page.route(sessionPath, route => route.fulfill({status: 500}), {times: 1}).then(() => hearSession(page, undefined, 500));
    if (end === 'goes through') await fail();
    reply.resolve();
    await (end === 'is refused' ? refused : codePage).waitFor();
    if (end.endsWith('failed check')) await fail();
    if (lost) await context.clearCookies();
    await hearSession(page, undefined, lost ? 401 : 200);
    if (codeSent) await completeBrowserEmail(f, page, email);
    else {
      assert.equal(await refused.isVisible(), true);
      await page.getByRole('button', {name: c.login, exact: true, disabled: false}).waitFor();
      await page.locator('a[href="/"]').first().click();
    }
    await page.getByText(c.factorOff, {exact: true}).waitFor();
    assert.deepEqual(calls.filter(path => path.startsWith('/login')), codeSent ? ['/login', '/login/email'] : ['/login']);
  });
test('the message of a refused password stays when the first session check then finds an account', async t => {
  const {f, email, open} = await setup(t), {context, page} = await open(), c = translations.en, first = latch();
  t.after(async () => first.resolve());
  assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
  await page.route(sessionPath, async route => { const response = await route.fetch(); await first.promise; await route.fulfill({response}); }, {times: 1});
  await page.goto(f.origin + '/login');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill('Not the password of this account');
  await page.getByRole('button', {name: c.login, exact: true}).click();
  const refused = page.getByText(c.credentials, {exact: true});
  await refused.waitFor();
  await hearSession(page, async () => first.resolve());
  assert.equal(await refused.isVisible(), true);
});
for (const path of ['/account', '/login', 'the page for a waiting box'])
  test(`authenticator settings still being read on ${path} are dropped when another account is found`, async t => {
    const {f, email, open, start, signIn} = await setup(t), {context, page} = await open(), c = translations.en, other = await otherAccount(f), reply = latch();
    const settings = '**/api/account/authenticator', button = (name: string) => page.getByRole('button', {name, exact: true, disabled: false});
    // Without a passkey device, a waiting box's page goes on to the app by itself.
    const virtual = await addVirtualAuthenticator(context, page);
    t.after(() => virtual.close());
    t.after(async () => reply.resolve());
    if (path.startsWith('/')) assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
    if (path === '/login') await changeSession(page, {enrollmentRequired: true});
    await page.route(settings, async route => { const response = await route.fetch(), json = await response.json() as object; await reply.promise; await route.fulfill({response, json: {...json, active: true}}); }, {times: 1});
    const url = path.startsWith('/') ? f.origin + path : (await start()).authorizationUrl;
    await Promise.all([page.waitForRequest(settings), page.goto(url).then(() => path.startsWith('/') ? undefined : signIn(page))]);
    assert.equal((await contextSignIn(f, context, other.email, setupPassword)).status(), 200);
    await hearSession(page);
    const settled = path === '/account' ? page.getByText(c.factorOff, {exact: true}) : button(path === '/login' ? c.login : c.connectUseApp);
    await settled.waitFor();
    await Promise.all([page.waitForResponse(settings), reply.resolve()]);
    await page.waitForTimeout(300);
    assert.deepEqual([await settled.isVisible(), await page.getByText(c.factorOn, {exact: true}).count()], [true, 0]);
  });
const codeList = '.factor-codes code';
/** On the account page, one press away from switching the app on or from making new recovery codes. That request reaches Cloud after `sent`, and its answer the page after `reply`. */
async function factorChange(t: Parameters<typeof setup>[0], action: 'activate' | 'regenerate') {
  const {f, email, open} = await setup(t), {context, page} = await open(), c = translations.en, sent = latch(), committed = latch(), reply = latch();
  t.after(async () => { sent.resolve(); reply.resolve(); });
  assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
  if (action === 'regenerate') {
    await f.db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) SELECT account_id,$1 FROM cloud_credentials WHERE email=$2', [Buffer.alloc(32, 7), email]);
    await f.db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up)
      SELECT gen_random_uuid(),account_id,'b3RoZXI','\\x010203',0,'multiDevice',true FROM cloud_credentials WHERE email=$1`, [email]);
  }
  await page.goto(f.origin + '/account');
  await page.getByText(c.factorOff, {exact: true}).waitFor();
  await prepareBrowserActionWindow(f, page);
  if (action === 'activate') {
    await page.getByRole('button', {name: c.factorEnable, exact: true}).click();
    const secret = await page.locator('.factor-secret').textContent();
    assert.ok(secret);
    await page.locator('input[name=factorConfirmation]').fill(totp(secret));
  }
  await page.route(`**/api/account/authenticator/${action}`, async route => {
    await sent.promise;
    const response = await route.fetch();
    committed.resolve(); await reply.promise; await route.fulfill({response});
  });
  const press = () => page.getByRole('button', {name: action === 'activate' ? c.factorActivate : c.factorRegenerate, exact: true}).click();
  const answered = () => Promise.all([page.waitForResponse(`**/api/account/authenticator/${action}`), reply.resolve()]);
  return {f, email, context, page, c, sent, committed, answered, press};
}
for (const action of ['activate', 'regenerate'] as const) for (const heard of ['when the person comes back to the tab', 'from the press itself', 'after a session check without an answer'] as const)
  test(`the recovery codes of ${action} show when the page hears first that the session ended, ${heard}`, async t => {
    const {f, email, page, c, sent, committed, answered, press} = await factorChange(t, action), activity = '**/api/account/session/activity';
    sent.resolve();
    if (heard === 'from the press itself') {
      // A press more than a minute after the last one also tells Cloud that the person is there.
      await page.evaluate(() => { const now = performance.now.bind(performance); performance.now = () => now() + 61_000; });
      await page.route(activity, async route => { await committed.promise; await route.continue(); });
      const [ended] = await Promise.all([page.waitForResponse(activity), press()]);
      assert.equal(ended.status(), 401);
      await page.waitForTimeout(300);
    } else {
      await press();
      await committed.promise;
      if (heard.startsWith('after')) {
        await page.route(sessionPath, route => route.fulfill({status: 500}), {times: 1});
        await hearSession(page, undefined, 500);
      } else await hearSession(page, undefined, 401);
    }
    await answered();
    await page.getByRole('heading', {name: c.factorCodesTitle, exact: true}).waitFor();
    assert.equal(await page.locator(codeList).count(), 10);
    assert.equal((await f.db.pool.query('SELECT 1 FROM cloud_factor_recovery_codes JOIN cloud_credentials USING(account_id) WHERE email=$1 AND consumed_at IS NULL', [email])).rowCount, 10);
  });
test('two presses at once on new recovery codes send one request, and its codes show although the page first hears that the session ended', async t => {
  const {page, c, sent, committed, answered} = await factorChange(t, 'regenerate');
  const requests: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/authenticator/regenerate')) requests.push(request.url()); });
  sent.resolve();
  await page.getByRole('button', {name: c.factorRegenerate, exact: true}).evaluate((button: HTMLElement) => { button.click(); button.click(); });
  await committed.promise;
  await hearSession(page, undefined, 401);
  await answered();
  await page.getByRole('heading', {name: c.factorCodesTitle, exact: true}).waitFor();
  assert.deepEqual([await page.locator(codeList).count(), requests.length], [10, 1]);
});
test('a session that ended before the app was switched on leaves the sign-in page and nothing of the account', async t => {
  const {f, email, page, c, sent, answered, press} = await factorChange(t, 'activate');
  await press();
  await f.db.pool.query('UPDATE cloud_sessions SET ended_at=clock_timestamp()');
  await hearSession(page, undefined, 401);
  sent.resolve();
  const [refused] = await answered();
  assert.equal(refused.ok(), false);
  await page.getByRole('button', {name: c.login, exact: true, disabled: false}).waitFor();
  assert.deepEqual([await page.locator('.factor-secret').count(), await page.locator(codeList).count(), await page.getByText(email).count()], [0, 0, 0]);
});
for (const first of ['at once', 'after the end of the first session'] as const)
  test(`the recovery codes of one account never show once another account is found ${first}`, async t => {
    const {f, context, page, c, sent, committed, answered, press} = await factorChange(t, 'activate'), other = await otherAccount(f);
    sent.resolve();
    await press();
    await committed.promise;
    if (first !== 'at once') await hearSession(page, undefined, 401);
    assert.equal((await contextSignIn(f, context, other.email, setupPassword)).status(), 200);
    await hearSession(page);
    await answered();
    await page.waitForTimeout(300);
    assert.deepEqual([await page.locator(codeList).count(), await page.locator('.factor-secret').count(), await page.getByRole('heading', {name: c.factorCodesTitle, exact: true}).count()], [0, 0, 0]);
  });
