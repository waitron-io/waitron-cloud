import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after, before, test} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Browser} from 'playwright';
import {translations} from '../src/locale.ts';

// The page's own code, over invented answers, at 25 December 2026, 11:30 in Madrid.
const now = '2026-12-25T10:30:00.000Z', late = '2099-01-01T00:00:00.000Z', venue = '20000000-0000-4000-8000-000000000001';
const at = (n: number) => new Date(Date.UTC(2026, 11, 25 - n, 2, 50)).toISOString();
type Point = {id: string; capturedAt: string; verification: string; [extra: string]: unknown};
const point = (n: number, extra: Record<string, unknown> = {}): Point => ({
  id: `${String(n + 10).padStart(8, '0')}-1111-4111-8111-111111111111`, capturedAt: at(n), verification: 'verified',
  retention: n % 2 ? 'monthly' : 'daily', expiresAt: late, protection: null, ...extra});
const list = (count: number, extra: (n: number) => Record<string, unknown> = () => ({})) =>
  Array.from({length: count}, (_, n) => point(n, extra(n)));
const trial = {practiceUntil: '2027-01-12T09:15:00.000Z'};

let browser: Browser, script: string, styles: string;
before(async () => {
  const bundle = await build({stdin: {contents: `
   import {applyTokens} from '@waitron-io/ui-core/tokens';
   import {PortalApp} from './src/app.ts';
   applyTokens(document.body);
   window.app=new PortalApp(document.querySelector('#portal'));
  `, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
  script = bundle.outputFiles[0]!.text;
  styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  browser = await chromium.launch({headless: true});
});
after(() => browser.close());

async function open(points: Point[], options: {locale?: 'en' | 'es'; stream?: boolean; answer?: Record<string, unknown>} = {}) {
  const {locale = 'en', stream = true} = options;
  const page = await browser.newPage({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height: 900}});
  page.setDefaultTimeout(4000);
  await page.clock.install({time: new Date(now)});
  const good = points.find(p => !p.practiceUntil && !p.deleting && p.verification === 'verified');
  const installation = {installationId: venue, venueId: venue, organisationId: venue, legalBusinessId: venue, environment: 'production',
    revision: 0, revokedAt: null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true,
    overview: {organisationName: 'Sol SL', businessName: 'Sol SL', venueName: 'Café Sol', countryCode: 'ES',
      latestSnapshotAt: points[0]?.capturedAt ?? null, verifiedSnapshotAt: good?.capturedAt ?? null},
    services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service,
      state: service === 'continuous_backup' && !stream ? 'unconfigured' : 'ready', health: 'healthy', failure: null, observedAt: now})),
    monitoring: {enabled: false, fresh: false, checkedAt: null, incidents: [], remoteChecks: null}};
  await page.route('https://portal.test/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/session') || path.endsWith('/session/activity')) return route.fulfill({json: {accountId: 'owner', expiresAt: late}});
    if (path.endsWith('/action-proof')) return route.fulfill({json: {methods: ['passkey'], freshUntil: null}});
    if (path.endsWith('/installations')) return route.fulfill({json: {installations: [installation]}});
    if (path.endsWith('/backups/list')) return route.fulfill({json: {venueId: venue, points, nextCursor: null, defaultPointId: null, exportAvailable: true,
      continuousRecovery: stream ? {recoverableAt: '2026-12-25T10:29:00.000Z', checkedAt: now, sourceNodeId: venue} : null, ...options.answer}});
    if (path.startsWith('/api/')) return route.fulfill({status: 503, json: {error: 'unavailable'}});
    return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'});
  });
  await page.goto('https://portal.test/account/venues/' + venue);
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: script});
  await page.locator('.backup-list h2').waitFor();
  await page.waitForFunction(() => !!(window as any).app.backups.page);
  const ids = () => page.locator('.backup-list > [data-point]').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.point));
  const c = translations[locale];
  return {page, c, ids, more: page.getByRole('button', {name: c.showMore, exact: true}),
    row: (p: Point) => page.locator(`[data-point="${p.id}"]`)};
}
const idsOf = (points: Point[]) => points.map(p => p.id);

test('the continuous copy stands in a card of its own above the backups', async () => {
  for (const stream of [true, false]) {
    const {page, c} = await open(list(1), {stream});
    const cards = page.locator('.restaurant-cards > wt-card');
    assert.equal(await cards.first().getByRole('heading').innerText(), c.continuousCopy);
    assert.equal((await cards.first().innerText()).replace(/\s+/g, ' ').trim(), `Continuous copy ${stream ? 'Today 11:29' : 'Not configured'}`);
    assert.equal(await cards.nth(1).getByRole('heading').innerText(), c.snapshotHistory);
    assert.equal(await page.locator('.backup-list').getByText(c.continuousCopy).count(), 0);
    await page.close();
  }
});

test('the Backups card stays where it is while the page reads the list again', async () => {
  const {page, c} = await open(list(1));
  const top = async () => (await page.locator('.backup-list h2').boundingBox())!.y, before = await top();
  await page.route('**/api/account/backups/list', () => {}, {times: 1});
  await page.getByRole('button', {name: c.refreshStatus, exact: true}).click();
  await page.locator('.backup-list').getByText(c.wait, {exact: true}).waitFor();
  assert.equal(await top(), before);
  assert.equal(await page.locator('.continuous-copy b').innerText(), '');
  await page.close();
});

test('no backups: the list says so, without Show more', async () => {
  const {page, c, ids, more} = await open([]);
  await page.locator('.backup-list').getByText(c.noFile, {exact: true}).waitFor();
  assert.deepEqual(await ids(), []);
  assert.equal(await more.count(), 0);
  assert.equal(await page.getByText(c.noVerifiedFile, {exact: true}).count(), 0);
  await page.close();
});

test('seven backups are all shown, newest first, each only by its date and time', async () => {
  const points = list(7), {page, ids, more, row} = await open(points);
  assert.deepEqual(await ids(), idsOf(points));
  assert.equal(await more.count(), 0);
  const shown = await Promise.all(points.map(async p => (await row(p).innerText()).replace(/\s+/g, ' ').trim()));
  assert.deepEqual(shown, ['Today 03:50', 'Yesterday 03:50', '23 Dec 03:50', '22 Dec 03:50', '21 Dec 03:50', '20 Dec 03:50', '19 Dec 03:50']
    .map(time => time + ' Verified Download'));
  await page.close();
});

test('eight backups show seven; Show more shows the rest and puts the keyboard on the first one it adds', async () => {
  const points = list(9), {page, ids, more, row} = await open(points);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  await more.press('Enter');
  assert.deepEqual(await ids(), idsOf(points));
  assert.equal(await more.count(), 0);
  assert.equal(await row(points[7]!).evaluate(e => e === document.activeElement), true);
  await page.keyboard.press('Tab');
  assert.equal(await row(points[7]!).locator('[data-download]').evaluate(e => e === document.activeElement), true);
  await page.clock.runFor(2000);
  assert.deepEqual(await ids(), idsOf(points), 'the page redraws every second');
  await page.close();
});

test('the list goes on as far as the newest verified backup', async () => {
  const points = list(12, n => n < 9 ? {verification: n ? 'failed' : 'pending'} : {}), {page, c, ids, more} = await open(points);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 10)));
  assert.equal(await page.getByText(c.noVerifiedFile, {exact: true}).count(), 0);
  await more.click();
  assert.deepEqual(await ids(), idsOf(points));
  await page.close();
});

test('none verified: the page says so above the first backup and still shows seven', async () => {
  const points = list(8, () => ({verification: 'failed'})), {page, c, ids, more, row} = await open(points);
  const words = page.locator('.backup-list').getByText(c.noVerifiedFile, {exact: true});
  assert.ok((await words.boundingBox())!.y < (await row(points[0]!).boundingBox())!.y);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  assert.equal(await more.count(), 1);
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: a backup being deleted says so and offers no download`, async () => {
  const gone = {deleting: true}, points = [...list(9, n => n < 8 ? gone : {}), point(20, {...trial, ...gone}), point(21, trial)];
  const {page, c, ids, row} = await open(points, {locale, answer: {exitDownloadAvailable: true}});
  const word = locale === 'en' ? 'Deleting' : 'Eliminando';
  assert.deepEqual(await ids(), idsOf(points.slice(0, 9)), 'a verified backup being deleted does not end the list');
  await page.getByRole('button', {name: new RegExp(c.practiceFiles)}).click();
  for (const p of [points[0]!, points[9]!]) {
    assert.deepEqual(await row(p).locator('wt-lozenge').allInnerTexts(), [word]);
    assert.equal(await row(p).locator('wt-button').count(), 0);
  }
  for (const p of [points[8]!, points[10]!]) assert.equal(await row(p).locator('[data-download="download"]').count(), 1);
  await page.close();
});

test('a download under way keeps its backup in sight', async () => {
  const points = [...list(12), point(20, trial)], {page, ids, more, row} = await open(points);
  const choose = (id: string) => page.evaluate(id => (window as any).app.backups.select(id), id);
  await choose(points[8]!.id);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 9)));
  assert.equal(await more.count(), 1);
  assert.equal(await row(points[12]!).isVisible(), false);
  await choose(points[12]!.id);
  await row(points[12]!).waitFor();
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  await page.close();
});

for (const [locale, names] of [['en', ['Download backup from 25 Dec 2026 03:50', 'Download Preparation 5 Dec 2026 03:50']],
  ['es', ['Descargar copia del 25 dic 2026 03:50', 'Descargar Preparación 5 dic 2026 03:50']]] as const)
test(`${locale}: Download is heard with the full date and time`, async () => {
  const {page, c} = await open([point(0), point(20, trial)], {locale});
  await page.getByRole('button', {name: new RegExp(c.practiceFiles)}).click();
  for (const name of names) await page.getByRole('button', {name, exact: true}).waitFor();
  await page.close();
});

test('the rest of the list stays shown after Venue details and folds for another visit', async () => {
  const points = list(9), {page, ids, more} = await open(points);
  const go = (path: string) => page.evaluate(path => (window as any).app.navigate(path), path);
  await more.click();
  await go(`/account/venues/${venue}/details`);
  await go(`/account/venues/${venue}`);
  assert.deepEqual(await ids(), idsOf(points));
  await go('/account');
  await go(`/account/venues/${venue}`);
  await more.waitFor();
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  await page.close();
});
