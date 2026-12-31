import assert from 'node:assert/strict';
import {after, before, test, type TestContext} from 'node:test';
import {chromium, type Browser} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import {openAccountMenu} from './open-account-menu.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', token = 'A'.repeat(43), c = translations.en, beforeCloud = 'https://before.test/';
const id = (digit: string) => digit.repeat(8) + '-1111-4111-8111-111111111111';
const alba = id('2'), zest = id('3'), olive = id('4'), gone = id('5'), requestId = id('6');
const page = (venue: string, section?: string) => '/account/venues/' + venue + (section ? '/' + section : '');
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

const venue = (venueId: string, venueName: string, removed = false) => ({installationId: venueId, venueId, organisationId: id('1'), legalBusinessId: id('1'), environment: 'test',
  revision: 1, revokedAt: removed ? '2026-12-01T10:00:00Z' : null, lastContactAt: null, leaseExpiresAt: null, canRevoke: true, ...(removed && {portalRemovedAt: '2026-12-01T10:00:00Z'}),
  overview: {venueName, organisationName: 'Company', businessName: 'Company SL', countryCode: 'ES', latestSnapshotAt: null, verifiedSnapshotAt: null},
  services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null}))});
type Venue = ReturnType<typeof venue>;
const two = [venue(alba, 'Alba'), venue(zest, 'Zest')], one = [venue(alba, 'Alba')];

async function portal(t: TestContext, {signedIn = true, owned = two as Venue[], refusal = 'unauthenticated'} = {}) {
  const tab = await browser.newPage({locale: 'en'});
  t.after(() => tab.close());
  tab.setDefaultTimeout(4000);
  const state = {account: signedIn ? 'owner' : undefined as string | undefined, next: 'owner', refusal, owned};
  const calls: string[] = [], bodies: Record<string, unknown> = {};
  await tab.route(beforeCloud, route => route.fulfill({contentType: 'text/html', body: 'Before'}));
  await tab.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const endpoint = path.slice('/api/account'.length);
    calls.push(endpoint);
    if (request.method() === 'POST') bodies[endpoint] = request.postDataJSON();
    const proof = mockActionProof(route); if (proof) return proof;
    if (endpoint === '/session' || endpoint === '/session/activity') return state.account
      ? route.fulfill({json: {accountId: state.account, expiresAt: '2099-01-01T00:00:00Z', billingTrialAvailable: true}})
      : route.fulfill({status: 401, json: {error: state.refusal}});
    if (endpoint === '/login') { state.account = state.next; return route.fulfill({json: {accountId: state.account}}); }
    if (endpoint === '/logout') { state.account = undefined; return route.fulfill({status: 204}); }
    const data: Record<string, unknown> = {
      '/sessions': {sessions: []}, '/passkeys': {passkeys: []}, '/alerts': {enabled: false, locale: 'en'}, '/translation-consent': {consents: []},
      '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: true}, '/billing/read': {venues: []},
      '/installations': {installations: state.account === 'owner' ? state.owned : [venue(olive, 'Olive'), venue(id('7'), 'Pear')]},
      '/backups/list': {venueId: request.method() === 'POST' ? request.postDataJSON().venueId : '', points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null},
      '/remote-access/status': {installationId: request.method() === 'POST' ? request.postDataJSON().installationId : '', revision: 1, revoked: false,
        names: {staff: {assigned: 'staff.example.test', current: 'staff.example.test', recordMoved: false, certificateNotAfter: null},
          public: {assigned: 'menu.example.test', current: 'menu.example.test', recordMoved: false, certificateNotAfter: null}},
        guestMenu: {version: 1, venueId: alba, live: true, revision: 1, state: 'off'}, service: {state: 'ready', health: 'unknown', observedAt: null, validUntil: null}},
      '/pairing/businesses': {businesses: []},
      '/pairing/inspect': {requestId, venueId: alba, environment: 'test', state: 'awaiting_cloud', expiresAt: '2099-01-01T00:00:00Z'},
    };
    return endpoint in data ? route.fulfill({json: data[endpoint]}) : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  const signIn = async () => {
    await tab.locator('input[name=email]').fill('owner@example.test');
    await tab.locator('input[name=password]').fill('A synthetic password');
    await tab.getByRole('button', {name: c.login, exact: true}).click();
  };
  const at = async (path: string, title?: string) => {
    await tab.waitForURL(origin + path);
    if (title === c.accountSettings) await tab.getByRole('dialog', {name: title, exact: true}).waitFor();
    else if (title) await tab.getByRole('heading', {level: 1, name: title, exact: true}).waitFor();
  };
  return {tab, state, calls, bodies, signIn, at, open: (path: string) => tab.goto(origin + path), nav: tab.getByRole('navigation', {name: 'Cloud account'})};
}

const old = '/account/remote-access/' + alba, remote = page(alba, 'remote-access');
/** The address opened, where it leads signed in, the title there, and where it leads after signing in when that differs. */
const rows: [string, string, string, string?][] = [
  ['/', '/account', c.venues],
  ['/account', '/account', c.venues],
  ['/account#change=' + token, '/account/settings', c.accountSettings],
  ['/account/settings', '/account/settings', c.accountSettings],
  ['/account/venues', '/account/venues', c.venues],
  [page(alba), page(alba), 'Alba'],
  [page(alba, 'backups'), page(alba, 'backups'), c.snapshotHistory],
  [remote, remote, c.remoteAccess],
  [page(alba, 'details'), page(alba, 'details'), c.venueDetails],
  ['/account/remote-access', '/account', c.venues],
  [old, remote, c.remoteAccess],
  [old + '#public-address', remote, c.remoteAccess],
  [old + '#guest-menu-status-' + alba, remote, c.remoteAccess],
  ['/account/billing', '/account/billing', c.billing],
  ['/account/staff-history', '/account/staff-history', c.staffHistory],
];
for (const [address, landing, title] of rows) test(`${address.replace(token, '…')} leads to ${landing}, signed in and after signing in`, async t => {
  const {tab, state, signIn, at, open, nav} = await portal(t);
  await tab.goto(beforeCloud);
  await open(address);
  await nav.waitFor();
  await at(landing, title);
  assert.equal(new URL(tab.url()).hash, '');
  await tab.goBack();
  assert.equal(tab.url(), beforeCloud, 'Back leaves Cloud');

  state.account = undefined;
  await open(address);
  await at('/login');
  await signIn();
  await nav.waitFor();
  await at(landing, title);
});

for (const [hash, focused] of [['#public-address', '#remote-name-public'], ['#guest-menu-status-' + alba, '#guest-menu-status-' + alba]] as const)
  for (const base of [old, remote]) test(`${base}${hash} opens the settings and takes the keyboard to its part`, async t => {
    const {tab, state, signIn, at, open, bodies} = await portal(t);
    const reached = () => tab.waitForFunction(selector => document.activeElement?.closest('main') && document.activeElement.matches(selector), focused);
    await open(base + hash);
    await reached();
    assert.equal(new URL(tab.url()).pathname, remote);
    assert.equal((bodies['/remote-access/status'] as {installationId: string}).installationId, alba);
    state.account = undefined;
    // A full load: from this very page only the # would change.
    await tab.goto(beforeCloud);
    await open(base + hash);
    await at('/login');
    await signIn();
    await at(remote);
    await tab.locator('#remote-name-public').waitFor();
    await reached();
  });

test('the guest address leaves the keyboard where the person took it while the settings were read', async t => {
  const {tab, signIn, at, open, nav} = await portal(t, {signedIn: false});
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await tab.route('**/remote-access/status', async route => { await held; await route.fallback(); });
  await open(remote + '#public-address');
  await at('/login');
  await signIn();
  await at(remote, c.remoteAccess);
  await nav.getByRole('link', {name: c.pairBusiness, exact: true}).focus();
  release();
  await tab.locator('#remote-name-public').waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(await tab.evaluate(() => document.activeElement?.textContent), c.pairBusiness);
});

test('the email change link still finishes at the Account address', async t => {
  const {tab, bodies, at, open} = await portal(t);
  await open('/account#change=' + token);
  await at('/account/settings');
  await tab.getByText(c.emailChangeConfirm, {exact: true}).waitFor();
  assert.ok(!(await tab.evaluate(() => JSON.stringify([history.state, {...sessionStorage}, {...localStorage}, location.href]))).includes(token));
  await tab.getByRole('button', {name: c.emailChangeVerify, exact: true}).click();
  await tab.waitForTimeout(100);
  assert.ok(JSON.stringify(bodies).includes(token));
});
test('an email change link pasted into an open first page goes to the Account address too', async t => {
  const {tab, at, open, nav} = await portal(t);
  await open('/account');
  await nav.waitFor();
  await tab.evaluate(hash => { location.hash = hash; }, 'change=' + token);
  await at('/account/settings');
  await tab.getByText(c.emailChangeConfirm, {exact: true}).waitFor();
});

for (const address of ['/', '/account', '/account/venues', '/account/remote-access']) test(`a sole venue takes the place of ${address}`, async t => {
  const {tab, state, signIn, at, open} = await portal(t, {owned: one});
  await tab.goto(beforeCloud);
  await open(address);
  await at(page(alba), 'Alba');
  const entries = await tab.evaluate(() => history.length);
  await tab.locator('header .brand').click();
  await at(page(alba), 'Alba');
  assert.equal(await tab.evaluate(() => history.length), entries, 'the logo adds nothing');
  await tab.goBack();
  assert.equal(tab.url(), beforeCloud);
  state.account = undefined;
  await open(address);
  await at('/login');
  await signIn();
  await at(page(alba), 'Alba');
});
test('the logo opens the sole venue from another page, and Back returns there', async t => {
  const {tab, at, open, nav} = await portal(t, {owned: one});
  await open('/account/business');
  await nav.waitFor();
  await tab.locator('header .brand').click();
  await at(page(alba), 'Alba');
  await tab.goBack();
  await at('/account/business', c.pairBusiness);
});
test('without a venue the first page stays at its address', async t => {
  const {tab, at, open} = await portal(t, {owned: []});
  await open('/account/remote-access');
  await at('/account', c.connect);
  await tab.getByText(c.connectStepDashboard, {exact: true}).waitFor();
});

test('the Backups page reads the list of its venue once and keeps it on the way to the venue', async t => {
  const {tab, calls, at, open} = await portal(t);
  await open(page(alba, 'backups'));
  await at(page(alba, 'backups'), c.snapshotHistory);
  await tab.getByText(c.noFile, {exact: true}).waitFor();
  await tab.locator('main').getByRole('link', {name: 'Alba', exact: true}).click();
  await at(page(alba), 'Alba');
  await tab.locator(`main a[href="${remote}"]`).click();
  await at(remote);
  await tab.goBack();
  await at(page(alba), 'Alba');
  assert.equal(calls.filter(call => call === '/backups/list').length, 1);
});

for (const section of ['backups', 'remote-access'] as const) {
  test(`somebody who does not own the venue is turned away from ${section}`, async t => {
    const {tab, calls, at, open} = await portal(t, {owned: [{...venue(alba, 'Alba'), canRevoke: false}, two[1]!]});
    await open(page(alba, section));
    await at(page(alba), 'Alba');
    assert.equal(await tab.locator(`main a[href="${page(alba, section)}"]`).count(), 0);
    assert.ok(!calls.includes('/backups/list') && !calls.includes('/remote-access/status'), calls.join());
  });
  test(`${section} of a removed venue, or of another person's, leads to the list without its name`, async t => {
    const {tab, state, signIn, at, open} = await portal(t, {owned: [...two, venue(gone, 'Gone', true)]});
    await open(page(gone, section));
    await at('/account/venues', c.venues);
    await tab.getByText('Zest').first().waitFor();
    assert.doesNotMatch(await tab.locator('main').innerText(), /Gone/);
    state.account = undefined; state.next = 'stranger';
    await open(page(alba, section));
    await at('/login');
    await signIn();
    await at('/account/venues', c.venues);
    await tab.getByText('Olive').first().waitFor();
    assert.doesNotMatch(await tab.locator('main').innerText(), /Alba|Zest/);
  });
}

for (const ending of ['session_expired', 'sign out'] as const) test(`after ${ending} on Remote access, signing in opens the first page`, async t => {
  const {tab, state, signIn, at, open, nav} = await portal(t, {refusal: ending === 'sign out' ? 'unauthenticated' : ending});
  await open(old);
  await at(remote, c.remoteAccess);
  await nav.waitFor();
  if (ending === 'sign out') {
    await openAccountMenu(tab);
    await tab.getByRole('button', {name: c.signout, exact: true}).click();
  } else { state.account = undefined; await tab.keyboard.press('Tab'); }
  await at('/login');
  await signIn();
  await at('/account', c.venues);
});

test('a box waiting to connect comes before the first page, also after the logo', async t => {
  const {tab, signIn, at, open} = await portal(t, {signedIn: false});
  await open('/connect#request=' + requestId);
  await at('/login');
  await tab.locator('header .brand').click();
  await at('/login');
  await signIn();
  await at('/connect');
});

test('invitations lead home and the person menu opens sign-in settings', async t => {
  const {tab, at, open} = await portal(t);
  await open('/receive-business');
  await tab.locator('main').getByRole('link', {name: c.seeOffer, exact: true}).click();
  await at('/account', c.venues);
  await tab.goBack();
  await open('/account');
  await openAccountMenu(tab);
  await tab.getByRole('link', {name: c.accountSettings, exact: true}).click();
  await at('/account/settings', c.accountSettings);
});
