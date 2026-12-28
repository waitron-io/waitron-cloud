import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium, type Browser} from 'playwright';
import {addVirtualAuthenticator} from './fixtures.ts';
import {translations} from '../src/locale.ts';

// The page's own code over invented answers. The window is opened directly, on a venue's page, from its Select button.
const now = '2026-12-25T10:30:00.000Z', late = '2099-01-01T00:00:00.000Z', venue = '20000000-0000-4000-8000-000000000001';
const points = [0, 1].map(n => ({id: `1000000${n}-1111-4111-8111-111111111111`, capturedAt: new Date(Date.UTC(2026, 11, 25 - n, 2, 50)).toISOString(),
  verification: 'verified', retention: 'daily', expiresAt: late, protection: null}));
const words = {
  en: {heading: 'Remove the passkey “Office laptop”?', body: 'You will no longer be able to sign in with it.', confirm: 'Remove passkey'},
  es: {heading: '¿Quitar la clave de acceso «Portátil de la oficina»?', body: 'Ya no podrás iniciar sesión con ella.', confirm: 'Quitar clave de acceso'}};
type Result = 'throw' | 'done' | 'proof' | 'closed' | 'wait' | {error: string};
type Options = {danger?: boolean; proof?: false | 'any' | 'enrolled'; after?: string; results?: Result[]};

let browser: Browser, script: string, styles: string;
before(async () => {
  const bundle = await build({stdin: {contents: `
   import {html} from 'lit';
   import {applyTokens} from '@waitron-io/ui-core/tokens';
   import {PortalApp} from './src/app.ts';
   import {openAction,submitAction} from './src/action-window.ts';
   applyTokens(document.body);
   const app=window.app=new PortalApp(document.querySelector('#portal')),words=${JSON.stringify(words)};
   Object.assign(window,{runs:0,closes:0,offered:true,submitAction,openAction:({danger=true,proof=false,after,results=['done'],opener}={})=>{
    window.runs=window.closes=0;window.offered=true;
    return openAction(app,{name:'test',danger,proof,ask:true,heading:()=>words[app.locale].heading,body:()=>html\`<p>\${words[app.locale].body}</p>\`,confirm:()=>words[app.locale].confirm,opener,
     run:()=>{window.runs++;const result=results.shift();if(result==='throw')return Promise.reject(new Error('private detail'));return result==='wait'?new Promise(resolve=>{window.finish=resolve;}):Promise.resolve(result);},
     valid:()=>window.offered,closed:()=>{window.closes++;},...after&&{after:()=>document.querySelector(after)}});
   }});
  `, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
  script = bundle.outputFiles[0]!.text;
  styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  browser = await chromium.launch({headless: true});
});
after(() => browser?.close());

async function open({locale = 'en', from = 'select', section = ''}: {locale?: 'en' | 'es'; from?: 'select' | 'own'; section?: string} = {}) {
  const c = translations[locale], cloud = {session: {status: 200, json: {accountId: 'owner', expiresAt: late} as Record<string, unknown>}, installations: [] as Record<string, unknown>[]};
  const context = await browser.newContext({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height: 900}}), page = await context.newPage();
  page.setDefaultTimeout(4000);
  await addVirtualAuthenticator(context, page);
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
    if (path === '/action-proof') return route.fulfill({json: {methods: ['app', 'recovery'], freshUntil: null}});
    if (path === '/installations') return route.fulfill({json: {installations: cloud.installations}});
    if (path === '/backups/list') return route.fulfill({json: {venueId: venue, points, nextCursor: null, defaultPointId: null, exportAvailable: true, deletionAvailable: true, continuousRecovery: null}});
    return route.fulfill({status: 503, json: {error: 'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues/' + venue + section);
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: script});
  await page.waitForFunction(() => !!(window as any).app.installations.loaded);
  if (!section) await page.waitForFunction(() => !!(window as any).app.backups.page);
  // An opener that the test can take away without upsetting the page's own drawing.
  if (from === 'own') await page.evaluate(() => { const opener = document.createElement('button'); opener.id = 'own'; opener.textContent = 'Own opener'; document.body.append(opener); });
  const opener = from === 'own' ? page.locator('#own') : page.getByRole('button', {name: c.selectFiles, exact: true});
  // The window's words and buttons are slotted into its dialog, which a role locator does not follow.
  const dialog = page.locator('wt-dialog.action-window'), button = (name: string) => dialog.getByRole('button', {name, exact: true});
  const said = (name: 'runs' | 'closes') => page.evaluate(name => (window as any)[name] as number, name);
  const focused = () => page.evaluate(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
    return e === document.body ? 'nowhere' : (e?.getRootNode() as ShadowRoot).host?.textContent?.trim() ?? e?.textContent?.trim(); });
  return {page, c, w: words[locale], cloud, dialog, opener, focused, confirm: button(words[locale].confirm), cancel: button(c.billingBackupCancel), runs: () => said('runs'), closes: () => said('closes'),
    ask: async (options: Options = {}) => { await opener.focus(); await page.evaluate(options => (window as any).openAction(options), options); await page.getByRole('dialog').waitFor(); },
    finish: (result: Result) => page.evaluate(result => (window as any).finish(result), result),
    press: async () => { await button(words[locale].confirm).click(); await page.waitForFunction(() => (window as any).runs > 0); },
    // The keyboard moves only after the drawn control's own update.
    keyboard: async (place: string, message?: string) => { await page.waitForTimeout(50); assert.equal(await focused(), place, message); },
    close: () => context.close()};
}
type Opened = Awaited<ReturnType<typeof open>>;

test('a red window opens with the keyboard on Cancel, and Enter there changes nothing', async () => {
  const app = await open(), {page, c, w, ask, dialog, focused, runs, closes} = app;
  await ask(); assert.equal(await focused(), c.billingBackupCancel);
  assert.equal(await page.getByRole('dialog', {name: w.heading, exact: true}).count(), 1);
  assert.deepEqual([await dialog.getByText(w.body, {exact: true}).count(), await dialog.locator('wt-button[variant=danger]').count()], [1, 1]);
  await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'});
  await app.keyboard(c.selectFiles); assert.deepEqual([await runs(), await closes()], [0, 1]);
  await app.close();
});

test('a window that is not red opens with the keyboard on its button', async () => {
  const {ask, dialog, focused, w, page, runs, close} = await open();
  await ask({danger: false}); assert.equal(await focused(), w.confirm); assert.equal(await dialog.locator('wt-button[variant=primary]').count(), 1);
  await page.keyboard.press('Enter'); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  await close();
});

test('an action that needs an identity check is refused while the window cannot make one', async () => {
  const {page, dialog, close} = await open();
  for (const proof of ['any', 'enrolled']) assert.equal(await page.evaluate(proof => (window as any).openAction({proof}).then(() => 'opened', () => 'refused'), proof), 'refused');
  assert.equal(await dialog.count(), 0);
  await close();
});

test('a double click on the red button runs the action once', async () => {
  const {page, ask, confirm, cancel, dialog, runs, finish, closes, close} = await open();
  await ask({results: ['wait', 'done']}); await confirm.dblclick();
  assert.deepEqual([await confirm.isDisabled(), await cancel.isDisabled(), await runs()], [true, true, 1]);
  await finish('done'); await dialog.waitFor({state: 'detached'}); assert.deepEqual([await runs(), await closes()], [1, 0]);
  await ask({results: ['done', 'done']}); await confirm.dblclick(); await dialog.waitFor({state: 'detached'}); assert.equal(await runs(), 1);
  // Before the page has drawn the button off.
  await ask({results: ['wait', 'done']}); await page.evaluate(() => { const {app, submitAction} = window as any; void submitAction(app); void submitAction(app); });
  assert.equal(await runs(), 1);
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
  const app = await open({from: 'own'}), {page, c, ask, press, dialog, closes} = app;
  const heading = await page.locator('h1').innerText(), succeed = async (options: Options) => { await ask(options); await press(); await dialog.waitFor({state: 'detached'}); };
  await page.locator('.backup-list h2').evaluate((e: HTMLElement) => { e.tabIndex = -1; });
  await succeed({after: '.backup-list h2'}); await app.keyboard(c.snapshotHistory);
  await succeed({}); await app.keyboard('Own opener');
  await succeed({after: '.nowhere'}); await app.keyboard('Own opener');
  await succeed({results: ['closed'], after: '.backup-list h2'}); await app.keyboard('Own opener'); assert.equal(await closes(), 0);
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
      for (const box of [(await confirm.boundingBox())!, (await cancel.boundingBox())!]) assert.ok(box.x >= frame.x && box.x + box.width <= frame.x + frame.width, name);
      if (process.env.ACTION_WINDOW_PICTURES) await page.screenshot({path: `${process.env.ACTION_WINDOW_PICTURES}/${name}-${state}.png`});
    };
    await passes('open'); await press(); await dialog.getByRole('alert').filter({hasText: c.requestFailed}).waitFor(); await passes('refused');
    await close();
  }
});
