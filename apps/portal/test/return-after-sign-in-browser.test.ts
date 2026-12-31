import assert from 'node:assert/strict';
import {after, before, test, type TestContext} from 'node:test';
import {chromium, type Browser, type Page} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import {openAccountMenu} from './open-account-menu.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', token = 'A'.repeat(43), expiresAt = '2099-01-01T00:00:00Z', c = translations.en;
const venueId = '33333333-1111-4111-8111-111111111111', otherVenueId = '44444444-1111-4111-8111-111111111111';
const venue = '/account/venues/' + venueId, requestId = '12345678-1234-4234-8234-123456789abc';
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

const installation = (id: string, venueName: string) => ({installationId: id, venueId: id, organisationId: id, legalBusinessId: id, environment: 'test',
  revision: 0, revokedAt: null, lastContactAt: null, leaseExpiresAt: null, canRevoke: true,
  overview: {venueName, organisationName: 'Company', businessName: 'Company SL', countryCode: 'ES', latestSnapshotAt: null, verifiedSnapshotAt: null},
  services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null}))});

/** The owner has two venues and the stranger one other. */
async function portal(t: TestContext, {signedIn = false, refusal = 'unauthenticated', enrol = false} = {}) {
  const page = await browser.newPage({locale: 'en'});
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  const state = {account: signedIn ? 'owner' : undefined as string | undefined, next: 'owner', refusal, enrol, failChecks: 0};
  const reads: string[] = [];
  await page.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets, false, false, undefined, true);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const endpoint = path.slice('/api/account'.length);
    reads.push(endpoint);
    const proof = mockActionProof(route); if (proof) return proof;
    if (endpoint === '/session' || endpoint === '/session/activity') {
      if (state.failChecks) { state.failChecks--; return route.fulfill({status: 503, json: {error: 'unavailable'}}); }
      return state.account
        ? route.fulfill({json: {accountId: state.account, expiresAt, billingTrialAvailable: true, ...(state.enrol && {enrollmentRequired: true})}})
        : route.fulfill({status: 401, json: {error: state.refusal}});
    }
    if (endpoint === '/login') { state.account = state.next; return route.fulfill({json: {accountId: state.account}}); }
    if (endpoint === '/logout') { state.account = undefined; return route.fulfill({status: 204}); }
    if (endpoint === '/authenticator/begin') return route.fulfill({json: {pendingToken: token, secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Cloud?secret=JBSWY3DPEHPK3PXP', expiresAt}});
    if (endpoint === '/authenticator/activate') {
      state.account = undefined; state.enrol = false;
      return route.fulfill({json: {status: 'changed', active: true, recoveryCodes: Array.from({length: 10}, (_, i) => 'ABCDEF0123'[i]!.repeat(32))}});
    }
    const data: Record<string, unknown> = {
      '/sessions': {sessions: []}, '/passkeys': {passkeys: []}, '/alerts': {enabled: false, locale: 'en'}, '/translation-consent': {consents: []},
      '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: true}, '/billing/read': {venues: []},
      '/installations': {installations: state.account === 'owner' ? [installation(venueId, 'Zest'), installation(requestId, 'Alba')] : [installation(otherVenueId, 'Olive')]},
      '/backups/list': {venueId, points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null},
      '/pairing/businesses': {businesses: []},
      '/pairing/inspect': {requestId, venueId, environment: 'test', state: 'awaiting_cloud', expiresAt},
    };
    return endpoint in data ? route.fulfill({json: data[endpoint]}) : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  const at = (path: string) => page.waitForURL(origin + path);
  const signIn = async () => {
    await page.locator('input[name=email]').fill('owner@example.test');
    await page.locator('input[name=password]').fill('A synthetic password');
    await page.getByRole('button', {name: c.login, exact: true}).click();
  };
  const open = async (path: string) => { await page.goto(origin + path); };
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  return {page, state, reads, at, signIn, open, nav};
}

const venueHeadings = new Map([
  ['/account', c.venues], ['/account/venues', c.venues],
  [venue, 'Zest'], [venue + '/details', c.venueDetails], [venue + '/email', c.venueEmailPage],
  [venue + '/backups', c.snapshotHistory], [venue + '/remote-access', c.remoteAccess],
]);
const kept = ['/account/settings', '/account/settings/alerts', ...venueHeadings.keys(), '/account/billing', '/account/staff-history'];
for (const address of kept) test(`${address} opens signed in, and again after signing in`, async t => {
  const {page, state, at, signIn, open, nav} = await portal(t, {signedIn: true});
  const readHeading = async () => {
    await nav.waitFor();
    if (address.startsWith('/account/settings')) {
      await page.getByRole('dialog', {name: c.accountSettings}).waitFor();
      await page.getByRole('tab', {name: address.endsWith('/alerts') ? c.emailAlerts : c.signInTab, selected: true}).waitFor();
      await page.getByRole('heading', {level: 1, name: c.venues, exact: true}).waitFor();
    }
    const name = venueHeadings.get(address);
    if (address.startsWith(venue + '/')) await page.locator('main').getByRole('link', {name: 'Zest', exact: true}).waitFor();
    if (name) await page.getByRole('heading', {level: 1, name, exact: true}).waitFor();
    return page.locator('h1').textContent();
  };
  await open(address);
  const heading = await readHeading();
  assert.equal(new URL(page.url()).pathname, address);

  state.account = undefined;
  await open(address);
  await at('/login');
  await signIn();
  await at(address);
  assert.equal(await readHeading(), heading);
});

test('a link opened after the session expired keeps its page', async t => {
  const {page, at, signIn, open, nav} = await portal(t, {refusal: 'session_expired'});
  await open(venue);
  await page.getByText(c.sessionExpired, {exact: true}).waitFor();
  await signIn();
  await at(venue);
  await nav.waitFor();
});

test('a link keeps its page when Cloud could not be asked at first', async t => {
  const {page, state, at, signIn, open} = await portal(t);
  state.failChecks = 1;
  await open(venue);
  await page.getByRole('button', {name: c.retry, exact: true}).click();
  await at('/login');
  await signIn();
  await at(venue);
});

for (const ending of ['session_expired', 'unauthenticated', 'sign out'] as const)
  test(`a page in use is not kept: ${ending}`, async t => {
    const {page, state, at, signIn, open, nav} = await portal(t, {signedIn: true, refusal: ending === 'sign out' ? 'unauthenticated' : ending});
    await open(venue);
    await nav.waitFor();
    if (ending === 'sign out') {
      await openAccountMenu(page);
      await page.getByRole('button', {name: c.signout, exact: true}).click();
    } else { state.account = undefined; await page.keyboard.press('Tab'); }
    await at('/login');
    await signIn();
    await at('/account');
    await nav.waitFor();
    assert.equal(new URL(page.url()).pathname, '/account');
  });

test('the page is used up by arriving: a second sign-in in the same tab opens Account', async t => {
  const {page, state, at, signIn, open, nav} = await portal(t);
  await open(venue);
  await at('/login');
  await signIn();
  await at(venue);
  await nav.waitFor();
  state.account = undefined;
  await page.keyboard.press('Tab');
  await at('/login');
  await signIn();
  await at('/account');
});

test('another person who signs in gets the address only, and a venue that is not theirs falls back as it does signed in', async t => {
  const {page, state, at, signIn, open} = await portal(t, {refusal: 'session_expired'});
  state.next = 'stranger';
  await open(venue + '/details');
  await at('/login');
  await signIn();
  await at('/account/venues');
  await page.getByText('Olive').first().waitFor();
  assert.equal(await page.getByText('Zest').count(), 0);
  await open(venue + '/details');
  await at('/account/venues');
  await page.getByText('Olive').first().waitFor();
});

test('a box waiting to connect comes before the kept page', async t => {
  const {page, at, signIn, open} = await portal(t);
  await open(venue);
  await at('/login');
  // The request arrives as /login's own history entry, which is where a waiting connection is kept.
  await page.evaluate(id => { history.replaceState({pairingRequestId: id}, ''); dispatchEvent(new PopStateEvent('popstate')); }, requestId);
  await signIn();
  await at('/connect');
});

test('a waiting box survives the logo on the sign-in page', async t => {
  const {page, at, signIn, open} = await portal(t);
  await open('/connect#request=' + requestId);
  await at('/login');
  await page.locator('header .brand').click();
  await at('/login');
  await signIn();
  await at('/connect');
});

test('the logo on the sign-in page keeps the page to return to', async t => {
  const {page, at, signIn, open, nav} = await portal(t);
  await open('/account/settings');
  await at('/login');
  await page.locator('header .brand').click();
  await at('/login');
  await signIn();
  await nav.waitFor();
  assert.equal(new URL(page.url()).pathname, '/account/settings');
});

test('an email change link opens the Account settings after sign-in, without its secret', async t => {
  const {page, at, signIn, open} = await portal(t);
  await open('/account#change=' + token);
  await at('/login');
  await signIn();
  await at('/account/settings');
  assert.equal(await page.evaluate(secret => JSON.stringify([history.state, {...sessionStorage}, {...localStorage}, location.href]).includes(secret), token), false);
});

test('leaving the sign-in page for another one gives the kept page up', async t => {
  const {page, at, signIn, open} = await portal(t);
  await open(venue);
  await at('/login');
  await page.getByRole('link', {name: c.forgot, exact: true}).click();
  await at('/forgot-password');
  await page.getByRole('link', {name: c.login, exact: true}).click();
  await at('/login');
  await signIn();
  await at('/account');
});

test('setting up the required app signs out and still returns to the kept page', async t => {
  const {page, at, signIn, open, nav} = await portal(t, {enrol: true});
  await open(venue);
  await at('/login');
  await signIn();
  await at(venue);
  await page.getByRole('heading', {name: c.enrollmentRequiredTitle, exact: true}).waitFor();
  await page.getByRole('button', {name: c.factorEnable, exact: true}).click();
  await page.locator('input[name=factorConfirmation]').fill('123456');
  await page.getByRole('button', {name: c.factorActivate, exact: true}).click();
  await page.getByRole('heading', {name: c.factorCodesTitle, exact: true}).waitFor();
  await page.getByRole('button', {name: c.factorCodesSaved, exact: true}).click();
  await signIn();
  await at(venue);
  await nav.waitFor();
});

test('signing out of the required setup gives the kept page up', async t => {
  const {page, state, at, signIn, open} = await portal(t, {enrol: true});
  await open(venue);
  await at('/login');
  await signIn();
  await page.getByRole('heading', {name: c.enrollmentRequiredTitle, exact: true}).waitFor();
  await page.getByRole('button', {name: c.signout, exact: true}).click();
  await at('/login');
  state.enrol = false;
  await signIn();
  await at('/account');
});

test('Back leaves Cloud after opening / signed in, and signed out', async t => {
  const {page, state, at, open, nav} = await portal(t, {signedIn: true});
  await page.route('https://before.test/', route => route.fulfill({contentType: 'text/html', body: 'Before'}));
  for (const [account, landing] of [['owner', '/account'], [undefined, '/login']] as const) {
    state.account = account;
    await page.goto('https://before.test/');
    await open('/');
    await at(landing);
    await (account ? nav : page.locator('input[name=email]')).waitFor();
    await page.goBack();
    assert.equal(page.url(), 'https://before.test/');
  }
});

for (const address of ['/account/business', venue]) test(`Back after the logo returns to ${address}`, async t => {
  const {page, at, open, nav} = await portal(t, {signedIn: true});
  await open(address);
  await nav.waitFor();
  const entries = await page.evaluate(() => history.length);
  await page.locator('header .brand').click();
  await at('/account');
  assert.equal(await page.evaluate(() => history.length), entries + 1);
  await page.goBack();
  await at(address);
  await nav.waitFor();
  assert.equal(new URL(page.url()).pathname, address);
});

test('the logo adds nothing to Back when Account is already open', async t => {
  const {page, at, open} = await portal(t, {signedIn: true});
  await open(venue);
  await page.locator('main').getByRole('link', {name: c.venues, exact: true}).click();
  await at('/account/venues');
  await page.locator('header .brand').click();
  await at('/account');
  const entries = await page.evaluate(() => history.length);
  const checked = page.waitForResponse('**/api/account/session');
  await page.locator('header .brand').click();
  await checked;
  await at('/account');
  assert.equal(await page.evaluate(() => history.length), entries);
  await page.goBack();
  await at('/account/venues');
});

const beforeCloud = 'https://before.test/';
async function comeFrom(page: Page) {
  await page.route(beforeCloud, route => route.fulfill({contentType: 'text/html', body: 'Before'}));
  await page.goto(beforeCloud);
}

test('Back leaves Cloud after the logo on the sign-in page', async t => {
  const {page, at, open} = await portal(t);
  await comeFrom(page);
  await open('/');
  await at('/login');
  await page.locator('header .brand').click();
  await at('/login');
  await page.locator('input[name=email]').waitFor();
  await page.goBack();
  assert.equal(page.url(), beforeCloud);
});

for (const [link, landing] of [['/account/settings', '/account/settings'], ['/connect#request=' + requestId, '/connect'], ['/recover#request=' + requestId, '/recover'],
  ['/operator/actions', '/operator/actions'], ['/operator/venues#venue=' + venueId, '/operator/venues']] as const)
  test(`Back leaves Cloud after opening ${landing} signed out, and signing in still opens it`, async t => {
    const {page, at, signIn, open} = await portal(t);
    await comeFrom(page);
    await open(link);
    await at('/login');
    await page.locator('input[name=email]').waitFor();
    await page.goBack();
    assert.equal(page.url(), beforeCloud);
    await open(link);
    await at('/login');
    // Only a waiting connection is kept through a reload.
    if (landing === '/connect') await page.reload();
    await signIn();
    await at(landing);
    if (landing === '/connect') assert.equal(await page.evaluate(() => history.state.pairingRequestId), requestId);
    if (landing === '/operator/venues') assert.equal(await page.evaluate(() => history.state.operatorVenueId), venueId);
  });

test('Back goes one page further each time after a session ended in use', async t => {
  const {page, state, at, open, nav} = await portal(t, {signedIn: true});
  await comeFrom(page);
  await open('/account/business');
  await nav.getByRole('link', {name: c.venues, exact: true}).click();
  await at('/account');
  state.account = undefined;
  await nav.getByRole('link', {name: c.billing, exact: true}).click();
  // The pages in between are Venues and Business.
  for (let press = 0; press < 3; press++) {
    await at('/login');
    await page.locator('input[name=email]').waitFor();
    await page.goBack();
  }
  assert.equal(page.url(), beforeCloud);
});
