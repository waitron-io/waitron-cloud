import {openAccountMenu} from './open-account-menu.ts';
import {prepareBrowserActionWindow} from './fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {windowButton} from './action-window-button.ts';
import {hashSecret} from '@waitron-cloud/identity';
import {completeBrowserEmail,contextSignIn,addVirtualAuthenticator, startPortalFixture, mailFor} from './fixtures.ts';
import {translations} from '../src/locale.ts';

const password = 'A real passkey account password';
const rule={limit:1000,windowSeconds:60};
const policy={loginLifetimeMs:300000,pendingLifetimeMs:300000,challengeAttempts:5,enrolmentAttempts:5,
  loginAccount:rule,completeIp:rule,completeAccount:rule,completeChallenge:rule,manageIp:rule,manageAccount:rule};

test('real resident passkeys enrol, authenticate once, stay account-scoped, and can be removed', async () => {
  const f = await startPortalFixture(undefined,undefined,{keys:null,policy});
  try {
    for (const [locale, colorScheme, viewport] of [
      ['en', 'light', {width: 1280, height: 900}],
      ['es', 'dark', {width: 390, height: 812}],
    ] as const) {
      const allIpKey=createHmac('sha256',Buffer.from(f.db.rateKey,'hex')).update(JSON.stringify(['all-ip','127.0.0.1'])).digest('hex');
      await f.db.pool.query("UPDATE account_rate_limits SET expires_at=clock_timestamp()-interval '1 second' WHERE key=$1",[allIpKey]);
      const owner = {id: randomUUID(), email: `passkey-${locale}-${randomUUID()}@example.test`};
      const other = {id: randomUUID(), email: `other-${locale}-${randomUUID()}@example.test`};
      for (const account of [owner, other]) {
        await f.db.pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [account.id]);
        await f.db.pool.query('INSERT INTO cloud_credentials (account_id, email, password_hash) VALUES ($1, $2, $3)',
          [account.id, account.email, await hashSecret(password)]);
      }
      const context = await f.browser.newContext({locale, colorScheme, viewport});
      const page = await context.newPage(); page.setDefaultTimeout(5000);
      const authenticator = await addVirtualAuthenticator(context, page);
      const errors: string[] = [];
      page.on('console', message => {
        if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text());
      });
      page.on('pageerror', error => errors.push(error.message));
      const options: unknown[] = [];
      let authenticationCompletion: {url: string; body: unknown} | undefined;
      await page.route('**/api/account/passkeys/**', async route => {
        const request = route.request();
        if (request.url().endsWith('/options')) {
          const response = await route.fetch();
          options.push(await response.json());
          await route.fulfill({response});
          return;
        }
        if (request.url().endsWith('/authentication/verify')) authenticationCompletion = {url: request.url(), body: request.postDataJSON()};
        await route.continue();
      });
      const c = translations[locale];
      try {
        await page.goto(`${f.origin}/login#lang=${locale}`);
        await page.getByLabel(c.email).fill(owner.email);
        await page.locator('input[name=password]').fill(password);
        await page.getByRole('button', {name: c.login, exact: true}).click();
        await completeBrowserEmail(f,page,owner.email,locale);
        await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page);

        const registrationReply = page.waitForResponse('**/passkeys/registration/verify').then(response => ({response}));
        await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: c.passkeyAdd, exact: true}).click();
        const registrationResult = await Promise.race([registrationReply,
          page.getByRole('alert').filter({hasText: c.passkeyUnavailable}).first().waitFor().then(() => ({response: undefined}))]);
        assert.ok(registrationResult.response,
          JSON.stringify({page: await page.locator('body').innerText(), errors, options}, null, 2));
        const registrationResponse = registrationResult.response;
        assert.equal(registrationResponse.status(), 201, await registrationResponse.text());
        await page.getByText(c.passkeyAdded, {exact: true}).waitFor();
        assert.equal((options.at(-1) as {options: {rp: {id: string}}}).options.rp.id, new URL(f.origin).hostname);
        assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id = $1', [owner.id])).rows[0].count, '1');

        await openAccountMenu(page);await page.getByRole('button', {name: c.signout, exact: true}).click();
        await page.getByText(c.signedOut, {exact: true}).waitFor();
        await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click();
        await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page);
        assert.equal((options.at(-1) as {options: {rpId: string}}).options.rpId, new URL(f.origin).hostname);
        assert.ok(authenticationCompletion);
        const replay = await context.request.post(authenticationCompletion.url, {headers: {origin: f.origin}, data: authenticationCompletion.body});
        assert.equal(replay.status(), 401);
        assert.deepEqual(await replay.json(), {error: 'credentials_invalid'});

        const created = (await f.db.pool.query('SELECT id FROM cloud_passkeys WHERE account_id = $1', [owner.id])).rows[0].id as string;
        const otherContext = await f.browser.newContext({locale});
        try {
          const login = await contextSignIn(f,otherContext,other.email,password,locale);
          assert.equal(login.status(), 200);
          assert.deepEqual(await (await otherContext.request.get(`${f.origin}/api/account/passkeys`)).json(), {passkeys: []});
          const csrf = (await otherContext.cookies()).find(cookie => cookie.name === 'cloud_csrf')?.value; assert.ok(csrf);
          await prepareBrowserActionWindow(f,otherContext);
          const removal = await otherContext.request.post(`${f.origin}/api/account/passkeys/remove`,
            {headers: {origin: f.origin, 'x-csrf-token': csrf}, data: {id: created}});
          assert.equal(removal.status(), 204);
          assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE id = $1', [created])).rows[0].count, '1');
        } finally { await otherContext.close(); }

        const unsupportedContext = await f.browser.newContext({locale});
        await unsupportedContext.addInitScript(() => {
          Object.defineProperty(globalThis, 'PublicKeyCredential', {value: undefined, configurable: true});
        });
        try {
          const login = await unsupportedContext.request.post(`${f.origin}/api/account/login`,
            {headers: {origin: f.origin}, data: {email: owner.email, password,locale}});
          assert.equal(login.status(),202);
          assert.equal((await unsupportedContext.cookies()).some(cookie=>cookie.name==='cloud_session'),false);
          const challenge=await login.json() as {emailRequired:boolean;challengeToken:string};assert.equal(challenge.emailRequired,true);
          await f.drainMail();const mail=await mailFor(owner.email,locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud',f.mailEvidence);
          const code=mail.match(/^([0-9]{6})$/m)?.[1];assert.ok(code);
          assert.equal((await unsupportedContext.request.post(`${f.origin}/api/account/login/email`,{headers:{origin:f.origin},data:{challengeToken:challenge.challengeToken,code}})).status(),200);
          const unsupportedPage = await unsupportedContext.newPage(); unsupportedPage.setDefaultTimeout(5000);
          await unsupportedPage.goto(`${f.origin}/account#lang=${locale}`);
          await unsupportedPage.getByText(c.passkeyUnsupported, {exact: true}).waitFor();
          await unsupportedPage.locator('.passkeys h3').waitFor();
          await unsupportedPage.getByRole('button', {name: `${c.passkeyRemove} · ${locale === 'es' ? 'Llave de acceso 1' : 'Passkey 1'}`, exact: true}).waitFor();
        } finally { await unsupportedContext.close(); }


        await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: `${c.passkeyRemove} · ${locale === 'es' ? 'Llave de acceso 1' : 'Passkey 1'}`, exact: true}).click();await windowButton(page,c.passkeyRemove).click();
        await page.getByText(c.passkeyRemoved, {exact: true}).waitFor();
        assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id = $1', [owner.id])).rows[0].count, '0');
        await openAccountMenu(page);await page.getByRole('button', {name: c.signout, exact: true}).click();
        await page.getByText(c.signedOut, {exact: true}).waitFor();
        await page.getByLabel(c.email).fill(owner.email);
        await page.locator('input[name=password]').fill(password);
        await page.getByRole('button', {name: c.login, exact: true}).click();
        await completeBrowserEmail(f,page,owner.email,locale);
        await page.getByText(c.accountIntro).waitFor();await prepareBrowserActionWindow(f,page);
        assert.deepEqual(errors, []);
      } finally {
        await authenticator.close();
        await context.close();
      }
    }
  } finally { await f.close(); }
});

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.app = new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const late = '2099-01-01T00:00:00.000Z', uuid = (n: number) => `${n}2345678-1234-4234-8234-123456789abc`;
type Key = {id: string; createdAt: string; lastUsedAt: null; providerName: string | null};
const key = (n: number, providerName: string | null = null): Key => ({id: uuid(n), createdAt: '2026-10-24T12:00:00.000Z', lastUsedAt: null, providerName});
const offer = (state: string, incoming = false, expiresAt = late) => ({id: uuid(7), organisationId: uuid(8), organisationName: 'Sol SL', senderEmail: 'owner@example.test', recipientEmail: 'next@example.test', expiresAt, state, incoming});
type Offer = ReturnType<typeof offer>;
/** The Account page over invented answers. `undefined` answers are refused, so the page never loads them. */
async function account(options: {locale?: 'en' | 'es'; keys?: Key[]; app?: boolean; offers?: Offer[]; remove?: 'ok' | 'lost'}, run: (page: Awaited<ReturnType<typeof accountPage>>) => Promise<void>) {
  const browser = await chromium.launch({headless: true});
  try { await run(await accountPage(browser, options)); } finally { await browser.close(); }
}
async function accountPage(browser: Awaited<ReturnType<typeof chromium.launch>>, {locale = 'en', keys, app, offers, remove = 'ok'}: Parameters<typeof account>[0]) {
  const page = await browser.newPage({locale}), c = translations[locale], cloud = {keys}, writes: {path: string; body: unknown}[] = [];
  page.setDefaultTimeout(4000);
  await page.route('https://portal.test/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/account', '');
    if (path === '/account') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
    if (path.startsWith('/passkeys/') || path.startsWith('/authenticator/')) writes.push({path, body: request.postDataJSON()});
    if (path === '/passkeys/remove') { cloud.keys = cloud.keys?.filter(({id}) => id !== request.postDataJSON().id); return remove === 'lost' ? route.abort() : route.fulfill({status: 204}); }
    const json = path === '/session' || path === '/session/activity' ? {accountId: 'owner', expiresAt: late}
      : path === '/action-proof' ? {methods: ['passkey'], freshUntil: late}
      : path === '/passkeys' ? cloud.keys && {passkeys: cloud.keys}
      : path === '/authenticator' ? app === undefined ? undefined : {active: app, version: 1, recoveryCodesRemaining: 3, available: true}
      : path === '/owner-transfers' ? offers && {organisations: [], offers} : undefined;
    return route.fulfill(json ? {json} : {status: 503, json: {error: 'unavailable'}});
  });
  await page.goto('https://portal.test/account'); await page.addStyleTag({content: styles}); await page.addScriptTag({content: bundle.outputFiles[0]!.text});
  await page.waitForFunction(() => { const {passkeys, authenticator, transfers} = (window as any).app; return passkeys.loaded && [authenticator, transfers].every(read => read.loadAttempted && !read.pending); });
  const dialog = page.locator('wt-dialog.action-window');
  const removeKey = (name: string) => page.locator('.passkeys').getByRole('button', {name: `${c.passkeyRemove} · ${name}`, exact: true});
  return {page, c, cloud, writes, dialog, removeKey, removeApp: page.locator('.authenticator').getByRole('button', {name: c.factorRemove, exact: true}),
    newCodes: page.getByRole('button', {name: c.factorRegenerate, exact: true}).first(), press: (name: string) => windowButton(page, name).click(),
    says: async () => (await dialog.locator('p').allTextContents()).map(text => text.trim())};
}

for (const locale of ['en', 'es'] as const) test(`${locale}: one press on Remove asks first and sends nothing`, () =>
  account({locale, keys: [key(1, 'Apple Passwords'), key(2)], app: false, offers: []}, async ({page, c, writes, dialog, removeKey, press}) => {
    const unnamed = locale === 'en' ? 'Passkey 2' : 'Llave de acceso 2', ask = (name: string) => locale === 'en' ? `Remove ${name}?` : `¿Quitar ${name}?`;
    await removeKey('Apple Passwords').click(); await page.getByRole('dialog', {name: ask('Apple Passwords'), exact: true}).waitFor();
    assert.equal(await dialog.locator('wt-button[variant=danger]').count(), 1);
    await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'}); assert.deepEqual(writes, []);
    // Safari does not focus a button that is clicked.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await removeKey(unnamed).evaluate(button => (button as HTMLElement).click()); await page.getByRole('dialog', {name: ask(unnamed), exact: true}).waitFor();
    await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'});
    await page.waitForFunction(name => document.activeElement?.getAttribute('aria-label')?.endsWith(name) || document.activeElement?.shadowRoot?.activeElement?.getAttribute('aria-label')?.endsWith(name), unnamed);
    await removeKey(unnamed).click(); assert.deepEqual(writes, []);
    await press(c.passkeyRemove); await page.getByText(c.passkeyRemoved, {exact: true}).waitFor(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual(writes, [{path: '/passkeys/remove', body: {id: uuid(2)}}]);
    await page.waitForFunction(() => document.activeElement?.id === 'passkey-feedback');
  }));

const signIn = {
  en: {others: 'You can still sign in with your other passkeys.', app: 'This is your last passkey. You will sign in with your password and app code.',
    passkey: 'You will sign in with a passkey, or your password and an emailed code.',
    neither: 'You will sign in with your password. We may also email you a code. Your recovery codes will stop working.',
    codes: 'The old codes stop working.', transfer: 'Your pending transfer will be cancelled.'},
  es: {others: 'Podrás seguir entrando con tus otras llaves de acceso.', app: 'Es tu última llave de acceso. Entrarás con tu contraseña y el código de la app.',
    passkey: 'Entrarás con una llave de acceso, o con tu contraseña y un código por correo.',
    neither: 'Entrarás con tu contraseña. Puede que también te enviemos un código por correo. Tus códigos de recuperación dejarán de funcionar.',
    codes: 'Los códigos anteriores dejarán de funcionar.', transfer: 'Se cancelará tu traspaso pendiente.'}};
for (const locale of ['en', 'es'] as const) test(`${locale}: the window says how you will sign in`, async () => {
  const w = signIn[locale], sessions = translations[locale].factorSessions;
  for (const {keys, app, act, expected} of [
    {keys: [key(1, 'Office'), key(2)], app: true, act: 'key', expected: [w.others]},
    {keys: [key(1, 'Office')], app: true, act: 'key', expected: [w.app]},
    {keys: [key(1, 'Office')], app: false, act: 'key', expected: [w.neither]},
    {keys: [key(1, 'Office')], app: true, act: 'app', expected: [w.passkey, sessions]},
    {keys: [], app: true, act: 'app', expected: [w.neither, sessions]},
    {keys: [], app: true, act: 'codes', expected: [w.codes, sessions]},
    // Without an app the button is among the passkeys, and it signs the person out there too.
    {keys: [key(1, 'Office')], app: false, act: 'codes', expected: [w.codes, sessions]},
    // Unread, the page cannot tell which sentence is true.
    {keys: undefined, app: true, act: 'app', expected: [sessions]},
    {keys: [key(1, 'Office')], app: undefined, act: 'key', expected: []},
  ]) await account({locale, keys, app, offers: []}, async ({page, writes, removeKey, removeApp, newCodes, says}) => {
    await (act === 'key' ? removeKey('Office') : act === 'app' ? removeApp : newCodes).click();
    await page.getByRole('dialog', {name: act === 'key' ? (locale === 'en' ? 'Remove Office?' : '¿Quitar Office?') : act === 'app' ? (locale === 'en' ? 'Remove your authenticator app?' : '¿Quitar tu aplicación de autenticación?')
      : locale === 'en' ? 'Replace your recovery codes?' : '¿Reemplazar tus códigos de recuperación?', exact: true}).waitFor();
    assert.deepEqual(await says(), expected, `${act}, ${keys?.length} passkeys, app ${app}`); assert.deepEqual(writes, []);
  });
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the window warns that a transfer you sent will be cancelled`, async () => {
  const w = signIn[locale];
  for (const {offers, warned} of [
    {offers: [offer('pending')], warned: true}, {offers: [offer('pending', true)], warned: false}, {offers: [offer('cancelled')], warned: false},
    {offers: [offer('pending', false, '2026-01-01T00:00:00.000Z')], warned: false}, {offers: undefined, warned: false},
  ]) await account({locale, keys: [key(1, 'Office'), key(2)], app: true, offers}, async ({c, removeKey, removeApp, newCodes, press, says, dialog}) => {
    for (const open of [removeKey('Office'), removeApp, newCodes]) {
      await open.click(); await dialog.waitFor(); assert.equal((await says()).includes(w.transfer), warned, JSON.stringify(offers));
      await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'});
    }
  });
});

test('a lost reply after removal reads as removed', () => account({keys: [key(1, 'Office')], app: false, remove: 'lost'}, async ({page, c, writes, dialog, removeKey, press}) => {
  await removeKey('Office').click(); await press(c.passkeyRemove);
  await page.locator('#passkey-feedback').getByText(c.passkeyRemoved, {exact: true}).waitFor(); await dialog.waitFor({state: 'detached'});
  await page.waitForFunction(() => document.activeElement?.id === 'passkey-feedback'); assert.equal(writes.length, 1);
}));

test('a passkey that is no longer listed closes the window and sends nothing', () => account({keys: [key(1, 'Office'), key(2)], app: false}, async ({page, cloud, writes, dialog, removeKey}) => {
  await removeKey('Office').click(); await dialog.waitFor();
  cloud.keys = [key(2)]; await page.evaluate(() => (window as any).app.passkeys.load());
  await dialog.waitFor({state: 'detached'}); assert.deepEqual(writes, []);
}));
