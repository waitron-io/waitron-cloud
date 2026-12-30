import {openVenueSection} from './open-venue-section.ts';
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

async function open(points: Point[], options: {snapshots?: boolean; incident?: boolean; locale?: 'en' | 'es'; stream?: boolean; answer?: Record<string, unknown>; overview?: Record<string, unknown>} = {}) {
  const {locale = 'en', stream = true} = options;
  const page = await browser.newPage({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height: 900}});
  page.setDefaultTimeout(4000);
  await page.clock.install({time: new Date(now)});
  const good = points.find(p => !p.practiceUntil && !p.deleting && p.verification === 'verified');
  const installation = {installationId: venue, venueId: venue, organisationId: venue, legalBusinessId: venue, environment: 'production',
    revision: 0, revokedAt: null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true,
    overview: {organisationName: 'Sol SL', businessName: 'Sol SL', venueName: 'Café Sol', countryCode: 'ES',
      latestSnapshotAt: points[0]?.capturedAt ?? null, verifiedSnapshotAt: good?.capturedAt ?? null, ...options.overview},
    services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => {
      const off = (service === 'retained_snapshots' && options.snapshots === false) || (service === 'continuous_backup' && !stream);
      return {service, state: off ? 'unconfigured' : 'ready', health: off ? 'unknown' : 'healthy', failure: null, observedAt: off ? null : now};
    }),
    monitoring: options.incident ? {enabled: true, fresh: true, checkedAt: now, remoteChecks: null,
      incidents: [{kind: 'snapshot_stale', openedAt: now, changedAt: now}]} : {enabled: false, fresh: false, checkedAt: null, incidents: [], remoteChecks: null}};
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
  await page.goto('https://portal.test/account/venues/' + venue + '/backups');
  await page.addStyleTag({content: styles});
  await page.addScriptTag({content: script});
  await page.locator('.backup-list').waitFor();
  await page.waitForFunction(() => !!(window as any).app.backups.page);
  const ids = () => page.locator('.backup-list > [data-point]').evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.point));
  const c = translations[locale];
  const go = (path: string) => page.evaluate(path => (window as any).app.navigate(path), `/account/venues/${venue}${path}`);
  return {page, c, ids, go, live: page.locator('.venue-fact').filter({hasText: c.recoveryLiveBackup}).locator('.fact-value'), dots: page.locator('.venue-fact').filter({hasText: c.snapshotHistory}).locator('dashboard-status-dot'), more: page.getByRole('button', {name: c.showMore, exact: true}),
    row: (p: Point) => page.locator(`[data-point="${p.id}"]`)};
}
const idsOf = (points: Point[]) => points.map(p => p.id);

for (const locale of ['en', 'es'] as const) test(locale + ' backup checks and an unknown live recovery time', async () => {
  const {page, go, live} = await open(list(3, n => ({verification: ['pending','failed','verified'][n]})), {locale, answer: {continuousRecovery: null}});
  const failed = page.locator('.file-line').nth(1);
  const words = (await failed.locator('> div').boundingBox())!;
  const download = (await failed.locator('wt-button').boundingBox())!;
  assert.ok(download.x >= words.x + words.width && download.y < words.y + words.height, 'Download stays beside a failed check');
  assert.deepEqual(await page.locator('[data-point] wt-lozenge').allTextContents(), locale === 'en'
    ? ['Checking', 'Failed its check', 'Checked'] : ['Comprobando', 'Comprobación fallida', 'Comprobada']);
  await go('');
  assert.equal(await page.locator('.venue-fact').nth(2).locator('.fact-label').innerText(), locale === 'en' ? 'Live backup' : 'Copia en directo');
  assert.equal(await live.innerText(), locale === 'en' ? 'Not known' : 'No se sabe');
  await page.close();
});

test('the live backup is a row of the venue page and not on Backups', async () => {
  for (const stream of [true, false]) {
    const {page, c, go, live} = await open(list(1), {stream});
    assert.equal(await page.locator('main').getByText(c.recoveryLiveBackup).count(), 0);
    await go('');
    assert.equal(await live.innerText(), stream ? 'Up to 11:29' : 'Off');
    assert.equal(await page.locator('.backup-list').count(), 0);
    await page.close();
  }
});

test('the Backups card stays where it is while the page reads the list again', async () => {
  const {page, c, go, live} = await open(list(1));
  const top = async () => (await page.locator('main wt-card').boundingBox())!.y, before = await top();
  await page.route('**/api/account/backups/list', () => {}, {times: 1});
  await page.getByRole('button', {name: c.refreshStatus, exact: true}).click();
  await page.locator('.backup-list').getByText(c.wait, {exact: true}).waitFor();
  assert.equal(await top(), before);
  await go('');
  assert.equal(await live.innerText(), '');
  await page.close();
});

test('a failed read keeps the live backup, and Try again does not move the Backups card', async () => {
  for (const stream of [true, false]) {
    const {page, c, go, live: copy} = await open(list(1), {stream});
    const top = async () => (await page.locator('main wt-card').boundingBox())!.y, before = await top();
    const retry = page.locator('.backup-list').getByRole('button', {name: c.retry, exact: true});
    await page.route('**/api/account/backups/list', route => route.fulfill({status: 503, json: {error: 'unavailable'}}), {times: 1});
    await page.getByRole('button', {name: c.refreshStatus, exact: true}).click();
    await retry.waitFor();
    assert.equal(await top(), before);
    await go('');
    assert.equal(await copy.innerText(), stream ? 'Not known' : 'Off');
    await go('/backups');
    await page.route('**/api/account/backups/list', () => {}, {times: 1});
    await retry.click();
    await page.locator('.backup-list').getByText(c.wait, {exact: true}).waitFor();
    assert.equal(await top(), before);
    await go('');
    assert.equal(await copy.innerText(), '');
    await page.close();
  }
});

test('a venue opened again during a wait shows what is known of the live backup', async () => {
  const {page, c, live} = await open(list(1), {stream: false});
  await page.route('**/api/account/backups/list', route => route.fulfill({status: 429, headers: {'Retry-After': '60'}, json: {error: 'rate_limited'}}), {times: 1});
  await page.getByRole('button', {name: c.refreshStatus, exact: true}).click();
  await page.locator('.backup-list').getByRole('alert').waitFor();
  for (const path of ['/account', `/account/venues/${venue}`]) await page.evaluate(path => (window as any).app.navigate(path), path);
  assert.equal(await live.innerText(), 'Off');
  await page.close();
});

test('once downloads have ended, the live backup says Stopped, has no value during a read and is not known after a failed one', async () => {
  const exitRecovery = {effectiveEndAt: '2026-01-01T12:00:00.000Z', deadlineAt: '2026-04-01T12:00:00.000Z', expired: true};
  const {page, c, go, live: copy} = await open(list(1), {answer: {exitRecovery}});
  const says = async (value: string) => { await go(''); await page.locator('.venue-fact').first().waitFor(); assert.equal(await copy.innerText(), value); await go('/backups'); };
  const wait = page.locator('.backup-list').getByText(c.wait, {exact: true});
  const retry = page.locator('.backup-list').getByRole('button', {name: c.retry, exact: true});
  const hold = async () => {
    let fail!: () => void;
    const held = new Promise<void>(resolve => {fail = resolve;});
    await page.route('**/api/account/backups/list', async route => {await held; await route.fulfill({status: 503, json: {error: 'unavailable'}});}, {times: 1});
    return fail;
  };
  await says('Stopped');
  for (const press of [page.getByRole('button', {name: c.refreshStatus, exact: true}), retry]) {
    const fail = await hold();
    await press.click();
    await wait.waitFor();
    await says('');
    fail();
    await retry.waitFor();
    await says('Not known');
  }
  await page.close();
});

test('no backups: the list says so, without Show more', async () => {
  const {page, c, ids, more} = await open([]);
  await page.locator('.backup-list').getByText(c.noFile, {exact: true}).waitFor();
  assert.deepEqual(await ids(), []);
  assert.equal(await more.count(), 0);
  assert.equal(await page.getByText(c.noVerifiedSnapshot, {exact: true}).count(), 0);
  await page.close();
});

test('seven backups are all shown, newest first, each only by its date and time', async () => {
  const points = list(7), {page, ids, more, row} = await open(points);
  assert.deepEqual(await ids(), idsOf(points));
  assert.equal(await more.count(), 0);
  const shown = await Promise.all(points.map(async p => (await row(p).innerText()).replace(/\s+/g, ' ').trim()));
  assert.deepEqual(shown, ['Today 03:50', 'Yesterday 03:50', '23 Dec 03:50', '22 Dec 03:50', '21 Dec 03:50', '20 Dec 03:50', '19 Dec 03:50']
    .map(time => time + ' Checked Download'));
  await page.close();
});

test('eight backups show seven; Show more shows the rest and puts the keyboard on the first one it adds', async () => {
  const points = list(8), {page, ids, more, row} = await open(points);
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

test('the list goes on as far as the newest checked backup', async () => {
  const points = list(12, n => n < 9 ? {verification: n ? 'failed' : 'pending'} : {}), {page, c, ids, more} = await open(points);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 10)));
  assert.equal(await page.getByText(c.noVerifiedSnapshot, {exact: true}).count(), 0);
  await more.click();
  assert.deepEqual(await ids(), idsOf(points));
  await page.close();
});

test('a checked backup in the list is enough, whatever the older venue summary says', async () => {
  for (const [latestSnapshotAt,verifiedSnapshotAt] of [[null,null],[at(3),null],[at(3),at(3)]] as const) {
    const {page, c, row, go, dots} = await open(list(1), {overview: {verifiedSnapshotAt,latestSnapshotAt,latestSnapshotVerification:verifiedSnapshotAt?'verified':latestSnapshotAt?'failed':null}});
    await row(point(0)).getByText(c.snapshotVerified, {exact: true}).waitFor();
    assert.equal(await page.getByText(c.noVerifiedSnapshot, {exact: true}).count(), 0);
    await go('');
    await page.locator('.venue-fact').first().waitFor();
    assert.deepEqual([await page.locator('.venue-step').count(), await dots.count()],[0,0]);
    await page.close();
  }
});

test('a retained file stays visible without age warnings until scheduled backups are configured', async () => {
  const file = point(6);
  const {page, c, row, go} = await open([file], {snapshots: false});
  await row(file).getByText(c.snapshotVerified, {exact: true}).waitFor();
  await go('');
  await page.locator('.venue-step').getByText('Set up backups in the Dashboard.',{exact:true}).waitFor();
  const banners = await page.locator('.venue-step').getByText(c.oldBackup,{exact:true}).count();
  await openVenueSection(page, 'details');
  await page.locator('.venue-details').waitFor();
  assert.ok(!(await page.locator(".venue-details").innerText()).includes(venue));
  assert.deepEqual([banners, await page.getByText(c.snapshotOld, {exact: true}).count()], [0, 0]);
  await page.close();
});

test('weekly backup warnings agree on the venue page and Venue details', async () => {
  for (const hours of [144, 191, 193]) {
    const capturedAt = new Date(Date.parse(now) - hours * 3600000).toISOString();
    const {page, c, go, dots} = await open([point(0, {capturedAt})], {overview: {weekly: true}, incident: hours === 193});
    const warning = hours === 193 ? 1 : 0;
    await go('');
    await page.locator('.venue-fact').first().waitFor();
    assert.equal(await dots.count(),warning);
    const banner = page.locator('.venue-step');
    assert.equal(await banner.count(), warning);
    if (warning) {
      assert.match(await banner.innerText(),/Last checked backup too old/);
      assert.equal(await banner.locator('time').getAttribute('datetime'),capturedAt);
    }
    await openVenueSection(page, 'details');
    await page.locator('.venue-details').waitFor();
    assert.equal(await page.getByText(c.snapshotOld, {exact: true}).count(), 0);
    assert.equal(await page.getByText('This checked backup is more than eight days old.', {exact: true}).count(), 0);
    assert.equal(await page.getByText('There is no checked backup from the last eight days.', {exact: true}).count(), warning);
    await page.close();
  }
});

test('Venue details says once that the checked backup is too old', async () => {
  for (const weekly of [false, true]) for (const incident of [false, true]) {
    const {page, c, go} = await open([point(9)], {overview: weekly ? {weekly} : {}, incident});
    await go('');
    await openVenueSection(page, 'details');
    await page.locator('.venue-details').waitFor();
    const warnings = [c.snapshotOld, c.weeklySnapshotOld, c.monitorSnapshotStale, c.monitorWeeklyStale];
    const shown = (await page.locator('.venue-details p').allTextContents()).filter(text => (warnings as string[]).includes(text));
    assert.deepEqual(shown, [incident ? (weekly ? c.monitorWeeklyStale : c.monitorSnapshotStale) : weekly ? c.weeklySnapshotOld : c.snapshotOld]);
    await page.close();
  }
});

test('a newer listed weekly copy clears the warning from a late overview', async () => {
  const older = new Date(Date.parse(now) - 193 * 3600000).toISOString();
  const {page, go, dots} = await open([point(6)], {overview: {weekly: true, verifiedSnapshotAt: older, latestSnapshotAt: older}});
  assert.equal(await page.locator('.backup-list wt-banner').count(), 0);
  await go('');
  await page.locator('.venue-fact').first().waitFor();
  assert.deepEqual([await dots.count(), await page.locator('.venue-step').count()], [0, 0]);
  await page.close();
});

test('none verified: the venue page says so and Backups still shows seven', async () => {
  const points = list(8, () => ({verification: 'failed'})), {page, c, ids, more, go, dots} = await open(points,{overview:{latestSnapshotVerification:'failed'}});
  assert.equal(await page.locator('.backup-list').getByText(c.noVerifiedSnapshot,{exact:true}).count(),0);
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  assert.equal(await more.count(), 1);
  await go('');
  await page.locator('.venue-step').getByText(c.failedBackup, {exact: true}).waitFor();
  assert.equal(await dots.count(), 1);
  await page.close();
});

for (const locale of ['en', 'es'] as const) test(`${locale}: a backup being deleted says so and offers no download`, async () => {
  const gone = {deleting: true}, points = [...list(9, n => n < 8 ? gone : {}), point(20, {...trial, ...gone}), point(21, trial)];
  const {page, c, ids, row} = await open(points, {locale, answer: {exitDownloadAvailable: true}});
  const word = locale === 'en' ? 'Deleting' : 'Eliminando';
  assert.deepEqual(await ids(), idsOf(points.slice(0, 9)), 'a checked backup being deleted does not end the list');
  await page.getByRole('button', {name: new RegExp(c.practiceFiles)}).click();
  for (const p of [points[0]!, points[9]!]) {
    assert.deepEqual(await row(p).locator('wt-lozenge').allInnerTexts(), [word]);
    assert.equal(await row(p).locator('wt-button').count(), 0);
  }
  for (const p of [points[8]!, points[10]!]) assert.equal(await row(p).locator('[data-download="download"]').count(), 1);
  await page.close();
});

test('the list opens as far as the backup chosen for download', async () => {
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

for (const [locale, name] of [['en', 'Download Preparation 5 Dec 2026 03:50'], ['es', 'Descargar Preparación 5 dic 2026 03:50']] as const)
test(`${locale}: Download on a preparation backup is heard with the full date and time`, async () => {
  const {page, c} = await open([point(0), point(20, trial)], {locale});
  await page.getByRole('button', {name: new RegExp(c.practiceFiles)}).click();
  await page.getByRole('button', {name, exact: true}).waitFor();
  await page.close();
});

test('the rest of the list stays shown after Venue details and folds for another visit', async () => {
  const points = list(9), {page, ids, more} = await open(points);
  const go = (path: string) => page.evaluate(path => (window as any).app.navigate(path), path);
  await more.click();
  await go(`/account/venues/${venue}/details`);
  await go(`/account/venues/${venue}/backups`);
  assert.deepEqual(await ids(), idsOf(points));
  await go('/account');
  await go(`/account/venues/${venue}/backups`);
  await more.waitFor();
  assert.deepEqual(await ids(), idsOf(points.slice(0, 7)));
  await page.close();
});

test('a quiet re-read while the identity check is read does not stop the download', async () => {
  const {page, c, row} = await open(list(2));
  let answer!: () => void;
  const held = new Promise<void>(resolve => {answer = resolve;});
  await page.route('**/api/account/action-proof', async route => {await held; await route.fulfill({json: {methods: ['passkey'], freshUntil: late}});}, {times: 1});
  const asked = page.waitForRequest('**/backup-download-worker.js').catch(() => undefined);
  await row(point(0)).locator('[data-download="download"]').click();
  await page.evaluate(() => (window as any).app.backups.reread());
  answer();
  assert.ok(await asked, 'the download went on');
  assert.equal(await row(point(0)).getByText(c.wait).count(), 0);
  await page.close();
});

test('a failed backup warns before downloading and a good one does not', async () => {
  const failed = point(0, {verification: 'failed'}), good = point(1);
  const {page, row} = await open([failed, good]);
  const download = (p: Point) => row(p).locator('[data-download="download"]').click();
  await page.route('**/api/account/action-proof', route => route.fulfill({json:{methods:['app'],freshUntil:null}}));
  const warning = page.locator('.action-window');
  await download(failed);
  await warning.getByText('It may not restore.').waitFor();
  await warning.locator('[slot=cancel]').click();
  await warning.waitFor({state: 'detached'});
  assert.equal(await row(failed).locator('.action-proof').count(), 0);
  await download(failed);
  await warning.getByRole('button', {name: 'Download', exact: true}).click();
  const check = warning.getByText('Verify it’s you to download the backup', {exact:true});
  await check.waitFor();
  await warning.locator('[slot=cancel]').click();
  await download(good);
  await check.waitFor();
  assert.equal(await warning.getByText('It may not restore.').count(), 0);
  assert.equal(await warning.locator('p').count(),0);
  await page.close();
});

test('a recent check returns the keyboard to Download after the failed backup warning', async () => {
  const failed = point(7, {verification: 'failed'});
  const {page, row, more} = await open([...list(7), failed]);
  await more.click();
  try {
    await page.route('**/api/account/action-proof', route => route.fulfill({json: {methods: ['passkey'], freshUntil: late}}));
    const download = row(failed).locator('[data-download="download"]');
    await download.click();
    await page.locator('.action-window').getByRole('button', {name: 'Download', exact: true}).click();
    await download.waitFor();
    assert.ok(await download.evaluate(button => button.matches(':focus-within')));
  } finally { await page.close(); }
});

test('cancelling the failed-file warning keeps another transfer paused', async () => {
  const failed = point(0, {verification:'failed'}), good = point(1);
  const {page, row, c} = await open([failed, good]);
  try {
    await page.route('**/api/account/action-proof', route => route.fulfill({json:{methods:['app'],freshUntil:late}}));
    await page.evaluate(() => {
      (window as any).Worker = class {
        onmessage!: (event: unknown) => void;
        postMessage() { this.onmessage({data:{kind:'proof'}}); }
        terminate() {}
      };
    });
    await row(good).locator('[data-download=download]').click();
    const resume = row(good).getByRole('button',{name:c.continue,exact:true});
    await resume.waitFor();
    assert.equal(await row(good).locator('.snapshot-actions').count(),0);
    await row(failed).locator('[data-download=download]').click();
    await page.locator('.action-window [slot=cancel]').click();
    assert.equal(await resume.isVisible(),true);
    await page.route('**/api/account/backups/list',route=>route.fulfill({json:{venueId:venue,points:[failed,good],nextCursor:null,defaultPointId:null,continuousRecovery:null,exitRecovery:{expired:true,deadlineAt:now,effectiveEndAt:now}}}));
    assert.ok(await page.evaluate(()=>(window as any).app.backups.reread()));
    assert.equal(await resume.count(),0);
  } finally { await page.close(); }
});

test('a database download keeps the file in view while the button is disabled', async () => {
  const {page, row, more} = await open(list(12),{answer:{exitDownloadAvailable:true}});
  try {
    await more.click();
    await page.route('**/api/account/action-proof', route => route.fulfill({json:{methods:['app'],freshUntil:late}}));
    await page.evaluate(() => {
      (window as any).Worker = class {
        constructor() { (window as any).transfer=this; }
        postMessage() {}
        terminate() {}
      };
    });
    const file = row(point(6)), save = file.locator('[data-download=download-database]');
    await save.click();
    await page.waitForFunction(()=>!!(window as any).transfer && !(window as any).app.action);
    await file.getByRole('status').waitFor();
    assert.equal(await file.evaluate(e=>e.getBoundingClientRect().top<innerHeight),true);
    await page.evaluate(()=> (window as any).transfer.onmessage({data:{ok:false,status:410,retryAfterMs:0}}));
    await file.getByRole('alert').waitFor();
    assert.ok(await save.evaluate(e=>e.matches(':focus-within')));
  } finally { await page.close(); }
});

test('a failed download check focuses the refusal and a new list closes an open check',async()=>{
  const {page,row,c}=await open(list(2));
  try{
    const download=row(point(0)).locator('[data-download=download]');
    await page.evaluate(()=>{const app=(window as any).app;app.installations.error='requestFailed';app.draw();});
    await page.getByRole('alert').getByText(c.requestFailed).first().waitFor();
    await page.route('**/api/account/action-proof',route=>route.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
    await download.click();
    const error=row(point(0)).getByRole('alert');
    await error.getByText(c.requestFailed).waitFor();
    assert.ok(await error.evaluate(e=>e.matches(':focus-within')));
    await page.route('**/api/account/action-proof',route=>route.fulfill({json:{methods:['app'],freshUntil:null}}));
    await download.click();await page.getByRole('dialog').waitFor();
    await page.evaluate(()=>(window as any).app.backups.load());
    await page.locator('.action-window').waitFor({state:'detached'});
  }finally{await page.close();}
});
