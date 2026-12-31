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

type Change = {venue?: object; overview?: object; states?: Record<string, object>; stream?: string | null; ended?: boolean; locale?: 'en' | 'es'; height?: number; price?: number};
async function open({venue = {}, overview = {}, states = {}, stream = live, ended = false, locale = 'en', height = 900, price}: Change) {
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
        nextCursor: null, defaultPointId: null, exportAvailable: true, continuousRecovery: stream && {recoverableAt: stream, checkedAt: now, sourceNodeId: id},
        ...(ended && {exitRecovery: {effectiveEndAt: '2026-09-01T12:00:00.000Z', deadlineAt: '2026-12-01T12:00:00.000Z', expired: true}})}};
    if (price) {
      data.session = data.activity = {accountId: 'owner', expiresAt: late, billingTrialAvailable: true};
      data.read = {venues: [{venueId: id, level: 'registered', trial: null, canStartTrial: true, connectedPrice: {currency: 'EUR', netCents: price, grossCents: Math.round(price * 1.21)}}]};
    }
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
  ['Cloud access stopped', {venue: {revokedAt: '2026-12-26T11:17:00.000Z'}}, ['! Connection: Cloud access stopped', 'Remote access: Stopped', 'Live backup: Stopped', 'Backups: Today 05:10']],
  ['Cloud access stopped, in Spanish', {locale: 'es', venue: {revokedAt: '2026-12-26T11:17:00.000Z'}}, ['! Conexión: Acceso a Cloud detenido', 'Acceso remoto: Detenido', 'Copia en directo: Detenida', 'Copias de seguridad: Hoy 05:10']],
  ['Cloud access stopped with a live backup that had failed', {venue: {revokedAt: '2026-12-26T11:17:00.000Z'}, states: {continuous_backup: bad}}, ['! Connection: Cloud access stopped', 'Remote access: Stopped', 'Live backup: Stopped', 'Backups: Today 05:10']],
  ['downloads ended, with a live backup nobody can fetch', {ended: true}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Stopped', 'Backups: Today 05:10']],
  ['downloads ended, in Spanish', {ended: true, locale: 'es'}, ['Conexión: Conectado', 'Acceso remoto: Funcionando', 'Copia en directo: Detenida', 'Copias de seguridad: Hoy 05:10']],
  ['downloads ended without a live backup', {ended: true, stream: null, states: {continuous_backup: off}}, ['Connection: Connected', 'Remote access: Working', 'Live backup: Off', 'Backups: Today 05:10']],
  ['downloads ended while the live backup fails', {ended: true, states: {continuous_backup: bad}}, ['Connection: Connected', 'Remote access: Working', '! Live backup: Not working', 'Backups: Today 05:10']],
] as const) test(`the venue's rows: ${name}`, async () => {
  const {page, said} = await open(change as Change);
  assert.deepEqual(await said(), expected);
  await page.close();
});

for (const locale of ['en', 'es'] as const) for (const [name, change] of [
  ['all well', {stream: '2026-12-26T11:16:00.000Z'}],
  ['trouble', {venue: {lastContactAt: '2026-12-26T11:17:00.000Z'}, overview: {latestSnapshotAt: now, latestSnapshotVerification: 'failed'}}],
  ['blocked', {venue: {menuBlockedByWaitron: true}, states: {continuous_backup: bad}}],
] as const) test(`${locale}: with text at twice the size the venue's rows are whole and apart (${name})`, async () => {
  const {page, rows} = await open({...change as Change, locale});
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await rows.count(), 4);
  assert.deepEqual(await rows.evaluateAll(all => {
    const card = all[0]!.closest('wt-card')!.getBoundingClientRect(), wrong: string[] = [];
    const words = (e: Element) => { const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect(); };
    let below = card.top;
    for (const row of all) {
      const label = row.querySelector('.fact-label')!, value = row.querySelector('.fact-value')!, arrow = row.querySelector('wt-icon')?.getBoundingClientRect();
      for (const part of [label, value]) {
        const text = words(part), said = part.textContent!.trim();
        if (parseFloat(getComputedStyle(part).fontSize) < 28) wrong.push(said + ' did not grow');
        if (text.top < below - 1) wrong.push(said + ' covers the line above');
        if (text.left < card.left || text.right > (arrow ? arrow.left : card.right) + 1) wrong.push(said + ' runs out of its place');
        for (let box: Element | null = part; box && box.tagName !== 'WT-CARD'; box = box.parentElement)
          if (getComputedStyle(box).overflow !== 'visible' && (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1)) wrong.push(said + ' is cut');
        below = text.bottom;
      }
      if (arrow && arrow.right > card.right) wrong.push('an arrow runs out of the card');
    }
    if (below > card.bottom) wrong.push('the last row runs out of the card');
    return wrong;
  }), []);
  await page.close();
});

for (const [locale, price, sentence] of [
  ['en', 1000, '€10 a month + VAT, free for 30 days.'], ['es', 1000, '10 € al mes + IVA, gratis 30 días.'],
  ['en', 1250, '€12.50 a month + VAT, free for 30 days.'], ['es', 1250, '12,50 € al mes + IVA, gratis 30 días.'],
] as const) test(`${locale}: a venue without a plan shows the price ${price} and a main button that leads to the trial in Billing`, async () => {
  const {page, c} = await open({locale, price, venue: {environment: 'test'}, overview: {...none, needsPlan: true}, states: {continuous_backup: off, remote_access: off, retained_snapshots: off}, stream: null});
  const step = page.locator('.venue-step');
  assert.deepEqual((await step.locator('strong, p').allInnerTexts()).map(text => text.replaceAll('\u00a0', ' ')), [c.planAdvice, sentence]);
  const start = step.getByRole('button', {name: c.billingStart, exact: true});
  assert.equal(await step.locator('wt-button').getAttribute('variant'), 'primary');
  await start.focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/account/billing');
  await page.waitForFunction(() => document.activeElement?.id === 'connected-trial-start');
  await page.close();
});

for (const [locale, heading, download] of [['en', 'Diagnostics', 'Download diagnostic report'], ['es', 'Diagnóstico', 'Descargar informe de diagnóstico']] as const)
  test(`${locale}: Diagnostics in More opens a page that says what its button downloads`, async () => {
    const {page, c} = await open({locale});
    await page.getByRole('button', {name: c.more, exact: true}).click();
    await page.getByRole('link', {name: heading, exact: true}).click();
    await page.getByRole('heading', {level: 1, name: heading, exact: true}).waitFor();
    await page.getByText(c.diagnosticHelp, {exact: true}).waitFor();
    await page.getByRole('button', {name: download, exact: true}).waitFor();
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
  assert.equal(await page.getByRole('button', {name: 'Refresh', exact: true}).count(), 1);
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
    [c.venueDetails, c.venueEmailPage, c.translationConsent, c.sentReports, locale === 'en' ? 'Diagnostics' : 'Diagnóstico', remove]);
  await page.getByRole('link', {name: remove, exact: true}).click();
  await page.getByRole('heading', {level: 1, name: remove, exact: true}).waitFor();
  assert.equal(await page.title(), remove + ' · Waitron Cloud');
  await page.getByRole('button', {name: remove, exact: true}).waitFor();
  await page.close();
});
