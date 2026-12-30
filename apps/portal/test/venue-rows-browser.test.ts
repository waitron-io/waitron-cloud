import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {chromium, type Browser} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {translations} from '../src/locale.ts';

// The built pages over invented answers, at 29 December 2026, 16:25 in Madrid.
const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const now = '2026-12-29T15:25:00.000Z', late = '2099-01-01T00:00:00.000Z', id = '20000000-0000-4000-8000-000000000001';
const live = '2026-12-29T15:24:00.000Z', file = '2026-12-29T04:10:00.000Z';
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

type Change = {venue?: object; overview?: object; states?: Record<string, object>; stream?: string | null; locale?: 'en' | 'es'; height?: number};
async function open({venue = {}, overview = {}, states = {}, stream = live, locale = 'en', height = 900}: Change) {
  const page = await browser.newPage({locale, timezoneId: 'Europe/Madrid', viewport: {width: 390, height}});
  page.setDefaultTimeout(4000);
  await page.clock.install({time: new Date(now)});
  const installation = {installationId: id, venueId: id, organisationId: id, legalBusinessId: id, environment: 'production', revision: 0,
    revokedAt: null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true, ...venue,
    overview: {venueName: 'Café Sol', organisationName: 'Sol', businessName: 'Sol Hostelería SL', countryCode: 'ES', latestSnapshotAt: file,
      latestSnapshotVerification: 'verified', verifiedSnapshotAt: file, ...overview},
    services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'ready', health: 'healthy', failure: null, observedAt: now, ...states[service]}))};
  await page.route('https://portal.test/**', async route => {
    const url = new URL(route.request().url()).pathname;
    if (!url.startsWith('/api/')) {
      const response = portalResponse(new Request(route.request().url()), assets);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const data: Record<string, unknown> = {session: {accountId: 'owner', expiresAt: late}, activity: {accountId: 'owner', expiresAt: late},
      installations: {installations: [installation]}, 'owner-transfers': {organisations: [], offers: []},
      list: {venueId: id, points: installation.overview.latestSnapshotAt ? [{id, capturedAt: file, verification: 'verified', retention: 'daily', expiresAt: late, protection: null}] : [],
        nextCursor: null, defaultPointId: null, exportAvailable: true, continuousRecovery: stream && {recoverableAt: stream, checkedAt: now, sourceNodeId: id}}};
    const answer = data[url.split('/').at(-1)!];
    return answer ? route.fulfill({json: answer}) : route.fulfill({status: 503, json: {error: 'unavailable'}});
  });
  await page.goto('https://portal.test/account/venues/' + id);
  await page.locator('main h1').waitFor();
  await page.waitForLoadState('networkidle');
  const c = translations[locale], rows = page.locator('main .venue-fact');
  return {page, c, rows,
    said: () => rows.evaluateAll(all => all.map(row => (row.querySelector('dashboard-status-dot') ? '! ' : '')
      + [...row.querySelectorAll('.fact-label, .fact-value')].map(e => e.textContent!.replace(/\s+/g, ' ').trim()).join(': ')))};
}

const setting = {state: 'provisioning', health: 'unknown', observedAt: null}, off = {state: 'unconfigured', health: 'unknown', observedAt: null}, bad = {health: 'failed'};
const none = {latestSnapshotAt: null, verifiedSnapshotAt: null, latestSnapshotVerification: null};
for (const [name, change, expected] of [
  ['all well', {}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Up to 16:24', 'Backups: Today 05:10']],
  ['all well, in Spanish', {locale: 'es'}, ['Conexión: Conectado', 'Acceso remoto: Funcionando', 'Copia en directo: Hasta las 16:24', 'Copias de seguridad: Hoy 05:10']],
  ['a live backup from an earlier day', {stream: '2026-12-26T11:16:00.000Z'}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Up to 26 Dec 12:16', 'Backups: Today 05:10']],
  ['a live backup from an earlier day, in Spanish', {locale: 'es', stream: '2026-12-26T11:16:00.000Z'}, ['Conexión: Conectado', 'Acceso remoto: Funcionando', 'Copia en directo: Hasta el 26 dic 12:16', 'Copias de seguridad: Hoy 05:10']],
  ['not connected', {venue: {lastContactAt: '2026-12-26T11:17:00.000Z'}}, ['! Connection: Not connected since 26 Dec 12:17', 'Remote access: Not known', 'Live backup: Up to 16:24', 'Backups: Today 05:10']],
  ['not connected yet', {venue: {lastContactAt: null, leaseExpiresAt: null}, overview: none, states: {continuous_backup: off, remote_access: off, retained_snapshots: off}, stream: null},
    ['! Connection: Not connected yet', 'Remote access: Off', 'Live backup: Off', '! Backups: None']],
  ['an out of date status', {venue: {leaseExpiresAt: '2026-12-29T15:00:00.000Z'}}, ['! Connection: Status out of date', 'Remote access: Not known', 'Live backup: Up to 16:24', 'Backups: Today 05:10']],
  ['failed services', {states: {continuous_backup: bad, remote_access: bad}}, ['Connection: Connected', '! Remote access: Not working', '! Live backup: Not working', 'Backups: Today 05:10']],
  ['a failed check', {overview: {latestSnapshotAt: now, latestSnapshotVerification: 'failed'}}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Up to 16:24', '! Backups: Latest backup failed its check']],
  ['services being set up', {overview: {guestMenuOff: true, latestSnapshotVerification: 'pending', verifiedSnapshotAt: null}, states: {continuous_backup: setting, remote_access: setting}, stream: null},
    ['Connection: Connected', 'Remote access: Guest menu off', 'Live backup: Setting up', 'Backups: Today 05:10']],
  ['a blocked menu', {venue: {menuBlockedByWaitron: true}}, ['Connection: Connected', '! Remote access: Blocked by Waitron', 'Live backup: Up to 16:24', 'Backups: Today 05:10']],
  ['an unknown live backup and backups switched off', {stream: null, states: {retained_snapshots: off}}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Not known', '! Backups: Backups off']],
] as const) test(`the venue's rows: ${name}`, async () => {
  const {page, said} = await open(change as Change);
  assert.deepEqual(await said(), expected);
  await page.close();
});

test('an old last backup keeps its date, and a first one under check says so', async () => {
  for (const [overview, row] of [
    [{latestSnapshotAt: '2026-12-26T04:10:00.000Z', verifiedSnapshotAt: '2026-12-26T04:10:00.000Z'}, '! Backups: 26 Dec 05:10'],
    [{latestSnapshotVerification: 'pending', verifiedSnapshotAt: null}, 'Backups: Checking first backup'],
  ] as const) {
    const {page, said} = await open({overview});
    // The list itself holds nothing newer.
    await page.route('**/api/account/backups/list', route => route.fulfill({json: {venueId: id, points: [], nextCursor: null, defaultPointId: null, exportAvailable: true, continuousRecovery: null}}));
    await page.reload(); await page.waitForLoadState('networkidle');
    assert.equal((await said()).at(-1), row);
    await page.close();
  }
});

test('Remote access and Backups open their own pages, and only the rows and More are on the venue page', async () => {
  const {page, rows} = await open({});
  assert.equal(await page.locator('main wt-card').count(), 2);
  assert.equal(await page.locator('main .restaurant-header [role=status], main [data-point]').count(), 0);
  assert.deepEqual(await rows.evaluateAll(all => all.map(row => row.getAttribute('href')?.split('/').at(-1) ?? null)), [null, 'remote-access', null, 'backups']);
  await page.getByRole('link', {name: /^Backups/}).click();
  await page.waitForURL('**/' + id + '/backups');
  await page.locator('h1:focus').filter({hasText: /^Backups$/}).waitFor();
  assert.equal(await page.locator('main').getByRole('heading').count(), 1);
  assert.equal(await page.getByRole('button', {name: 'Refresh status'}).count(), 1);
  assert.equal(await page.locator('[data-point]').count(), 1);
  assert.equal(await page.locator('main').getByText('Live backup').count(), 0);
  await page.close();
});

test('a person without the right sees the connection and Remote access, and no link to either page', async () => {
  const {page, said, rows} = await open({venue: {canRevoke: false}});
  assert.deepEqual(await said(), ['Connection: Connected', 'Remote access: Working']);
  assert.equal(await rows.evaluateAll(all => all.filter(row => row.matches('a') || row.querySelector('a')).length), 0);
  for (const section of ['backups', 'remote-access']) {
    await page.goto('https://portal.test/account/venues/' + id + '/' + section);
    await page.waitForURL('https://portal.test/account/venues/' + id);
  }
  await page.close();
});

for (const [locale, remove] of [['en', 'Remove Café Sol'], ['es', 'Quitar Café Sol']] as const) test(`${locale}: More ends with the venue's own name, and one ordinary venue fits a phone`, async () => {
  const {page, c} = await open({locale, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), true);
  await page.getByRole('button', {name: c.more, exact: true}).click();
  assert.deepEqual((await page.locator('main wt-disclosure a').allTextContents()).map(text => text.trim()),
    [c.venueDetails, c.translationConsent, c.sentReports, c.diagnosticDownload, remove]);
  await page.getByRole('link', {name: remove, exact: true}).click();
  await page.getByRole('heading', {level: 1, name: remove, exact: true}).waitFor();
  assert.equal(await page.title(), remove + ' · Waitron Cloud');
  await page.getByRole('button', {name: remove, exact: true}).waitFor();
  await page.close();
});
