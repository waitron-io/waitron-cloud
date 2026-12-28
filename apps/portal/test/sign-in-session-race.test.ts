import {prepareBrowserActionWindow} from './fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import type {Page} from 'playwright';
import {hashSecret} from '@waitron-cloud/identity';
import {completeBrowserEmail,addVirtualAuthenticator, contextSignIn, startPortalFixture, mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';
import {otherAccount} from './connect-dropout-fixture.ts';
import {password as setupPassword, sendLogin, setup, toPassword} from './setup-request-fixture.ts';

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
type Test = Parameters<typeof setup>[0];
/** Log in is pressed before Cloud's first answer about the session: the button is busy, what was typed stays, and nothing is sent. */
async function pressedEarly(t: Test, {signedIn = true, change = {}} = {}) {
  const {f, email, open} = await setup(t), {context, page, calls} = await open(), c = translations.en;
  const virtual = await addVirtualAuthenticator(context, page);
  t.after(() => virtual.close());
  await page.addInitScript(() => localStorage.setItem('cloud.passkeyFirst', 'true'));
  if (signedIn) assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
  const session = latch();
  t.after(async () => session.resolve());
  await page.route('**/api/account/session', async route => {
    const response = await route.fetch(), json = await response.json() as object;
    await session.promise;
    await route.fulfill({response, json: {...json, ...change}});
  }, {times: 1});
  await page.goto(f.origin + '/login');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(setupPassword);
  await page.getByRole('button', {name: c.login, exact: true}).click();
  await page.locator('#submit[loading]').waitFor();
  await page.locator('#submit').dispatchEvent('click');
  await page.waitForTimeout(300);
  assert.deepEqual([calls, await page.locator('input[name=email]').inputValue(), await page.locator('input[name=password]').inputValue()], [[], email, setupPassword]);
  const answer = async () => {
    const checked = page.waitForResponse('**/api/account/session');
    session.resolve(); await checked;
    await page.waitForTimeout(300);
  };
  return {f, email, context, page, calls, c, answer};
}
for (const signedIn of [false, true])
  test(`where passkeys are preferred, a press on Log in before the first session check ends is sent once after it, when ${signedIn ? 'this browser is' : 'nobody is'} signed in`, async t => {
    const {f, email, page, calls, c, answer} = await pressedEarly(t, {signedIn}), password = latch();
    t.after(async () => password.resolve());
    await page.route('**/api/account/login', async route => { const response = await route.fetch(); await password.promise; await route.fulfill({response}); });
    await Promise.all([page.waitForRequest('**/api/account/login'), answer()]);
    password.resolve();
    await page.getByRole('heading', {name: c.emailCheckTitle, exact: true}).waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(calls, ['/login']);
    await completeBrowserEmail(f, page, email);
    await page.getByText(c.accountIntro, {exact: true}).waitFor();
  });
for (const change of ['the person leaves the page', 'the page is brought back from the browser\'s memory', 'the account must first add a sign-in method'] as const)
  test(`a press on Log in before the first session check ends sends nothing when ${change}`, async t => {
    const {page, calls, c, answer} = await pressedEarly(t, {change: change.startsWith('the account') ? {enrollmentRequired: true} : {}});
    if (change === 'the person leaves the page') await page.getByRole('link', {name: c.forgot, exact: true}).click();
    if (change.startsWith('the page')) {
      const heard = page.waitForResponse('**/api/account/session');
      await page.evaluate(() => { for (const type of ['pagehide', 'pageshow']) dispatchEvent(new PageTransitionEvent(type, {persisted: true})); });
      await heard;
      await page.getByRole('button', {name: c.login, exact: true, disabled: false}).waitFor();
    }
    await answer();
    assert.deepEqual(calls, []);
    if (change === 'the person leaves the page') await page.getByRole('button', {name: c.sendReset, exact: true, disabled: false}).waitFor();
    if (change.startsWith('the account')) await page.getByRole('button', {name: c.passkeyAdd, exact: true, disabled: false}).waitFor();
  });
test('a press on Log in before a session check that fails is still sent once', async t => {
  const {f, email, open} = await setup(t), {page, calls} = await open(), c = translations.en, session = latch();
  t.after(async () => session.resolve());
  await page.route('**/api/account/session', async route => { await session.promise; await route.abort(); }, {times: 1});
  await page.goto(f.origin + '/login');
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(setupPassword);
  await page.getByRole('button', {name: c.login, exact: true}).click();
  await page.waitForTimeout(300);
  assert.deepEqual(calls, []);
  session.resolve();
  await page.getByRole('heading', {name: c.emailCheckTitle, exact: true}).waitFor();
  assert.deepEqual(calls, ['/login']);
});
test("a waiting box's own sign-in does not wait for the first session check, and a page brought back keeps its cancellation under way", async t => {
  const {email, open, start} = await setup(t), {page, calls} = await open(), c = translations.en;
  await page.goto((await start()).authorizationUrl);
  await toPassword(page, c);
  const session = latch(), cancel = latch();
  t.after(async () => { session.resolve(); cancel.resolve(); });
  await page.route('**/api/account/session', async route => { const response = await route.fetch(); await session.promise; await route.fulfill({response}); }, {times: 1});
  await page.route('**/pairing/cancel', async route => { await cancel.promise; await route.continue(); });
  await page.reload();
  await sendLogin(page, c, email);
  await page.getByRole('heading', {name: c.emailCheckTitle, exact: true}).waitFor();
  assert.deepEqual(calls, ['/login']);
  await Promise.all([page.waitForRequest('**/pairing/cancel'), page.getByRole('button', {name: c.pairSetupBack, exact: true}).click()]);
  await Promise.all([page.waitForResponse('**/api/account/session'),
    page.evaluate(() => { for (const type of ['pagehide', 'pageshow']) dispatchEvent(new PageTransitionEvent(type, {persisted: true})); })]);
  await page.waitForTimeout(300);
  await page.getByRole('button', {name: c.pairSetupBack, exact: true, disabled: true}).waitFor();
});
const sessionPath = '**/api/account/session';
/** The page asks Cloud again who is signed in here. */
async function lookAgain(page: Page, status: number) {
  const [answer] = await Promise.all([page.waitForResponse(sessionPath), page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))]);
  assert.equal(answer.status(), status);
  await page.waitForTimeout(300);
}
const changeSession = (page: Page, change: object) => page.route(sessionPath, async route => {
  const response = await route.fetch();
  await route.fulfill({response, json: {...await response.json() as object, ...change}});
}, {times: 1});
for (const end of ['goes through', 'goes through, found after its email code page opened', 'is refused', 'is given up', 'loses that session', 'must first add a sign-in method'] as const)
  test(`after a first session check that failed, a session found during a password sign-in leaves the page working when the sign-in ${end}`, async t => {
    const {f, email, open} = await setup(t), {context, page, calls} = await open(), c = translations.en, reply = latch(), login = '**/api/account/login';
    t.after(async () => reply.resolve());
    assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
    await page.route(sessionPath, route => route.abort(), {times: 1});
    await page.route(login, async route => { const response = await route.fetch(); await reply.promise; await route.fulfill({response}); });
    await Promise.all([page.waitForEvent('requestfailed'), page.goto(f.origin + '/login')]);
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(end === 'is refused' ? 'Not the password of this account' : setupPassword);
    await Promise.all([page.waitForRequest(login), page.getByRole('button', {name: c.login, exact: true}).click()]);
    const codePage = page.getByRole('heading', {name: c.emailCheckTitle, exact: true}), refused = page.getByText(c.credentials, {exact: true});
    if (end.endsWith('opened')) { reply.resolve(); await codePage.waitFor(); }
    if (end.startsWith('must')) await changeSession(page, {enrollmentRequired: true});
    await lookAgain(page, 200);
    if (end.startsWith('must')) return page.getByRole('button', {name: c.factorEnable, exact: true, disabled: false}).waitFor();
    if (end.startsWith('goes')) await page.route(sessionPath, route => route.fulfill({status: 500}), {times: 1}).then(() => lookAgain(page, 500));
    reply.resolve();
    await (end === 'is refused' ? refused : codePage).waitFor();
    if (end === 'loses that session') await context.clearCookies();
    await lookAgain(page, end === 'loses that session' ? 401 : 200);
    if (end.startsWith('goes')) await completeBrowserEmail(f, page, email);
    else {
      if (end === 'is refused') assert.equal(await refused.isVisible(), true);
      if (end === 'is given up') await page.getByRole('button', {name: c.factorRestart, exact: true}).click();
      await page.getByRole('button', {name: c.login, exact: true, disabled: false}).waitFor();
      if (end === 'loses that session') return;
      await page.locator('a[href="/"]').first().click();
    }
    await page.getByText(c.factorOff, {exact: true}).waitFor();
    assert.deepEqual(calls.filter(path => path.startsWith('/login')), end.startsWith('goes') ? ['/login', '/login/email'] : ['/login']);
  });
for (const path of ['/account', '/login', 'the page for a waiting box'])
  test(`authenticator settings still being read on ${path} are dropped when another account is found`, async t => {
    const {f, email, open, start, signIn} = await setup(t), {context, page} = await open(), c = translations.en, other = await otherAccount(f), reply = latch();
    const settings = '**/api/account/authenticator', button = (name: string) => page.getByRole('button', {name, exact: true, disabled: false});
    t.after(async () => reply.resolve());
    if (path.startsWith('/')) assert.equal((await contextSignIn(f, context, email, setupPassword)).status(), 200);
    if (path === '/login') await changeSession(page, {enrollmentRequired: true});
    await page.route(settings, async route => { await reply.promise; await route.continue(); }, {times: 1});
    const url = path.startsWith('/') ? f.origin + path : (await start()).authorizationUrl;
    await Promise.all([page.waitForRequest(settings), page.goto(url).then(() => path.startsWith('/') ? undefined : signIn(page))]);
    assert.equal((await contextSignIn(f, context, other.email, setupPassword)).status(), 200);
    await lookAgain(page, 200);
    await (path === '/account' ? page.getByText(c.factorOff, {exact: true}) : button(path === '/login' ? c.login : c.connectUseApp)).waitFor();
  });
