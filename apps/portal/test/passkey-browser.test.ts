import {closeAccountSettings, openAccountMenu, openAccountSettings, openBusiness} from './open-account-menu.ts';
import {prepareBrowserActionWindow} from './fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {windowButton} from './action-window-button.ts';
import {encryptFactorSecret,hashSecret} from '@waitron-cloud/identity';
import {SignupStore} from '@waitron-cloud/registration';
import {createAccountRecoveryCodes} from '../../../packages/registration/src/account-recovery-codes.ts';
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
        await openAccountSettings(page, c);await prepareBrowserActionWindow(f,page);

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

        await closeAccountSettings(page, c);await openAccountMenu(page);await page.getByRole('button', {name: c.signout, exact: true}).click();
        await page.getByText(c.signedOut, {exact: true}).waitFor();
        await page.getByRole('button', {name: c.passkeySignIn, exact: true}).click();
        await openAccountSettings(page, c);await prepareBrowserActionWindow(f,page);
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
          await unsupportedPage.goto(`${f.origin}/account/settings#lang=${locale}`);
          await unsupportedPage.getByText(c.passkeyUnsupported, {exact: true}).waitFor();
          await unsupportedPage.locator('.passkeys h3').waitFor();
          await unsupportedPage.getByRole('button', {name: `${c.passkeyRemove} · ${locale === 'es' ? 'Llave de acceso 1' : 'Passkey 1'}`, exact: true}).waitFor();
        } finally { await unsupportedContext.close(); }


        await prepareBrowserActionWindow(f,page);await page.getByRole('button', {name: `${c.passkeyRemove} · ${locale === 'es' ? 'Llave de acceso 1' : 'Passkey 1'}`, exact: true}).click();await windowButton(page,c.passkeyRemove).click();
        await page.getByText(c.passkeyRemoved, {exact: true}).waitFor();
        assert.equal((await f.db.pool.query('SELECT count(*) FROM cloud_passkeys WHERE account_id = $1', [owner.id])).rows[0].count, '0');
        await closeAccountSettings(page, c);await openAccountMenu(page);await page.getByRole('button', {name: c.signout, exact: true}).click();
        await page.getByText(c.signedOut, {exact: true}).waitFor();
        await page.getByLabel(c.email).fill(owner.email);
        await page.locator('input[name=password]').fill(password);
        await page.getByRole('button', {name: c.login, exact: true}).click();
        await completeBrowserEmail(f,page,owner.email,locale);
        await openAccountSettings(page, c);await prepareBrowserActionWindow(f,page);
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
async function account(options: {locale?: 'en' | 'es'; keys?: Key[]; app?: boolean; codes?: number; offers?: Offer[]; remove?: 'ok' | 'lost' | 'refused'}, run: (page: Awaited<ReturnType<typeof accountPage>>) => Promise<void>) {
  const browser = await chromium.launch({headless: true});
  try { await run(await accountPage(browser, options)); } finally { await browser.close(); }
}
async function accountPage(browser: Awaited<ReturnType<typeof chromium.launch>>, {locale = 'en', keys, app, codes = 3, offers, remove = 'ok'}: Parameters<typeof account>[0]) {
  const page = await browser.newPage({locale}), c = translations[locale], cloud = {keys, app, codes, offers, proofReads: 0, held: undefined as Promise<void> | undefined, refusal: 'invalid_input'}, writes: {path: string; body: unknown}[] = [];
  page.setDefaultTimeout(4000);
  await page.route('https://portal.test/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/account', '');
    if (path === '/account/settings') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
    if (path === '/action-proof') cloud.proofReads++;
    if (path.startsWith('/passkeys/') || path.startsWith('/authenticator/')) writes.push({path, body: request.postDataJSON()});
    if (remove === 'refused' && request.method() === 'POST' && writes.at(-1)?.path === path) return route.fulfill({status: path === '/passkeys/remove' ? 503 : 400, headers: {'Retry-After': '60'}, json: {error: path === '/passkeys/remove' ? 'unavailable' : cloud.refusal}});
    if (path === '/passkeys/remove') { cloud.keys = cloud.keys?.filter(({id}) => id !== request.postDataJSON().id); return remove === 'lost' ? route.abort() : route.fulfill({status: 204}); }
    if (['/passkeys', '/authenticator', '/owner-transfers'].includes(path)) await cloud.held;
    const json = path === '/session' || path === '/session/activity' ? {accountId: 'owner', expiresAt: late}
      : path === '/action-proof' ? {methods: ['passkey'], freshUntil: late}
      : path === '/passkeys' ? cloud.keys && {passkeys: cloud.keys}
      : path === '/authenticator' ? cloud.app === undefined ? undefined : {active: cloud.app, version: 1, recoveryCodesRemaining: cloud.codes, available: true}
      : path === '/businesses' ? {organisations: [], businesses: [], canStartOrganisation: false, countryCode: 'ES'}
      : path === '/owner-transfers' ? cloud.offers && {organisations: [], offers: cloud.offers} : undefined;
    return route.fulfill(json ? {json} : {status: 503, json: {error: 'unavailable'}});
  });
  await page.addInitScript(() => Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {value: async () => ({passkeyPlatformAuthenticator: true})}));
  await page.goto('https://portal.test/account/settings'); await page.addStyleTag({content: styles}); await page.addScriptTag({content: bundle.outputFiles[0]!.text});
  await page.waitForFunction(() => { const {passkeys, authenticator, transfers} = (window as any).app; return passkeys.loaded && [authenticator, transfers].every(read => read.loadAttempted && !read.pending); });
  const dialog = page.locator('.action-window');
  const removeKey = (name: string) => page.locator('.passkeys').getByRole('button', {name: `${c.passkeyRemove} · ${name}`, exact: true});
  const edit = page.locator('#edit-authenticator');
  return {page, c, cloud, writes, dialog, removeKey, removeApp: {click: async () => { await edit.click(); await page.locator('.authenticator').getByRole('button', {name: c.factorRemove, exact: true}).click(); }},
    newCodes: page.getByRole('button', {name: codes === 0 ? c.codesAddLabel : c.codesReplaceLabel, exact: true}).first(), press: (name: string) => windowButton(page, name).click(),
    /** What the window says once it has read everything again. */
    says: async () => { await page.getByRole('dialog').waitFor(); await page.waitForFunction(() => (window as any).app.action?.request.ready()); return (await dialog.locator('p').allTextContents()).map(text => text.trim()); }};
}

test('Escape and Cancel leave the authenticator window without closing settings or changing the app', () =>
  account({keys: [], app: true, offers: [offer('pending')]}, async ({page, c, writes}) => {
    const edit = page.locator('#edit-authenticator'), modal = page.locator('.authenticator wt-modal');
    for (const escape of [true, false]) {
      await edit.click();
      await modal.getByRole('dialog', {name: c.factorApp, exact: true}).waitFor();
      const foot = modal.locator('[slot=footer] wt-form-actions');
      assert.deepEqual(await foot.locator('wt-button').allTextContents().then(labels => labels.map(text=>text.trim())), [c.billingBackupCancel, 'Remove', 'Replace']);
      await modal.getByText(c.factorSessions, {exact: true}).waitFor();
      assert.equal(await modal.getByText(c.factorTransferWarning, {exact: true}).isVisible(), true);
      if (escape) await page.keyboard.press('Escape');
      else await modal.getByRole('button', {name: c.billingBackupCancel, exact: true}).click();
      await modal.waitFor({state: 'detached'});
      assert.equal(await edit.evaluate(el => el === document.activeElement), true);
    }
    assert.deepEqual(writes, []);
  }));

for (const locale of ['en', 'es'] as const) test(`${locale}: one press on Remove asks first and sends nothing`, () =>
  account({locale, keys: [key(1, 'Apple Passwords'), key(2)], app: false, offers: []}, async ({page, c, writes, dialog, removeKey, press}) => {
    const unnamed = locale === 'en' ? 'Passkey 2' : 'Llave de acceso 2', ask = (name: string) => locale === 'en' ? `Remove ${name}?` : `¿Quitar ${name}?`;
    await removeKey('Apple Passwords').click(); await page.getByRole('dialog', {name: ask(locale === 'en' ? 'the passkey Apple Passwords' : 'la llave de acceso Apple Passwords'), exact: true}).waitFor();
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
    neither: 'You will sign in with your password. We may also email you a code.', codesEnd: 'Your recovery codes will stop working.',
    codes: 'The old codes will stop working.', transfer: 'Your pending transfer will be cancelled.'},
  es: {others: 'Podrás seguir entrando con tus otras llaves de acceso.', app: 'Es tu última llave de acceso. Entrarás con tu contraseña y el código de la app.',
    passkey: 'Entrarás con una llave de acceso, o con tu contraseña y un código por correo.',
    neither: 'Entrarás con tu contraseña. Puede que también te enviemos un código por correo.', codesEnd: 'Tus códigos de recuperación dejarán de funcionar.',
    codes: 'Los códigos anteriores dejarán de funcionar.', transfer: 'Se cancelará tu traspaso pendiente.'}};
for (const locale of ['en', 'es'] as const) test(`${locale}: the window says how you will sign in`, async () => {
  const w = signIn[locale], sessions = locale === 'en' ? 'You will be signed out on every device.' : 'Se cerrarán todas tus sesiones.';
  for (const {keys, app, codes = 3, act, expected} of [
    {keys: [key(1, 'Office'), key(2)], app: true, act: 'key', expected: [w.others]},
    {keys: [key(1, 'Office')], app: true, act: 'key', expected: [w.app]},
    {keys: [key(1, 'Office')], app: false, act: 'key', expected: [`${w.neither} ${w.codesEnd}`]},
    {keys: [key(1, 'Office')], app: false, codes: 0, act: 'key', expected: [w.neither]},
    {keys: [key(1, 'Office')], app: true, act: 'app', expected: [w.passkey, sessions]},
    {keys: [], app: true, act: 'app', expected: [`${w.neither} ${w.codesEnd}`, sessions]},
    {keys: [], app: true, codes: 0, act: 'app', expected: [w.neither, sessions]},
    {keys: [], app: true, codes: 0, act: 'codes', expected: [sessions]},
    {keys: [key(1, 'Office')], app: false, codes: 0, act: 'codes', expected: [sessions]},
    {keys: [], app: true, act: 'codes', expected: [w.codes, sessions]},
    // Without an app the button is among the passkeys, and it signs the person out there too.
    {keys: [key(1, 'Office')], app: false, act: 'codes', expected: [w.codes, sessions]},
    // Unread, the page cannot tell which sentence is true.
    {keys: undefined, app: true, act: 'app', expected: [sessions]},
    {keys: [key(1, 'Office')], app: undefined, act: 'key', expected: []},
  ]) await account({locale, keys, app, codes, offers: []}, async ({page, writes, removeKey, removeApp, newCodes, says}) => {
    await (act === 'key' ? removeKey('Office') : act === 'app' ? removeApp : newCodes).click();
    await page.getByRole('dialog', {name: act === 'key' ? (locale === 'en' ? 'Remove the passkey Office?' : '¿Quitar la llave de acceso Office?') : act === 'app' ? (locale === 'en' ? 'Remove your authenticator?' : '¿Quitar tu autenticador?')
      : codes ? locale === 'en' ? 'Replace your recovery codes?' : '¿Reemplazar tus códigos de recuperación?' : locale === 'en' ? 'Add recovery codes?' : '¿Añadir códigos de recuperación?', exact: true}).waitFor();
    if (act === 'codes') assert.equal(await page.locator('.action-window [data-confirm]').innerText().then(text => text.trim()),
      codes ? locale === 'en' ? 'Replace codes' : 'Reemplazar códigos' : locale === 'en' ? 'Add codes' : 'Añadir códigos');
    assert.deepEqual(await says(), expected, `${act}, ${keys?.length} passkeys, app ${app}`); assert.deepEqual(writes, []);
  });
});

test('Account waits until a protected action to read identity status', () =>
  account({keys: [key(1, 'Office')], app: false, offers: []}, async ({cloud, removeKey, page}) => {
    assert.equal(cloud.proofReads, 0);
    await Promise.all([page.waitForResponse('**/api/account/action-proof'), removeKey('Office').click()]);
    assert.equal(cloud.proofReads, 1);
  }));

test('a recipient keeps the offer when adding the first sign-in method', () =>
  account({keys: [], app: false, offers: [offer('pending', true)]}, async ({page}) => {
    assert.equal(await page.getByText('Adding a passkey will cancel your pending transfer.').count(), 0);
    assert.equal(await page.getByText('Changing your authenticator will cancel your pending transfer.').count(), 0);
  }));

for (const locale of ['en', 'es'] as const) test(`${locale}: the window warns that a pending transfer will be cancelled, sent or received`, async () => {
  const w = signIn[locale];
  for (const {offers, warned} of [
    {offers: [offer('pending')], warned: true}, {offers: [offer('pending', true)], warned: true}, {offers: [offer('cancelled')], warned: false},
    {offers: [offer('pending', false, '2026-01-01T00:00:00.000Z')], warned: false}, {offers: [offer('pending', true, '2026-01-01T00:00:00.000Z')], warned: false}, {offers: undefined, warned: false},
  ]) await account({locale, keys: [key(1, 'Office'), key(2)], app: true, offers}, async ({page, c, removeKey, removeApp, newCodes, press, says, dialog}) => {
    await page.locator('#edit-email').click();
    assert.equal(await page.locator('.credential-settings').getByText(locale === 'en' ? 'Changing either will cancel your pending transfer.' : 'Cambiar cualquiera de los dos cancelará tu traspaso pendiente.', {exact: true}).isVisible(), warned, JSON.stringify(offers));
    assert.equal(await page.locator('#change-email').innerText().then(text => text.trim()), locale === 'en' ? 'Send verification link' : 'Enviar enlace de verificación');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.passkeys').getByText(locale === 'en' ? 'Adding a passkey will cancel your pending transfer.' : 'Añadir una llave de acceso cancelará tu traspaso pendiente.').isVisible(), warned);
    assert.equal(await page.locator('.authenticator').getByText(locale === 'en' ? 'Changing your authenticator will cancel your pending transfer.' : 'Cambiar el autenticador cancelará tu traspaso pendiente.').isVisible(), warned);
    for (const open of [removeKey('Office'), removeApp, newCodes]) {
      await open.click(); assert.equal((await says()).includes(w.transfer), warned, JSON.stringify(offers));
      await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'});
      if (open === removeApp) await page.keyboard.press('Escape');
    }
  });
});

test('a lost reply after removal reads as removed', () => account({keys: [key(1, 'Office')], app: false, remove: 'lost'}, async ({page, c, writes, dialog, removeKey, press}) => {
  await removeKey('Office').click(); await press(c.passkeyRemove);
  await page.locator('#passkey-feedback').getByText(c.passkeyRemoved, {exact: true}).waitFor(); await dialog.waitFor({state: 'detached'});
  await page.waitForFunction(() => document.activeElement?.id === 'passkey-feedback'); assert.equal(writes.length, 1);
}));

test('a passkey that is no longer listed closes the window and sends nothing', () => account({keys: [key(1, 'Office'), key(2)], app: false}, async ({page, cloud, writes, dialog, removeKey}) => {
  await removeKey('Office').click(); await page.getByRole('dialog').waitFor();
  cloud.keys = [key(2)]; await page.evaluate(() => (window as any).app.passkeys.load());
  await dialog.waitFor({state: 'detached'}); assert.deepEqual(writes, []);
}));

test('the window waits until everything it says has been read again', () => account({keys: [key(1, 'Office'), key(2)], app: true, offers: [offer('pending')]}, async ({page, c, cloud, writes, dialog, removeKey, press, says}) => {
  let release = () => {}; cloud.held = new Promise(resolve => { release = resolve; });
  cloud.keys = [key(1, 'Office')]; cloud.app = false; cloud.offers = [offer('cancelled')];
  await removeKey('Office').click(); await dialog.getByText(c.wait, {exact: true}).waitFor();
  assert.equal(await dialog.locator('p').count(), 1); assert.equal(await windowButton(page, c.passkeyRemove).isDisabled(), true);
  await page.waitForFunction(() => document.querySelector('.action-window [slot=cancel]')?.matches(':focus-within'));
  release(); assert.deepEqual(await says(), [`${signIn.en.neither} ${signIn.en.codesEnd}`]);
  await page.waitForFunction(() => document.querySelector('.action-window [slot=cancel]')?.matches(':focus-within')); assert.deepEqual(writes, []);
  // The page behind is right again too.
  assert.equal(await page.locator('.passkey-list li').count(), 1);
  const off = page.locator('.authenticator').getByText(c.factorOff, {exact: true});
  assert.equal(await off.count(), 1);
  await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'});
  await off.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.endsWith('Office') || document.activeElement?.shadowRoot?.activeElement?.getAttribute('aria-label')?.endsWith('Office'));
}));

test('what cannot be read again is left out, and the window still goes on', async () => {
  const both = {keys: [key(1, 'Office')], app: true, offers: [offer('pending')]}, w = signIn.en, sessions = 'You will be signed out on every device.';
  for (const {unread, key: passkey, codes} of [
    {unread: 'keys', key: [w.transfer], codes: [w.codes, sessions, w.transfer]},
    {unread: 'app', key: [w.transfer], codes: [sessions, w.transfer]},
    {unread: 'offers', key: [w.app], codes: [w.codes, sessions]},
  ] as const) await account(both, async ({page, c, cloud, writes, dialog, removeKey, newCodes, press, says}) => {
    cloud[unread] = undefined;
    await newCodes.click(); assert.deepEqual(await says(), codes, unread); await page.getByRole('dialog', {name: 'Replace your recovery codes?', exact: true}).waitFor();
    await press(c.billingBackupCancel); await dialog.waitFor({state: 'detached'});
    await removeKey('Office').click(); assert.deepEqual(await says(), passkey, unread);
    assert.equal(await page.locator('.passkeys [role=alert], .authenticator [role=alert], #owner-transfer-section [role=alert]').count(), 0, 'a read the person did not ask for reports nothing on the page');
    await press(c.passkeyRemove); await page.waitForFunction(() => !(window as any).app.action?.sending); assert.equal(writes.length, 1);
  });
});

test('a slow first read of the transfers does not hide the warning', () => account({keys: [key(1, 'Office'), key(2)], app: true, offers: [offer('pending')]}, async ({page, cloud, removeKey, says}) => {
  let release = () => {}; cloud.held = new Promise(resolve => { release = resolve; });
  const asked = page.waitForRequest('**/owner-transfers'); await page.evaluate(() => { void (window as any).app.transfers.load(); }); await asked; await page.waitForTimeout(50); cloud.held = undefined;
  await removeKey('Office').click(); assert.deepEqual(await says(), [signIn.en.others, signIn.en.transfer]); release();
}));

test('answers that come after the page or the account changed are dropped', () => account({keys: [key(1, 'Office')], app: true, offers: []}, async ({page, cloud, dialog, removeKey}) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  let release = () => {}; cloud.held = new Promise(resolve => { release = resolve; });
  await removeKey('Office').click(); await page.getByRole('dialog').waitFor();
  await page.evaluate(() => { const {app} = window as any; for (const read of [app.passkeys, app.authenticator, app.transfers]) read.account('other'); app.navigate('/account/venues'); });
  release(); await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => { const {passkeys, authenticator, transfers, action} = (window as any).app; return [passkeys.passkeys.length, authenticator.status ?? null, transfers.data.offers.length, action ?? null]; }), [0, null, 0, null]);
  assert.deepEqual([await dialog.count(), errors], [0, []]);
}));

test('a refused authenticator removal says only what failed in the window', () =>
  account({keys: [], app: true}, async ({page, removeApp, dialog, press, c}) => {
    await removeApp.click();
    for (const [status, message] of [[408, 'This request was interrupted.'], [413, 'This request’s size wasn’t accepted.'], [415, 'This request arrived in an unsupported format.']] as const) {
      await page.route('**/authenticator/remove', route => route.fulfill({status, json: {error: 'invalid_input'}}), {times: 1});
      await press(c.factorRemove);
      await dialog.getByRole('alert').getByText(message, {exact: true}).waitFor();
    }
  }));

test('a press that has to wait says so, not what an earlier try came to', async () => {
  for (const act of ['key', 'app'] as const) await account({keys: [key(1, 'Office')], app: true, offers: [], remove: 'refused'}, async ({page, c, writes, dialog, removeKey, removeApp, press}) => {
    const [name, first] = act === 'key' ? [c.passkeyRemove, c.requestFailed] : [c.factorRemove, c.factorCheckSettings];
    await (act === 'key' ? removeKey('Office') : removeApp).click(); await press(name); await dialog.getByRole('alert').getByText(first, {exact: true}).waitFor();
    await press(name); await dialog.getByRole('alert').getByText(c.limited, {exact: true}).waitFor(); assert.equal(writes.length, 1);
    assert.equal(await dialog.getByRole('alert').getByText(first, {exact: true}).count(), 0); assert.equal(await page.locator('.action-window').count(), 1);
  });
});

const factorKeys = {activeKeyId: 'browser', keys: {browser: 'ac'.repeat(32)}};
/** A signed-in owner on the real server, whose passkeys, app and codes are rows. */
async function realOwner(run: (owner: Awaited<ReturnType<typeof realPage>>) => Promise<void>) {
  const f = await startPortalFixture(undefined, undefined, {keys: factorKeys, policy});
  try { await run(await realPage(f)); } finally { await f.close(); }
}
async function realPage(f: Awaited<ReturnType<typeof startPortalFixture>>) {
  const c = translations.en, context = await f.browser.newContext({locale: 'en', viewport: {width: 1280, height: 900}}), signup = new SignupStore(f.db.pool, f.db.outbox);
  async function person(name: string) {
    const email = `${name}-${randomUUID()}@example.test`; await signup.request(email);
    const mail = f.db.outbox.open((await f.db.pool.query("SELECT * FROM email_outbox WHERE kind='verification' ORDER BY created_at DESC LIMIT 1")).rows[0]); assert.ok('token' in mail);
    return {...await signup.complete(mail.token, {password, organisationName: name, legalBusinessName: name, countryCode: 'ES'}), email};
  }
  const owner = await person('owner'), id = owner.accountId;
  assert.equal((await contextSignIn(f, context, owner.email, password)).status(), 200);
  const page = await context.newPage(); page.setDefaultTimeout(7000);
  const passkeys = async (count: number) => {
    await f.db.pool.query('INSERT INTO cloud_passkey_users(account_id,user_handle) VALUES($1,$2)', [id, Buffer.alloc(32, randomUUID())]);
    const ids = Array.from({length: count}, () => randomUUID());
    for (const [index, passkey] of ids.entries()) await f.db.pool.query(`INSERT INTO cloud_passkeys(id,account_id,credential_id,public_key,counter,device_type,backed_up,created_at)
      VALUES($1,$2,$3,$4,0,'multiDevice',true,clock_timestamp()+$5*interval '1 millisecond')`, [passkey, id, Buffer.from(passkey).toString('base64url'), Buffer.from([1, 2, 3]), index]);
    return ids;
  };
  const app = () => f.db.pool.query(`INSERT INTO cloud_authenticator_factors(account_id,version,secret_generation,secret_envelope) VALUES($1,1,$2,$3)
    ON CONFLICT(account_id) DO UPDATE SET version=1,secret_generation=excluded.secret_generation,secret_envelope=excluded.secret_envelope`,
    [id, randomUUID(), encryptFactorSecret('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', factorKeys, {accountId: id, version: 1, purpose: 'active'})]);
  const recoveryCodes = async () => { const client = await f.db.pool.connect(); try { await createAccountRecoveryCodes(client, id); } finally { client.release(); } };
  const count = async (sql: string) => Number((await f.db.pool.query(`SELECT count(*) FROM ${sql}`, [id])).rows[0].count);
  const dialog = page.locator('.action-window');
  return {f, c, id, owner, person, context, page, dialog, passkeys, app, recoveryCodes, count,
    go: async () => { await prepareBrowserActionWindow(f, context); await page.goto(`${f.origin}/account/settings#lang=en`); await page.locator('.passkey-list li').first().waitFor(); await page.locator('.authenticator').getByRole('button').first().waitFor(); await prepareBrowserActionWindow(f, context); },
    ask: async (n: number) => { await page.getByRole('button', {name: `${c.passkeyRemove} · Passkey ${n}`, exact: true}).click(); await windowButton(page, c.passkeyRemove).waitFor(); await page.waitForFunction(() => !document.querySelector('.action-window')?.textContent?.includes('Please wait')); return (await dialog.locator('p').allTextContents()).map(text => text.trim()); },
    confirm: async () => { await windowButton(page, c.passkeyRemove).click(); await page.locator('#passkey-feedback').getByText(c.passkeyRemoved, {exact: true}).waitFor(); await dialog.waitFor({state: 'detached'}); }};
}

test('removing a passkey cancels a transfer on the server, and the page and the next window know', () => realOwner(async ({f, c, id, owner, person, context, page, dialog, passkeys, go, ask, confirm}) => {
  await passkeys(3); const next = await person('next'), section = page.locator('#owner-transfer-section');
  const sent = await f.db.pool.query(`INSERT INTO owner_transfers(id,organisation_id,sender_id,recipient_id,sender_email,recipient_email,recipient_needs_enrolment,locale)
    VALUES($1,$2,$3,$4,$5,$6,false,'en')`, [randomUUID(), owner.organisationId, id, next.accountId, owner.email, next.email]); assert.equal(sent.rowCount, 1);
  const states = async () => (await f.db.pool.query('SELECT state FROM owner_transfers WHERE sender_id=$1', [id])).rows.map(row => row.state);
  await go(); await closeAccountSettings(page, c);await openBusiness(page, c); await section.getByText(c.transferPending, {exact: true}).waitFor();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/account/session', async route => { await held; await route.fallback(); }, {times: 1});
  const check = page.waitForRequest('**/api/account/session');
  try {
    await openAccountSettings(page, c); await check;
    assert.equal(await page.getByRole('button', {name: c.passkeyRemove + ' · Passkey 1', exact: true}).isDisabled(), true);
  } finally { release(); }
  assert.deepEqual(await ask(1), [signIn.en.others, signIn.en.transfer]); assert.deepEqual(await states(), ['pending']);
  await confirm(); assert.deepEqual(await states(), ['cancelled']);
  await closeAccountSettings(page, c);await openBusiness(page, c);
  await page.getByText(c.transferHistory, {exact: true}).click();
  await section.getByText(c.transferCancelled, {exact: true}).waitFor(); assert.equal(await section.getByText(c.transferPending, {exact: true}).count(), 0);
  await openAccountSettings(page, c);
  await prepareBrowserActionWindow(f, context); assert.deepEqual(await ask(1), [signIn.en.others]); await windowButton(page, c.billingBackupCancel).click(); await dialog.waitFor({state: 'detached'});
}));

test('a passkey removed in another browser is not counted as one of the others', () => realOwner(async ({f, owner, context, page, passkeys, go, ask, confirm, count}) => {
  const [, second] = await passkeys(2); await go();
  const other = await f.browser.newContext();
  try {
    assert.equal((await contextSignIn(f, other, owner.email, password)).status(), 200); await prepareBrowserActionWindow(f, other);
    const csrf = (await other.cookies()).find(cookie => cookie.name === 'cloud_csrf')?.value; assert.ok(csrf);
    assert.equal((await other.request.post(`${f.origin}/api/account/passkeys/remove`, {headers: {origin: f.origin, 'x-csrf-token': csrf}, data: {id: second}})).status(), 204);
  } finally { await other.close(); }
  assert.equal(await page.locator('.passkey-list li').count(), 2, 'the page has not noticed'); await prepareBrowserActionWindow(f, context);
  assert.deepEqual(await ask(1), [signIn.en.neither]); await confirm(); assert.equal(await count('cloud_passkeys WHERE account_id=$1'), 0);
}));

test('an app removed elsewhere is not offered as the way in, and the loss of the codes is said', () => realOwner(async ({f, id, page, passkeys, app, recoveryCodes, go, ask, confirm, count}) => {
  await passkeys(1); await app(); await recoveryCodes(); await go(); await page.locator('.authenticator').getByText('Recovery codes 10 left', {exact: true}).waitFor();
  await page.locator('#edit-authenticator').click();
  await page.keyboard.press('Escape');
  // The app's own removal ends every session; its row alone leaves this page open.
  await f.db.pool.query('UPDATE cloud_authenticator_factors SET version=version+1,secret_envelope=NULL,secret_generation=NULL WHERE account_id=$1', [id]);
  assert.deepEqual(await ask(1), [`${signIn.en.neither} ${signIn.en.codesEnd}`]); await confirm();
  assert.equal(await count('cloud_factor_recovery_codes WHERE account_id=$1 AND consumed_at IS NULL'), 0);
  assert.equal(await page.locator('.authenticator').getByRole('button', {name: translations.en.factorRemove, exact: true}).count(), 0);
}));

// Cancellation in another tab cannot exercise this page's removal callback.
async function removeDuringSetup(page: import('playwright').Page) {
  await page.locator('.passkey-list wt-button[aria-label$=" · Passkey 1"]').dispatchEvent('click');
}

test('removing a passkey drops the app set-up that the server has cancelled, and rereads the codes left', () => realOwner(async ({f, c, id, context, page, passkeys, app, recoveryCodes, go, confirm, count}) => {
  await passkeys(2); await app(); await recoveryCodes(); await go();
  await page.locator('#edit-authenticator').click();
  await page.getByRole('button', {name: c.factorReplace, exact: true}).click(); await page.locator('.factor-secret').waitFor();
  assert.equal(await count('cloud_factor_enrolments WHERE account_id=$1 AND consumed_at IS NULL'), 1); await prepareBrowserActionWindow(f, context);
  await removeDuringSetup(page);
  await f.db.pool.query('UPDATE cloud_factor_recovery_codes SET consumed_at=clock_timestamp() WHERE account_id=$1 AND code_hash=(SELECT min(code_hash) FROM cloud_factor_recovery_codes WHERE account_id=$1)', [id]);
  await confirm(); assert.equal(await count('cloud_factor_enrolments WHERE account_id=$1 AND consumed_at IS NULL'), 0);
  await page.locator('.factor-secret').waitFor({state: 'detached'}); assert.equal(await page.locator('.authenticator canvas').count(), 0);
  await page.locator('.authenticator').getByText('Recovery codes 9 left', {exact: true}).waitFor();
}));

test('after losing both replies the next removal check clears the cancelled app setup', () => realOwner(async ({f, c, context, page, dialog, passkeys, app, go}) => {
  await passkeys(2); await app(); await go();
  await page.locator('#edit-authenticator').click();
  await page.getByRole('button', {name: c.factorReplace, exact: true}).click();
  await page.locator('.factor-secret').waitFor();
  await prepareBrowserActionWindow(f, context);
  await removeDuringSetup(page);
  let writes = 0;
  await page.route('**/api/account/passkeys/remove', async route => {
    writes++;
    assert.ok((await route.fetch()).ok());
    await page.route('**/api/account/passkeys', r => r.abort(), {times: 1});
    await route.abort();
  });
  await windowButton(page, c.passkeyRemove).click();
  await dialog.getByText(c.passkeyChangeUncertain, {exact: true}).waitFor();
  await windowButton(page, c.billingBackupCancel).click();
  await dialog.waitFor({state: 'detached'});
  await removeDuringSetup(page);
  await page.locator('.passkey-list li').nth(1).waitFor({state: 'detached'});
  assert.equal(await page.locator('.factor-secret').count(), 0);
  await page.locator('#passkey-feedback').getByText(c.passkeyRemoved, {exact: true}).waitFor();
  assert.equal(writes, 1);
}));

test('an older passkey list cannot change how the window says you will sign in', () => account({keys: [key(1)], app: true, offers: []}, async ({page, cloud, removeApp, says}) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/account/passkeys', async route => {
    await held;
    await route.fulfill({json: {passkeys: [key(1)]}});
  }, {times: 1});
  const started = page.waitForRequest('**/passkeys');
  const loading = page.evaluate(() => (window as any).app.passkeys.load());
  await started;
  cloud.keys = [];
  try {
    await removeApp.click();
    assert.ok((await says()).join(' ').includes(signIn.en.codesEnd));
  } finally { release(); await loading; }
  assert.ok((await says()).join(' ').includes(signIn.en.codesEnd));
}));

test('two keys from the same provider show the date added in the question', () =>
  account({keys: [key(1, 'Office'), {...key(2, 'Office'), createdAt: '2026-10-25T12:00:00Z'}], app: true}, async ({page, removeKey, says}) => {
    await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'));
    await removeKey('Office, added 25 Oct').click(); await says();
    assert.equal(await page.getByRole('dialog', {name: 'Remove the passkey Office, added 25 Oct?', exact: true}).count(), 1);
  }));

test('an unnamed key uses its current number after the list changes', () =>
  account({keys: [key(1), key(2)], app: true}, async ({page, cloud, removeKey, says}) => {
    cloud.keys = [key(2)];
    await removeKey('Passkey 2').click(); await says();
    assert.equal(await page.getByRole('dialog', {name: 'Remove Passkey 1?'}).count(), 1);
  }));

test('the removal window announces the consequences after reading the account', () =>
  account({keys: [key(1, 'Office')], app: true, offers: [offer('pending')]}, async ({dialog, removeKey, says}) => {
    await removeKey('Office').click(); await says();
    assert.ok((await dialog.getByRole('status').allTextContents()).some(text => text.includes(signIn.en.transfer)));
    assert.equal(await dialog.locator("p").first().evaluate(p => getComputedStyle(p).marginTop), "0px");
  }));

test('Try again shows the cancelled transfer after a lost removal and list reply', () =>
  account({keys: [key(1, 'Office')], app: true, offers: [offer('pending')], remove: 'lost'}, async ({page, cloud, c, writes, dialog, removeKey, says, press}) => {
    await removeKey('Office').click(); await says();
    await page.route('**/api/account/passkeys', route => route.abort(), {times: 1});
    await press(c.passkeyRemove);
    await dialog.getByText(c.passkeyChangeUncertain, {exact: true}).waitFor();
    await press(c.billingBackupCancel);
    await dialog.waitFor({state: 'detached'});
    cloud.offers = [offer('cancelled')];
    const reads: string[] = [];
    page.on("request", request => reads.push(new URL(request.url()).pathname));
    await page.locator('.passkeys').getByRole('button', {name: c.retry}).click();
    await page.getByText(c.passkeyRemoved, {exact: true}).waitFor();
    await closeAccountSettings(page, c);await openBusiness(page, c);
    await page.getByText(c.transferHistory, {exact: true}).click();
    await page.locator('#owner-transfer-section').getByText(c.transferCancelled, {exact: true}).waitFor();
    assert.ok(reads.includes("/api/account/session"));
    assert.equal(writes.length, 1);
  }));

test('the question keeps the name while waiting for the session after removal', () =>
  account({keys: [key(1, 'Office')], app: true}, async ({page, c, removeKey, press, says}) => {
    await removeKey('Office').click(); await says();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/account/session', async route => { await held; await route.fallback(); });
    const check = page.waitForRequest('**/api/account/session');
    try {
      await press(c.passkeyRemove); await check;
      assert.equal(await page.getByRole('dialog', {name: 'Remove the passkey Office?'}).count(), 1);
    } finally { release(); }
    await page.locator('.action-window').waitFor({state: 'detached'});
  }));

test('a failed passkey refresh keeps the successful list that arrives later', () =>
  account({keys: [key(1)], app: true}, async ({page, cloud, removeApp, says}) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/account/passkeys', async route => {
      await held;
      await route.fulfill({json: {passkeys: [key(2, 'Office')]}});
    }, {times: 1});
    const started = page.waitForRequest('**/passkeys');
    const loading = page.evaluate(() => (window as any).app.passkeys.load());
    await started; cloud.keys = undefined;
    try { await removeApp.click(); await says(); } finally { release(); await loading; }
    assert.ok((await page.locator('.passkey-list').textContent())?.includes('Office'));
  }));

test('a sender without an app or passkey sees both transfer warnings', () =>
  account({keys: [], app: false, offers: [offer('pending')]}, async ({page,c}) => {
    assert.equal(await page.getByText(c.passkeyTransferWarning).isVisible(),true);
    assert.equal(await page.getByText(c.factorTransferWarning).isVisible(),true);
  }));

test('a forbidden removal leaves the refusal only in the window', () =>
  account({keys: [key(1,'Office')], app: true, offers: []}, async ({page,c,removeKey,removeApp,dialog,press}) => {
    for(const [button,label,endpoint,section] of [[removeKey('Office'),c.passkeyRemove,'passkeys','.passkeys'],[removeApp,c.factorRemove,'authenticator','.authenticator']] as const){
      await page.route('**/'+endpoint+'/remove',route=>route.fulfill({status:403,json:{error:'forbidden'}}));
      await button.click();await press(label);
      const error=dialog.getByRole('alert').filter({hasText:/\S/});await error.waitFor();
      assert.equal((await error.innerText()).trim(),c.staffHistoryUnverified);
      await press(c.billingBackupCancel);await dialog.waitFor({state:'detached'});
      assert.equal(await page.locator(section).getByText(c.staffHistoryUnverified,{exact:true}).count(),0);
    }
  }));

test('a lost password leaves the new sign-in session anonymous after Cloud confirms sign-out', () =>
  account({keys: [], app: false, offers: []}, async ({page,c}) => {
    await page.route('**/api/account/security/password',route=>route.abort());
    await page.route('**/api/account/session',route=>route.fulfill({status:401,json:{error:'unauthenticated'}}));
    await page.locator('#edit-password').click();
    await page.locator('input[name=newAccountPassword]').fill('A synthetic replacement password');
    await page.locator('#change-password').click();
    await page.getByText(c.credentialChangeUncertain,{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>(window as any).app.session.state.kind),'anonymous');
  }));

for (const locale of ['en', 'es'] as const) test(locale + ': verification names the change on Account', () =>
  account({locale, keys: [], app: locale === 'es', offers: []}, async ({page, c, dialog}) => {
    const en = locale === 'en';
    await page.route('**/api/account/action-proof', route => route.fulfill({json: {methods: [en ? 'email' : 'app'], freshUntil: null}}));
    for (const [button, name, kind, editApp] of [
      [page.locator('#change-password'), en ? 'Verify it’s you to change your password' : 'Verifica que eres tú para cambiar tu contraseña', 'password'],
      [page.locator('#change-email'), en ? 'Verify it’s you to change your email' : 'Verifica que eres tú para cambiar tu correo', 'email'],
      [page.getByRole('button', {name: c.passkeyAdd, exact: true}), en ? 'Verify it’s you to add a passkey' : 'Verifica que eres tú para añadir una llave de acceso'],
      [page.getByRole('button', {name: en ? c.factorEnable : c.factorReplace, exact: true}), en ? 'Verify it’s you to set up your authenticator' : 'Verifica que eres tú para cambiar tu autenticador', undefined, !en],
    ] as const) {
      if (kind) {
        await page.locator('#edit-' + kind).click();
        if (kind === 'password') await page.locator('input[name=newAccountPassword]').fill('A synthetic replacement password');
        else await page.locator('input[name=newAccountEmail]').fill('new@example.test');
      }
      if (editApp) await page.locator('#edit-authenticator').click();
      await button.click(); await dialog.getByRole('dialog').waitFor();
      assert.equal(await page.getByRole('dialog', {name, exact: true}).count(), 1, name);
      await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
      if (kind) await page.keyboard.press('Escape');
    }
  }));
