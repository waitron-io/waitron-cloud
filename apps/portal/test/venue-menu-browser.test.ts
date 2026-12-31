import assert from 'node:assert/strict';
import {after, before, test, type TestContext} from 'node:test';
import {chromium, type Browser} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import {closeAccountSettings, openAccountMenu} from './open-account-menu.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', email = 'marta@example.test';
const id = (digit: string) => digit.repeat(8) + '-1111-4111-8111-111111111111';
const alba = id('2'), zest = id('3'), luna = id('4'), sol = id('1'), other = id('8');
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

const venue = (venueId: string, venueName: string, businessId = sol, businessName = 'Sol SL', removed = false) => ({installationId: venueId, venueId, organisationId: businessId, legalBusinessId: businessId,
  environment: 'test', revision: 0, revokedAt: removed ? '2026-12-01T10:00:00Z' : null, lastContactAt: null, leaseExpiresAt: null, canRevoke: true, ...(removed && {portalRemovedAt: '2026-12-01T10:00:00Z'}),
  overview: {venueName, organisationName: 'Stored group', businessName, countryCode: 'ES', latestSnapshotAt: null, verifiedSnapshotAt: null},
  services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null}))});
type Venue = ReturnType<typeof venue>;
const one = [venue(alba, 'Alba')], two = [...one, venue(zest, 'Zest')], gone = venue(zest, 'Gone', sol, 'Sol SL', true);
const offered = {id: id('9'), organisationId: other, organisationName: 'Bar Luna', businessNames: ['Luna SL'], senderEmail: 'ana@example.test',
  recipientEmail: email, incoming: true, state: 'pending', expiresAt: '2099-01-01T00:00:00Z'};

async function portal(t: TestContext, {owned = [] as Venue[], offers = [] as typeof offered[], locale = 'en' as 'en' | 'es', billing = false, enrol = false} = {}) {
  const tab = await browser.newPage({locale});
  t.after(() => tab.close());
  tab.setDefaultTimeout(4000);
  const c = translations[locale];
  const state = {owned, offers, list: undefined as Promise<void> | undefined, failed: false, offersFailed: false, translationFailed: false, offersHeld: undefined as Promise<void> | undefined,
    businesses: [['Sol SL', sol]] as [string, string][], businessesFailed: false};
  const calls: string[] = [];
  await tab.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const endpoint = path.slice('/api/account'.length);
    calls.push(endpoint);
    const refuse = () => route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
    const proof = mockActionProof(route, true); if (proof) return proof;
    if (endpoint === '/translation-consent' && state.translationFailed) return refuse();
    if (endpoint === '/installations') { await state.list; return state.failed ? refuse() : route.fulfill({json: {installations: state.owned}}); }
    if (endpoint === '/owner-transfers/accept' || endpoint === '/owner-transfers/cancel') {
      const accepted = endpoint.endsWith('accept');
      assert.deepEqual(request.postDataJSON(), {id: offered.id});
      state.offers = [{...offered, state: accepted ? 'accepted' : 'cancelled'}];
      if (accepted) state.owned = [...state.owned, venue(luna, 'Bar Luna', other, 'Luna SL')];
      return route.fulfill({json: state.offers[0]});
    }
    const data: Record<string, unknown> = {
      '/session': {accountId: 'owner', email, expiresAt: '2099-01-01T00:00:00Z', ...(billing && {billingTrialAvailable: true}), ...(enrol && {enrollmentRequired: true})},
      '/sessions': {sessions: []}, '/passkeys': {passkeys: []}, '/alerts': {enabled: false, locale}, '/translation-consent': {consents: []},
      '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: true}, '/billing/read': {venues: []},
      '/businesses': {organisations: [{id: sol, name: 'Stored group', canRegister: false}], canStartOrganisation: false, countryCode: 'ES',
        businesses: state.businesses.map(([legalName, businessId]) => ({id: businessId, organisationId: sol, legalName, taxNumber: null, countryCode: 'ES'}))},
      '/security-audit/read': {version: 1, nextCursor: null, events: []},
      '/backups/list': {venueId: request.method() === 'POST' ? request.postDataJSON().venueId : '', points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null},
    };
    data['/session/activity'] = data['/session'];
    if (endpoint === '/businesses' && state.businessesFailed) return refuse();
    if (endpoint === '/owner-transfers') await state.offersHeld;
    if (endpoint === '/owner-transfers') return state.offersFailed ? refuse() : route.fulfill({json: {organisations: [], offers: state.offers}});
    return endpoint in data ? route.fulfill({json: data[endpoint]}) : refuse();
  });
  const nav = tab.getByRole('navigation', {name: c.accountNav});
  const menu = async () => nav.getByRole('link').evaluateAll(links => links.map(link => [link.textContent, link.getAttribute('href')]));
  const words = async (word: string, href: string) => {
    await nav.getByRole('link', {name: word, exact: true}).waitFor();
    assert.deepEqual((await menu())[0], [word, href]);
  };
  const focusedTitle = (title: string) => tab.locator('h1:focus').filter({hasText: new RegExp('^' + title + '$')}).waitFor();
  return {tab, c, state, calls, nav, menu, words, focusedTitle, main: tab.locator('main'), open: (path: string) => tab.goto(origin + path)};
}
const at = (path: string) => origin + path, page = (venueId: string) => '/account/venues/' + venueId;

for (const locale of ['en', 'es'] as const) test(`${locale}: the menu says Venue or Venues by what the list holds`, async t => {
  const word = locale === 'en' ? 'Venue' : 'Local', several = locale === 'en' ? 'Venues' : 'Locales';
  const rest = locale === 'en' ? [['Business', '/account/business'], ['Activity history', '/account/staff-history']]
    : [['Negocio', '/account/business'], ['Historial de actividad', '/account/staff-history']];
  for (const [owned, first, href] of [
    [[], word, '/account'], [one, word, page(alba)], [[...one, gone], word, page(alba)], [two, several, '/account'],
    [[one[0]!, venue(luna, 'Bar Luna', other, 'Luna SL')], several, '/account'],
  ] as const) {
    const {open, words, menu, calls} = await portal(t, {owned: [...owned], locale});
    await open('/account/settings');
    await words(first, href);
    assert.deepEqual(await menu(), [[first, href], ...rest]);
    assert.ok(!calls.includes('/billing/read'), calls.join(', '));
  }
});

test('Billing stays last in the menu of an account that may see it', async t => {
  const {open, words, menu} = await portal(t, {owned: two, billing: true});
  await open('/account/settings');
  await words('Venues', '/account');
  assert.deepEqual((await menu()).map(link => link[0]), ['Venues', 'Business', 'Activity history', 'Billing']);
});

test('a venue link shows its section heading while the list is pending', async t => {
  const {open, state, main, tab, c} = await portal(t, {owned: two});
  let release!: () => void;
  state.list = new Promise<void>(resolve => { release = resolve; });
  try {
    for (const [section, title] of [
      ['backups', c.snapshotHistory], ['remote-access', c.remoteAccess], ['details', c.venueDetails], ['email', c.venueEmailPage],
      ['translation', c.translationConsent], ['reports', c.sentReports], ['requests', c.countryFeatureRequests],
      ['diagnostics', c.diagnostics], ['remove', c.confirmRemove],
    ] as const) {
      await Promise.all([tab.waitForRequest('**/api/account/installations'), open(page(alba) + '/' + section)]);
      assert.equal(await main.locator('h1').innerText(), title, section);
      assert.equal(await tab.title(), title + ' · Waitron Cloud');
    }
  } finally { release(); }
});

test('the menu and the title say Venue until a slow list arrives', async t => {
  const {open, state, words, tab, main} = await portal(t, {owned: two});
  let release!: () => void;
  state.list = new Promise<void>(resolve => { release = resolve; });
  await open('/account');
  await words('Venue', '/account');
  await main.getByRole('heading', {level: 1, name: 'Venue', exact: true}).waitFor();
  assert.equal(await main.locator('ol').count(), 0, 'no steps before the list is known');
  release();
  await words('Venues', '/account');
  await main.getByRole('heading', {level: 1, name: 'Venues', exact: true}).waitFor();
  assert.equal(await tab.title(), 'Venues · Waitron Cloud');
  assert.equal(await main.getByText('At the venue, open the Waitron Dashboard.', {exact: true}).count(), 0);
});

test('a failed list keeps Venue and shows no steps, also while it is read again', async t => {
  const {open, state, words, tab, main} = await portal(t);
  state.failed = true;
  await open('/account');
  await main.getByRole('alert').waitFor();
  await words('Venue', '/account');
  await main.getByRole('heading', {level: 1, name: 'Venue', exact: true}).waitFor();
  assert.equal(await main.locator('ol').count(), 0);
  let release!: () => void;
  state.list = new Promise<void>(resolve => { release = resolve; });
  state.failed = false;
  await tab.getByRole('button', {name: 'Refresh', exact: true}).click();
  await main.getByRole('alert').waitFor({state: 'detached'});
  assert.equal(await main.locator('ol').count(), 0, 'no steps while the list is read again');
  release();
  await main.locator('ol').waitFor();
});

for (const [path, title] of [['/account/settings', 'Account settings'], ['/account/billing', 'Billing'], ['/account/staff-history', 'Activity history']] as const)
  test(`${title} reads the list once, and a failed read shows nothing there`, async t => {
    let alerts: number | undefined;
    for (const failed of [false, true]) {
      const {open, state, words, tab, main, calls} = await portal(t, {owned: two, billing: path === '/account/billing'});
      state.failed = failed;
      const read = tab.waitForResponse('**/api/account/installations');
      await open(path);
      await read;
      if (path === '/account/settings') await main.getByRole('dialog', {name: title, exact: true}).waitFor();
      else await main.getByRole('heading', {level: 1, name: title, exact: true}).waitFor();
      if (failed) await words('Venue', '/account'); else await words('Venues', '/account');
      if (!failed) assert.equal(await tab.locator('header .business').textContent(), 'Sol SL');
      await tab.keyboard.press('Tab');
      await tab.waitForLoadState('networkidle');
      assert.equal(calls.filter(call => call === '/installations').length, 1);
      assert.equal(calls.includes('/billing/read'), path === '/account/billing');
      const shown = await (path === '/account/settings' ? main.getByRole('dialog') : main).getByRole('alert').count();
      assert.equal(shown, alerts ??= shown, 'the failed list adds no refusal');
    }
  });

test('the header names the business, never the stored group name', async t => {
  const {open, words, tab, nav, main} = await portal(t, {owned: [...one, venue(luna, 'Bar Luna', other, 'Luna SL')]});
  const business = tab.locator('header .business');
  await open(page(luna));
  await main.getByRole('heading', {name: 'Bar Luna', exact: true}).waitFor();
  assert.equal(await business.textContent(), 'Luna SL');
  await nav.getByRole('link', {name: 'Activity history', exact: true}).click();
  await main.getByRole('heading', {name: 'Activity history', exact: true}).waitFor();
  await words('Venues', '/account');
  assert.equal(await business.textContent(), '', 'two businesses share this page');
});

test('without a venue the header names the only registered business once it is read', async t => {
  const {open, tab} = await portal(t);
  await open('/account/staff-history');
  await tab.locator('header .business').filter({hasText: /^Sol SL$/}).waitFor();
});

for (const [name, owned, path] of [['the first page without a venue', [], '/account'], ['Billing', one, '/account/billing'], ['the list', two, '/account'], ['the list at its own address', two, '/account/venues']] as const)
  test(`on ${name} the header names a business only when the account has no other`, async t => {
    for (const [businesses, shown] of [[[['Sol SL', sol]], 'Sol SL'], [[['Sol SL', sol], ['Luna SL', other]], '']] as const) {
      const {open, state, tab, calls} = await portal(t, {owned: [...owned], billing: true});
      state.businesses = businesses.map(([legalName, businessId]) => [legalName, businessId]);
      await open(path);
      await tab.waitForLoadState('networkidle');
      assert.equal(await tab.locator('header .business').textContent(), shown);
      await tab.keyboard.press('Tab');
      await tab.getByRole('button', {name: 'Refresh', exact: true}).or(tab.locator('main h1')).first().click();
      await tab.waitForLoadState('networkidle');
      assert.equal(calls.filter(call => call === '/businesses').length, 1);
    }
  });

test('a failed read of the businesses is passed over on the first page', async t => {
  const {open, state, tab, main, calls} = await portal(t);
  state.businessesFailed = true;
  await open('/account');
  await main.locator('ol').waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(await tab.locator('header .business').textContent(), '');
  assert.equal(await main.getByRole('alert').count(), 0);
  assert.equal(calls.filter(call => call === '/businesses').length, 1);
});

test('venue pages read businesses once and count even a business without venues', async t => {
  for (const [owned, path] of [[one, '/account'], [one, page(alba)], [two, page(alba)], [two, page(alba) + '/backups'], [two, page(alba) + '/remote-access']] as const) {
    const {open, tab, calls, state, nav} = await portal(t, {owned: [...owned]});
    state.businesses.push(['Luna SL', other]);
    await open(path);
    await tab.waitForURL(at(path === '/account' ? page(alba) : path));
    await tab.locator('header .business').filter({hasText: /^Sol SL$/}).waitFor();
    await tab.waitForLoadState('networkidle');
    assert.equal(calls.filter(call => call === '/businesses').length, 1, path);
    assert.equal(await nav.locator('a[href="/account/business"]').textContent(), 'Businesses');
  }
});

test('Venue in the menu leads back to the sole venue without reading its backups again', async t => {
  const {open, words, tab, nav, main, calls} = await portal(t, {owned: one});
  await open(page(alba) + '/backups');
  await words('Venue', page(alba));
  await main.getByText('No backups', {exact: true}).waitFor();
  await nav.getByRole('link', {name: 'Venue', exact: true}).click();
  await tab.waitForURL(at(page(alba)));
  await main.getByRole('heading', {name: 'Alba', exact: true}).waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(calls.filter(call => call === '/backups/list').length, 1);
  assert.equal(calls.filter(call => call === '/installations').length, 1);
});

for (const locale of ['en', 'es'] as const) test(`${locale}: the person button shows the email, Account settings, the language and Sign out`, async t => {
  const {open, tab, c, main} = await portal(t, {owned: one, locale});
  await open(page(alba));
  await main.getByRole('heading', {name: 'Alba', exact: true}).waitFor();
  const menu = tab.locator('#account-menu');
  assert.equal(await menu.isVisible(), false);
  await openAccountMenu(tab);
  await menu.getByText(email, {exact: true}).waitFor();
  const settings = menu.getByRole('link', {name: locale === 'en' ? 'Account settings' : 'Configuración de la cuenta', exact: true});
  const tops = await Promise.all([menu.getByText(email, {exact: true}), settings, menu.getByRole('combobox', {name: c.language}), menu.getByRole('button', {name: c.signout})]
    .map(async part => (await part.boundingBox())!.y));
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
  assert.ok((await settings.boundingBox())!.height >= 44);
  await settings.click();
  await tab.waitForURL(at('/account/settings'));
  await main.getByRole('dialog', {name: c.accountSettings, exact: true}).waitFor();
  assert.equal(await menu.isVisible(), false);
  const length = await tab.evaluate(() => history.length);
  await closeAccountSettings(tab, c);
  await tab.waitForURL(at(page(alba)));
  await menu.waitFor({state: 'hidden'});
  assert.equal(await tab.evaluate(() => history.length), length);
});

for (const locale of ['en', 'es'] as const) test(`${locale}: an account without venues sees three steps`, async t => {
  const {open, main, c, state, tab} = await portal(t, {locale});
  await open('/account');
  await main.getByRole('heading', {level: 1, name: c.connect, exact: true}).waitFor();
  assert.deepEqual(await main.locator('ol > li').allTextContents(), locale === 'en'
    ? ['At the venue, open the Waitron Dashboard.', 'Open Cloud services.', 'Press Connect to Cloud.']
    : ['En el local, abre el panel de Waitron.', 'Abre Servicios Cloud.', 'Pulsa Conectar con Cloud.']);
  assert.equal(await main.locator('input').count(), 0);
  assert.equal(await main.getByText(c.removedVenuesElsewhere, {exact: true}).count(), 0);
  state.owned = [gone];
  await tab.reload();
  await main.getByText(c.removedVenuesElsewhere, {exact: true}).waitFor();
  assert.equal(await main.locator('ol > li').count(), 3);
});

for (const [name, owned, title, after] of [
  ['none', [], 'Connect your venue', 'Bar Luna'], ['one venue', one, 'Alba', 'Alba'], ['two venues', two, 'Venues', 'Venues'],
] as const) {
  test(`with ${name}, an offered business shows on the first page and is accepted there`, async t => {
    const {open, main, tab, calls, focusedTitle, nav} = await portal(t, {owned: [...owned], offers: [offered]});
    await open('/account');
    await main.getByRole('heading', {level: 1, name: title, exact: true}).waitFor();
    const offer = main.getByRole('region', {name: 'Receive a business', exact: true});
    await offer.getByText('ana@example.test wants to transfer Luna SL to you.', {exact: true}).waitFor();
    assert.ok((await offer.boundingBox())!.y < (await main.locator('form').boundingBox())!.y, 'the offer is above the venues');
    const bar = (await main.locator('h1').locator('..').boundingBox())!;
    assert.ok((await offer.boundingBox())!.y >= bar.y + bar.height + 20, 'the offer stands clear of the title');
    await offer.getByRole('button', {name: 'Accept', exact: true}).click();
    const asked = tab.locator('.action-window');
    await tab.getByRole('dialog', {name: 'Accept Luna SL from ana@example.test?', exact: true}).waitFor();
    assert.ok(!calls.includes('/owner-transfers/accept'));
    await asked.getByRole('button', {name: 'Accept', exact: true}).click();
    await asked.waitFor({state: 'detached'});
    await nav.getByRole('link', {name: owned.length ? 'Venues' : 'Venue', exact: true}).waitFor();
    await focusedTitle(after);
    assert.equal(await offer.count(), 0);
  });
  test(`with ${name}, an offered business is refused on the first page`, async t => {
    const {open, main, tab, calls, focusedTitle} = await portal(t, {owned: [...owned], offers: [offered]});
    await open('/account');
    const offer = main.getByRole('region', {name: 'Receive a business', exact: true});
    await offer.getByRole('button', {name: 'Refuse', exact: true}).click();
    const asked = tab.locator('.action-window');
    await tab.getByRole('dialog', {name: 'Refuse Luna SL from ana@example.test?', exact: true}).waitFor();
    assert.ok(!calls.includes('/owner-transfers/cancel'));
    await asked.getByRole('button', {name: 'Refuse', exact: true}).click();
    await asked.waitFor({state: 'detached'});
    await focusedTitle(title);
    assert.equal(await offer.count(), 0);
  });
}

for (const [locale, sentences, buttons] of [
  ['en', ['ana@example.test wants to transfer Luna SL and Mar SL to you.', 'Accept by 23:30.', 'ana@example.test wants to transfer Unnamed business to you.', 'Accept by tomorrow 16:24.'], ['Accept', 'Refuse']],
  ['es', ['ana@example.test quiere traspasarte Luna SL y Mar SL.', 'Acepta antes de las 23:30.', 'ana@example.test quiere traspasarte Negocio sin nombre.', 'Acepta antes de mañana a las 16:24.'], ['Aceptar', 'Rechazar']],
] as const) test(`${locale}: each offer is one sentence, its deadline and two buttons, and one that has expired is not shown`, async t => {
  const {open, main, tab, c} = await portal(t, {owned: one, locale, offers: [
    {...offered, businessNames: ['Luna SL', 'Mar SL'], expiresAt: new Date(2026, 11, 28, 23, 30).toISOString()},
    {...offered, id: id('a'), businessNames: [], expiresAt: new Date(2026, 11, 29, 16, 24).toISOString()},
    {...offered, id: id('b'), expiresAt: new Date(2026, 11, 28, 16, 24).toISOString()},
  ]});
  await tab.clock.install({time: new Date(2026, 11, 28, 16, 25)});
  await open('/account');
  const offers = main.getByRole('region', {name: c.receiveBusinessTitle, exact: true});
  await offers.waitFor();
  assert.deepEqual((await offers.locator('p').allInnerTexts()).map(text => text.replaceAll('\u00a0', ' ')), sentences);
  assert.deepEqual(await offers.locator('wt-button').evaluateAll(all => all.map(e => [e.textContent!.trim(), e.getAttribute('variant')])),
    [[buttons[0], 'primary'], [buttons[1], 'secondary'], [buttons[0], 'primary'], [buttons[1], 'secondary']]);
  assert.equal(await offers.locator('wt-card').count(), 2);
});

test('the list of venues has the drawn sizes, and an offer stands 16 pixels above it', async t => {
  const {open, main, tab} = await portal(t, {offers: [offered], owned: [venue(alba, 'Alba'),
    {...venue(zest, 'Zest'), canRevoke: false, lastContactAt: new Date().toISOString(), leaseExpiresAt: '2099-01-01T00:00:00Z'} as unknown as Venue]});
  await tab.setViewportSize({width: 390, height: 844});
  await open('/account');
  await main.locator('.venue-group .venue-link').nth(1).waitFor();
  const look = await main.locator('.venue-group').evaluate(card => {
    const box = card.getBoundingClientRect(), rows = [...card.querySelectorAll('.venue-link')], muted = document.createElement('i');
    muted.style.color = 'var(--wt-color-text-muted)'; card.append(muted);
    const grey = getComputedStyle(muted).color; muted.remove();
    const offer = document.querySelector('main .venue-step')!.getBoundingClientRect();
    return {
      names: rows.map(row => getComputedStyle(row.querySelector('strong')!).fontSize), states: rows.map(row => getComputedStyle(row.querySelector('span')!).fontSize),
      grey: rows.map(row => getComputedStyle(row.querySelector('span')!).color === grey), trouble: rows.map(row => !!row.querySelector('dashboard-status-dot')),
      top: Math.round(rows[0]!.querySelector('strong')!.getBoundingClientRect().top - box.top), bottom: Math.round(box.bottom - rows[1]!.querySelector('span')!.getBoundingClientRect().bottom),
      offer: Math.round(box.top - offer.bottom),
    };
  });
  assert.ok(look.top >= 12 && look.top <= 16, 'above the first name: ' + look.top);
  assert.ok(look.bottom >= 12 && look.bottom <= 17, 'below the last state: ' + look.bottom);
  assert.deepEqual({...look, top: 0, bottom: 0}, {names: ['16px', '16px'], states: ['14px', '14px'], grey: [false, true], trouble: [true, false], top: 0, bottom: 0, offer: 16});
});

test('an incoming offer appears only on the first page', async t => {
  const {open, main, tab} = await portal(t, {owned: two, offers: [offered]});
  await open(page(alba));
  await main.getByRole('heading', {name: 'Alba', exact: true}).waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(await main.getByText('Luna SL').count(), 0);
  await open('/account/settings');
  await tab.waitForLoadState('networkidle');
  assert.equal(await main.getByRole('dialog').getByText('Luna SL').count(), 0);
  await open('/account/business');
  await tab.waitForLoadState('networkidle');
  assert.equal(await main.getByText('Luna SL').count(), 0);
  await open('/account');
  await main.getByText('ana@example.test wants to transfer Luna SL to you.', {exact: true}).waitFor();
});

for (const [name, owned, title] of [['the steps', [], 'Connect your venue'], ['the list', two, 'Venues'], ['the sole venue', one, 'Alba']] as const)
  test(`Refresh on the first page finds a new offer, and a failed read of offers is not passed over beside ${name}`, async t => {
    const {open, main, tab, state, c} = await portal(t, {owned: [...owned]});
    state.offersFailed = true;
    await open('/account');
    await main.getByRole('heading', {level: 1, name: title, exact: true}).waitFor();
    await main.getByRole('alert').waitFor();
    assert.deepEqual(await main.getByRole('alert').allInnerTexts(), [c.unavailable]);
    state.offersFailed = false; state.offers = [offered];
    await tab.getByRole('button', {name: 'Refresh', exact: true}).click();
    await main.getByText('Luna SL').waitFor();
    assert.equal(await main.getByRole('alert').count(), 0);
  });

test('when the list and the offers both fail, the first page says it once', async t => {
  const {open, main, tab, state, c} = await portal(t);
  state.failed = state.offersFailed = true;
  await open('/account');
  await main.getByRole('alert').waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(await main.getByText(c.unavailable, {exact: true}).count(), 1);
});

for (const [name, owned] of [['the list', two], ['a sole venue', one]] as const)
  test(`when the offers and the menu translation both fail on ${name}, the page says it once`, async t => {
    const {open, main, tab, state, c} = await portal(t, {owned: [...owned]});
    state.offersFailed = state.translationFailed = true;
    await open('/account');
    await main.getByRole('alert').first().waitFor();
    await tab.waitForLoadState('networkidle');
    assert.equal(await main.getByText(c.unavailable, {exact: true}).count(), 1);
  });

test('Refresh does not ask for the offers again while they are being read', async t => {
  const {open, main, tab, state, calls} = await portal(t, {owned: one, offers: [offered]});
  let release!: () => void;
  state.offersHeld = new Promise<void>(resolve => { release = resolve; });
  await open('/account');
  await main.getByRole('heading', {name: 'Alba', exact: true}).waitFor();
  const reads = (path: string) => calls.filter(call => call === path).length;
  for (const lists of [2, 3]) {
    const list = tab.waitForResponse('**/installations');
    await tab.getByRole('button', {name: 'Refresh', exact: true}).click();
    await list;
    assert.equal(reads('/installations'), lists);
  }
  assert.equal(reads('/owner-transfers'), 1);
  release();
  await main.getByText('Luna SL').waitFor();
});

test('required enrollment reads neither the venues nor the offers', async t => {
  const {open, tab, calls, c} = await portal(t, {owned: one, offers: [offered], enrol: true});
  await open('/account');
  await tab.getByRole('heading', {name: c.accountSecurity, exact: true}).waitFor();
  await tab.waitForLoadState('networkidle');
  assert.ok(!calls.includes('/installations') && !calls.includes('/owner-transfers'), calls.join(', '));
});
