import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium, type Browser} from 'playwright';
import {translations} from '../src/locale.ts';
import type {ActionRequest, ActionResult} from '../src/action-window.ts';

// The page's own code over invented answers. The window is opened directly, on a venue's page, from its Select button.
const now = '2026-12-25T10:30:00.000Z', late = '2099-01-01T00:00:00.000Z', venue = '20000000-0000-4000-8000-000000000001';
const points = [0, 1].map(n => ({id: `1000000${n}-1111-4111-8111-111111111111`, capturedAt: new Date(Date.UTC(2026, 11, 25 - n, 2, 50)).toISOString(),
  verification: 'verified', retention: 'daily', expiresAt: late, protection: null}));
const words = {
  en: {heading: 'Remove the passkey “Office laptop”?', body: 'You will no longer be able to sign in with it.', confirm: 'Remove passkey'},
  es: {heading: '¿Quitar la clave de acceso «Portátil de la oficina»?', body: 'Ya no podrás iniciar sesión con ella.', confirm: 'Quitar clave de acceso'}};
type Result = 'throw' | 'done' | 'proof' | 'closed' | 'wait' | {error: string};
type Options = {danger?: boolean; proof?: false | 'any' | 'enrolled'; ask?: boolean; after?: string; results?: Result[]; again?: boolean};
type Method = 'email' | 'app' | 'passkey' | 'recovery';
type Reply = {status: number; json?: unknown} | Promise<{status: number; json?: unknown}>;
const refused: Reply = {status: 403, json: {error: 'proof_required'}}, passkeyId = Buffer.from('synthetic-passkey').toString('base64'), challenge = 'c'.repeat(43);

// Checked by `pnpm typecheck`: without a window an error has nowhere else to go.
const quiet = {name: 'quiet', heading: () => '', confirm: () => '', proof: 'any', ask: false, run: async (): Promise<ActionResult> => 'done'} as const;
({...quiet, failed: () => {}}) satisfies ActionRequest;
({...quiet, ask: true}) satisfies ActionRequest;
// @ts-expect-error `failed` is missing.
({...quiet}) satisfies ActionRequest;

let browser: Browser, script: string, styles: string;
before(async () => {
  const bundle = await build({stdin: {contents: `
   import {html} from 'lit';
   import {applyTokens} from '@waitron-io/ui-core/tokens';
   import {PortalApp} from './src/app.ts';
   import {openAction,submitAction} from './src/action-window.ts';
   applyTokens(document.body);
   const app=window.app=new PortalApp(document.querySelector('#portal')),words=${JSON.stringify(words)};
   Object.assign(window,{runs:0,closes:0,offered:true,prepared:true,submitAction,openAction:({danger=true,proof=false,ask=true,after,results=['done'],opener,again}={})=>{
    if(!again)Object.assign(window,{runs:0,closes:0,failures:[],offered:true});
    return openAction(app,{name:'test',danger,proof,ask,verifyHeading:()=>app.copy.verifyRemovePasskey,heading:()=>words[app.locale].heading,body:()=>html\`<p>\${words[app.locale].body}</p>\`,confirm:()=>words[app.locale].confirm,opener,
     run:()=>{window.runs++;const result=results.shift();if(result==='throw')return Promise.reject(new Error('private detail'));return result==='wait'?new Promise(resolve=>{window.finish=resolve;}):Promise.resolve(result);},
     valid:()=>window.offered,...ask&&{ready:()=>window.prepared},closed:()=>{window.closes++;},failed:error=>{window.failures.push(error);},...after&&{after:()=>document.querySelector(after)}});
   }});
  `, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
  script = bundle.outputFiles[0]!.text;
  styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  browser = await chromium.launch({headless: true});
});
after(() => browser?.close());

async function open({locale = 'en', from = 'select', section = '/backups', unsupported = false, methods = ['app', 'recovery'], fresh = null, checks = []}:
  {locale?: 'en' | 'es'; from?: 'select' | 'own'; section?: string; unsupported?: boolean; methods?: Method[]; fresh?: string | null; checks?: Reply[]} = {}) {
  const c = translations[locale], cloud = {session: {status: 200, json: {accountId: 'owner', expiresAt: late} as Record<string, unknown>}, installations: [] as Record<string, unknown>[], methods, fresh};
  const calls: {path: string; body: any}[] = [];
  const context = await browser.newContext({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height: 900}}), page = await context.newPage();
  page.setDefaultTimeout(4000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const {authenticatorId} = await cdp.send('WebAuthn.addVirtualAuthenticator', {options: {protocol: 'ctap2', transport: 'internal',
    hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}});
  await cdp.send('WebAuthn.addCredential', {authenticatorId, credential: {credentialId: passkeyId, isResidentCredential: true, rpId: 'portal.test',
    userHandle: 'b3duZXI=', signCount: 1, privateKey: generateKeyPairSync('ec', {namedCurve: 'P-256'}).privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64')}});
  await page.clock.install({time: new Date(now)});
  const installation = {installationId: venue, venueId: venue, organisationId: venue, legalBusinessId: venue, environment: 'production',
    revision: 0, revokedAt: null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true,
    overview: {organisationName: 'Sol SL', businessName: 'Sol SL', venueName: 'Café Sol', countryCode: 'ES', latestSnapshotAt: points[0]!.capturedAt, verifiedSnapshotAt: points[0]!.capturedAt},
    services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'ready', health: 'healthy', failure: null, observedAt: now})),
    monitoring: {enabled: false, fresh: false, checkedAt: null, incidents: [], remoteChecks: null}};
  cloud.installations = [installation];
  await page.route('https://portal.test/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/account', '');
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
    if (path === '/session' || path === '/session/activity') return route.fulfill(cloud.session);
    if (path === '/logout') { cloud.session = {status: 401, json: {error: 'credentials_invalid'}}; return route.fulfill({status: 204}); }
    if (path.startsWith('/action-proof')) calls.push({path, body: route.request().postDataJSON()});
    if (path === '/action-proof') return route.fulfill({json: {methods: cloud.methods, freshUntil: cloud.fresh}});
    if (path === '/action-proof/passkey/options') return route.fulfill({json: {ceremonyId: venue, options: {challenge: 'YWJj', rpId: 'portal.test', userVerification: 'required'}}});
    if (path === '/action-proof/email' && cloud.methods[0] !== 'email') return route.fulfill(await refused);
    if (path === '/action-proof/email') return route.fulfill({json: {challengeToken: challenge, expiresAt: late, email: 'ana@example.test'}});
    if (['/action-proof/factor', '/action-proof/email/verify', '/action-proof/passkey/verify'].includes(path)) {
      const reply = await (checks.shift() ?? {status: 204});
      if (reply.status === 204) cloud.fresh = late;
      return route.fulfill(reply);
    }
    if (path === '/installations') return route.fulfill({json: {installations: cloud.installations}});
    if (path === '/backups/list') return route.fulfill({json: {venueId: venue, points, nextCursor: null, defaultPointId: null, exportAvailable: true, deletionAvailable: true, continuousRecovery: null}});
    return route.fulfill({status: 503, json: {error: 'unavailable'}});
  });
  if (unsupported) await page.addInitScript(() => { Object.defineProperty(window, 'PublicKeyCredential', {value: undefined}); });
  await page.goto('https://portal.test/account/venues/' + venue + section);
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: script});
  await page.waitForFunction(() => !!(window as any).app.installations.loaded);
  if (!section || section === '/backups') await page.waitForFunction(() => !!(window as any).app.backups.page);
  // An opener that the test can take away without upsetting the page's own drawing.
  if (from === 'own') await page.evaluate(() => { const opener = document.createElement('button'); opener.id = 'own'; opener.textContent = 'Own opener'; document.body.append(opener); });
  const opener = from === 'own' ? page.locator('#own') : page.getByRole('button', {name: c.selectFiles, exact: true});
  // The window's words and buttons are slotted into its dialog, which a role locator does not follow.
  const dialog = page.locator('.action-window'), button = (name: string) => dialog.getByRole('button', {name, exact: true});
  const said = (name: 'runs' | 'closes') => page.evaluate(name => (window as any)[name] as number, name);
  const focused = () => page.evaluate(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    return e === document.body ? 'nowhere' : (e?.getRootNode() as ShadowRoot).host?.textContent?.trim() ?? e?.textContent?.trim(); });
  const field = dialog.locator('wt-input[name=actionProofCode]');
  return {page, c, w: words[locale], cloud, calls, dialog, field, box: field.locator('input'), email: button(c.actionProofEmail),
    sent: (path: string) => calls.filter(call => call.path === '/action-proof/' + path).map(call => call.body),
    failures: () => page.evaluate(() => (window as any).failures as string[]),
    cancelNext: () => page.evaluate(() => { const get = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = () => { navigator.credentials.get = get; return Promise.reject(new DOMException('Cancelled', 'NotAllowedError')); }; }),
    /** Presses without waiting for a window, as an action with no question of its own may never draw one. */
    start: async (options: Options) => { await opener.focus(); await page.evaluate(options => { void (window as any).openAction(options); }, options); },
    idle: () => page.waitForFunction(() => { const {action, actionProof} = (window as any).app; return !action?.sending && !actionProof.pending; }),
    opener, focused, confirm: dialog.locator('[data-confirm]').getByRole('button'), cancel: button(c.billingBackupCancel), runs: () => said('runs'), closes: () => said('closes'),
    ask: async (options: Options = {}) => { await opener.focus(); await page.evaluate(options => (window as any).openAction(options), options); await page.getByRole('dialog').waitFor(); },
    finish: (result: Result) => page.evaluate(result => (window as any).finish(result), result),
    press: async () => { await button(words[locale].confirm).click(); await page.waitForFunction(() => (window as any).runs > 0); },
    // The keyboard moves only after the drawn control's own update.
    keyboard: async (place: string, message?: string) => { await page.waitForTimeout(50); assert.equal(await focused(), place, message); },
    close: () => context.close()};
}
type Opened = Awaited<ReturnType<typeof open>>;
const inField = ({field}: Opened) => field.evaluate(e => e.matches(':focus-within'));

test('a red window opens with the keyboard on Cancel, and Enter there changes nothing', async () => {
  const app = await open(), {page, c, w, ask, dialog, focused, runs, closes} = app;
  await ask(); assert.equal(await focused(), c.billingBackupCancel);
  assert.equal(await page.getByRole('dialog', {name: w.heading, exact: true}).count(), 1);
  assert.deepEqual([await dialog.getByText(w.body, {exact: true}).count(), await dialog.locator('wt-button[variant=danger]').count()], [1, 1]);
  await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'});
  await app.keyboard(c.selectFiles); assert.deepEqual([await runs(), await closes()], [0, 1]);
  await app.close();
});

test('an asking window that is not red opens on Cancel too, so a second Enter never confirms', async () => {
  const {ask, dialog, focused, c, page, runs, close} = await open();
  await ask({danger: false}); assert.equal(await focused(), c.billingBackupCancel); assert.equal(await dialog.locator('wt-button[variant=primary]').count(), 1);
  await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 0);
  await close();
});

test('closing the automatic prompt leaves the keyboard on Use a passkey', async () => {
  const app = await open({methods: ['passkey']}); await app.cancelNext(); await app.start({ask: false, proof: 'any', danger: false}); await app.page.getByRole('dialog').waitFor(); await app.idle();
  await app.keyboard(app.c.actionProofPasskey, 'retry after cancellation');
  assert.equal(await app.dialog.getByRole('status').count(), 0);
  await app.cancelNext(); await app.dialog.getByRole('button', {name: app.c.actionProofPasskey}).click();
  await app.dialog.getByRole('status').filter({hasText: app.c.passkeyCancelled}).waitFor();
  await app.close();
});

for (const alternative of [false, true]) test(`without browser passkey support, ${alternative ? 'a recovery code works' : 'only Cancel is offered'}`, async () => {
  const app = await open({unsupported: true, methods: alternative ? ['passkey', 'recovery'] : ['passkey']});
  const {dialog, c, box} = app;
  try {
    await app.ask({ask: false, proof: 'any'});
    assert.equal(await dialog.getByRole('button', {name: c.actionProofPasskey}).count(), 0);
    if (alternative) {
      assert.equal(await dialog.getByRole('alert').count(), 0);
      assert.equal(await inField(app), true);
      await app.page.clock.fastForward(800);
      await box.fill('11111111-22222222-33333333-44444444'); await box.press('Enter');
      await dialog.waitFor({state: 'detached'});
      assert.equal(await app.runs(), 1);
    } else {
      assert.equal(await dialog.getByRole('alert').innerText(), c.passkeyUnavailable);
      assert.equal(await dialog.getByRole('button').count(), 1);
      await app.keyboard(c.billingBackupCancel);
      await app.cancel.click(); assert.equal(await app.runs(), 0);
    }
  } finally { await app.close(); }
});

test('after closing the prompt you can choose a code or return to the passkey', async () => {
  const app = await open({methods: ['passkey', 'app', 'recovery']});
  const {dialog, c, box, field, runs, sent, idle} = app;
  await app.cancelNext(); await app.start({ask: false, proof: 'any'}); await idle();
  assert.equal(await field.count(), 0);
  const code = dialog.getByRole('button', {name: 'Use a code', exact: true});
  await code.click();
  assert.equal(await app.page.getByRole('dialog', {name: words.en.heading, exact: true}).count(), 1);
  assert.equal(await field.getByLabel('Authenticator code or recovery code').count(), 1);
  await box.fill('123456');
  await dialog.getByRole('button', {name: c.actionProofPasskey, exact: true}).click();
  await code.click(); assert.equal(await box.inputValue(), '');
  await app.page.clock.fastForward(800);
  await box.fill('654321'); await box.press('Enter'); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([sent('passkey/options').length, sent('factor'), await runs()], [1, [{kind: 'totp', code: '654321'}], 1]);
  await app.close();
});

test('a window that is not ready sends nothing, and keeps the keyboard when that changes', async () => {
  const prepare = (page: Opened['page'], prepared: boolean) => page.evaluate(prepared => { const w = window as any; w.prepared = prepared; w.app.draw(); }, prepared);
  const app = await open(), {page, c, w, ask, confirm, dialog, runs} = app;
  await prepare(page, false); await ask();
  assert.equal(await confirm.isDisabled(), true); await app.keyboard(c.billingBackupCancel);
  await page.evaluate(() => { const w = window as any; return w.submitAction(w.app); }); assert.equal(await runs(), 0);
  await prepare(page, true); assert.equal(await confirm.isEnabled(), true); await app.keyboard(c.billingBackupCancel);
  await page.keyboard.press('Tab'); await app.keyboard(w.confirm); await prepare(page, false); await app.keyboard(c.billingBackupCancel);
  await prepare(page, true); await confirm.click(); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  await app.close();

  const code = await open(); await code.ask({proof: 'any'}); await code.confirm.click(); await prepare(code.page, false); await code.box.waitFor(); await code.idle();
  await code.page.clock.fastForward(800);
  await code.page.waitForTimeout(50); assert.equal(await inField(code), true); await code.page.keyboard.type('123456'); await code.page.keyboard.press('Enter');
  await code.page.waitForTimeout(50); assert.deepEqual([await code.runs(), code.sent('factor').length, await inField(code)], [0, 0, true]);
  await prepare(code.page, true); assert.equal(await inField(code), true); await code.page.keyboard.press('Enter');
  await code.dialog.waitFor({state: 'detached'}); assert.deepEqual([await code.runs(), code.sent('factor').length], [1, 1]);
  await code.close();

  // Not ready any more by the time the check is made.
  let answer = (_: {status: number}) => {}; const late = await open({checks: [new Promise(resolve => { answer = resolve; })]});
  await late.ask({proof: 'any'}); await late.confirm.click(); await late.box.fill('123456'); await late.confirm.click(); await prepare(late.page, false); answer({status: 204});
  await late.idle(); assert.deepEqual([await late.runs(), await late.dialog.count()], [0, 1]); await late.keyboard(c.billingBackupCancel); await late.close();
});

test('a double click on the red button runs the action once', async () => {
  const {page, ask, confirm, cancel, dialog, runs, finish, closes, close} = await open({section: '/remove', from: 'own'});
  await ask({results: ['wait', 'done']}); await confirm.dblclick();
  assert.deepEqual([await confirm.isDisabled(), await cancel.isDisabled(), await runs()], [true, true, 1]);
  await finish('done'); await dialog.waitFor({state: 'detached'}); assert.deepEqual([await runs(), await closes()], [1, 0]);
  // Before the page has drawn the button off.
  await ask({results: ['wait', 'done']}); await page.evaluate(() => { const {app, submitAction} = window as any; void submitAction(app); void submitAction(app); });
  assert.equal(await runs(), 1);
  await finish('done'); await dialog.waitFor({state: 'detached'});
  await ask({results: ['done', 'done']}); await confirm.dblclick(); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  await close();
});

test('Escape closes an idle window, and does nothing while sending', async () => {
  const app = await open(), {page, c, ask, press, dialog, runs, closes, finish} = app;
  await ask(); await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
  await app.keyboard(c.selectFiles); assert.deepEqual([await runs(), await closes()], [0, 1]);
  await ask({results: ['wait']}); await press();
  // Chromium lets a second Escape through where only the first is refused.
  for (let n = 0; n < 3; n++) await page.keyboard.press('Escape');
  await page.waitForTimeout(50);
  assert.deepEqual([await page.getByRole('dialog').isVisible(), await closes()], [true, 0]);
  await finish('done'); await dialog.waitFor({state: 'detached'}); assert.deepEqual([await runs(), await closes()], [1, 0]);
  await app.close();
});

const check = ({page}: Opened) => page.evaluate(() => (window as any).app.session.check({fresh: true}));
const reload = ({page}: Opened) => page.evaluate(() => (window as any).app.installations.load());
const leaving: Record<string, (app: Opened) => Promise<unknown>> = {
  'another page': ({page}) => page.evaluate(() => (window as any).app.navigate('/account')),
  'the Back button': ({page}) => page.evaluate(() => { history.replaceState(null, '', '/account'); dispatchEvent(new PopStateEvent('popstate')); }),
  'closing the page': ({page}) => page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pagehide')); }),
  'a list without this venue': app => { app.cloud.installations = []; return reload(app); },
  'signing out': ({page}) => page.evaluate(() => (window as any).app.logout()),
  'a session that ended': app => { app.cloud.session = {status: 401, json: {error: 'session_expired'}}; return check(app); },
  'a session that cannot be read': app => { app.cloud.session = {status: 503, json: {error: 'unavailable'}}; return check(app); },
  'another account': app => { app.cloud.session = {status: 200, json: {accountId: 'other', expiresAt: late}}; return check(app); },
  'a method that must be added first': app => { app.cloud.session = {status: 200, json: {accountId: 'owner', expiresAt: late, enrollmentRequired: true}}; return check(app); }};
test('leaving the page, signing out or changing account closes the window and never runs it', async () => {
  for (const [name, leave] of Object.entries(leaving)) {
    const app = await open(), {ask, dialog, runs, closes, page} = app;
    await ask(); await leave(app);
    assert.deepEqual([await dialog.count(), await runs(), await closes()], [0, 0, 1], name);
    if (name !== 'closing the page') await app.keyboard(await page.locator('h1').innerText(), name);
    await app.close();

    // Its late answer must not touch what is on screen by then.
    const sent = await open();
    await sent.ask({results: ['wait'], after: '.account-toggle'}); await sent.press(); await leave(sent);
    assert.equal(await sent.dialog.count(), 0, name); await sent.page.waitForTimeout(50);
    await sent.page.waitForFunction(() => {
      const {routeEntrySessionPending, installations, translationConsent, transfers, backups} = (window as any).app;
      return !routeEntrySessionPending && !installations.pending &&
          !translationConsent.pending && !transfers.pending && !backups.pending;
    });
    const before = await sent.focused(), drawn = await sent.page.locator('#portal').innerText();
    await sent.finish('done'); await sent.keyboard(before!, name);
    assert.deepEqual([await sent.dialog.count(), await sent.runs(), await sent.page.locator('#portal').innerText()], [0, 1, drawn], name);
    assert.equal(await sent.closes(), 0, `${name}: it went while its own action was being sent`);
    await sent.close();
  }
});

test('a section that this venue no longer has closes the window', async () => {
  const app = await open({section: '/remove', from: 'own'}), {page, cloud, ask, dialog, runs, closes} = app;
  await ask(); cloud.installations = [{...cloud.installations[0], canRevoke: false}]; await reload(app);
  assert.equal(await page.evaluate(() => location.pathname), '/account/venues/' + venue);
  assert.deepEqual([await dialog.count(), await runs(), await closes()], [0, 0, 1]); await app.keyboard(await page.locator('h1').innerText());
  await app.close();
});

test('a sign-out that fails has closed the window too', async () => {
  const {page, ask, dialog, runs, closes, close} = await open();
  await page.route('**/api/account/logout', route => route.fulfill({status: 503, json: {error: 'unavailable'}}));
  await ask(); await page.evaluate(() => (window as any).app.logout());
  assert.deepEqual([await dialog.count(), await runs(), await closes(), await page.evaluate(() => (window as any).app.error)], [0, 0, 1, 'logoutFailed']);
  await close();
});

test('the late answer of a window that was left does not close the next one', async () => {
  const {page, ask, press, dialog, finish, close} = await open();
  await ask({results: ['wait']}); await press(); await page.evaluate(() => (window as any).app.navigate(location.pathname));
  await page.evaluate(() => (window as any).openAction()); await page.getByRole('dialog').waitFor();
  await finish('done'); await page.waitForTimeout(50);
  assert.equal(await dialog.count(), 1);
  await close();
});

test('a session read again for the same account leaves the window alone', async () => {
  const app = await open(), {c, ask, dialog, closes} = app;
  await ask(); await check(app); await app.keyboard(c.billingBackupCancel); assert.deepEqual([await dialog.count(), await closes()], [1, 0]);
  await app.close();
});

test('a window whose subject is gone closes and sends nothing', async () => {
  const app = await open(), {page, c, ask, dialog, runs, closes, press, finish} = app;
  await ask(); await page.evaluate(() => { const w = window as any; w.offered = false; w.app.draw(); });
  await dialog.waitFor({state: 'detached'}); await app.keyboard(c.selectFiles); assert.deepEqual([await runs(), await closes()], [0, 1], 'the page was drawn again');
  await ask(); await page.evaluate(() => { const w = window as any; w.offered = false; return w.submitAction(w.app); });
  await dialog.waitFor({state: 'detached'}); await app.keyboard(c.selectFiles); assert.deepEqual([await runs(), await closes()], [0, 1], 'the press came first');
  // The action itself takes its subject away: that is success, not a closed window.
  await ask({results: ['wait'], after: '.account-toggle'}); await press(); await page.evaluate(() => { const w = window as any; w.offered = false; w.app.draw(); });
  assert.equal(await dialog.count(), 1); await finish('done'); await dialog.waitFor({state: 'detached'});
  await page.waitForFunction(() => document.activeElement?.matches('.account-toggle')); assert.equal(await closes(), 0);
  await app.close();
});

test('a refusal is red, above the buttons, and keeps the window and the keyboard', async () => {
  const app = await open(), {page, c, w, ask, press, confirm, dialog, runs, closes, finish} = app;
  await ask({results: ['wait', 'wait']}); await press(); assert.equal(await confirm.isDisabled(), true); await finish({error: 'requestFailed'});
  const line = dialog.getByRole('alert').filter({hasText: c.requestFailed}); await line.waitFor();
  assert.equal((await line.innerText()).trim(), c.requestFailed);
  const {y, height} = (await line.boundingBox())!; assert.ok(y + height <= (await confirm.boundingBox())!.y);
  const [red, green, blue] = (await line.evaluate(e => getComputedStyle(e).color)).match(/[\d.]+/g)!.map(Number); assert.ok(red! > 2 * green! && red! > 2 * blue!);
  await app.keyboard(w.confirm); assert.deepEqual([await runs(), await closes(), await confirm.isDisabled()], [1, 0, false]);
  await page.keyboard.press('Enter'); await page.waitForFunction(() => (window as any).runs === 2);
  assert.equal(await line.count(), 0, 'another try clears it'); await finish('done'); await dialog.waitFor({state: 'detached'});
  await app.close();
});

test('after success the keyboard goes to after(), the opener, or the title', async () => {
  const app = await open({from: 'own', section: ''}), {page, c, ask, press, dialog, closes} = app;
  const heading = await page.locator('h1').innerText(), succeed = async (options: Options) => { await ask(options); await press(); await dialog.waitFor({state: 'detached'}); };
  await page.locator('.fact-label').first().evaluate((e: HTMLElement) => { e.tabIndex = -1; });
  await succeed({after: '.fact-label'}); await app.keyboard(c.connection);
  await succeed({}); await app.keyboard('Own opener');
  await succeed({after: '.nowhere'}); await app.keyboard('Own opener');
  await succeed({results: ['closed'], after: '.fact-label'}); await app.keyboard('Own opener'); assert.equal(await closes(), 0);
  await ask(); await page.locator('#own').evaluate((e: HTMLButtonElement) => { e.disabled = true; }); await press(); await app.keyboard(heading, 'an opener that cannot take it');
  await page.locator('#own').evaluate((e: HTMLButtonElement) => { e.disabled = false; });
  await ask(); await page.locator('#own').evaluate(e => e.remove()); await press(); await app.keyboard(heading, 'an opener that has gone');
  await app.close();
});

test('Cancel and Escape put the keyboard on the title when the opener has gone', async () => {
  for (const key of ['Enter', 'Escape']) {
    const app = await open({from: 'own'}), {page, ask, dialog} = app;
    await ask(); await page.locator('#own').evaluate(e => e.remove()); await page.keyboard.press(key); await dialog.waitFor({state: 'detached'});
    await app.keyboard(await page.locator('h1').innerText(), key);
    await app.close();
  }
});

test('closing goes back to the pressed button, and does not scroll, where a click does not focus it', async () => {
  const app = await open({from: 'own'}), {page, opener, cancel, press, dialog} = app;
  await opener.evaluate((e: HTMLButtonElement) => { e.style.cssText = 'display:block;margin-block-start:2000px';
    // As in Safari.
    e.onclick = event => { e.blur(); void (window as any).openAction({opener: event.currentTarget}); }; });
  for (const [name, leave] of [['Cancel', () => cancel.click()], ['Escape', () => page.keyboard.press('Escape')], ['success', press]] as const) {
    await opener.click(); await page.getByRole('dialog').waitFor();
    const scrolled = await page.evaluate(() => scrollY); assert.ok(scrolled > 500);
    await leave(); await dialog.waitFor({state: 'detached'}); await app.keyboard('Own opener', name);
    assert.equal(await page.evaluate(() => scrollY), scrolled, name);
  }
  await app.close();
});

test('an action that throws reads as a refusal, and says nothing of the error anywhere', async () => {
  const app = await open(), {page, c, w, ask, press, dialog, runs} = app, logged: string[] = [];
  page.on('console', message => logged.push(message.text())); page.on('pageerror', error => logged.push(String(error)));
  await ask({results: ['throw', 'done']}); await press();
  await dialog.getByRole('alert').filter({hasText: c.requestFailed}).waitFor(); await app.keyboard(w.confirm);
  assert.equal(logged.some(text => text.includes('private detail')), false);
  await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 2);
  await app.close();
});

test('changing the language redraws the open window', async () => {
  const {page, ask, dialog, close} = await open();
  await ask(); await page.evaluate(() => (window as any).app.setLocale('es'));
  await page.getByRole('dialog', {name: words.es.heading, exact: true}).waitFor();
  assert.deepEqual([await dialog.getByText(words.es.body, {exact: true}).count(), await dialog.getByRole('button', {name: words.es.confirm, exact: true}).count(), await dialog.getByRole('button', {name: translations.es.billingBackupCancel, exact: true}).count()], [1, 1, 1]);
  await close();
});

test('both languages, themes and widths fit without sideways scrolling and pass axe', async () => {
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) {
    const {page, c, ask, press, dialog, confirm, cancel, close} = await open({locale}), name = `${locale}-${colorScheme}-${width}`;
    await page.emulateMedia({colorScheme}); await page.setViewportSize({width, height: 800});
    await ask({results: [{error: 'requestFailed'}]}); await page.evaluate(axe.source);
    const passes = async (state: string) => {
      assert.deepEqual(await page.evaluate(async () => (await (window as any).axe.run(document)).violations), [], `${name} ${state}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
      assert.equal(await dialog.evaluate(e => [...e.shadowRoot!.querySelectorAll('dialog, .body, .footer')].every(part => part.scrollWidth <= part.clientWidth)), true, `${name} ${state}`);
      const frame = (await page.getByRole('dialog').boundingBox())!;
      if (width === 1280) assert.equal(frame.width, 448, `${name} ${state}`);
      for (const box of [(await confirm.boundingBox())!, (await cancel.boundingBox())!]) assert.ok(box.x >= frame.x && box.x + box.width <= frame.x + frame.width, name);
      if (process.env.ACTION_WINDOW_PICTURES) await page.screenshot({path: `${process.env.ACTION_WINDOW_PICTURES}/${name}-${state}.png`});
    };
    await passes('open'); await press(); await dialog.getByRole('alert').filter({hasText: c.requestFailed}).waitFor(); await passes('refused');
    await close();
  }
});

test('a recent check asks for nothing', async () => {
  for (const proof of ['any', 'enrolled'] as const) {
    const {ask, field, confirm, dialog, runs, sent, idle, close} = await open({fresh: late});
    await ask({proof}); await idle(); assert.equal(await field.count(), 0);
    await confirm.click(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual([await runs(), sent('factor')], [1, []]);
    await close();
  }
});

test('an app code is checked, then the action runs once', async () => {
  const app = await open(), {page, c, ask, field, box, confirm, dialog, runs, closes, sent, idle} = app;
  await ask({proof: 'any'}); await idle();
  assert.equal(await field.count(), 0);
  await confirm.click(); await field.waitFor(); await idle(); await page.waitForTimeout(50); assert.equal(await inField(app), true);
  assert.equal(await dialog.getByText(app.w.body).count(), 0);
  assert.equal(await dialog.getByRole('button', {name: c.factorVerify}).count(), 1);
  assert.equal(await field.getByLabel(c.authOrRecovery).count(), 1);
  await box.fill('123 456'); await confirm.dblclick(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([sent('factor'), await runs(), await closes()], [[{kind: 'totp', code: '123456'}], 1, 0]);
  await app.keyboard(c.selectFiles);
  assert.equal(await page.evaluate(() => (window as any).app.actionProof.code), '');
  await app.close();
});

test('a refused change returns to its question and retry uses the successful check', async () => {
  const app = await open({methods: ['passkey', 'app']}), {page, c, w, dialog, box, confirm, cancel} = app;
  try {
    await app.cancelNext();
    await app.ask({proof: 'any', results: ['wait', 'done']});
    await confirm.click(); await dialog.getByRole('button', {name: c.useProofCode}).click(); await box.fill('123456'); await confirm.click();
    await page.waitForFunction(() => (window as any).runs === 1);
    assert.equal(await cancel.isDisabled(), true);
    assert.equal(await dialog.getByText(c.verifyRemovePasskey, {exact: true}).count(), 1);
    assert.equal(await dialog.getByRole('button', {name: c.factorVerify}).count(), 1);
    await app.finish({error: 'requestFailed'});
    await dialog.getByRole('alert').filter({hasText: c.requestFailed}).waitFor();
    assert.equal(await dialog.getByText(w.body).count(), 1);
    await dialog.getByRole('button', {name: w.confirm, exact: true}).click();
    await dialog.waitFor({state: 'detached'});
    assert.deepEqual([await app.runs(), app.sent('factor').length], [2, 1]);
  } finally { await app.close(); }
});

test('Enter in the code field presses the button, also twice', async () => {
  let answer!: (reply: {status: number}) => void;
  const {page, confirm, ask, box, dialog, runs, sent, idle, close} = await open({checks: [new Promise(resolve => { answer = resolve; })]});
  await ask({proof: 'any'}); await confirm.click(); await box.waitFor(); await idle(); await page.keyboard.type('123456');
  await page.clock.fastForward(800);
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await page.evaluate(() => { const {app, submitAction} = window as any; void submitAction(app); });
  assert.equal(await runs(), 0); answer({status: 204}); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([sent('factor'), await runs()], [[{kind: 'totp', code: '123456'}], 1]);
  await close();
});

test('a recovery code goes in the same field', async () => {
  const {ask, box, confirm, dialog, runs, sent, close} = await open(), code = '11111111-22222222-33333333-44444444';
  await ask({proof: 'enrolled'}); await confirm.click(); await box.fill(code); await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([sent('factor'), await runs()], [[{kind: 'recovery', code}], 1]);
  await close();
});

test('a wrong code stays on the field and runs nothing', async () => {
  const app = await open({checks: [refused]}), {page, c, ask, field, box, confirm, dialog, runs, idle, sent} = app;
  await ask({proof: 'any'}); await confirm.click(); await box.fill('123456'); await confirm.click();
  await field.getByText(c.connectCodeWrong, {exact: true}).waitFor(); await idle(); await page.waitForTimeout(50);
  assert.deepEqual([await inField(app), await runs(), await dialog.count(), sent('factor').length], [true, 0, 1, 1]);
  await page.keyboard.type('1'); assert.equal(await field.getByText(c.connectCodeWrong, {exact: true}).count(), 0, 'typing clears it');
  // An empty field turns the button off until something is typed.
  await box.fill(''); await confirm.click(); await field.locator('input[aria-invalid=true]').waitFor();
  assert.equal(await field.getByText(c.factorCodeRequired, {exact: true}).count(), 0); await idle(); await page.waitForTimeout(50);
  assert.deepEqual([await inField(app), await confirm.isDisabled(), await runs()], [true, true, 0]);
  await page.keyboard.type('654321'); await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  await app.close();
});

test('a check that cannot be made says so above the buttons and runs nothing', async () => {
  const app = await open({checks: [{status: 429, json: {error: 'rate_limited'}}]}), {c, ask, box, confirm, dialog, runs, idle} = app;
  await ask({proof: 'any'}); await confirm.click(); await box.fill('123456'); await confirm.click();
  await dialog.getByRole('alert').filter({hasText: c.limited}).waitFor(); await idle(); assert.deepEqual([await inField(app), await runs()], [true, 0]);
  await app.close();
});

test('a retry delay keeps the code and pauses both verification methods until it ends', async () => {
  const app = await open({methods: ['passkey', 'app']}), {page, c, ask, box, confirm, dialog, runs, idle} = app;
  await page.route('**/action-proof/factor', route => route.fulfill({status: 429, headers: {'Retry-After': '45'},
    json: {error: 'rate_limited'}}), {times: 1});
  await ask({proof: 'any'}); await app.cancelNext(); await confirm.click(); await idle();
  await dialog.getByRole('button', {name: c.useProofCode}).click();
  await box.fill('123456'); await confirm.click(); await idle();
  const other = dialog.getByRole('button', {name: c.actionProofPasskey});
  assert.deepEqual([await confirm.isDisabled(), await other.isDisabled(), await box.inputValue()], [true, true, '123456']);
  assert.match(await dialog.getByRole('status').innerText(), /You can try again in \d+ seconds\./);
  await page.clock.fastForward(46_000);
  assert.deepEqual([await confirm.isEnabled(), await other.isEnabled(), await dialog.getByRole('status').count()], [true, true, 0]);
  await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.equal(await runs(), 1);
  await app.close();
});

test('confirming prompts for a passkey and offers a code after refusal', async () => {
  const app = await open({methods: ['passkey', 'app', 'recovery'], checks: [refused]}), {page, c, ask, field, box, email, confirm, dialog, runs, sent, idle} = app;
  await ask({proof: 'any'}); await idle(); assert.deepEqual([await field.count(), await email.count(), sent('passkey/options').length], [0, 0, 0]);
  await app.keyboard(c.billingBackupCancel);
  await confirm.click(); await dialog.getByRole('button', {name: c.useProofCode}).waitFor(); await idle();
  await dialog.getByRole('alert').filter({hasText: c.passkeyNotAccepted}).waitFor(); await page.waitForTimeout(50);
  assert.deepEqual([sent('passkey/options').length, await runs(), await app.focused()], [1, 0, c.actionProofPasskey]);
  await dialog.getByRole('button', {name: c.useProofCode}).click(); await box.fill('123456'); await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([sent('factor'), await runs()], [[{kind: 'totp', code: '123456'}], 1]);
  await app.close();
  const good = await open({methods: ['passkey', 'app']});
  await good.ask({proof: 'enrolled'}); await good.confirm.click(); await good.dialog.waitFor({state: 'detached'});
  assert.deepEqual([good.sent('passkey/verify').length, await good.runs()], [1, 1]);
  await good.close();
});

test('a cancelled passkey prompt says so and can be tried again', async () => {
  const app = await open({methods: ['passkey']}), {c, ask, field, confirm, dialog, runs, idle, cancelNext} = app;
  await ask({proof: 'any'}); await cancelNext(); await confirm.click(); await idle(); await app.keyboard(c.actionProofPasskey);
  assert.equal(await dialog.getByRole('status').count(), 0); await cancelNext(); await confirm.click();
  await dialog.getByRole('status').filter({hasText: c.passkeyCancelled}).waitFor(); await idle(); await app.keyboard(c.actionProofPasskey);
  assert.deepEqual([await runs(), await field.count(), await dialog.getByRole('alert').filter({hasText: /\S/}).count()], [0, 0, 0]);
  await confirm.click(); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  await app.close();
});

test('only a Cloud refusal says the email code could not be sent', async () => {
  const app = await open({locale: 'es', methods: ['email']}), {page, c, dialog, email, idle} = app;
  await app.ask({ask: false, proof: 'any'});
  for (const reply of ['lost', 'gateway', 'limited'] as const) {
    await page.route('**/action-proof/email', route => reply === 'lost' ? route.abort()
      : reply === 'gateway' ? route.fulfill({status: 429, body: '<html>Unavailable</html>'})
      : route.fulfill({status: 429, json: {error: 'rate_limited'}}), {times: 1});
    await email.click(); await idle();
    assert.equal(await dialog.getByRole('alert').innerText(), reply === 'limited'
      ? `No se ha podido enviar el código. ${c.limited}` : c.requestFailed, reply);
  }
  await app.close();
});

test('the first 800 ms protect both Email a code and the newly shown code field', async () => {
  const app = await open({methods: ['email']}), {page, email, box, confirm, dialog} = app;
  try {
    await page.clock.pauseAt(new Date(Date.parse(now) + 60_000));
    await app.start({ask: false, proof: 'any'});
    await email.waitFor();
    await page.clock.fastForward(799);
    assert.equal(await email.evaluate(button => {
      (button as HTMLButtonElement).click();
      return !!(window as any).app.actionProof.pending;
    }), false);
    assert.equal(await email.isDisabled(), true);
    await page.clock.fastForward(1);
    await email.click();
    await box.fill('123456');
    await page.clock.fastForward(799);
    await box.press('Enter');
    assert.equal(await confirm.isDisabled(), true);
    await page.clock.fastForward(1);
    await box.press('Enter');
    await dialog.waitFor({state: 'detached'});
    assert.deepEqual([app.sent('email').length, app.sent('email/verify').length, await app.runs()], [1, 1, 1]);
  } finally { await app.close(); }
});

test('a failed resend leaves the first emailed code usable', async () => {
  const app = await open({methods: ['email']}), {page, c, ask, email, box, dialog, confirm, sent, idle} = app;
  await ask({proof: 'any'}); await confirm.click(); await email.click(); await box.fill('123456');
  await page.route('**/action-proof/email', route => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}}));
  await page.clock.fastForward(60_000);
  const resend = dialog.getByRole('button', {name: c.sendNewCode, exact: true});
  await resend.click(); await idle();
  assert.equal(await box.isVisible(), true);
  assert.equal(await box.inputValue(), '123456');
  assert.equal(await dialog.getByText(/ana@example/).count(), 0);
  assert.equal(await dialog.getByRole('alert').innerText(), `The new code could not be sent. ${c.requestFailed}`);
  assert.equal(await resend.isEnabled(), true);
  await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent('email/verify'), [{challengeToken: challenge, code: '123456'}]);
  await app.close();
});

test('an emailed code works where it is enough, and is not offered where it is not', async () => {
  for (const locale of ['en', 'es'] as const) {
    const app = await open({locale, methods: ['email'], checks: [refused]}), {page, c, ask, field, box, email, confirm, dialog, runs, sent, idle} = app;
    await ask({proof: 'any'}); await confirm.click(); await email.waitFor(); await idle(); await app.keyboard(c.actionProofEmail);
    assert.deepEqual([await confirm.count(), await field.count(), await dialog.getByText(c.pairEnrollment).count()], [0, 0, 0]);
    await email.click(); await field.waitFor(); await idle(); await page.waitForTimeout(50);
    assert.equal(await dialog.getByText(c.connectCodeSent.replace('{email}', 'ana@example.test'), {exact: true}).count(), 1);
    const waiting = dialog.getByRole('button', {name: locale === 'en' ? /^Send a new code in \d+ s$/ : /^Enviar un código nuevo en \d+ s$/});
    assert.equal(await waiting.count(), 1);
    assert.equal(await waiting.isDisabled(), true);
    await page.clock.fastForward(17_000);
    assert.equal(await dialog.getByRole('button', {name: / 4[0-3] s$/}).count(), 1);
    assert.equal(await waiting.isDisabled(), true);
    await page.clock.fastForward(43_000);
    const resend = dialog.getByRole('button', {name: locale === 'en' ? 'Send a new code' : 'Enviar un código nuevo', exact: true});
    assert.equal(await resend.isVisible(), true);
    await box.fill('123'); await resend.click(); await idle();
    assert.equal(await dialog.getByText(locale === 'en' ? 'We sent a new code to ana@example.test.' : 'Hemos enviado un código nuevo a ana@example.test.', {exact: true}).count(), 1);
    assert.deepEqual([sent('email'), await box.inputValue()], [[{locale}, {locale}], '']);
    await page.clock.fastForward(800);
    assert.deepEqual([sent('email'), await field.getByLabel(c.emailCode).count(), await confirm.isDisabled(), await email.count(), await inField(app)], [[{locale}, {locale}], 1, false, 0, true]);
    await box.fill('123456'); await confirm.click(); await field.getByText(c.connectCodeWrong, {exact: true}).waitFor(); await idle();
    assert.equal(await waiting.isDisabled(), true);
    await page.clock.fastForward(60_000);
    assert.deepEqual([await runs(), await resend.count()], [0, 1], 'a refused code may be dead, so another can be sent');
    await resend.click(); await page.waitForFunction(() => !!(window as any).app.actionProof.challengeToken); await idle();
    await box.fill('654321'); await confirm.click(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual([sent('email/verify').at(-1), sent('factor'), await runs()], [{challengeToken: challenge, code: '654321'}, [], 1]);
    await app.close();
  }
  // Also with a check made minutes ago: it can only have come from an emailed code.
  for (const fresh of [null, late]) {
    const app = await open({methods: ['email'], fresh}), {page, c, ask, email, field, confirm, dialog, runs, sent, idle} = app;
    await ask({proof: 'enrolled'}); await dialog.getByRole('alert').filter({hasText: c.pairEnrollment}).waitFor(); await idle();
    assert.deepEqual([await email.count(), await field.count(), await confirm.isDisabled()], [0, 0, true]);
    await app.keyboard(c.billingBackupCancel);
    await page.evaluate(() => { const {app, submitAction} = window as any; return submitAction(app); });
    await dialog.getByRole('link', {name: c.accountSettings, exact: true}).click(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual([await runs(), sent('email'), new URL(page.url()).pathname], [0, [], '/account/settings']);
    await app.close();
  }
});

test('an emailed code that cannot be sent says so and can be asked for again', async () => {
  const app = await open({methods: ['email']}), {page, c, ask, email, field, confirm, dialog, idle} = app;
  await page.route('**/action-proof/email', route => route.fulfill({status: 503, json: {error: 'unavailable'}}), {times: 1});
  await ask({proof: 'any'}); await confirm.click(); await email.click(); await dialog.getByRole('alert').filter({hasText: c.requestFailed}).waitFor(); await idle();
  await app.keyboard(c.actionProofEmail); assert.equal(await confirm.count(), 0);
  await email.click(); await field.waitFor(); assert.equal(await dialog.getByRole('alert').filter({hasText: /\S/}).count(), 0);
  await app.close();
});

test('a check that expired while the window was open asks once more, then finishes', async () => {
  const app = await open({fresh: late}), {page, cloud, ask, field, box, confirm, dialog, runs, sent, idle} = app;
  await ask({proof: 'any', results: ['proof', 'done']}); await idle(); cloud.fresh = null;
  await confirm.click(); await field.waitFor(); await idle(); await page.waitForTimeout(50);
  assert.deepEqual([await runs(), await inField(app), await dialog.getByRole('alert').filter({hasText: /\S/}).count()], [1, true, 0]);
  await box.fill('123456'); await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([await runs(), sent('factor').length], [2, 1]);
  await app.close();
  const key = await open({fresh: late, methods: ['passkey']});
  await key.ask({proof: 'any', results: ['proof', 'done']}); await key.idle(); key.cloud.fresh = null;
  await key.confirm.click(); await key.dialog.waitFor({state: 'detached'}); assert.deepEqual([await key.runs(), key.sent('passkey/verify').length], [2, 1]);
  await key.close();
});

test('a second refusal stops instead of looping', async () => {
  const still = await open({fresh: late});
  await still.ask({proof: 'any', results: ['proof', 'proof', 'done']}); await still.confirm.click();
  await still.dialog.getByRole('alert').filter({hasText: still.c.actionProofUnavailable}).waitFor(); await still.keyboard(still.w.confirm); assert.equal(await still.runs(), 2);
  await still.confirm.click(); await still.dialog.waitFor({state: 'detached'}); assert.equal(await still.runs(), 3);
  await still.close();
  // The code given in between was accepted, so asking for another cannot help.
  const app = await open({fresh: late}), {c, cloud, ask, box, confirm, dialog, runs, sent, idle} = app;
  await ask({proof: 'any', results: ['proof', 'proof']}); await idle(); cloud.fresh = null; await confirm.click();
  await box.fill('123456'); await confirm.click(); await dialog.getByRole('alert').filter({hasText: c.actionProofUnavailable}).waitFor(); await idle();
  assert.deepEqual([await runs(), sent('factor').length], [2, 1]);
  await app.close();
});

test('a page action offers only the current verification step beside Cancel', async () => {
  const app = await open({methods: ['email']}), {dialog, c, email, box} = app;
  try {
    await app.start({ask: false, proof: 'any'});
    await email.waitFor();
    const footer = dialog.locator('wt-form-actions');
    const main = footer.locator('wt-button[variant=primary]');
    assert.equal(await dialog.getByRole('button').count(), 2);
    assert.deepEqual(await main.allTextContents(), [c.actionProofEmail]);
    await app.keyboard(c.actionProofEmail);
    await email.click(); await box.waitFor();
    assert.deepEqual(await main.allTextContents(), [c.factorVerify]);
    await box.fill('123456'); await main.getByRole('button').click();
    await dialog.waitFor({state: 'detached'});
    assert.equal(await app.runs(), 1);
  } finally { await app.close(); }
});

test('an action with ask false and a recent check shows no window, and opens one if the server wants a check', async () => {
  const app = await open({fresh: late, from: 'own'}), {page, cloud, start, dialog, field, box, runs, closes, failures, finish, idle} = app;
  await start({ask: false, proof: 'any', results: ['wait']}); await page.waitForFunction(() => (window as any).runs === 1);
  await page.evaluate(() => (window as any).openAction({ask: false, proof: 'any', again: true}));
  assert.deepEqual([await dialog.count(), await runs()], [0, 1]); await app.keyboard('Own opener');
  await finish('done'); await idle(); await app.keyboard('Own opener'); assert.deepEqual([await runs(), await closes(), await failures()], [1, 0, []]);

  await start({ask: false, proof: 'any', results: ['wait', 'wait']}); await page.waitForFunction(() => (window as any).runs === 1);
  cloud.fresh = null; await finish('proof'); await field.waitFor(); await idle(); assert.equal(await runs(), 1);
  assert.equal(await field.getByLabel(app.c.authOrRecovery).count(), 1);
  await box.fill('123456'); await dialog.getByRole('button', {name: app.c.factorVerify}).click(); await page.waitForFunction(() => (window as any).runs === 2);
  assert.equal(await dialog.count(), 0, 'once proved it closes, then runs'); await app.keyboard('Own opener');
  await finish('done'); await idle(); await app.keyboard('Own opener'); assert.deepEqual([await closes(), await failures()], [0, []]);

  cloud.fresh = null; await start({ask: false, proof: 'any'}); await field.waitFor(); await idle(); assert.deepEqual([await runs(), await inField(app)], [0, true]);
  await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'}); await app.keyboard('Own opener'); assert.deepEqual([await runs(), await closes()], [0, 1]);

  cloud.methods = ['email']; cloud.fresh = late; await start({ask: false, proof: 'enrolled'});
  await page.waitForFunction(() => !(window as any).app.action);
  assert.deepEqual([await failures(), await runs(), await dialog.count()], [['pairEnrollment'], 0, 0]);
  await app.close();
});

test('a passkey can verify a page action while the list is still loading', async () => {
  const app = await open({methods: ['passkey']});
  let release!: () => void;
  const list = new Promise<void>(resolve => { release = resolve; });
  await app.page.route('**/api/account/passkeys', async route => {
    await list; await route.fulfill({json: {passkeys: []}});
  });
  const loading = app.page.waitForRequest('**/api/account/passkeys');
  await app.page.evaluate(() => { void (window as any).app.passkeys.load(); });
  await loading;
  const reading = app.page.waitForResponse('**/api/account/action-proof');
  await app.start({ask: false, proof: 'any'});
  await reading;
  release();
  await app.idle();
  assert.deepEqual([app.sent('passkey/verify').length, await app.runs()], [1, 1]);
  await app.close();
});

test('a page action opens the passkey prompt immediately and finishes once without another press', async () => {
  const {start, dialog, runs, sent, idle, close} = await open({methods: ['passkey']});
  await start({ask: false, proof: 'any'}); await idle();
  assert.deepEqual([sent('passkey/options').length, sent('passkey/verify').length, await runs(), await dialog.count()], [1, 1, 1, 0]);
  await close();
});

test('with no window open an error goes to the page', async () => {
  const app = await open({fresh: late, from: 'own'}), {page, start, dialog, runs, failures, closes} = app;
  const fails = async (options: Options, error: string, ran: number) => {
    await start({ask: false, proof: 'any', ...options}); await page.waitForFunction(() => !(window as any).app.action);
    assert.deepEqual([await failures(), await runs(), await dialog.count(), await closes()], [[error], ran, 0, 0]);
  };
  await fails({results: [{error: 'emailError'}]}, 'emailError', 1);
  await fails({results: ['throw']}, 'requestFailed', 1);
  await fails({proof: false, results: ['throw']}, 'requestFailed', 1);
  await fails({results: ['proof', 'proof']}, 'actionProofUnavailable', 2);
  await page.route('**/action-proof', route => route.fulfill({status: 503, json: {error: 'unavailable'}}));
  await fails({}, 'requestFailed', 0);
  await app.close();
});

test('leaving forgets an action that runs without a window', async () => {
  for (const [name, leave] of Object.entries(leaving)) {
    const app = await open({fresh: late, from: 'own'}), {page, start, dialog, finish, failures, focused} = app;
    await start({ask: false, proof: 'any', after: '.account-toggle', results: ['wait']}); await page.waitForFunction(() => (window as any).runs === 1);
    await leave(app); await page.waitForTimeout(50); const before = await focused();
    await finish({error: 'requestFailed'}); await app.keyboard(before!, name);
    assert.deepEqual([await failures(), await dialog.count(), await page.evaluate(() => !!(window as any).app.action)], [[], 0, false], name);
    await app.close();
  }
});

test('Cancel during a code check and Escape during a passkey check ignore a late success', async () => {
  for (const method of ['app', 'passkey'] as const) {
    let answer!: (reply: {status: number}) => void;
    const app = await open({methods: [method], checks: [new Promise(resolve => { answer = resolve; })]});
    const {page, dialog, box, cancel} = app;
    try {
      const checking = page.waitForRequest(method === 'app' ? '**/action-proof/factor' : '**/action-proof/passkey/verify');
      await page.evaluate(() => {
        const w = window as any;
        w.finished = w.openAction({ask: false, proof: 'any'});
      });
      if (method === 'app') {
        await box.fill('123456');
        await page.clock.fastForward(800);
        await page.evaluate(() => { const w = window as any; w.finished = w.submitAction(w.app); });
      }
      await checking;
      assert.equal(await cancel.isEnabled(), true);
      if (method === 'app') {
        assert.deepEqual([await box.isDisabled(), await box.inputValue()], [true, '123456']);
        await cancel.click();
      } else await page.keyboard.press('Escape');
      await dialog.waitFor({state: 'detached'});
      const before = app.calls.length;
      answer({status: 204});
      await page.evaluate(() => (window as any).finished);
      assert.deepEqual(app.calls.slice(before), [], 'a dismissed check must not refresh another window');
      assert.deepEqual([await app.runs(), await app.closes(), await dialog.count()], [0, 1, 0]);
    } finally { answer({status: 204}); await app.close(); }
  }
});

test('leaving during a check never runs the action', async () => {
  for (const [name, leave] of Object.entries(leaving)) for (const methods of [['app'], ['passkey'], ['email']] as Method[][]) {
    let answer!: (reply: {status: number}) => void;
    const app = await open({methods, checks: [new Promise(resolve => { answer = resolve; })]}), {page, ask, box, email, confirm, dialog, runs, idle, calls} = app;
    await ask({proof: 'any'}); await idle(); await confirm.click();
    if (methods[0] === 'email') { await email.click(); await box.waitFor(); await idle(); }
    if (methods[0] !== 'passkey') await box.fill('123456');
    if (methods[0] !== 'passkey') await confirm.click();
    for (let n = 0; n < 80 && !calls.some(call => /factor|verify/.test(call.path)); n++) await page.waitForTimeout(25);
    assert.ok(calls.some(call => /factor|verify/.test(call.path)), 'the check is being made');
    await leave(app); answer({status: 204}); await page.waitForTimeout(150);
    assert.deepEqual([await runs(), await dialog.count(), await page.evaluate(() => (window as any).app.actionProof.code)], [0, 0, ''], `${name} ${methods[0]}`);
    await app.close();
  }
});

test('what the window names can go while the check is made, and then nothing is sent', async () => {
  let answer!: (reply: {status: number}) => void;
  const app = await open({checks: [new Promise(resolve => { answer = resolve; })]}), {page, c, ask, box, confirm, dialog, runs, closes, sent} = app;
  await ask({proof: 'any'}); await confirm.click(); await box.fill('123456'); await confirm.click();
  for (let n = 0; n < 80 && !sent('factor').length; n++) await page.waitForTimeout(25);
  await page.evaluate(() => { (window as any).offered = false; }); answer({status: 204}); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([await runs(), await closes()], [0, 1]); await app.keyboard(c.selectFiles);
  await app.close();
});

test('Cancel clears the typed code, and the page’s own check does not lend the window its code', async () => {
  const app = await open({from: 'own'}), {page, ask, box, cancel, confirm, dialog, sent, runs} = app;
  app.cloud.session.json.enrollmentRequired = true; await check(app);
  const own = page.locator('.action-proof wt-input[name=actionProofCode] input');
  // An answer about the session would read the page's check again by itself.
  await page.route('**/api/account/session**', () => {});
  await own.fill('999999'); await ask({proof: 'any'}); await confirm.click(); await box.waitFor(); assert.equal(await box.inputValue(), '');
  await box.fill('123456'); await cancel.click(); await dialog.waitFor({state: 'detached'});
  await own.waitFor(); assert.equal(await own.inputValue(), '', 'the page’s own check is read again and empty');
  await ask({proof: 'any'}); await confirm.click(); await box.waitFor(); assert.equal(await box.inputValue(), '');
  // What the browser fills in without saying so.
  await own.evaluate((e: HTMLInputElement) => { e.value = '999999'; }); await box.evaluate((e: HTMLInputElement) => { e.value = '654321'; });
  await confirm.click(); await dialog.waitFor({state: 'detached'}); assert.deepEqual([sent('factor'), await runs()], [[{kind: 'totp', code: '654321'}], 1]);
  await app.close();
});

test('a check made for an action does not go on with a passkey that was being added', async () => {
  const app = await open({methods: ['passkey', 'app'], from: 'own'}), {page, ask, confirm, dialog, runs} = app, added: string[] = [];
  await page.route('**/passkeys/registration/options', route => { added.push('asked'); return route.fulfill({status: 503, json: {error: 'unavailable'}}); });
  app.cloud.session.json.enrollmentRequired = true; await check(app);
  await page.locator('.action-proof').waitFor();
  await page.evaluate(() => (window as any).app.proveFirstMethod(false));
  await ask({proof: 'any'}); await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([await runs(), added], [1, []]);
  await app.close();
});

test('a cancelled download check starts nothing and another check leaves a paused transfer alone', async () => {
  const worker = ({page}: Opened) => page.evaluate(() => { const w = window as any; w.workers = 0;
    w.Worker = class { onmessage?: (event: {data: unknown}) => void; constructor() { w.workers++; w.worker = this; } postMessage() {} terminate() { w.ended = true; } }; });
  const state = ({page}: Opened) => page.evaluate(() => { const w = window as any, b = w.app.backups; return [w.workers, b.downloading, b.downloadProof]; });
  {
    const app = await open({methods:['app'], from:'own'}), {page, dialog, cancel, ask, confirm, box, runs} = app;
    await worker(app); await page.locator('[data-download=download]').first().click(); await box.waitFor();
    assert.deepEqual(await state(app), [0, false, false]);
    await cancel.click(); await dialog.waitFor({state:'detached'});
    await ask({proof:'any'}); await confirm.click(); await box.fill('123456'); await confirm.click();
    await dialog.waitFor({state:'detached'});
    assert.deepEqual([await runs(), await state(app), await page.locator('[data-download=download]').count()], [1,[0,false,false],2]);
    await app.close();
  }
  const app = await open({fresh: late, from: 'own'}), {page, ask, confirm, dialog, runs} = app;
  await worker(app); await page.locator('[data-download=download]').first().click(); await page.waitForFunction(() => (window as any).workers === 1);
  await ask({proof: 'any'}); await confirm.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual([await runs(), await state(app), await page.evaluate(() => !!(window as any).ended)], [1, [1, true, false], false]);
  // The same download, stopped halfway because its check ran out.
  app.cloud.fresh = null; await page.evaluate(() => { void (window as any).worker.onmessage({data: {kind: 'proof'}}); }); await page.getByText('Download paused').waitFor(); await app.idle();
  assert.deepEqual(await state(app), [1, true, true]);
  await ask({proof: 'any'}); await confirm.click(); await app.box.fill('123456'); await confirm.click(); await dialog.waitFor({state: 'detached'}); await app.idle();
  assert.deepEqual([await runs(), await state(app), await page.evaluate(() => !!(window as any).ended)], [1,[1,true,true],false]);
  await page.getByRole('button',{name:'Cancel download',exact:true}).click();
  await page.waitForFunction(() => (window as any).ended);
  assert.deepEqual(await state(app),[1,false,false]);
  await app.close();
});

test('an account that gained another method meanwhile is asked for that one', async () => {
  for (const method of ['app', 'passkey'] as const) {
    const app = await open({methods: ['email'], checks: [refused]}), {page, cloud, c, ask, field, box, email, confirm, dialog, runs, sent, idle} = app;
    await ask({proof: 'any'}); await confirm.click(); await email.click(); await field.waitFor(); cloud.methods = [method];
    await box.fill('123456'); await confirm.click(); await field.getByText(c.connectCodeWrong, {exact: true}).waitFor(); await idle();
    await page.clock.fastForward(60_000);
    await dialog.getByRole('button',{name:c.sendNewCode,exact:true}).click(); await dialog.locator('[data-email]').waitFor({state: 'detached'}); await idle(); await page.waitForTimeout(50);
    assert.deepEqual([await confirm.isDisabled(), await dialog.getByRole('alert').filter({hasText: /\S/}).count(), await runs()], [false, 0, 0]);
    if (method === 'app') { assert.deepEqual([await inField(app), await field.getByLabel(c.factorTotp).count()], [true, 1]); await box.fill('654321'); }
    else await app.keyboard(c.actionProofPasskey);
    await confirm.click(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual([await runs(), sent(method === 'app' ? 'factor' : 'passkey/verify').length], [1, 1]);
    await app.close();
  }
});

test('the check fits and passes axe in both languages, themes and widths', async () => {
  for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [320, 390, 1280]) for (const kind of ['code', 'email', 'enrol'] as const) {
    const app = await open({locale, methods: kind === 'code' ? ['app', 'recovery'] : ['email']}), {page, c, ask, field, email, dialog, idle} = app, name = `${locale}-${colorScheme}-${width}-${kind}`;
    await page.emulateMedia({colorScheme}); await page.setViewportSize({width, height: 800}); await page.evaluate(axe.source);
    const passes = async (state: string) => {
      assert.deepEqual(await page.evaluate(async () => (await (window as any).axe.run(document)).violations), [], `${name} ${state}`);
      assert.equal(await dialog.evaluate(e => [...e.shadowRoot!.querySelectorAll('dialog, .body, .footer')].every(part => part.scrollWidth <= part.clientWidth)), true, `${name} ${state}`);
      if (process.env.ACTION_WINDOW_PICTURES && width !== 320) await page.screenshot({path: `${process.env.ACTION_WINDOW_PICTURES}/task-2-${name}${state}.png`});
    };
    await ask({proof: kind === 'enrol' ? 'enrolled' : 'any'}); await idle(); if (kind !== 'enrol') await app.confirm.click();
    await (kind === 'code' ? field : kind === 'email' ? email : dialog.getByText(c.pairEnrollment)).waitFor(); await page.waitForTimeout(50); await passes('');
    if (kind === 'email') { await email.click(); await field.waitFor(); await idle(); await page.waitForTimeout(50); await passes('-sent'); }
    await app.close();
  }
});

test('after Cloud loses the email check, the visible Email a code button sends immediately', async () => {
  const app = await open({methods: ['email'], checks: [{status: 503, json: {error: 'temporarily_unavailable'}}]});
  try {
    await app.start({ask: false, proof: 'any'});
    await app.email.click(); await app.box.fill('123456'); await app.confirm.click();
    await app.email.click(); await app.idle();
    assert.equal(app.sent('email').length, 2);
    await app.box.waitFor();
  } finally { await app.close(); }
});

test('Cancel before passkey options arrive prevents a later device prompt', async () => {
  const app = await open({methods: ['passkey']});
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await app.page.route('**/action-proof/passkey/options', async route => { await hold; await route.fallback(); });
    const options = app.page.waitForRequest('**/action-proof/passkey/options');
    await app.page.evaluate(() => {
      const w = window as any, get = navigator.credentials.get.bind(navigator.credentials);
      w.prompts = 0;
      navigator.credentials.get = options => { w.prompts++; return get(options); };
      w.finished = w.openAction({ask: false, proof: 'any'});
    });
    await options; await app.cancel.click(); release();
    await app.page.evaluate(() => (window as any).finished);
    assert.deepEqual([await app.page.evaluate(() => (window as any).prompts), app.sent('passkey/verify').length, await app.runs()], [0, 0, 0]);
  } finally { release(); await app.close(); }
});

test('Verify stays off during a resend and Cancel stays available', async () => {
  const app = await open({methods: ['email']});
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await app.start({ask: false, proof: 'any'}); await app.email.click(); await app.box.fill('123456');
    await app.page.clock.fastForward(60_000);
    await app.page.route('**/action-proof/email', async route => { await hold; await route.fallback(); });
    await app.dialog.getByRole('button', {name: app.c.sendNewCode, exact: true}).click();
    assert.equal(await app.cancel.isEnabled(), true);
    assert.equal(await app.confirm.isDisabled(), true);
    release(); await app.idle();
    assert.equal(await app.dialog.getByRole('alert').count(), 0);
  } finally { release(); await app.close(); }
});

test('Save new password shows the wait and keeps the submitted value while Cloud looks up methods', async () => {
  const app = await open({methods: ['email']}), {page} = app;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await page.evaluate(() => (window as any).app.follow(new MouseEvent('click'), '/account/settings'));
    await page.locator('#edit-password').click();
    const input = page.locator('wt-input[name=newAccountPassword] input');
    await input.fill('A new synthetic account password');
    await page.route('**/action-proof', async route => { await hold; await route.fallback(); });
    const save = page.locator('#change-password');
    await save.click();
    assert.equal(await save.getByRole('button').getAttribute('aria-busy'), 'true');
    assert.equal(await input.isDisabled(), true);
    const cancel = page.locator('#password-fields [slot=cancel]').getByRole('button');
    assert.equal(await cancel.isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await cancel.isVisible(), true);
    release(); await app.email.waitFor(); await app.cancel.click();
    assert.equal(await input.isEditable(), true);
  } finally { release(); await app.close(); }
});

test('losing both the verification reply and the methods returns the failure to the page', async () => {
  const app = await open({methods: ['email']});
  try {
    await app.start({ask: false, proof: 'any'});
    await app.email.click(); await app.box.fill('123456');
    await app.page.route('**/action-proof/email/verify', route => route.abort());
    await app.page.route('**/action-proof', route => route.abort());
    await app.confirm.click(); await app.idle();
    assert.deepEqual([await app.failures(), await app.dialog.count(), await app.runs()], [['requestFailed'], 0, 0]);
  } finally { await app.close(); }
});

test('a second check after expiry still offers Use a code', async () => {
  const app = await open({methods: ['passkey', 'app']});
  try {
    await app.ask({proof: 'any', results: [{error: 'requestFailed'}, 'proof', 'done']});
    await app.confirm.click(); await app.idle();
    assert.equal(await app.runs(), 1);
    app.cloud.fresh = null;
    await app.cancelNext(); await app.confirm.click(); await app.idle();
    assert.equal(await app.dialog.getByRole('button', {name: app.c.useProofCode}).count(), 1);
  } finally { await app.close(); }
});

test('Cancel stays available while a question waits for verification methods', async () => {
  const app = await open();
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await app.page.route('**/action-proof', async route => { await hold; await route.fallback(); });
    await app.start({ask: true, proof: 'any'}); await app.confirm.click();
    assert.equal(await app.cancel.isEnabled(), true);
    await app.cancel.click(); release();
    await app.dialog.waitFor({state: 'detached'});
    assert.equal(await app.closes(), 1);
  } finally { release(); await app.close(); }
});
