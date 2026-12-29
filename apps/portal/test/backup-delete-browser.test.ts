import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import axe from 'axe-core';
import {build} from 'esbuild';
import {chromium, type Browser} from 'playwright';
import {translations} from '../src/locale.ts';

// The page's own code over invented answers, at 25 December 2026, 11:30 in Madrid.
const now = '2026-12-25T10:30:00.000Z', late = '2099-01-01T00:00:00.000Z', venue = '20000000-0000-4000-8000-000000000001';
const inFiveMinutes = '2026-12-25T10:35:00.000Z', passkeyId = Buffer.from('synthetic-passkey').toString('base64');
type Point = {id: string; capturedAt: string; verification: string; [extra: string]: unknown};
const point = (n: number, extra: Record<string, unknown> = {}): Point => ({
  id: `${String(n + 10).padStart(8, '0')}-1111-4111-8111-111111111111`, capturedAt: new Date(Date.UTC(2026, 11, 25 - n, 2, 50)).toISOString(),
  verification: 'verified', retention: 'daily', expiresAt: late, protection: null, ...extra});
const four = [point(0), point(1), point(2), point(370)], id = (n: number) => point(n).id;
type Method = 'email' | 'app' | 'passkey' | 'recovery';
type Reply = {status: number; json?: unknown} | 'lost' | Promise<{status: number; json?: unknown}>;
const no = (status: number, error: string): Reply => ({status, json: {error}}), done: Reply = {status: 204};

let browser: Browser, script: string, styles: string;
before(async () => {
  // A short way to the window for tests that are not about the ticks.
  const bundle = await build({stdin: {contents: `
   import {applyTokens} from '@waitron-io/ui-core/tokens';
   import {PortalApp} from './src/app.ts';
   import {openDeleteWindow} from './src/backup-delete-window.ts';
   applyTokens(document.body);
   const app=window.app=new PortalApp(document.querySelector('#portal'));
   window.ask=ids=>{app.backups.startSelecting();for(const id of ids)app.backups.tick(id);openDeleteWindow(app);};
  `, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
  script = bundle.outputFiles[0]!.text;
  styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  browser = await chromium.launch({headless: true});
});
after(() => browser.close());

async function open(options: {locale?: 'en' | 'es'; methods?: Method[]; fresh?: string | null; points?: Point[]; orders?: Reply[]; factors?: Reply[]; passkeys?: Reply[]; answer?: Record<string, unknown>} = {}) {
  const locale = options.locale ?? 'en', c = translations[locale];
  const {orders = [done], factors = [done], passkeys = [done]} = options;
  const cloud = {methods: options.methods ?? ['app', 'recovery'] as Method[], fresh: options.fresh === undefined ? late : options.fresh, points: options.points ?? four, down: false, ended: undefined as Promise<void> | undefined};
  const calls: {path: string; body: any}[] = [];
  const page = await browser.newPage({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height: 900}});
  page.setDefaultTimeout(4000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const {authenticatorId} = await cdp.send('WebAuthn.addVirtualAuthenticator', {options: {protocol: 'ctap2', transport: 'internal',
    hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true}});
  await cdp.send('WebAuthn.addCredential', {authenticatorId, credential: {credentialId: passkeyId, isResidentCredential: true, rpId: 'portal.test',
    userHandle: 'b3duZXI=', signCount: 1, privateKey: generateKeyPairSync('ec', {namedCurve: 'P-256'}).privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64')}});
  await page.clock.install({time: new Date(now)});
  const installation = {installationId: venue, venueId: venue, organisationId: venue, legalBusinessId: venue, environment: 'production',
    revision: 0, revokedAt: null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true,
    overview: {organisationName: 'Sol SL', businessName: 'Sol SL', venueName: 'Café Sol', countryCode: 'ES', latestSnapshotAt: four[0]!.capturedAt, verifiedSnapshotAt: four[0]!.capturedAt},
    services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'ready', health: 'healthy', failure: null, observedAt: now})),
    monitoring: {enabled: false, fresh: false, checkedAt: null, incidents: [], remoteChecks: null}};
  await page.route('https://portal.test/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/account', '');
    if (!route.request().url().includes('/api/')) return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
    if (path !== '/session/activity') calls.push({path, body: route.request().postDataJSON()});
    const answer = async (replies: Reply[], proves: boolean) => {
      const reply = replies.shift();
      if (!reply) return route.fulfill({status: 500, json: {error: 'unplanned'}});
      if (reply === 'lost') return route.abort();
      const {status, json} = await reply;
      if (proves && status === 204) cloud.fresh = late;
      return route.fulfill(json === undefined ? {status} : {status, json});
    };
    if (cloud.ended && path.startsWith('/action-proof')) return route.fulfill({status: 401, json: {error: 'session_expired'}});
    if (cloud.ended && path === '/session') { await cloud.ended; return route.fulfill({status: 401, json: {error: 'session_expired'}}); }
    if (cloud.down && path === '/backups/list') return route.fulfill({status: 503, json: {error: 'unavailable'}});
    if (path === '/session' || path === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: late}});
    if (path === '/action-proof') return route.fulfill({json: {methods: cloud.methods, freshUntil: cloud.fresh}});
    if (path === '/action-proof/passkey/options') return route.fulfill({json: {ceremonyId: venue, options: {challenge: 'YWJj', rpId: 'portal.test', userVerification: 'required'}}});
    if (path === '/action-proof/passkey/verify') return answer(passkeys, true);
    if (path === '/action-proof/factor') return answer(factors, true);
    if (path === '/backups/delete') return answer(orders, false);
    if (path === '/installations') return route.fulfill({json: {installations: [installation]}});
    if (path === '/backups/list') return route.fulfill({json: {venueId: venue, points: cloud.points, nextCursor: null, defaultPointId: null, exportAvailable: true, deletionAvailable: true, continuousRecovery: null, ...options.answer}});
    return route.fulfill({status: 503, json: {error: 'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues/' + venue);
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: script});
  await page.waitForFunction(() => !!(window as any).app.backups.page);
  // The window's words and buttons are slotted into its dialog, which a role locator does not follow.
  const dialog = page.locator('wt-delete-dialog, .action-window'), button = (name: string) => dialog.getByRole('button', {name, exact: true});
  const count = (path: string) => calls.filter(call => call.path === path).length;
  return {page, c, cloud, calls, dialog, count, del: button(c.deleteFiles), cancel: button(c.billingBackupCancel), box: dialog.locator('wt-input[name=actionProofCode] input'),
    ask: async (...ticks: number[]) => { await page.evaluate(ids => (window as any).ask(ids), ticks.map(id)); await page.getByRole('dialog').waitFor(); await page.waitForFunction(() => !(window as any).app.actionProof.pending); },
    sent: () => calls.filter(call => call.path === '/backups/delete').map(call => call.body.pointIds),
    cancelNext: () => page.evaluate(() => { const get = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = () => { navigator.credentials.get = get; return Promise.reject(new DOMException('Cancelled', 'NotAllowedError')); }; }),
    said: async () => (await page.getByRole('dialog').getByRole('heading').innerText() + '\n' + await dialog.locator('wt-modal').innerText()).replaceAll('\u00a0', ' '),
    focused: () => page.evaluate(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e?.getAttribute('name') ?? (e?.getRootNode() as ShadowRoot).host?.textContent?.trim() ?? e?.textContent?.trim(); }),
    async never() { assert.equal((await page.locator('body').innerText()).includes('Check the code or verify again'), false); }};
}

const practice = {practiceUntil: '2027-01-12T09:15:00.000Z'};
const ten = [...Array(10).keys()].map(n => point(n)), withPractice = [...ten, point(20, practice), point(21, practice)];
type Opened = Awaited<ReturnType<typeof open>>;
const reread = ({page}: Opened) => page.evaluate(() => (window as any).app.backups.reread());
const parts = ({page, c}: Opened) => {
  const bar = page.locator('.backup-list wt-selecting-header');
  return {bar, boxes: page.locator('.backup-list [data-point] input[type=checkbox]'), all: bar.getByRole('checkbox', {name: c.selectAllFiles, exact: true}),
    select: page.getByRole('button', {name: c.selectFiles, exact: true}), stop: bar.getByRole('button', {name: c.billingBackupCancel, exact: true}),
    remove: bar.getByRole('button', {name: c.deleteFiles, exact: true}), count: () => bar.getByRole('status').textContent(),
    box: (n: number) => page.locator(`[data-point="${id(n)}"] input[type=checkbox]`)};
};
// The bar's words for a screen reader; the box's own state: ticked, a dash, or empty.
const state = async (all: ReturnType<typeof parts>['all']) => all.evaluate((e: HTMLInputElement) => e.indeterminate ? 'some' : e.checked ? 'all' : 'none');

test('without deletionAvailable there is no Select, no tick box and no bar', async () => {
  const app = await open({answer: {deletionAvailable: undefined}}), {select, bar, boxes} = parts(app);
  assert.deepEqual([await select.count(), await bar.count(), await boxes.count(), await app.dialog.count()], [0, 0, 0, 0]);
  assert.equal(await app.page.getByRole('button', {name: app.c.deleteFiles, exact: true}).count(), 0);
  await app.page.close();
});

test('Select opens both lists and hides Download; Cancel folds back what it opened and nothing else', async () => {
  for (const opened of [false, true]) {
    const app = await open({points: withPractice}), {page, c, focused} = app, {select, stop, boxes, bar} = parts(app);
    const group = page.locator('.preparation'), rows = page.locator('.backup-list > [data-point]');
    const looksPressable = async () => { const head = group.getByRole('button').first(); await head.hover(); const [cursor, colour] = await head.evaluate(e => [getComputedStyle(e).cursor, getComputedStyle(e).backgroundColor]);
      return [await group.locator('[part=chevron]').isVisible(), cursor === 'pointer', colour !== 'rgba(0, 0, 0, 0)']; };
    if (opened) { await page.getByRole('button', {name: c.showMore, exact: true}).click(); await group.getByRole('button').first().click(); }
    await select.click();
    await page.waitForFunction(cancel => document.activeElement?.shadowRoot?.activeElement?.textContent?.trim() === cancel, c.billingBackupCancel);
    assert.deepEqual([await rows.count(), await boxes.count(), await select.count(), await page.locator('[data-download]').count()], [10, 12, 0, 0]);
    await group.locator('input').last().waitFor({state: 'attached'});
    assert.equal(await group.evaluate((e: any) => e.open), true);
    await group.getByRole('button').first().click(); assert.equal(await group.evaluate((e: any) => e.open), true, 'its heading does not fold it');
    assert.deepEqual(await looksPressable(), [false, false, false], 'no arrow, hand or hover colour while a press does nothing');
    await parts(app).box(1).check(); await stop.click();
    assert.deepEqual([await rows.count(), await boxes.count(), await group.evaluate((e: any) => e.open)], [opened ? 10 : 7, 0, opened]);
    await page.waitForFunction(name => document.activeElement?.textContent?.trim() === name, c.selectFiles); assert.equal(await focused(), c.selectFiles);
    assert.equal(await bar.evaluate((e: any) => e.open), false);
    assert.deepEqual(await looksPressable(), [true, true, true], 'after Cancel it folds again');
    await select.click(); assert.equal(await parts(app).count(), '0 selected', 'Cancel cleared the ticks');
    assert.equal(await group.evaluate((e: any) => e.open), true, 'the group opens every time');
    await page.close();
  }
});

test('preparation backups that first arrive while selecting are in sight of Select all, and folded after Cancel', async () => {
  const app = await open({points: ten}), {page, cloud} = app, {select, stop, all, box, count} = parts(app), group = page.locator('.preparation');
  await select.click(); cloud.points = withPractice; await reread(app);
  await all.click(); assert.equal(await count(), '12 selected');
  assert.deepEqual([await group.evaluate((e: any) => e.open), await box(20).isVisible()], [true, true]);
  await stop.click(); assert.equal(await group.evaluate((e: any) => e.open), false);
  await page.close();
});

/** Where the keyboard is: the heading of the list, the account menu, or neither. */
const keyboard = async ({page}: Opened) => { await page.waitForTimeout(100); return page.evaluate(() => { const e = document.activeElement!; return e.matches('.backup-list h2') ? 'heading' : e.matches('.account-toggle') ? 'elsewhere' : e.tagName; }); };
for (const [name, change] of [['deleting is switched off', {deletionAvailable: undefined}], ['the list is no longer whole', {nextCursor: 'more'}]] as const) test(`selecting ends by itself when ${name}, and only a keyboard that was in it moves`, async () => {
  for (const place of ['bar', 'row', 'window', 'elsewhere']) {
    const answer: Record<string, unknown> = {}, app = await open({points: withPractice, answer}), {page, dialog, cancel} = app, {select, bar, box, boxes, remove} = parts(app);
    await select.click(); await box(1).check(); await bar.getByRole('button').first().focus();
    if (place === 'row') await box(1).focus();
    if (place === 'window') { await remove.click(); await page.getByRole('dialog').waitFor(); }
    if (place === 'elsewhere') await page.locator('.account-toggle').focus();
    Object.assign(answer, change); await reread(app);
    if (place === 'window' && answer.nextCursor) await cancel.click();
    assert.deepEqual([await boxes.count(), await select.count(), await page.locator('wt-selecting-header[open]').count(), await dialog.count(), await page.locator('[data-download]').count()], [0, 0, 0, 0, 9], place);
    assert.equal(await page.locator('.preparation').evaluate((e: any) => e.open), false, place);
    assert.equal(await keyboard(app), place === 'elsewhere' ? place : 'heading', place);
    await page.close();
  }
});

test('an order under way when deleting is switched off still marks its backup, and the keyboard is left alone', async () => {
  let finish!: (reply: {status: number}) => void;
  const answer: Record<string, unknown> = {}, app = await open({answer, orders: [new Promise(resolve => {finish = resolve;})]}), {page, c, cloud, dialog, del} = app, {select, box, remove} = parts(app);
  await select.click(); await box(1).check(); await remove.click(); await page.getByRole('dialog').waitFor();
  await Promise.all([page.waitForRequest('**/backups/delete'), del.click()]);
  answer.deletionAvailable = undefined; await reread(app); assert.equal(await dialog.count(), 0);
  assert.equal(await keyboard(app), 'heading'); await page.locator('.account-toggle').focus();
  cloud.points = [point(0), point(1, {deleting: true}), point(2)]; finish({status: 204});
  await page.locator(`[data-point="${id(1)}"]`).getByText(c.fileDeleting, {exact: true}).waitFor();
  assert.equal(await keyboard(app), 'elsewhere');
  await page.close();
});

test('when this account may no longer delete, the open window says so and its Delete is off', async () => {
  const app = await open(), {page, c, dialog, del, cancel, focused} = app, {select, box, remove} = parts(app);
  await select.click(); await box(1).check(); await remove.click(); await page.getByRole('dialog').waitFor();
  await page.route('**/backups/list', route => route.fulfill({status: 403, json: {error: 'permission_denied'}})); await reread(app);
  await dialog.getByRole('alert').filter({hasText: c.deleteNotOwner}).waitFor();
  assert.equal(await del.isDisabled(), true); await page.waitForTimeout(100); assert.equal(await focused(), c.billingBackupCancel);
  await cancel.click(); assert.equal(await dialog.count(), 0); assert.equal(await keyboard(app), 'heading');
  await page.close();
});

for (const [status, error] of [[403, 'permission_denied'], [401, 'session_expired']] as const) test(`a quiet re-read answered ${status} ends selecting and puts the keyboard on the heading`, async () => {
  for (const place of ['bar', 'row', 'group']) {
    const app = await open({points: withPractice}), {page} = app, {select, bar, box, boxes} = parts(app);
    await select.click();
    await (place === 'row' ? box(1) : (place === 'bar' ? bar : page.locator('.preparation')).getByRole('button').first()).focus();
    await page.route('**/backups/list', route => route.fulfill({status, json: {error}})); await reread(app);
    assert.deepEqual([await boxes.count(), await bar.count(), await keyboard(app)], [0, 0, 'heading'], place);
    await page.close();
  }
});

test('a re-read that blocks the window while its order is being sent stops a passkey prompt', async () => {
  let finish!: (reply: {status: number; json: unknown}) => void;
  const app = await open({methods: ['passkey'], orders: [new Promise(resolve => {finish = resolve;})]}), {page, c, cloud, ask, dialog, del, count} = app;
  await ask(1); await Promise.all([page.waitForRequest('**/backups/delete'), del.click()]);
  cloud.fresh = null; await page.route('**/backups/list', route => route.fulfill({status: 403, json: {error: 'permission_denied'}})); await reread(app);
  finish({status: 403, json: {error: 'proof_required'}}); await page.waitForFunction(() => !(window as any).app.backups.deletion?.sending);
  assert.equal(count('/action-proof/passkey/options'), 0);
  assert.equal(await dialog.getByRole('alert').filter({hasText: c.deleteNotOwner}).count(), 1);
  await page.close();
});

test('a code half typed in the window is gone from the next identity check after selecting ended by itself', async () => {
  const answer: Record<string, unknown> = {}, app = await open({fresh: null, answer}), {page, box, dialog} = app, {select, remove, box: row} = parts(app);
  await select.click(); await row(1).check(); await remove.click(); await app.del.click(); await box.fill('12');
  answer.deletionAvailable = undefined; await reread(app); assert.equal(await dialog.count(), 0);
  await page.locator(`[data-point="${id(1)}"] [data-download=download]`).click();
  assert.equal(await page.locator('.action-window wt-input[name=actionProofCode] input').inputValue(), '');
  await page.close();
});

test('Cancel with nothing left to select puts the keyboard on the heading', async () => {
  const app = await open({points: [point(0), point(1, {protection: 'recovery'})], orders: [no(409, 'backup_in_use')]}), {page, cloud, dialog, del, cancel} = app, {select, stop, box, remove} = parts(app);
  await select.click(); await box(0).check(); await remove.click();
  cloud.points = [0, 1].map(n => point(n, {protection: 'recovery'})); await del.click();
  await dialog.locator('[data-test=delete-confirm][disabled]').waitFor(); await cancel.click(); await stop.click();
  assert.equal(await keyboard(app), 'heading');
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the bar counts the ticks, and "all" leaves out backups being deleted or restored`, async () => {
  const words = locale === 'en' ? ['0 selected', '1 selected', '2 selected', '3 selected'] : ['0 seleccionadas', '1 seleccionada', '2 seleccionadas', '3 seleccionadas'];
  const app = await open({locale, points: [point(0), point(1, {deleting: true}), point(2, {protection: 'recovery'}), point(3), point(20, practice), point(21, {...practice, protection: 'recovery'})]});
  const {page, c} = app, {select, all, box, remove, count} = parts(app), why = page.getByText(c.snapshotRecoveryHold, {exact: true});
  const seen = async () => [await count(), await state(all), await remove.isDisabled()];
  assert.equal(await why.count(), 1, 'a preparation backup gives the reason only beside its greyed box');
  await select.click();
  assert.deepEqual(await seen(), [words[0], 'none', true]);
  assert.deepEqual([await box(1).isDisabled(), await box(2).isDisabled()], [true, true]);
  const spoken = (n: number) => box(n).evaluate((e: HTMLInputElement) => [e.getAttribute('aria-label'), e.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)!.textContent!.trim()).join()]);
  assert.deepEqual(await spoken(0), [locale === 'en' ? '25 Dec 2026 03:50' : '25 dic 2026 03:50', undefined]);
  assert.deepEqual([(await spoken(1))[1], (await spoken(2))[1]], [c.fileDeleting, c.snapshotRecoveryHold], 'a greyed box says why');
  assert.equal(await box(21).isDisabled(), true); assert.equal((await spoken(21))[1], c.snapshotRecoveryHold);
  const left = (selector: string) => page.locator(`[data-point="${id(2)}"] ${selector}`).evaluate(e => { const words = document.createRange(); words.selectNodeContents(e); return Math.round(words.getBoundingClientRect().left); });
  assert.equal(await left('> p'), await left('time'), 'why stands under the date');
  await box(0).check(); assert.deepEqual(await seen(), [words[1], 'some', false]);
  await box(20).check(); assert.deepEqual(await seen(), [words[2], 'some', false]);
  await all.click(); assert.deepEqual(await seen(), [words[3], 'all', false]);
  await box(3).uncheck(); assert.deepEqual(await seen(), [words[2], 'some', false]);
  await box(3).check(); await all.click(); assert.deepEqual(await seen(), [words[0], 'none', true]);
  assert.equal(await box(0).isChecked(), false);
  await page.close();
});

test('Delete asks about the ticks, its Cancel keeps them, and afterwards the lists stay open', async () => {
  const app = await open({points: withPractice}), {page, c, cloud, del, cancel, dialog, sent, said, focused} = app;
  const {select, box, remove, bar, boxes, count} = parts(app);
  await select.click(); await box(3).check(); await box(20).check(); await remove.click();
  await page.getByRole('dialog').waitFor(); assert.match(await said(), /Delete 2 backups\?/);
  await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
  assert.equal(await count(), '2 selected', 'Escape in the window leaves the ticks alone');
  await page.waitForFunction(name => document.activeElement?.shadowRoot?.activeElement?.textContent?.trim() === name, c.deleteFiles);
  await remove.click(); await cancel.click(); await dialog.waitFor({state: 'detached'}); assert.equal(await count(), '2 selected');
  cloud.points = withPractice.map(p => p.id === id(3) || p.id === id(20) ? {...p, deleting: true} : p);
  await remove.click(); await del.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(3), id(20)]]);
  assert.deepEqual([await bar.evaluate((e: any) => e.open), await boxes.count(), await page.locator('.backup-list > [data-point]').count(), await page.locator('.preparation').evaluate((e: any) => e.open)], [false, 0, 10, true]);
  assert.deepEqual([await page.locator('[data-download]').count(), await page.getByText(c.fileDeleting, {exact: true}).count()], [10, 2]);
  assert.equal(await focused(), c.snapshotHistory);
  await page.close();
});

test('Escape on a row stops selecting', async () => {
  const app = await open(), {select, box, boxes} = parts(app);
  await select.click(); await box(1).check(); await box(1).press('Escape');
  assert.equal(await boxes.count(), 0);
  await app.page.waitForFunction(name => document.activeElement?.textContent?.trim() === name, app.c.selectFiles);
  await app.page.close();
});

test('Escape on the heading of the preparation backups stops selecting', async () => {
  const app = await open({points: withPractice}), {select, boxes} = parts(app), heading = app.page.locator('.preparation').getByRole('button').first();
  await heading.press('Escape'); await app.page.waitForTimeout(100);
  assert.equal(await heading.evaluate(e => e.matches(':focus')), true, 'before Select it leaves the keyboard alone');
  await select.click(); await heading.press('Escape');
  assert.equal(await boxes.count(), 0);
  await app.page.waitForFunction(name => document.activeElement?.textContent?.trim() === name, app.c.selectFiles);
  await app.page.close();
});

test('Select is not there when nothing can be ticked, or while a download runs', async () => {
  const none = await open({points: [point(0, {deleting: true}), point(1, {protection: 'recovery'})]});
  assert.equal(await parts(none).select.count(), 0); await none.page.close();
  const app = await open(), {select} = parts(app);
  await app.page.evaluate(() => { (window as any).Worker = class { postMessage() {} terminate() {} addEventListener() {} }; });
  assert.equal(await select.count(), 1);
  await app.page.locator(`[data-point="${id(1)}"] [data-download=download]`).click();
  await app.page.waitForFunction(() => (window as any).app.backups.downloading);
  assert.equal(await select.count(), 0);
  await app.page.close();
});

test('the bar and a ticked row run to the edges of the card, and the bar stays at the top', async () => {
  const app = await open({points: [...Array(30).keys()].map(n => point(n))}), {page} = app, {select, box, bar} = parts(app);
  for (const [width, text] of [[390, ''], [1280, ''], [320, '200%']] as const) {
    await page.setViewportSize({width, height: 900}); await page.evaluate(size => { document.documentElement.style.fontSize = size; }, text);
    const heading = page.locator('.backup-list h2'), at = () => heading.evaluate(e => Math.round(e.getBoundingClientRect().top + scrollY)), before = await at();
    await select.click(); await box(1).check();
    assert.equal(await at(), before, 'the heading does not move');
    const card = (await page.locator('wt-card').filter({has: page.locator('.backup-list')}).boundingBox())!;
    for (const strip of [bar, page.locator(`[data-point="${id(1)}"]`), page.locator(`[data-point="${id(2)}"]`)]) {
      const {x, width: wide} = (await strip.boundingBox())!;
      assert.deepEqual([Math.round(x), Math.round(wide)], [Math.round(card.x), Math.round(card.width)]);
    }
    const colour = (n: number) => page.locator(`[data-point="${id(n)}"]`).evaluate(e => getComputedStyle(e).backgroundColor);
    assert.equal(await colour(1), await bar.evaluate(e => getComputedStyle(e).backgroundColor)); assert.notEqual(await colour(2), await colour(1));
    await box(20).scrollIntoViewIfNeeded();
    const wheeled = await page.evaluate(() => Math.min(scrollY + 300, document.documentElement.scrollHeight - innerHeight)); await page.mouse.wheel(0, 300);
    await page.waitForFunction(y => Math.abs(scrollY - y) < 2, wheeled);
    await page.waitForFunction(() => document.querySelector('wt-selecting-header')!.getBoundingClientRect().top === 0);
    const covered = async (n: number) => (await box(n).boundingBox())!.y < (await bar.boundingBox())!.height;
    await box(27).focus(); for (let n = 26; n > 5; n--) { await page.keyboard.press('Shift+Tab'); assert.equal(await covered(n), false, `the bar does not cover the row the keyboard is on: ${n}, at ${width}`); }
    await parts(app).stop.click(); await page.evaluate(() => scrollTo(0, 0));
  }
  await page.close();
});

for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) test(`${locale} ${colorScheme}: selecting passes the accessibility check and fits a phone, also at twice the text size`, async () => {
  const stream = {recoverableAt: now, checkedAt: now, sourceNodeId: venue};
  const app = await open({locale, points: [...withPractice, point(12, {deleting: true})], answer: {continuousRecovery: stream}}), {page, c} = app, {select, box} = parts(app);
  await page.emulateMedia({colorScheme}); await page.setViewportSize({width: 320, height: 700});
  await select.click(); await box(1).check(); await box(21).check();
  await page.evaluate(axe.source);
  assert.deepEqual(await page.evaluate(async () => (await (window as any).axe.run(document)).violations), []);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  assert.deepEqual(await page.locator('.backup-list').evaluate(list => {
    const card = list.closest('wt-card')!.getBoundingClientRect();
    return [...list.querySelectorAll('wt-selecting-header, [data-point] *')].filter(e => e.getBoundingClientRect().right > card.right + 1).map(e => e.outerHTML.slice(0, 80));
  }), [], c.selectFiles);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: with text at twice the size every button of the list is whole and inside the card`, async () => {
  const stream = {recoverableAt: now, checkedAt: now, sourceNodeId: venue};
  const {page} = await open({locale, points: ten, answer: {continuousRecovery: stream}});
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  for (const width of [390, 320]) {
    await page.setViewportSize({width, height: 700});
    assert.deepEqual(await page.locator('.backup-list').evaluate(list => {
      const edge = list.getBoundingClientRect(), buttons = [...list.querySelectorAll('wt-button')];
      return [buttons.length, buttons.filter(e => {
        const button = e.shadowRoot!.querySelector('button')!, {left, right} = button.getBoundingClientRect(), words = document.createRange();
        words.selectNodeContents(e); const text = words.getBoundingClientRect();
        return right > edge.right + 1 || left < edge.left - 1 || text.right > right || text.left < left;
      }).map(e => e.textContent!.trim())];
    }), [9, []], String(width));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, String(width));
    assert.equal(await page.locator('.continuous-copy time').evaluate(e => e.getBoundingClientRect().right <= e.closest('.continuous-copy')!.getBoundingClientRect().right + 1), true, `the continuous copy’s time at ${width}`);
  }
  await page.setViewportSize({width: 390, height: 900}); await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  for (const row of await page.locator('.file-line').all()) {
    const [words, button] = [(await row.locator('> div').boundingBox())!, (await row.locator('wt-button').boundingBox())!];
    assert.ok(button.x >= words.x + words.width && button.y < words.y + words.height, 'at the usual size Download stays beside the time');
  }
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the window names what goes and what is left`, async () => {
  const words = locale === 'en' ? {two: 'Delete 2 backups?', one: 'Delete the backup from 24 Dec 03:50?', old: 'Delete the backup from 20 Dec 2025 03:50?', undone: 'This can’t be undone.',
    left: 'This deletes the newest checked backup. The newest one left will be from 24 Dec 03:50.', none: 'No checked backup will be left in Waitron Cloud.', cancel: 'Cancel', del: 'Delete'}
    : {two: '¿Eliminar 2 copias de seguridad?', one: '¿Eliminar la copia del 24 dic 03:50?', old: '¿Eliminar la copia del 20 dic 2025 03:50?', undone: 'Esta acción no se puede deshacer.',
      left: 'Se eliminará la copia comprobada más reciente. La más reciente que quedará es la del 24 dic 03:50.', none: 'No quedará ninguna copia comprobada en Waitron Cloud.', cancel: 'Cancelar', del: 'Eliminar'};
  const {page, ask, said, dialog} = await open({locale});
  const close = () => page.evaluate(() => (window as any).app.backups.stopSelecting());
  for (const [ticks, lines] of [[[1, 2], [words.two, words.undone]], [[1], [words.one, words.undone]], [[370], [words.old, words.undone]],
    [[0, 2], [words.two, words.left, words.undone]], [[0, 1, 2, 370], [words.two.replace('2', '4'), words.none, words.undone]]] as const) {
    await ask(...ticks);
    assert.deepEqual((await said()).split('\n').map(line => line.trim()).filter(Boolean), [...lines, words.cancel, words.del]);
    assert.equal(await page.getByRole('dialog', {name: lines[0], exact: true}).count(), 1, 'the question is its name');
    await close(); await page.evaluate(() => (window as any).app.draw()); await dialog.waitFor({state: 'detached'});
  }
  await page.close();
});

test('two backups of the same minute are told apart by their seconds', async () => {
  const twins = [point(1, {capturedAt: '2026-12-24T02:50:41.000Z'}), {...point(2), capturedAt: '2026-12-24T02:50:07.000Z'}];
  const {page, cloud, ask, said, del, dialog} = await open({points: twins, orders: [no(409, 'backup_in_use')]});
  await ask(1); assert.match(await said(), /Delete the backup from 24 Dec 03:50:41\?/);
  cloud.points = [{...twins[0]!, protection: 'recovery'}, twins[1]!]; await del.click();
  await dialog.locator('.form-message').getByText('The backup from 24 Dec 03:50:41 is protected by an active recovery.', {exact: true}).waitFor();
  await page.close();
});

test('with a check made five minutes ago Delete sends exactly the ids of the window, and the rows say Deleting', async () => {
  const {page, c, cloud, count, ask, del, dialog, sent, said, focused} = await open({fresh: inFiveMinutes, methods: ['passkey', 'app']});
  await ask(2, 0);
  assert.equal(await focused(), 'Cancel');
  // The list moves on while the person reads: one more arrives and the ticks change.
  cloud.points = [point(-1), ...four];
  await page.evaluate(async () => { const {app} = window as any; await app.backups.reread(); app.backups.tickAll(); });
  assert.match(await said(), /Delete 2 backups\?/);
  cloud.points = [point(-1), point(0, {deleting: true}), point(1), point(2, {deleting: true}), point(370)];
  const venues = count('/installations');
  await del.click();
  await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(0), id(2)]]);
  assert.deepEqual([count('/action-proof/passkey/options'), count('/action-proof/factor'), count('/action-proof')], [0, 0, 1], 'the owner is not asked again');
  for (const n of [0, 2]) {
    const row = page.locator(`[data-point="${id(n)}"]`);
    await row.getByText(c.fileDeleting, {exact: true}).waitFor();
    assert.equal(await row.locator('[data-download]').count(), 0);
  }
  await page.waitForFunction(text => document.activeElement?.textContent === text, c.snapshotHistory);
  await page.waitForFunction(() => !(window as any).app.installations.pending);
  assert.equal(count('/installations'), venues + 1, 'the notices are read again at once');
  assert.equal(await page.evaluate(() => (window as any).app.backups.selecting), false);
  await page.close();
});

test('with a passkey, Delete opens its prompt and then sends the order', async () => {
  const {page, calls, ask, del, box, dialog, sent} = await open({fresh: null, methods: ['passkey']});
  await ask(1);
  assert.equal(await box.count(), 0);
  calls.length = 0;
  await del.click(); await dialog.waitFor({state: 'detached'});
  const wanted = ['/action-proof/passkey/options', '/action-proof/passkey/verify', '/action-proof', '/backups/delete'];
  assert.deepEqual(calls.map(call => call.path).filter(path => wanted.includes(path)), wanted);
  assert.deepEqual(sent(), [[id(1)]]);
  await page.close();
});

test('only cancelling a manual retry shows a line, and nothing is ordered until verified', async () => {
  const {page, c, ask, del, box, dialog, sent, cancelNext, focused, never} = await open({fresh: null, methods: ['passkey']});
  await ask(1); await cancelNext();
  await del.click();
  const retry = dialog.getByRole('button', {name: c.actionProofPasskey});
  await page.waitForFunction(() => !(window as any).app.action.sending);
  assert.equal(await dialog.getByText(c.passkeyCancelled).count(), 0);
  assert.deepEqual(sent(), []);
  await cancelNext(); await retry.click();
  const line = dialog.getByRole('status').filter({hasText: c.passkeyCancelled}); await line.waitFor();
  assert.equal(await line.evaluate(e => getComputedStyle(e).margin), '0px 0px 12px', 'like the window’s other sentences');
  assert.equal(await dialog.getByRole('alert').filter({hasText: /\S/}).count(), 0);
  assert.equal(await box.count(), 0, 'there is no app or recovery code to ask for');
  assert.deepEqual(sent(), []);
  await page.waitForFunction(() => !(window as any).app.action.sending);
  assert.equal(await focused(), c.actionProofPasskey);
  await never();
  await retry.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(1)]]);
  await page.close();
});

test('a passkey that fails says why, in red', async () => {
  const {page, c, ask, dialog, sent, never} = await open({fresh: null, methods: ['passkey'],
    passkeys: [no(403, 'proof_required'), 'lost', no(503, 'temporarily_unavailable'), {status: 429, json: {error: 'rate_limited'}}]});
  await ask(1);
  for (const words of [c.passkeyNotAccepted, c.requestFailed, c.requestFailed, c.limited]) {
    await dialog.locator('[data-test=delete-confirm], [data-confirm] button').click();
    await dialog.getByRole('alert').filter({hasText: words}).waitFor();
    await page.waitForFunction(() => !(window as any).app.action.sending);
    assert.equal(await dialog.getByRole('status').filter({hasText: /\S/}).count(), 0);
  }
  await never();
  assert.deepEqual(sent(), []);
  await page.close();
});

test('with a passkey and an app, the person switches to a code or retries the passkey', async () => {
  for (const [code, kind] of [['123 456', 'totp'], ['11111111-22222222-33333333-44444444', 'recovery']] as const) {
    const {page, c, calls, ask, del, box, dialog, sent, cancelNext, count} = await open({fresh: null, methods: ['passkey', 'app', 'recovery']});
    await ask(1); assert.equal(await box.count(), 0);
    await cancelNext(); await del.click();
    await dialog.getByRole('button', {name: c.useProofCode}).click(); await box.waitFor();
    await box.fill(code); await dialog.getByRole('button', {name: c.factorVerify}).click(); await dialog.waitFor({state: 'detached'});
    assert.deepEqual(calls.filter(call => call.path === '/action-proof/factor').map(call => call.body), [{kind, code: code.replaceAll(' ', '')}]);
    assert.equal(count('/action-proof/passkey/options'), 1);
    assert.deepEqual(sent(), [[id(1)]]);
    await page.close();
  }
  const {page, c, ask, del, box, dialog, sent, cancelNext} = await open({fresh: null, methods: ['passkey', 'app']});
  await ask(1); await cancelNext(); await del.click();
  await dialog.getByRole('button', {name: c.useProofCode}).click(); await box.waitFor();
  await page.waitForFunction(() => !(window as any).app.action.sending);
  await dialog.getByRole('button', {name: c.actionProofPasskey}).click();
  await dialog.locator('[data-confirm] button').click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(1)]], 'switching back allows a passkey retry');
  await page.close();
});

test('with an app Delete comes before the code, then Enter finishes the order', async () => {
  const {page, c, ask, del, box, dialog, sent, calls, focused, never} = await open({fresh: null, factors: [no(403, 'proof_required'), 'lost', no(429, 'rate_limited'), done]});
  await ask(1);
  assert.equal(await dialog.locator('wt-input[name=actionProofCode]').count(), 0);
  await del.click(); await box.waitFor();
  assert.equal(await del.count(), 0);
  assert.equal(await page.getByRole('dialog', {name: 'Verify it’s you to delete backups'}).count(), 1);
  assert.deepEqual(sent(), []);
  const verify = dialog.getByRole('button', {name: c.factorVerify});
  const idle = () => page.waitForFunction(() => !(window as any).app.action.sending);
  const field = dialog.locator('wt-input[name=actionProofCode]');
  await verify.click(); await field.locator('input[aria-invalid=true]').waitFor();
  assert.equal(await field.getByText(c.factorCodeRequired, {exact: true}).count(), 0); await idle();
  await dialog.locator('[data-confirm] button:disabled').waitFor(); await page.waitForTimeout(100);
  assert.equal(await focused(), 'actionProofCode', 'the cursor stays in the box when Verify goes off');
  await box.press('Enter'); await box.press('1'); assert.equal(await verify.isEnabled(), true);
  await box.fill('12345'); await verify.click(); await field.getByText(c.connectCodeWrong, {exact: true}).waitFor(); await idle();
  assert.equal(calls.filter(call => call.path === '/action-proof/factor').length, 0);
  await box.fill('123456');
  assert.equal(await field.getByText(c.connectCodeWrong, {exact: true}).count(), 0, 'typing clears the old answer');
  await page.clock.runFor(3000);
  assert.equal(await box.inputValue(), '123456', 'a redraw keeps what is typed');
  await box.press('Enter'); await field.getByText(c.connectCodeWrong, {exact: true}).waitFor(); await idle();
  assert.equal(await focused(), 'actionProofCode');
  for (const words of [c.requestFailed, c.limited]) {
    await box.fill('123456'); await box.press('Enter');
    await dialog.getByRole('alert').filter({hasText: words}).waitFor(); await idle();
    assert.equal(await field.getByText(c.connectCodeWrong, {exact: true}).count(), 0);
    assert.equal(await focused(), 'actionProofCode');
  }
  await never();
  assert.deepEqual(sent(), []);
  await box.fill('654321'); await box.press('Enter'); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(1)]]);
  await page.close();
});

test('with no passkey or app the window says so, links to Account security and cannot delete', async () => {
  const {page, c, ask, del, box, dialog, sent, said, focused} = await open({fresh: null, methods: ['email']});
  await ask(1);
  await dialog.getByRole('alert').filter({hasText: c.pairEnrollment}).waitFor();
  assert.equal(await box.count(), 0);
  assert.deepEqual([await del.isDisabled(), await focused(), (await said()).includes(c.deleteForGood)], [true, c.billingBackupCancel, false]);
  await dialog.getByRole('link', {name: c.accountSecurity, exact: true}).click();
  await dialog.waitFor({state: 'detached'});
  assert.equal(new URL(page.url()).pathname, '/account');
  assert.deepEqual(sent(), []);
  await page.close();
});

test('when the ten minutes ran out meanwhile, the window asks for the check again instead of an error', async () => {
  const app = await open({orders: [no(403, 'proof_required'), done]});
  await app.ask(1); assert.equal(await app.box.count(), 0);
  app.cloud.fresh = null;
  await app.del.click(); await app.box.waitFor();
  await app.page.waitForFunction(() => !(window as any).app.action.sending);
  assert.equal(await app.dialog.getByRole('alert').filter({hasText: /\S/}).count(), 0);
  assert.equal(await app.focused(), 'actionProofCode');
  await app.page.clock.fastForward(800);
  await app.box.fill('123456'); await app.box.press('Enter'); await app.dialog.waitFor({state: 'detached'});
  assert.deepEqual(app.sent(), [[id(1)], [id(1)]]);
  await app.page.close();
  const key = await open({methods: ['passkey', 'app'], orders: [no(403, 'proof_required'), done]});
  await key.ask(1); key.cloud.fresh = null;
  await key.del.click(); await key.dialog.waitFor({state: 'detached'});
  assert.deepEqual([key.count('/action-proof/passkey/options'), key.sent()], [1, [[id(1)], [id(1)]]]);
  await key.page.close();
  const never = await open({orders: [no(403, 'proof_required'), no(403, 'proof_required')]});
  await never.ask(1); await never.del.click();
  await never.dialog.getByRole('alert').filter({hasText: never.c.actionProofUnavailable}).waitFor();
  await never.never();
  await never.page.close();
});

test('each refusal of the order has its sentence, and Delete can be pressed again', async () => {
  const {page, c, ask, del, dialog, focused, sent} = await open({orders: [no(403, 'permission_denied'), no(403, 'forbidden'), no(401, 'unauthenticated'), no(410, 'unavailable'), 'lost', no(429, 'rate_limited')]});
  await ask(1);
  for (const words of [c.deleteNotOwner, c.forbidden, c.pairSession, c.requestFailed, c.requestFailed, c.limited]) {
    await del.click();
    await dialog.getByRole('alert').filter({hasText: words}).waitFor();
    await page.waitForFunction(() => !(window as any).app.action.sending);
    assert.equal(await focused(), 'Delete');
  }
  assert.equal(sent().length, 6);
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: a backup in use is named and dropped, and with none left Delete is off`, async () => {
  const words = locale === 'en' ? {one: 'The backup from 25 Dec 03:50 is protected by an active recovery.', two: '2 backups are protected by an active recovery.', some: 'A selected backup is protected by an active recovery.'}
    : {one: 'La copia del 25 dic 03:50 está protegida por una recuperación activa.', two: '2 copias están protegidas por una recuperación activa.', some: 'Una de las copias seleccionadas está protegida por una recuperación activa.'};
  const {page, c, cloud, ask, del, cancel, dialog, said, sent, focused} = await open({locale, orders: Array(3).fill(no(409, 'backup_in_use'))});
  const lines = async () => (await said()).split('\n').map(line => line.trim()).filter(Boolean);
  const refused = async (sentence: string) => { await del.click(); await dialog.locator('.form-message').getByText(sentence, {exact: true}).waitFor(); await page.waitForFunction(() => !(window as any).app.action.sending); };
  const one = c.deleteAskOne.replace('{time}', locale === 'en' ? '25 Dec 03:50' : '25 dic 03:50');
  cloud.points = four.slice(0, 3); await page.evaluate(() => (window as any).app.backups.reread());
  await ask(0, 1, 2);
  cloud.points = [four[0]!, point(1, {protection: 'recovery'}), point(2, {protection: 'recovery'})];
  await refused(words.two);
  assert.deepEqual(await lines(), [one, c.newestLeft.replace('{time}', locale === 'en' ? '24 Dec 03:50' : '24 dic 03:50'), c.deleteForGood, c.billingBackupCancel, c.deleteFiles]);
  assert.equal(await focused(), c.deleteFiles);
  cloud.down = true; await refused(words.some); cloud.down = false;
  cloud.points = [point(0, {protection: 'recovery'}), point(1), point(2)];
  await refused(words.one);
  assert.deepEqual(await lines(), [one, c.billingBackupCancel, c.deleteFiles]);
  assert.deepEqual([await del.isDisabled(), await focused()], [true, c.billingBackupCancel]);
  assert.ok((await cancel.boundingBox())!.x < (await dialog.getByRole('alert').boundingBox())!.x + 1, 'Cancel stands at the left');
  await cancel.click(); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(0), id(1), id(2)], [id(0)], [id(0)]]);
  await page.close();
});

test('Escape closes the window and gives the keyboard back, but not while the order is being sent', async () => {
  let finish!: (reply: {status: number}) => void;
  const {page, ask, del, box, dialog, sent} = await open({fresh: null, orders: [new Promise(resolve => {finish = resolve;})]});
  await page.evaluate(() => { const button = document.createElement('button'); button.id = 'opener'; document.body.append(button); button.focus(); });
  await ask(1); await del.click(); await box.fill('12');
  await page.keyboard.press('Escape'); await dialog.waitFor({state: 'detached'});
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'opener');
  assert.deepEqual(await page.evaluate(() => [...(window as any).app.backups.ticked]), [id(1)]);
  await page.evaluate(() => (window as any).ask([])); await del.click(); await box.waitFor();
  assert.equal(await box.inputValue(), '', 'a code half typed does not come back');
  await page.clock.fastForward(800);
  await box.fill('123456'); await box.press('Enter');
  while (!sent().length) await page.waitForTimeout(20);
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 1);
  finish({status: 204}); await dialog.waitFor({state: 'detached'});
  await page.close();
});

test('an earlier order leaves a newer window of the same venue alone', async () => {
  let finish!: (reply: {status: number}) => void;
  const {page, cloud, count, ask, del, box, dialog, said, sent, focused} = await open({orders: [new Promise(resolve => {finish = resolve;}), done]});
  await ask(1); await Promise.all([page.waitForRequest('**/backups/delete'), del.click()]);
  await page.evaluate(path => { const {app} = window as any; app.navigate(path + '/details'); app.navigate(path); }, `/account/venues/${venue}`);
  cloud.fresh = null; await ask(2);
  assert.match(await said(), /^Delete the backup from 23 Dec 03:50\?/);
  await del.click(); await box.fill('12');
  cloud.points = [point(0), point(1, {deleting: true}), point(2), point(370)];
  const venues = count('/installations');
  finish({status: 204}); await page.waitForFunction(() => (window as any).app.backups.page.points[1].deleting);
  while (count('/installations') === venues) await page.waitForTimeout(20);
  assert.equal(await page.getByRole('dialog', {name: 'Verify it’s you to delete backups'}).count(), 1);
  assert.deepEqual([await focused(), await box.inputValue()], ['actionProofCode', '12'], 'its own identity check goes on');
  await page.clock.fastForward(800);
  await box.fill('123456'); await box.press('Enter'); await dialog.waitFor({state: 'detached'});
  assert.deepEqual(sent(), [[id(1)], [id(2)]]);
  await page.close();
});

test('the window closes when the page changes, and a passkey answered late orders nothing', async () => {
  const {page, ask, del, dialog, sent, count} = await open({fresh: null, methods: ['passkey']});
  await ask(1);
  await page.evaluate(() => { navigator.credentials.get = () => new Promise(resolve => { (window as any).late = resolve; }); });
  await del.click();
  await page.waitForFunction(() => !!(window as any).late);
  await page.evaluate(path => (window as any).app.navigate(path), `/account/venues/${venue}/details`);
  await dialog.waitFor({state: 'detached'});
  await page.evaluate(() => (window as any).late(null));
  await page.evaluate(path => (window as any).app.navigate(path), `/account/venues/${venue}`);
  await page.waitForTimeout(200);
  assert.equal(await dialog.count(), 0, 'it does not come back with the page');
  assert.deepEqual(await page.evaluate(() => { const {selecting, ticked, deletion} = (window as any).app.backups; return [selecting, ticked.size, deletion === undefined]; }), [false, 0, true]);
  assert.deepEqual([sent(), count('/action-proof/passkey/verify')], [[], 0]);
  await page.close();
});

test('the download check also says what became of the passkey', async () => {
  const {page, c, count, cancelNext} = await open({fresh: null, methods: ['passkey', 'app'],
    passkeys: [no(403, 'proof_required'), 'lost', {status: 429, json: {error: 'rate_limited'}}, done]});
  await cancelNext();
  await page.locator(`[data-point="${id(1)}"] [data-download=download]`).click();
  const panel = page.locator('.action-window'), use = panel.getByRole('button', {name: c.actionProofPasskey, exact: true});
  await cancelNext(); await use.click();
  await panel.getByRole('status').filter({hasText: c.passkeyCancelled}).waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
  for (const words of [c.passkeyNotAccepted, c.requestFailed, c.limited]) {
    await use.click();
    await panel.locator('.form-message').filter({hasText: words}).waitFor();
    assert.deepEqual([await panel.getByRole('alert').count(), await panel.locator('.form-message svg').count()], [1, 1], 'one red line');
    assert.equal(await panel.getByRole('status').count(), 0);
  }
  const started = page.waitForRequest('**/backup-download-worker.js');
  await use.click(); await started;
  assert.equal(count('/backups/delete'), 0);
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the download check says only at the box that a code was refused`, async () => {
  const {page, c, focused} = await open({locale, fresh: null, factors: [no(403, 'proof_required'), 'lost']});
  await page.locator(`[data-point="${id(1)}"] [data-download=download]`).click();
  const panel = page.locator('.action-window'), field = panel.locator('wt-input[name=actionProofCode]'), wrong = field.getByText(c.connectCodeWrong, {exact: true});
  const once = async (words: string) => assert.deepEqual([await field.getByText(words, {exact: true}).count(), await panel.getByText(words, {exact: true}).count(), await panel.getByRole('alert').count()], [1, 1, 0]);
  await panel.locator('[data-confirm]:not([aria-disabled=true])').waitFor({state:'attached'}); await field.locator('input').fill('12'); await field.locator('input').press('Enter'); await wrong.waitFor(); await once(c.connectCodeWrong);
  await field.locator('input').fill('123456'); await field.locator('input').press('Enter'); await wrong.waitFor(); await once(c.connectCodeWrong);
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'actionProofCode'); assert.equal(await focused(), 'actionProofCode', 'the keyboard goes back to the box');
  await field.locator('input').fill('654321'); await wrong.waitFor({state: 'detached'});
  await field.locator('input').press('Enter');
  await panel.locator('.form-message').filter({hasText: c.requestFailed}).waitFor();
  assert.equal(await wrong.count(), 0, 'no answer is not a refusal');
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: an identity check or an order that finds the session over says so in red, and the page goes to Sign in`, async () => {
  const words = locale === 'en' ? 'Your session has ended.' : 'Tu sesión ha terminado.';
  for (const from of ['download', 'window', 'order'] as const) {
    const {page, c, cloud, ask, del, dialog, sent, cancelNext} = await open({locale, fresh: from === 'order' ? late : null, methods: ['passkey'], orders: [no(401, 'session_expired')]});
    let release!: () => void; const ended = new Promise<void>(resolve => {release = resolve;});
    const retry = dialog.getByRole('button', {name: c.actionProofPasskey, exact: true});
    if (from === 'download') {
      await cancelNext();
      await page.locator(`[data-point="${id(1)}"] [data-download=download]`).click();
      await retry.waitFor();
      await page.waitForFunction(() => !(window as any).app.action.sending);
    } else await ask(1);
    cloud.ended = ended;
    await (from === 'download' ? retry : del).click();
    await (from === 'download' ? page.locator(`[data-point="${id(1)}"]`) : dialog).locator('.form-message').getByText(words, {exact: true}).waitFor();
    release();
    await page.waitForURL('**/login');
    assert.deepEqual([await dialog.count(), sent()], [0, from === 'order' ? [[id(1)]] : []]);
    await page.close();
  }
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the name of the code box is whole at 320 px and at twice the text size`, async () => {
  const {page, ask, del, box, dialog} = await open({locale, fresh: null});
  await page.setViewportSize({width: 320, height: 700});
  await ask(1); await del.click(); await box.waitFor();
  const label = dialog.locator('wt-input[name=actionProofCode] .field-label-text');
  for (const size of ['100%', '200%']) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, size);
    assert.equal(await label.evaluate(e => e.scrollWidth <= e.clientWidth), true, size);
  }
  await page.close();
});

for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) test(`${locale} ${colorScheme}: the window passes the accessibility check and fits a phone`, async () => {
  const {page, c, ask, del, box, dialog, cancelNext} = await open({locale, fresh: null, methods: ['passkey', 'app']});
  await page.emulateMedia({colorScheme}); await page.setViewportSize({width: 320, height: 700});
  await ask(0, 1); await cancelNext(); await del.click();
  await dialog.getByRole('button', {name: c.useProofCode}).click(); await box.waitFor();
  await page.waitForFunction(() => !(window as any).app.action.sending);
  await page.evaluate(axe.source);
  assert.deepEqual(await page.evaluate(async () => (await (window as any).axe.run(document)).violations), []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await dialog.getByText(c.passkeyCancelled).count(), 0);
  if (process.env.BACKUP_DELETE_RECEIPT_DIR) await page.screenshot({path: `${process.env.BACKUP_DELETE_RECEIPT_DIR}/${locale}-${colorScheme}.png`});
  await page.close();
});

test('a failed identity read on retry replaces the earlier deletion refusal', async () => {
  const {page, c, ask, del, dialog, sent} = await open({orders: [no(403, 'forbidden')]});
  try {
    await ask(1); await del.click();
    await dialog.getByRole('alert').filter({hasText: c.forbidden}).waitFor();
    await page.route('**/action-proof', route => route.abort());
    await page.evaluate(() => (window as any).app.actionProof.load());
    await del.click(); await page.waitForFunction(() => !(window as any).app.action.sending);
    assert.equal(await dialog.getByRole('alert').innerText(), c.requestFailed);
    assert.equal(sent().length, 1);
  } finally { await page.close(); }
});

test('Cancel is available during lookup but disabled once deletion starts', async () => {
  let release!: () => void, finish!: (value: {status:number}) => void;
  const lookup = new Promise<void>(resolve => { release = resolve; });
  const order = new Promise<{status:number}>(resolve => { finish = resolve; });
  const {page, ask, del, cancel} = await open({orders: [order], fresh: inFiveMinutes});
  try {
    await ask(1);
    await page.evaluate(() => (window as any).app.actionProof.fence());
    await page.route('**/action-proof', async route => { await lookup; await route.fallback(); });
    const reading = page.waitForRequest('**/action-proof');
    await del.click(); await reading;
    assert.equal(await cancel.isEnabled(), true);
    const deleting = page.waitForRequest('**/backups/delete');
    release(); await deleting;
    assert.equal(await cancel.isDisabled(), true);
  } finally { release(); finish({status:204}); await page.close(); }
});
