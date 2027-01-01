import {layoutPair} from './layout.ts';
import {windowButton} from './action-window-button.ts';
import {openVenueSection} from './open-venue-section.ts';
import {openAccountMenu} from './open-account-menu.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import assert from 'node:assert/strict';
import {after, before, test, type TestContext} from 'node:test';
import {chromium, type Browser, type Page} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test';
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

async function account(t: TestContext, billingTrialAvailable = true, enrollmentRequired = false, installations: unknown[] = []) {
  const page = await browser.newPage({locale: 'en'});
  t.after(() => page.close());
  page.setDefaultTimeout(3500);
  let signedIn = true;
  const session = {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z',
    ...(billingTrialAvailable ? {billingTrialAvailable: true} : {}), ...(enrollmentRequired ? {enrollmentRequired: true} : {})};
  const calls: string[] = [];
  await page.route(origin + '/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(route.request().url()), assets);
      await route.fulfill({status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer())});
      return;
    }
    const endpoint = path.slice('/api/account'.length);
    calls.push(endpoint);
    if (endpoint === '/session' || endpoint === '/session/activity') {
      return signedIn ? route.fulfill({json: session}) : route.fulfill({status: 401, json: {error: 'session_expired'}});
    }
    if (endpoint === '/logout') { signedIn = false; return route.fulfill({status: 204}); }
    if (endpoint === '/backups/list') return route.fulfill({json: {venueId: route.request().postDataJSON().venueId, points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null}});
    const data: Record<string, unknown> = {
      '/sessions': {sessions: []},
      '/installations': {installations},
      '/passkeys': {passkeys: []},
      '/authenticator': {active: false, version: 0, recoveryCodesRemaining: 0, available: false},
      '/alerts': {enabled: false, locale: 'en'},
      '/translation-consent': {consents: []},
      '/billing/read': {venues: []},
      '/owner-transfers': {organisations: [], offers: []},
    };
    return endpoint in data ? route.fulfill({json: data[endpoint]})
      : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  return {page, calls, expire() { signedIn = false; }, switchAccount() { session.accountId = 'second-owner'; }};
}

test('the account navigation opens distinct pages and restores the selection on Back and reload', async t => {
  const {page, calls} = await account(t);
  await page.goto(origin + '/account/business');
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  const current = nav.locator('a[aria-current="page"]');
  await current.waitFor();
  assert.equal(await current.textContent(), 'Business');
  assert.equal(await page.getByRole('region', {name: 'Your venues', exact: true}).count(), 0);
  assert.equal(await page.getByRole('heading', {name: 'Billing', exact: true}).count(), 0);
  assert.equal(calls.filter(call => call === '/installations').length, 1);
  assert.ok(!calls.includes('/billing/read'), calls.join(', '));

  await nav.getByRole('link', {name: 'Venue', exact: true}).click();
  await page.waitForURL(origin + '/account');
  const heading = page.getByRole('heading', {level: 1, name: 'Connect your venue', exact: true});
  assert.equal(await heading.evaluate(element => document.activeElement === element), true);
  await page.getByRole('region', {name: 'Your venues', exact: true}).waitFor();
  assert.deepEqual(await page.locator('main').getByRole('heading').allTextContents(), ['Connect your venue']);
  assert.equal(await page.getByRole('heading', {name: 'Account security', exact: true}).count(), 0);
  assert.ok(!calls.includes('/billing/read'), calls.join(', '));
  const historyLength = await page.evaluate(() => history.length);
  await nav.getByRole('link', {name: 'Venue', exact: true}).click();
  assert.equal(await page.evaluate(() => history.length), historyLength);
  assert.ok(await heading.evaluate(el => document.activeElement === el));

  await nav.getByRole('link', {name: 'Activity history', exact: true}).click();
  await page.waitForURL(origin + '/account/staff-history');
  await page.getByRole('heading', {level: 1, name: 'Activity history', exact: true}).waitFor();
  assert.equal(await current.textContent(), 'Activity history');
  assert.equal(await page.getByRole('heading', {name: 'Billing', exact: true}).count(), 0);
  await page.goBack();
  await page.waitForURL(origin + '/account');
  assert.equal(await current.textContent(), 'Venue');
  await page.reload();
  await heading.waitFor();
  assert.equal(await current.textContent(), 'Venue');

  await nav.getByRole('link', {name: 'Billing', exact: true}).click();
  await page.waitForURL(origin + '/account/billing');
  await page.getByText('You have no venues.', {exact: true}).waitFor();
  assert.equal(await current.textContent(), 'Billing');
});

test('secondary account controls start collapsed and remain available', async t => {
  const {page} = await account(t);
  const now = new Date().toISOString();
  await page.route(origin + '/api/account/sessions', route => route.fulfill({json: {sessions: [{
    id: '11111111-1111-4111-8111-111111111111', current: true, createdAt: now, lastUsedAt: now,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  }]}}));
  await page.goto(origin + '/account/settings');
  const security = page.getByRole('region', {name: 'Account security', exact: true});
  await security.waitFor();
  const tabs = page.getByRole('tablist');
  assert.deepEqual(await tabs.getByRole('tab').allTextContents(), ['Sign-in', 'Email alerts']);
  await tabs.getByRole('tab', {name: 'Email alerts'}).click();
  const preferences = page.getByRole('region', {name: 'Service alerts', exact: true});
  assert.equal(await preferences.locator('.fact-label').first().innerText(), 'When a venue has a problem');
  const save = (await page.getByRole('button', {name: 'Save', exact: true}).boundingBox())!;
  const close = (await page.getByRole('button', {name: 'Close', exact: true}).boundingBox())!;
  assert.ok(close.y - save.y - save.height < 80, 'the footer follows the shorter alerts tab');
  assert.equal(await preferences.evaluate(element => Boolean(document.querySelector('[aria-labelledby="account-security-heading"]')!
    .compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
  await tabs.getByRole('tab', {name: 'Sign-in'}).click();
  assert.equal(await page.locator('#owner-transfer-section').count(), 0);
  const credentials = security.getByLabel('New password', {exact: true});
  const sessions = security.getByText('This device', {exact: true});
  assert.equal(await credentials.isVisible(), false);
  assert.equal(await sessions.isVisible(), false);
  assert.deepEqual(await security.locator('#passkeys-heading, #authenticator-heading, #sessions-heading').allTextContents(),
    ['Passkeys', 'Authenticator app', 'Signed-in devices']);
  const rows = security.locator('.credential-settings .venue-fact');
  assert.deepEqual(await rows.locator('.fact-label').allTextContents(), ['Email', 'Password']);
  assert.equal(await rows.last().locator('.fact-value').innerText(), 'Set');
  await rows.first().getByRole('button').click();
  const step = page.getByRole('dialog', {name: 'Email', exact: true});
  await step.waitFor();
  await page.locator('#email-fields').getByLabel('New email', {exact: true}).waitFor();
  assert.ok(await step.evaluate(el => el.matches(':modal')));
  assert.ok(await page.locator('#email-fields').getByLabel('New email', {exact:true}).evaluate(el => el.matches(':focus')));
  assert.equal(await credentials.isVisible(), false);
  assert.equal(await security.getByRole('link', {name: 'Forgot your password?'}).count(), 0);
  await page.locator('#email-fields [slot=cancel]').click();
  assert.ok(await rows.first().getByRole('button').evaluate(el => el.matches(':focus')));
  await rows.last().getByRole('button').click();
  await security.getByRole('link', {name: 'Forgot your password?'}).waitFor();
  await credentials.waitFor();
  await page.getByRole('dialog', {name:'Password', exact:true}).waitFor();
  assert.ok(await credentials.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('Escape');
  assert.ok(await rows.last().getByRole('button').evaluate(el => el.matches(':focus')));
  const devices = security.locator('summary').filter({hasText: 'Signed-in devices'});
  assert.match(await devices.innerText(), /1 device\b/);
  await devices.getByText('View', {exact: true}).click();
  await sessions.waitFor();
  await page.getByRole('button', {name: 'Close', exact: true}).click();
  await openAccountMenu(page);
  await page.getByRole('button', {name: 'Sign out', exact: true}).waitFor();
});

test('an account without an app or passkey has one gap below Set up authenticator', async t => {
  const {page} = await account(t);
  await page.route('**/api/account/authenticator', route => route.fulfill({json: {
    active: false, version: 0, recoveryCodesRemaining: 0, available: true,
  }}));
  await page.goto(origin + '/account/settings');
  const box = (await page.getByRole('button', {name: 'Set up authenticator', exact: true}).boundingBox())!;
  const gap = (await page.locator('.sessions').boundingBox())!.y - box.y - box.height;
  assert.ok(Math.abs(gap - 12) < 1, 'Set up authenticator gap ' + gap);
});

test('an active authenticator and a passkey share one recovery count and replacement action', async t => {
  const {page} = await account(t);
  await page.route('**/api/account/authenticator', route => route.fulfill({json: {
    active: true, version: 1, recoveryCodesRemaining: 7, available: true,
  }}));
  await page.route('**/api/account/passkeys', route => route.fulfill({json: {
    passkeys: [{id: first, createdAt: '2026-10-24T12:00:00Z', lastUsedAt: null}],
  }}));
  await page.addInitScript(() => Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {value: async () => ({passkeyPlatformAuthenticator: true})}));
  await page.goto(origin + '/account/settings');
  await page.locator('.passkey-list li').waitFor();
  for (const [button, next] of [['#edit-password', '.passkeys'], ['#passkey-add', '.passkey-list li']] as const) {
    const box = (await page.locator(button).boundingBox())!;
    const gap = (await page.locator(next).boundingBox())!.y - box.y - box.height;
    assert.ok(Math.abs(gap - 12) < 1, button + ' gap ' + gap);
  }
  const key = (await page.locator('.passkey-list .fact-label').first().boundingBox())!;
  const heading = (await page.locator('#passkeys-heading').boundingBox())!;
  assert.ok(key.x > heading.x, 'the key is inset beneath Passkeys');
  const details = page.locator('.passkey-list .fact-value');
  assert.match(await details.innerText(), /^Added .+ · Never used$/);
  assert.equal(await details.evaluate(el => getComputedStyle(el).fontSize), '14px');
  assert.equal(await page.locator('.passkey-list li').evaluate(el => getComputedStyle(el).borderBlockStartWidth), '1px');
  const factor = page.locator('.authenticator');
  await factor.getByText('Set up', {exact: true}).waitFor();
  assert.equal(await factor.locator('.venue-fact').filter({hasText: 'Set up'}).getByRole('button').count(), 1);
  const change = factor.getByRole('button', {name: 'Change · Authenticator app', exact: true});
  const remove = factor.getByRole('button', {name: 'Remove authenticator', exact: true});
  assert.equal(await remove.count(), 0);
  await change.click();
  await factor.getByRole('button', {name: 'Replace authenticator', exact: true}).waitFor();
  await remove.click();
  await windowButton(page, 'Remove authenticator').waitFor();
  await page.keyboard.press('Escape');
  await remove.waitFor();
  assert.ok(await remove.evaluate(el => el.matches(':focus')));
  await page.keyboard.press('Escape');
  assert.equal(await remove.count(), 0);
  const replace = page.getByRole('button', {name: 'Replace recovery codes', exact: true});
  await replace.waitFor();
  assert.equal(await page.locator('.venue-fact').filter({has: replace}).getByText('Recovery codes 7 left', {exact: true}).count(), 1);
  await replace.click();
  await windowButton(page, 'Replace codes').waitFor();
  const settings = page.getByRole('dialog', {name: 'Account settings'});
  assert.equal(await settings.count(), 0);
  await page.keyboard.press('Escape');
  await settings.waitFor();
  assert.ok(await replace.evaluate(el => el.matches(':focus')));
});

test('Account settings is in the person menu only', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/settings');
  await page.getByRole('region', {name: 'Account security', exact: true}).waitFor({timeout: 3500});
  assert.equal(new URL(page.url()).pathname, '/account/settings');
  await page.getByRole('dialog', {name: 'Account settings', exact: true}).waitFor();
  assert.deepEqual(await page.locator('#account-nav [aria-current=page]').allTextContents(), ['Venue']);
  await page.keyboard.press('Escape');
  await page.waitForURL(origin + '/account');
  const menu = await page.getByRole('navigation', {name: 'Cloud account'}).getByRole('link')
    .evaluateAll(links => links.map(link => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')]));
  assert.deepEqual(menu.filter(link => link[1] === '/account/settings'), []);
  assert.deepEqual(menu.filter(link => link[2]).map(link => link[0]), ['Venue']);
  await openAccountMenu(page);
  assert.equal(await page.getByRole('link', {name: 'Account settings', exact: true}).getAttribute('href'), '/account/settings');
  assert.equal(menu.filter(link => link[0] === 'Account').length, 0);
});

const first='11111111-1111-4111-8111-111111111111';
const installation=(digit:string,venueName?:string)=>{
  const id=digit.repeat(8)+'-1111-4111-8111-111111111111';
  return {installationId:id,venueId:id,organisationId:first,legalBusinessId:first,environment:'test',revision:1,
    revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,
    overview:{organisationName:'Cloud Company',businessName:'Cloud Company SL',countryCode:'ES',
      latestSnapshotAt:null,verifiedSnapshotAt:null,...(venueName ? {venueName} : {})},
    services:['continuous_backup','remote_access','retained_snapshots'].map(service=>({
      service,state:'unconfigured',health:'unknown',failure:null,observedAt:null
    }))};
};

test('Business keeps past transfers folded even after the last business has gone', async t => {
  const {page} = await account(t);
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [], businesses: [], canStartOrganisation: false, countryCode: 'ES',
  }}));
  const offer = {id: first, organisationId: first, organisationName: 'Hidden', businessNames: ['Market SL'],
    senderEmail: 'owner@example.test', recipientEmail: 'next@example.test', incoming: false,
    expiresAt: '2025-01-02T00:00:00Z', state: 'accepted'};
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {
    organisations: [], offers: [offer, {...offer, id: first.slice(0,-1)+'2', incoming: true,
      expiresAt: '2099-01-01T00:00:00Z', state: 'pending'}],
  }}));
  await page.goto(origin + '/account/business');
  const history = page.getByText('Past transfers', {exact: true});
  await history.waitFor();
  assert.match(await page.locator('main').innerText(), /You have no businesses yet\./);
  assert.equal(await page.getByRole('button', {name: 'Past transfers', expanded: false}).count(), 1);
  assert.equal(await page.getByRole('region', {name: 'Transfers', exact: true}).count(), 1);
  assert.equal(await page.getByRole('button', {name: 'Accept', exact: true}).count(), 0);
  const accepted = page.getByText('Accepted', {exact: true});
  assert.equal(await accepted.isVisible(), false);
  await history.click();
  await accepted.waitFor();
  await page.getByText('To next@example.test', {exact: true}).waitFor();
});

test('Add business discards cancelled edits and shows the saved business after Enter', async t => {
  const {page} = await account(t);
  const business = {id: first, organisationId: first, legalName: 'Market SL', countryCode: 'ES', taxNumber: 'B87654321'};
  const writes: unknown[] = [];
  await page.route('**/api/account/businesses', route => {
    if (route.request().method() === 'POST') writes.push(route.request().postDataJSON());
    return route.fulfill({json: {organisations: [], businesses: writes.length ? [business] : [],
      canStartOrganisation: true, countryCode: 'ES'}});
  });
  const offer = {id: first, organisationId: first, organisationName: 'Hidden', businessNames: ['Market SL'],
    senderEmail: 'owner@example.test', recipientEmail: 'next@example.test', incoming: false,
    expiresAt: '2099-01-01T00:00:00Z', state: 'pending'};
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {
    organisations: [], offers: writes.length ? [offer] : [],
  }}));
  await page.route('**/api/account/owner-transfers/cancel', route => {
    offer.state = 'cancelled';
    return route.fulfill({json: offer});
  });
  await page.goto(origin + '/account/business');
  const open = page.getByRole('button', {name: 'Add business', exact: true});
  await open.waitFor();
  assert.equal(await page.locator('#business-name').count(), 0);
  await open.click();
  await page.getByRole('dialog', {name: 'Add business'}).waitFor();
  const dialog = page.locator('.action-window');
  const name = dialog.getByRole('textbox', {name: 'Legal business name'});
  await dialog.locator('#business-name input:focus').waitFor();
  await name.fill('Discard me');
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await dialog.waitFor({state: 'hidden'});
  assert.deepEqual(writes, []);
  await open.click();
  assert.equal(await name.inputValue(), '');
  await name.fill('Market SL');
  const tax = dialog.getByRole('textbox', {name: 'Tax ID'});
  await tax.fill('B87654321');
  await tax.press('Enter');
  await dialog.waitFor({state: 'hidden'});
  await page.locator('main h1').filter({hasText:'Market SL'}).waitFor();
  const sent = page.locator('#owner-transfer-section');
  assert.equal(await page.getByRole('region',{name:'Market SL',exact:true}).count(),1);
  await sent.getByText('next@example.test', {exact: true}).waitFor();
  await sent.getByText(/2099/).waitFor();
  await sent.getByRole('button', {name: 'Cancel transfer'}).click();
  await page.getByRole('dialog', {name: 'Cancel the transfer of Market SL to next@example.test?'}).waitFor();
  await page.locator('.action-window').getByRole('button', {name: 'Cancel transfer'}).click();
  await page.locator('#owner-transfer-heading:focus').waitFor();
  await sent.locator('wt-card').getByText('Past transfers', {exact: true}).click();
  await sent.getByText('Cancelled', {exact: true}).waitFor();
  assert.equal(await sent.getByRole('button', {name: 'Cancel transfer'}).count(), 0);
  assert.deepEqual(writes, [{legalName: 'Market SL', taxNumber: 'B87654321', countryCode: 'ES'}]);
});

test('Business transfers only the selected business and its venues and Enter cannot send it', async t => {
  const cafe = installation('2', 'Market Café'), bar = installation('3', 'Old Bar');
  bar.organisationId = bar.legalBusinessId = bar.venueId;
  const {page, calls} = await account(t, false, false, [cafe, bar]);
  const other = installation('4').venueId;
  const organisations = [other, first, bar.venueId].map(id => ({id, name: 'Private group', canRegister: true}));
  const businesses = [other, first, bar.venueId].map((id, i) => ({id, organisationId: id,
    legalName: ['Solo SL', 'Market SL', 'Olive SL'][i], countryCode: 'ES', taxNumber: null}));
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {organisations, offers: []}}));
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations, businesses, canStartOrganisation: false, countryCode: 'ES',
  }}));
  await page.goto(origin + '/account/business/' + other);
  const single = page.getByRole('button', {name: 'Transfer business', exact: true});
  await single.click();
  const address = page.getByLabel('Recipient email*', {exact: true});
  await address.fill('invalid');
  await page.getByRole('button', {name: 'Continue', exact: true}).click();
  await page.locator('wt-input[name=ownerTransferEmail] input:focus').waitFor();
  await page.locator('.action-window').getByRole('button', {name: 'Cancel', exact: true}).waitFor();
  await address.fill('discard@example.test');
  await page.keyboard.press('Escape');
  await page.locator('#transfer-business:focus').waitFor();
  await single.click();
  assert.equal(await address.inputValue(), '');
  await page.keyboard.press('Escape');
  await page.locator('a.tap-link[href="/account/business"]').click();
  await page.getByRole('link',{name:/Solo SL/}).click();
  await page.locator('#transfer-business').click();
  await page.goBack();
  await page.getByRole('link',{name:/Solo SL/}).waitFor();
  await page.goForward();
  await page.locator('#transfer-business').waitFor();
  assert.equal(await address.count(),0);
  await page.goBack();
  await page.getByRole('link',{name:/Olive SL/}).click();
  await page.getByRole('button', {name: 'Transfer business', exact: true}).click();
  await page.getByRole('dialog', {name: 'Transfer business'}).waitFor();
  assert.equal(await address.inputValue(), '');
  await address.fill('new@example.test');
  await address.press('Enter');
  await page.getByRole('dialog', {name: 'Transfer to new@example.test?'}).waitFor();
  const dialog = page.locator('.action-window');
  await dialog.getByText('Old Bar', {exact: true}).waitFor();
  await dialog.getByText('Olive SL', {exact: true}).waitFor();
  assert.equal(await dialog.locator("li").count(), 0);
  assert.doesNotMatch(await dialog.innerText(), /Solo SL|Private group|Market SL|Market Café/);
  const gap = await dialog.locator('p').evaluate(p => p.getBoundingClientRect().top - p.previousElementSibling!.getBoundingClientRect().bottom);
  assert.ok(gap >= 12, 'the warning is separate from the last venue');
  await dialog.getByText(/lose access and each venue’s email address and email domain will be cleared/).waitFor();
  await page.keyboard.press('Enter');
  await dialog.waitFor({state: 'hidden'});
  assert.ok(!calls.includes('/owner-transfers/create'));
  const pending = {...pastTransfer, state: 'pending', expiresAt: '2099-01-01T10:00:00Z', organisationId: bar.organisationId, businessNames: ['Olive SL']};
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {organisations, offers: [pending]}}));
  await page.route('**/api/account/owner-transfers/cancel', route => {
    pending.state = 'cancelled';
    return route.fulfill({json: pending});
  });
  await page.reload();
  const cancel = page.getByRole('button', {name: 'Cancel transfer', exact: true});
  await cancel.waitFor();
  await page.locator('#owner-transfer-section').getByText(/2099/).waitFor();
  assert.ok(await page.getByRole('button', {name: 'Transfer business', exact: true}).isDisabled());
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/account/businesses', async route => {await delayed; await route.fallback();}, {times:1});
  const reply = page.waitForResponse('**/api/account/owner-transfers');
  await page.goto(origin + '/account/business/' + other);
  await (await reply).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const loading = await cancel.count();
  release();
  await single.waitFor();
  assert.equal(loading, 0);
  assert.ok(await single.isEnabled());
  assert.equal(await cancel.count(), 0);
  await page.goto(origin + '/account/business/' + cafe.venueId);
  await page.getByRole('link',{name:/Olive SL/}).click();
  await cancel.waitFor();
  await cancel.click();
  await page.locator('.action-window').getByRole('button',{name:'Cancel transfer'}).click();
  await page.locator('main h1:focus').filter({hasText:'Olive SL'}).waitFor();
  assert.equal(await cancel.count(), 0);
});

test('Business links show the selected tax number and only its venues, never a fallback for an unknown ID', async t => {
  const cafe = installation('2', 'Market Café'), bar = installation('3', 'Old Bar');
  bar.legalBusinessId = bar.venueId;
  const {page} = await account(t, false, false, [cafe, bar]);
  const businesses = [cafe, bar].map((venue, i) => ({id: venue.legalBusinessId, organisationId: first,
    legalName: i ? 'Olive SL' : 'Market SL', countryCode: 'ES', taxNumber: i ? 'B12345678' : 'B87654321'}));
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [{id: first, name: null, canRegister: true}], businesses, canStartOrganisation: false, countryCode: 'ES',
  }}));
  const base = origin + '/account/business';
  await page.goto(base);
  const olive = page.getByRole('link', {name: 'Olive SL'});
  await olive.waitFor();
  assert.equal(await page.title(), 'Businesses · Waitron Cloud');
  assert.match(await olive.innerText(), /Old Bar/);
  let release!: () => void;
  const read = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/account/businesses', async route => {await read; await route.fallback();}, {times:1});
  await olive.click();
  const word = await page.locator('#account-nav a[href="/account/business"]').textContent();
  const heading = await page.locator('main h1').innerText();
  release();
  assert.equal(heading, 'Businesses');
  assert.equal(word, 'Businesses');
  await page.waitForURL(base + '/' + bar.legalBusinessId);
  await page.reload();
  await page.getByText('B12345678', {exact: true}).waitFor();
  assert.equal(await page.getByRole('link', {name: 'Old Bar'}).getAttribute('href'), '/account/venues/' + bar.venueId);
  const section = page.locator('#account-businesses');
  assert.doesNotMatch(await section.innerText(), /Market Café|B87654321/);
  assert.equal(await page.title(), 'Olive SL · Waitron Cloud');
  assert.equal(await page.locator('.account-bar .business').innerText(), 'Olive SL');
  assert.equal(await page.locator('main wt-card h1').count(), 0);
  assert.equal(await section.locator(':scope > wt-card').count(), 2);
  await page.locator('main').getByRole('link', {name:'Businesses'}).click();
  await page.waitForURL(base);
  await olive.waitFor();
  await page.goto(base + '/' + cafe.venueId);
  await section.getByRole('link', {name: 'Market SL'}).waitFor();
  assert.doesNotMatch(await section.innerText(), /B12345678|B87654321/);
});

test('venue and remote links open only the requested venue in the second business', async t => {
  const target = installation('3', 'Zest Café');
  target.organisationId = target.venueId;
  target.overview.organisationName = 'Zest Group';
  const sibling = installation('4', 'Other Café');
  sibling.organisationId = target.organisationId;
  sibling.overview.organisationName = 'Zest Group';
  const {page} = await account(t, true, false, [installation('2', 'Alba'), target, sibling]);
  await page.goto(origin + '/account/venues/' + target.venueId);
  await page.getByRole('heading', {name: 'Zest Café'}).waitFor();
  const link = page.locator('main a[href$="/remote-access"]');
  assert.equal(await link.count(), 1);
  const cards = page.locator('.restaurant-cards > wt-card');
  assert.equal(await cards.count(), 2);
  assert.deepEqual(await cards.nth(0).locator('.fact-label').allTextContents(), ['Connection', 'Remote access', 'Live backup', 'Backups']);
  assert.ok(await cards.nth(0).getByRole('link', {name:/Remote access/}).isVisible());
  assert.ok(await cards.nth(0).getByRole('link', {name:/Backups/}).isVisible());
  assert.ok(await cards.nth(1).getByRole('button', {name:'More'}).isVisible());
  await link.click();
  await page.waitForURL(origin + '/account/venues/' + target.venueId + '/remote-access');
  await page.goBack();
  await page.waitForURL(origin + '/account/venues/' + target.venueId);
  for (const section of ['', '/remote-access']) {
    await page.goto(origin + '/account/venues/' + target.venueId + section);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await page.getByRole('heading', {level: 1, name: section ? 'Remote access' : 'Zest Café', exact: true}).waitFor();
      if (section) {
        const venueLink = page.locator('main').getByRole('link', {name: 'Zest Café', exact: true});
        await venueLink.waitFor();
        assert.equal(await venueLink.count(), 1);
      }
      assert.equal(await page.locator('header .business').textContent(), 'Cloud Company SL');
      assert.doesNotMatch(await page.locator('main').innerText(), /Alba|Other Café/);
      assert.equal(await page.locator('#venue-organisation').count(), 0);
    }
  }
});

test('Cloud can confirm a live guest address before the first box report',async t=>{
  const base=installation('2','Alba'),now=new Date().toISOString();
  const venue={...base,environment:'production',lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',
    overview:{...base.overview,latestSnapshotAt:now,verifiedSnapshotAt:now}};
  for(const s of venue.services)if(s.service!=='continuous_backup')s.state='ready';
  const {page}=await account(t,true,false,[venue,installation('3','Bay')]);
  await page.goto(origin+'/account/venues');
  const link=page.getByRole('link',{name:/Alba/});
  assert.match(await link.innerText(),/No problems/);
  await link.click();
  assert.match(await page.locator('.venue-fact').nth(1).innerText(),/Working/);
});

test('the Spanish block label agrees with Remote access on the venue card',async t=>{
  const {page}=await account(t,true,false,[{...installation('2','Alba'),menuBlockedByWaitron:true}]);
  await page.addInitScript(()=>localStorage.setItem('cloud.locale','es'));
  await page.goto(origin+'/account/venues');
  assert.match(await page.locator('.venue-fact').nth(1).innerText(),/Bloqueado por Waitron/);
});

test('a live venue uses the box report until it expires without a refresh', async t => {
  const venue = installation('2', 'Alba');
  venue.environment = 'production';
  Object.assign(venue,{lastContactAt:'2026-12-24T11:59:00Z',leaseExpiresAt:'2099-01-01T00:00:00Z'});
  Object.assign(venue.services.find(s => s.service === 'remote_access')!,
    {state: 'ready', health: 'healthy', observedAt: '2026-12-24T11:55:02Z'});
  const {page} = await account(t, true, false, [venue]);
  await page.clock.install({time: new Date('2026-12-24T11:59:00Z')});
  await page.clock.pauseAt(new Date('2026-12-24T12:00:00Z'));
  await page.goto(origin + '/account/venues');
  await page.getByRole('heading', {name: 'Alba'}).waitFor();
  const row = page.locator('main a[href$="/remote-access"]');
  assert.equal(await row.getByText('Working', {exact: true}).count(), 1);
  await page.clock.runFor(2000);
  assert.equal(await row.getByText('Not known',{exact:true}).count(), 1);
});

test('a preparation venue links back to all businesses even when alone in its business', async t => {
  const prep = installation('3', 'Zest Café');
  prep.organisationId = prep.legalBusinessId = prep.venueId;
  prep.overview.businessName = 'Zest SL';
  Object.assign(prep.overview, {preparation: true, organisationName: 'Zest Group'});
  const {page} = await account(t, true, false, [installation('2', 'Alba'), prep]);
  await page.goto(origin + '/account/venues/' + prep.venueId);
  const main = page.locator('main');
  await main.getByRole('heading', {name: 'Zest Café', exact: true}).waitFor();
  assert.ok(await main.locator('wt-lozenge').filter({hasText:/^Preparation$/}).isVisible());
  assert.equal(await main.locator('a[href="/account/venues"] wt-icon[name="chevron-left"]').count(),1);
  await main.getByRole('link', {name: 'Venues', exact: true}).click();
  await page.waitForURL(origin + '/account/venues');
  assert.equal(await main.locator('select').count(),0);
  assert.equal(await page.locator("header .business").textContent(),"");
  assert.equal(await main.locator('wt-card:has(.venue-link)').count(),2);
  assert.deepEqual(await main.locator('h2,.venue-link strong').allTextContents(),['Cloud Company SL','Alba','Zest SL','Zest Café']);
  for(const heading of await main.locator('h2').all()){
    const gap=await heading.evaluate(e=>e.nextElementSibling!.getBoundingClientRect().top-e.getBoundingClientRect().bottom);
    assert.ok(gap>=8,'Business heading above its card '+gap);
  }
  await main.getByRole('link', {name: /Alba/}).click();
  await main.getByRole('heading', {name: 'Alba', exact: true}).waitFor();
  assert.equal(await main.getByText('Preparation', {exact: true}).count(), 0);
});

test('a removed venue link returns to the list without opening a different venue', async t => {
  const stamp = '2026-12-01T10:00:00Z';
  const removed = {...installation('3', 'Gone'), revokedAt: stamp, portalRemovedAt: stamp};
  const {page} = await account(t, true, false, [installation('2', 'Alba'), removed]);
  await page.goto(origin + '/account/venues/' + removed.venueId);
  await page.getByText('Alba', {exact: true}).waitFor();
  assert.equal(page.url(), origin + '/account/venues');
  assert.doesNotMatch(await page.locator('main').innerText(), /Gone/);
});

test('one venue replaces the list address so Back returns to Business', async t => {
  const venue = installation('2', 'Alba');
  const {page} = await account(t, true, false, [venue]);
  await page.goto(origin + '/account/business');
  await page.getByRole('link', {name: 'Venue', exact: true}).click();
  await page.waitForURL(origin + '/account/venues/' + venue.venueId);
  const length=await page.evaluate(()=>history.length);
  await page.getByRole('link',{name:'Venue',exact:true}).click();
  assert.equal(await page.evaluate(()=>history.length),length);
  assert.equal(await page.locator('main').getByRole('link', {name: 'Venues', exact: true}).count(), 0);
  await page.goBack();
  await page.waitForURL(origin + '/account/business');
});

test('connected venues rank service faults before backup trouble even without monitoring',async t=>{
  const now='2026-12-29T10:00:00Z',old='2026-12-26T10:00:00Z';
  const live=(id:string,name:string)=>{
    const base=installation(id,name);
    return {...base,environment:'production',lastContactAt:'2026-12-29T09:55:00Z',leaseExpiresAt:'2099-01-01T00:00:00Z',
      overview:{...base.overview,latestSnapshotAt:now,verifiedSnapshotAt:now},
      monitoring:{enabled:false,fresh:false,checkedAt:null,incidents:[],remoteChecks:null},
      services:base.services.map(s=>({...s,state:'ready',health:'healthy',observedAt:now}))};
  };
  const failed=live('2','Cedar'),remote=live('3','Fir'),copy=live('4','Elm'),late=live('5','Bay');
  Object.assign(failed.overview,{latestSnapshotVerification:'failed',verifiedSnapshotAt:'2026-12-28T10:00:00Z'});
  remote.services[1]!.health='degraded';
  remote.services[0]!.state='failed';
  copy.services[0]!.health='failed';
  late.overview.verifiedSnapshotAt=old;
  const pending=live('6','Ash'),unchecked=live('7','Dune'),fine=live('8','Alba');
  for(const i of [pending,unchecked])Object.assign(i.overview,{latestSnapshotVerification:'pending',verifiedSnapshotAt:null});
  Object.assign(unchecked.overview,{verificationOverdue:true,latestSnapshotAt:'2026-12-29T05:00:00Z'});
  Object.assign(fine.services[1]!,{health:'failed',observedAt:old});
  const moved={...live('9','Grove'),environment:'test',monitoring:{enabled:true,fresh:false,checkedAt:null,
    incidents:[{kind:'public_record_moved',openedAt:old,changedAt:old}],remoteChecks:null}};
  const domain=live('b','Ivy');
  Object.assign(domain.overview,{remoteTrouble:true});
  domain.services[1]!.state='provisioning';
  const quiet=live('d','Willow');
  Object.assign(quiet.services[0]!,{health:'unknown',observedAt:null});
  const {page}=await account(t,true,false,[quiet,live('c','Zest'),domain,fine,pending,unchecked,failed,late,copy,moved,remote,
    {...live('a','Hill'),menuBlockedByWaitron:true,lastContactAt:null}]);
  await page.clock.install({time:new Date('2026-12-29T09:59:00Z')});
  await page.clock.pauseAt(new Date(now));
  await page.goto(origin+'/account/venues');
  const links=page.locator('main .venue-link');
  await links.first().waitFor();
  assert.deepEqual(await links.evaluateAll(rows=>rows.map(row=>row.textContent?.trim())),[
    'Hill Guest menu blocked by Waitron','Fir Remote access not working','Grove Remote access not working','Ivy Remote access not working',
    'Elm Live backup not working','Bay Last checked backup too old','Cedar Latest backup failed its check',
    'Dune No checked backup','Ash Checking first backup','Alba Remote access status not known','Willow Live backup status not known','Zest No problems'
  ]);
  assert.deepEqual(await links.evaluateAll(rows=>rows.map(row=>!!row.querySelector('dashboard-status-dot[tone=warning]'))),
    [true,true,true,true,true,true,true,true,false,false,false,false]);
  await page.route('**/api/account/remote-access/status',route=>route.fulfill({json:{
    installationId:domain.installationId,revision:1,revoked:false,
    names:{staff:{assigned:'staff.example.test',current:'staff.example.test',recordMoved:false,certificateNotAfter:null},
      public:{assigned:'menu.example.test',current:'menu.example.test',recordMoved:false,certificateNotAfter:null}},
    service:{state:'provisioning',health:'unknown',observedAt:null,validUntil:null}
  }}));
  await page.getByRole('link',{name:/Hill/}).click();
  assert.match(await page.locator('.venue-fact').nth(1).innerText(),/Blocked by Waitron/);
  const remoteDetail=page.locator('.venue-details dt:text-is("Remote access") + dd');
  await page.goto(page.url()+'/details');
  const blocked=await remoteDetail.innerText();
  await page.goBack();
  await page.goBack();
  await page.getByRole('link',{name:/Ivy/}).click();
  assert.match(await page.locator('.venue-fact').nth(1).innerText(),/Not working/);
  await page.goto(page.url()+'/details');
  assert.deepEqual([blocked,await remoteDetail.innerText()],['Blocked by Waitron','Not working']);
  await page.goBack();
  await page.locator('.venue-step a').click();
  const panel=page.locator('.remote-setup');
  await panel.getByText('Not working',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Waitron Cloud could not open the guest address.',{exact:true}).count(),1);
  await page.route('**/api/account/remote-access/status',route=>route.fulfill({json:{
    installationId:domain.installationId,revision:1,revoked:false,names:null,
    service:{state:'ready',health:'healthy',observedAt:now,validUntil:'2099-01-01T00:00:00Z'}
  }}));
  delete (domain.overview as {remoteTrouble?:boolean}).remoteTrouble;
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await panel.getByText('Not working',{exact:true}).waitFor({state:'detached'});
  await page.goBack();
  await page.locator('.venue-step').waitFor({state:'detached'});
});

test('venue links rank problems before names and open the selected box', async t => {
  const now = new Date().toISOString(), old = new Date(Date.now()-360000).toISOString();
  const live = {...installation('4','Alba Bakery'), lastContactAt:now, leaseExpiresAt:'2099-01-01T00:00:00Z'};
  const {page,calls}=await account(t,true,false,[
    {...installation('2','Zest Café'),lastContactAt:old,leaseExpiresAt:old,monitoring:{enabled:true,fresh:true,checkedAt:now,incidents:[{kind:'snapshot_stale',openedAt:old,changedAt:old}],remoteChecks:null}},installation('3'),live,
    {...installation('5','Bay'),revokedAt:old}, {...installation('6','Dune'),lastContactAt:now}
  ]);
  await page.goto(origin+'/account/venues');
  const links=page.locator('main a[href^="/account/venues/"]');
  await page.getByText('Alba Bakery',{exact:true}).waitFor();
  assert.equal(await page.locator('main wt-card h1,main wt-card wt-button').count(),0);
  assert.equal(await page.locator("header .business").textContent(), "Cloud Company SL");
  assert.doesNotMatch(await page.locator('main').innerText(), /Cloud Company|Add a venue/);
  assert.deepEqual(await links.evaluateAll(rows=>rows.map(row=>row.textContent?.replace(/\s+/g,' ').trim())),[
    'Bay Cloud access stopped','Venue · 33333333 Not connected yet','Zest Café Not connected since '+await links.nth(2).locator('time').innerText(),
    'Dune Status out of date','Alba Bakery No backups'
  ]);
  assert.match(await links.nth(2).locator('time').innerText(),/^(today|yesterday) /);
  assert.equal(await links.nth(2).locator('time').getAttribute('datetime'),old);
  assert.equal(await links.locator('dashboard-status-dot[tone=warning]').count(),5);
  assert.equal(await page.locator('article.installation').count(),0);
  await links.nth(2).click();
  const offline=page.locator('.venue-fact').first().filter({hasText:'Not connected since'});
  await offline.waitFor();
  assert.match(await offline.locator('time').innerText(),/^(today|yesterday) [0-9]{2}:[0-9]{2}$/);
  const step=page.locator('.venue-step');
  assert.equal(await page.getByText('Box not connected',{exact:true}).count(),0);
  assert.match(await step.innerText(),/Check the box is switched on and has internet/);
  const gap=await step.evaluate(card=>card.nextElementSibling!.getBoundingClientRect().top-card.getBoundingClientRect().bottom);
  assert.ok(gap>=8,'next step needs space above services');
  assert.equal(await page.locator('.venue-fact').last().locator('dashboard-status-dot[tone=warning]').count(),1);
  assert.deepEqual(await offline.locator('time').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('datetime'))),[old]);
  await page.goBack();
  await links.last().click();
  await page.waitForURL(origin+'/account/venues/'+live.venueId);
  const venue=page.locator('article.installation');
  await page.locator('.venue-fact').first().getByText('Connected',{exact:true}).waitFor();
  const cards = page.locator('main wt-card');
  assert.equal(await page.getByText('Box connected',{exact:true}).count(),0);
  assert.equal(await cards.locator('h1, [icon="menu-retry"]').count(),0);
  assert.equal(await venue.count(),1);
  assert.deepEqual(await page.locator("main h1").allTextContents(), ["Alba Bakery"]);
  assert.equal(await page.getByRole("heading",{name:"Alba Bakery",exact:true}).count(),1);
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  assert.equal((await refresh.boundingBox())?.width,44);
  const reads=calls.filter(call=>call==='/installations').length;
  await Promise.all([page.waitForResponse(response=>response.url().endsWith('/installations')),refresh.click()]);
  assert.equal(calls.filter(call=>call==='/installations').length,reads+1);
  const detail=venue.getByText('No checked backup',{exact:true});
  const translation=venue.getByRole('group',{name:'Menu translation'});
  const alerts=page.getByRole('region',{name:'Service alerts',exact:true});
  assert.equal(await alerts.count(),0);
  await page.waitForLoadState('networkidle');
  assert.ok(!calls.includes('/alerts'), calls.join(', '));
  assert.equal(await detail.isVisible(),false);
  assert.equal(await translation.isVisible(),false);
  await openVenueSection(page,'details');
  await detail.waitFor();
  await venue.getByText('Cloud Company SL',{exact:true}).waitFor();
  await page.goBack();await openVenueSection(page,'translation');
  await page.getByRole('group',{name:'Menu translation'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Menu translation',exact:true}).count(),1);
  await openAccountMenu(page);
  await page.getByRole('link', {name: 'Account settings', exact: true}).click();
  assert.equal(await page.locator('header .business').textContent(), 'Cloud Company SL');
});

test('direct Billing hides the link and returns to Account when Billing is unavailable', async t => {
  const {page, calls} = await account(t, false);
  assert.equal((await page.goto(origin + '/account/billing'))?.status(), 200);
  await page.waitForURL(origin + '/account');
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  await nav.waitFor();
  assert.equal(await nav.getByRole('link', {name: 'Billing', exact: true}).count(), 0);
  assert.ok(!calls.includes('/billing/read'), calls.join(', '));
});

test('a direct account subpage keeps required enrollment ahead of the navigation', async t => {
  const {page, calls} = await account(t, true, true);
  assert.equal((await page.goto(origin + '/account/venues'))?.status(), 200);
  await page.getByRole('heading', {name: 'Account security', exact: true}).waitFor();
  assert.equal(await page.getByRole('navigation', {name: 'Cloud account'}).count(), 0);
  assert.ok(!calls.includes('/installations'), calls.join(', '));
  assert.deepEqual(await page.locator('.passkeys').evaluate(section => {
    const style = getComputedStyle(section);
    return [style.borderBlockStartWidth, style.marginBlockStart, style.paddingBlockStart];
  }), ['1px', '20px', '8px'], 'required setup keeps its section divider and spacing');
});

test('the Venues page counts session activity and returns an expired session to sign-in', async t => {
  const {page, expire} = await account(t);
  await page.goto(origin + '/account/venues');
  await page.getByRole('navigation', {name: 'Cloud account'}).waitFor();
  const activity = page.waitForResponse('**/api/account/session/activity');
  expire();
  await page.keyboard.press('Tab');
  assert.equal((await activity).status(), 401);
  await page.waitForURL(origin + '/login');
  assert.equal(await page.getByRole('navigation', {name: 'Cloud account'}).count(), 0);
});

test('a person can sign out from Venues', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/venues');
  await openAccountMenu(page);
  await page.getByRole('button', {name: 'Sign out', exact: true}).click();
  await page.waitForURL(origin + '/login');
  assert.equal(await page.getByRole('navigation', {name: 'Cloud account'}).count(), 0);
});

test('Billing shows loading progress during the session check before the first read',async t=>{
  const {page,calls}=await account(t);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+60_000));
  await page.goto(origin+'/account/business');
  const link=page.getByRole('navigation',{name:'Cloud account'}).getByRole('link',{name:'Billing',exact:true});
  await link.waitFor();
  let release!:()=>void;
  const reply=new Promise<void>(done=>{release=done;});
  await page.route('**/api/account/session',async route=>{await reply;await route.fallback();});
  await page.route('**/api/account/session/activity',async route=>{await reply;await route.fallback();});
  const check=page.waitForRequest('**/api/account/session');
  try{
    await link.click();await check;
    await page.getByRole('heading',{name:'Billing',exact:true}).waitFor();
    assert.equal(calls.includes('/billing/read'),false);
    assert.equal(await page.locator('main .first-read-notice').count(),0);
    assert.equal(await page.getByRole('main').getByRole('alert').count(),0);
    const shapes=page.locator('main .read-list-shapes');
    const waiting=page.getByText('Still waiting for Waitron Cloud…',{exact:true});
    assert.equal(await shapes.count(),0);
    await page.clock.fastForward(300);
    assert.equal(await shapes.isVisible(),true);
    assert.equal(await waiting.count(),0);
    await page.clock.fastForward(4700);
    assert.equal(await waiting.isVisible(),true);
    assert.equal(await page.getByText('Billing could not be loaded.',{exact:true}).count(),0);
    assert.equal(calls.includes('/billing/read'),false);
  }finally{release();await page.clock.resume();}
  await page.getByText('You have no venues.',{exact:true}).waitFor();
});

test('opening Billing again retries a read interrupted by leaving the page', async t => {
  const {page} = await account(t);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now()+60_000));
  let release!: () => void;
  const firstReply = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/api/account/billing/read', async route => {
    if (++reads === 1) await firstReply;
    await route.fulfill({json: {venues: []}});
  });
  try {
    const firstRead = page.waitForRequest('**/api/account/billing/read');
    await page.goto(origin + '/account/billing');
    await firstRead;
    const shapes = page.locator('main .read-list-shapes');
    const waiting = page.getByText('Still waiting for Waitron Cloud…', {exact: true});
    assert.equal(await page.locator('main wt-spinner').count(), 0);
    assert.equal(await shapes.count(), 0);
    await page.clock.fastForward(300);
    assert.equal(await shapes.isVisible(), true);
    assert.equal(await waiting.count(), 0);
    await page.clock.fastForward(4700);
    assert.equal(await waiting.isVisible(), true);
    await page.clock.resume();
    const nav = page.getByRole('navigation', {name: 'Cloud account'});
    await nav.getByRole('link', {name: 'Business', exact: true}).click();
    const secondRead = page.waitForResponse('**/api/account/billing/read');
    await nav.getByRole('link', {name: 'Billing', exact: true}).click();
    assert.equal((await secondRead).status(), 200);
    await page.getByText('You have no venues.', {exact: true}).waitFor();
    assert.equal(reads, 2);
    assert.equal(await waiting.count(), 0);
    assert.equal(await shapes.count(), 0);
  } finally {
    release();
  }
});

test('Billing offers a retry after the read wait when a different account signs in', async t => {
  const {page, switchAccount} = await account(t);
  let reads = 0;
  await page.clock.install();
  await page.route('**/api/account/billing/read', route => ++reads === 1
    ? route.fulfill({status: 429, headers: {'retry-after': '20'}, json: {error: 'rate_limited'}})
    : route.fulfill({json: {venues: []}}));
  await page.goto(origin + '/account/billing');
  await page.getByRole('alert').filter({hasText: /Too many requests/}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Try again', exact: true}).count(), 0);
  switchAccount();
  const activity = page.waitForResponse('**/api/account/session/activity');
  await page.keyboard.press('Tab');
  assert.equal((await activity).status(), 200);
  const retry = page.getByRole('button', {name: 'Try again', exact: true});
  assert.equal(await retry.count(), 0);
  await page.clock.runFor(21_000);
  await retry.waitFor();
  assert.equal(await retry.isEnabled({timeout: 1000}), true);
  assert.equal(reads, 1);
  await retry.click();
  await page.getByText('You have no venues.', {exact: true}).waitFor();
  assert.equal(reads, 2);
});

test('staff history appends older activity and drops an outdated reply on Back', async t => {
  const {page} = await account(t);
  const organisationId = '12345678-0000-4000-8000-000000000001';
  const event = {
    organisationId, id: '12345678-0000-4000-8000-000000000002', venueId: null,
    occurredAt: '2026-09-26T04:00:00.000Z', type: 'future.private_event',
    venueName: null, isYou: true, actorKind: 'account', actorId: '12345678-0000-4000-8000-000000000003',
    subjectKind: 'pairing_request', subjectId: '12345678-0000-4000-8000-000000000004',
  };
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [{id: organisationId, name: null, canRegister: false}], businesses: [], canStartOrganisation: false, countryCode: 'ES',
  }}));
  let firstReads = 0, olderReads = 0;
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  t.after(release);
  let settledLate!: () => void;
  const lateSent = new Promise<void>(resolve => { settledLate = resolve; });
  await page.route('**/api/account/security-audit/read', async route => {
    const {cursor} = route.request().postDataJSON();
    if (cursor === 'older_page') {
      assert.deepEqual(route.request().postDataJSON(), {organisationId, omitRenewals: true, limit: 50, cursor: 'older_page'});
      if (++olderReads === 1) return route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
      return route.fulfill({json: {version: 1, events: [{...event, id: event.actorId, type: 'pairing.cloud_approved'}], nextCursor: null}});
    }
    const current = ++firstReads;
    if (current === 2) await delayed;
    await route.fulfill({json: {
      version: 1,
      events: current === 1 ? [event] : current === 2 ? [{...event, type: 'support.granted'}] : [],
      nextCursor: current === 1 ? 'older_page' : null,
    }});
    if (current === 2) settledLate();
  });
  assert.equal((await page.goto(origin + '/account/staff-history'))?.status(), 200);
  const activity = page.getByRole('listitem').filter({has: page.locator('time')});
  const unknown = activity.filter({hasText: 'Other activity: Unnamed business'});
  await unknown.waitFor();
  const unknownText = await unknown.innerText();
  assert.match(unknownText, /Unnamed business/);
  assert.ok(!unknownText.includes(event.type) && !unknownText.includes(event.actorId) && !unknownText.includes(event.subjectId));

  const older = page.getByRole('button', {name: 'Show more', exact: true});
  await older.press('Enter');
  await page.getByText('More activity could not be loaded.').waitFor();
  assert.equal(await unknown.isVisible(), true);
  await page.getByRole('button', {name: 'Try again'}).press('Enter');
  await activity.nth(1).waitFor();
  assert.deepEqual(await activity.locator('p:first-child').allTextContents(), [
    'Other activity: Unnamed business',
    'A box of Unnamed business was allowed to connect to Waitron Cloud',
  ]);
  assert.ok(await activity.nth(1).evaluate(row => document.activeElement === row));
  assert.equal(olderReads, 2);
  assert.equal(await older.count(), 0);

  const refresh = page.waitForRequest(request => request.url().endsWith('/security-audit/read'));
  await page.getByRole('button', {name: 'Refresh', exact: true}).click();
  assert.deepEqual((await refresh).postDataJSON(), {organisationId, omitRenewals: true, limit: 50});
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  await nav.getByRole('link', {name: 'Business', exact: true}).click();
  await page.goBack();
  const empty = page.getByText('No recorded activity yet.', {exact: true});
  await empty.waitFor();
  assert.equal(firstReads, 3);
  const oldReply = page.waitForResponse(response => response.url().endsWith('/security-audit/read'));
  release();
  await lateSent;
  await (await oldReply).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await empty.isVisible(), true);
  assert.equal(await activity.count(), 0);
});

test('staff history makes no audit request without an owned organisation', async t => {
  const {page, calls} = await account(t);
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [], businesses: [], canStartOrganisation: true, countryCode: 'ES',
  }}));
  await page.goto(origin + '/account/business');
  await page.getByRole('link', {name: 'Activity history', exact: true}).click();
  await page.getByText('You have no businesses yet.', {exact: true}).waitFor();
  assert.ok(!calls.includes('/security-audit/read'));
});

async function singleHistory(t: TestContext) {
  const {page} = await account(t);
  const organisationId = '12345678-0000-4000-8000-000000000001';
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [{id: organisationId, name: null, canRegister: false}], businesses: [], canStartOrganisation: false, countryCode: 'ES',
  }}));
  await page.route('**/api/account/security-audit/read', route => route.fulfill({json: {
    version: 1, nextCursor: null, events: [{
      organisationId, id: '12345678-0000-4000-8000-000000000002', venueId: null,
      occurredAt: '2026-09-26T04:00:00.000Z', type: 'pairing.cloud_approved',
      venueName: null, isYou: true, actorKind: 'account', actorId: '12345678-0000-4000-8000-000000000003',
      subjectKind: 'pairing_request', subjectId: '12345678-0000-4000-8000-000000000004',
    }],
  }}));
  await page.goto(origin + '/account/staff-history');
  const row = page.getByText('A box of Unnamed business was allowed to connect to Waitron Cloud', {exact: true});
  await row.waitFor();
  return {page, row};
}

test('a failed refresh keeps the list until Cloud refuses access', async t => {
  const {page, row} = await singleHistory(t);
  const refresh = page.getByRole('button', {name: 'Refresh', exact: true});
  await page.route('**/api/account/security-audit/read', route => route.abort(), {times: 1});
  await refresh.click();
  await page.getByText('Can’t reach Waitron Cloud.').waitFor();
  assert.ok(await row.isVisible());
  const retry = page.getByRole('button', {name: 'Try again'});
  await page.route('**/api/account/security-audit/read', route => route.fulfill({status: 403, json: {error: 'invalid_csrf'}}), {times: 1});
  await retry.click();
  await page.getByText('Your request could not be verified.').waitFor();
  assert.equal(await row.count(), 0);
  assert.equal(await refresh.count(), 0);
  await retry.click();
  await row.waitFor();
});

test('staff history clears as soon as sign-out begins', async t => {
  const {page, row} = await singleHistory(t);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  t.after(release);
  await page.route('**/api/account/logout', async route => {
    await delayed;
    await route.fulfill({status: 204});
  });
  const logout = page.waitForRequest(request => request.url().endsWith('/api/account/logout'));
  await openAccountMenu(page);
  await page.getByRole('button', {name: 'Sign out', exact: true}).click();
  await logout;
  const historyVisible = await row.isVisible();
  release();
  await page.waitForURL(origin + '/login');
  assert.equal(historyVisible, false);
});

test('staff history clears each time a cached page is hidden', async t => {
  const {page, row} = await singleHistory(t);
  const hide = () => page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})));
  await hide();
  assert.equal(await row.isVisible(), false);
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})));
  await row.waitFor();

  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  t.after(release);
  await page.route('**/api/account/session', async route => {
    await delayed;
    await route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
  });
  const historyRequests: string[] = [];
  page.on('request', request => {
    const endpoint = new URL(request.url()).pathname;
    if (endpoint.endsWith('/businesses') || endpoint.endsWith('/security-audit/read')) historyRequests.push(endpoint);
  });
  const sessionRead = page.waitForRequest('**/api/account/session');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sessionRead;
  await hide();
  assert.equal(await row.isVisible(), false);
  const oldReply = page.waitForResponse('**/api/account/session');
  release();
  await (await oldReply).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(historyRequests, []);
  assert.equal(await row.isVisible(), false);
});

test('staff history explains the audit wait on Back and when the owner changes organisation', async t => {
  const {page} = await account(t);
  await page.clock.install();
  const first = '12345678-0000-4000-8000-000000000001', second = '12345678-0000-4000-8000-000000000002';
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [{id: first, name: 'Group A', canRegister: false}, {id: second, name: 'Group B', canRegister: false}],
    businesses: [], canStartOrganisation: false, countryCode: 'ES',
  }}));
  const reads: string[] = [];
  await page.route('**/api/account/security-audit/read', route => {
    reads.push(route.request().postDataJSON().organisationId);
    return reads.length === 1
      ? route.fulfill({status: 429, headers: {'Retry-After': '30'}, json: {error: 'rate_limited'}})
      : route.fulfill({json: {version: 1, events: [], nextCursor: null}});
  });
  await page.goto(origin + '/account/staff-history');
  const error = page.getByRole('alert').getByText('Too many requests.', {exact: true});
  await error.waitFor();
  await page.getByRole('navigation', {name: 'Cloud account'}).getByRole('link', {name: 'Business', exact: true}).click();
  await page.goBack();
  await error.waitFor();
  assert.deepEqual(reads, [first]);

  await page.getByRole('combobox', {name: 'Show activity for', exact: true}).selectOption(second);
  assert.equal(await error.isVisible(), true);
  assert.deepEqual(reads, [first]);

  const retry = page.getByRole('button', {name: 'Try again'});
  assert.equal(await retry.count(), 0);
  await page.clock.fastForward(30_001);
  await retry.click();
  await page.getByText('No recorded activity yet.', {exact: true}).waitFor();
  assert.deepEqual(reads, [first, second]);
});

test('activity history names the venue and actor without depending on billing or a box', async t => {
  const {page, calls} = await account(t, false);
  const organisationId = '12345678-0000-4000-8000-000000000001';
  const venueId = '23456789-0000-4000-8000-000000000002';
  const installationId = '98765432-0000-4000-8000-000000000001';
  await page.route('**/api/account/businesses', route => route.fulfill({json: {
    organisations: [{id: organisationId, name: 'Café Group', canRegister: false}],
    businesses: [{id: organisationId, organisationId, legalName: 'Café Group SL', taxNumber: null, countryCode: 'ES'}], canStartOrganisation: false, countryCode: 'ES',
  }}));
  await page.route('**/api/account/security-audit/read', route => route.fulfill({json: {
    version: 1, nextCursor: null,
    events: [{
      organisationId, id: venueId, venueId, venueName: 'Olive', isYou: false, occurredAt: new Date().toISOString(),
      type: 'pairing.local_approved', actorKind: 'local_authority', actorId: installationId,
      subjectKind: 'installation', subjectId: installationId,
    }, {
      organisationId, id: installationId, venueId: null, venueName: null, isYou: true, occurredAt: '2026-09-25T04:00:00.000Z',
      type: 'pairing.cloud_approved', actorKind: 'account', actorId: installationId,
      subjectKind: 'pairing_request', subjectId: installationId,
    }],
  }}));
  await page.goto(origin + '/account/staff-history');
  const activity = page.getByRole('listitem').filter({has: page.locator('time')});
  await activity.first().getByText('Olive’s box connected to Waitron Cloud', {exact: true}).waitFor();
  assert.equal(await activity.first().locator('strong').innerText(), 'Olive');
  assert.equal(await page.locator('header .business').textContent(), 'Café Group SL');
  assert.equal(await page.locator('h1 + wt-button[aria-label="Refresh"]').count(), 1);
  const [venue, organisation] = await activity.allTextContents();
  assert.match(await activity.first().locator('time').innerText(),/^Today /);
  assert.match(venue!, /Olive/);
  assert.match(venue!, /The box/);
  assert.match(organisation!, /A box of Café Group SL was allowed to connect to Waitron Cloud/);
  assert.match(organisation!, /You/);
  for (const id of [venueId, organisationId, installationId]) assert.ok(![venue, organisation].join(' ').includes(id.slice(0,8)));
  assert.ok(!calls.includes('/billing/read'));
  assert.equal(calls.filter(call => call === '/installations').length, 1);
});

for (const saving of [false, true]) test(`cancelling a handover ${saving ? 'preserves a pending alert save' : 'keeps discarded choices out'}`, async t => {
  const {page} = await account(t);
  let reads = 0;
  const id = '11111111-1111-4111-8111-111111111111';
  const offer = {id, organisationId: id, organisationName: 'Group', businessNames: ['Sol'], senderEmail: 'from@example.test',
    recipientEmail: 'to@example.test', expiresAt: '2099-01-01T00:00:00Z', state: 'pending', incoming: false};
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {organisations: [], offers: [offer]}}));
  await page.route('**/api/account/owner-transfers/cancel', route => {
    offer.state = 'cancelled';
    return route.fulfill({json: offer});
  });
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  await page.route('**/api/account/alerts', async route => {
    const write = route.request().method() === 'POST';
    if (write) await reply;
    else reads++;
    await route.fulfill({json: {enabled: write, locale: 'en'}});
  });
  await page.goto(origin + '/account/settings/alerts');
  const choice = page.locator('#service-alerts-enabled');
  await choice.click();
  if (saving) {
    const sent = page.waitForRequest('**/api/account/alerts');
    await page.getByRole('button', {name: 'Save', exact: true}).click();
    await sent;
  }
  if (saving) await page.getByRole('button', {name: 'Close', exact: true}).click();
  else {
    await page.getByRole('button', {name: 'Cancel', exact: true}).click();
    await page.locator('.action-window').getByRole('button', {name: 'Discard changes', exact: true}).click();
  }
  await page.locator('#account-nav a[href="/account/business"]').click();
  const cancel = page.locator('#owner-transfer-section').getByRole('button', {name: 'Cancel transfer'});
  await cancel.click();
  const question = page.locator('.action-window');
  await page.getByRole('dialog',{name:'Cancel the transfer of Sol to to@example.test?',exact:true}).waitFor();
  await question.getByRole('button',{name:'Back'}).click();
  assert.equal(offer.state,'pending');
  await cancel.click();
  const rechecked = page.waitForResponse('**/api/account/session');
  await question.getByRole('button',{name:'Cancel transfer'}).click();
  await (await rechecked).finished();
  await page.locator('#owner-transfer-heading:focus').waitFor();
  await page.getByText('Past transfers', {exact: true}).waitFor();
  await page.goBack();
  await openAccountMenu(page);
  await page.getByRole('link', {name: 'Account settings'}).click();
  await page.getByRole('tab', {name: 'Email alerts'}).click();
  await choice.waitFor();
  assert.equal(await page.getByText('Past transfers', {exact: true}).count(), 0);
  release();
  if (saving) await page.getByText('Alert preferences saved.', {exact: true}).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(reads, 1);
  assert.equal(await choice.isChecked(), saving);
});

test('the service alert action stays below its language selector while scrolling', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 390, height: 900});
  await page.goto(origin + '/account/settings/alerts');
  const language = page.locator('#alert-language');
  await language.waitFor();
  const save = page.getByRole('button', {name: 'Save', exact: true});
  await language.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - innerHeight + 10));
  assert.ok((await save.boundingBox())!.y >= await language.evaluate(e => e.getBoundingClientRect().bottom));
});

test('account reload keeps the desktop column while checking without exposing account controls', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/settings');
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  await nav.waitFor();
  const bounds = (selector: string) => page.locator(selector).evaluate(el => {
    const {x, width, height} = el.getBoundingClientRect();
    return {x, width, height};
  });
  assert.equal((await bounds('header')).height, 64);
  assert.equal((await nav.boundingBox())!.width, 248);
  const main = await bounds('main');
  assert.equal(main.x, 280);
  assert.equal(main.width, 704);
  let release!: () => void;
  const session = new Promise<void>(resolve => { release = resolve; });
  await page.route(origin + '/api/account/session', async route => {
    await session;
    await route.fallback();
  });
  try {
    await page.reload();
    await page.locator('wt-spinner').waitFor();
    assert.equal((await bounds('header')).height, 64);
    assert.equal((await bounds('main')).x, main.x);
    assert.equal(await nav.count(), 0);
    assert.equal(await page.locator('header button').count(), 0);
  } finally { release(); }
  await nav.waitFor();
});

test('phone Menu opens from the keyboard, dismisses and follows a page without extra reads', async t => {
  const {page, calls} = await account(t, false);
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(origin + '/account/business');
  await page.getByRole('heading', {name: 'Business', exact: true}).waitFor();
  const menu = page.getByRole('button', {name: 'Menu', exact: true});
  assert.ok(await menu.locator('wt-icon[name=hamburger] svg').isVisible());
  assert.ok(await page.locator('.account-toggle wt-icon[name=account-person] svg').isVisible());
  assert.equal((await menu.boundingBox())!.width, 44);
  assert.equal((await page.locator('.account-toggle wt-icon').boundingBox())!.width, 32);
  assert.equal((await page.locator('header .business').boundingBox())!.x, 56);
  const nav = page.getByRole('navigation', {name: 'Cloud account'});
  assert.equal(await nav.isVisible(), false);
  assert.equal((await page.locator('header').boundingBox())!.height, 96);
  await page.evaluate(() => scrollTo(0, 40));
  await menu.press('Enter');
  const [navBox, headerBox] = await layoutPair(nav, page.locator('header'));
  assert.equal(navBox.y, headerBox.y + 96);
  await nav.waitFor();
  assert.equal(await nav.evaluate(el => el.getBoundingClientRect().bottom), 844);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
  assert.equal(await nav.locator('[aria-current=page]').textContent(), 'Business');
  assert.equal(await nav.getByRole('link', {name: 'Billing'}).count(), 0);
  await page.keyboard.press('Escape');
  await nav.waitFor({state: 'hidden'});
  assert.ok(await menu.evaluate(el => document.activeElement === el));
  await menu.click();
  await page.mouse.click(380, 600);
  await nav.waitFor({state: 'hidden'});
  assert.equal(calls.filter(call => call === '/installations').length, 1);
  assert.ok(!calls.includes('/billing/read'));
  await menu.click();
  await nav.getByRole('link', {name: 'Venue'}).click();
  await nav.waitFor({state: 'hidden'});
  assert.equal(await page.locator('h1:focus').textContent(), 'Connect your venue');
  await page.setViewportSize({width: 1280, height: 844});
  await nav.waitFor();
  assert.equal(await nav.locator('[aria-current=page]').textContent(), 'Venue');
});

for (const width of [390, 1280]) test('account controls share one dismissible menu at ' + width, async t => {
  const {page} = await account(t);
  await page.setViewportSize({width, height: 844});
  await page.goto(origin + '/account/business');
  await page.getByRole('heading', {name: 'Business', exact: true}).waitFor();
  const accountButton = page.getByRole('button', {name: 'Account menu', exact: true});
  const language = page.getByRole('combobox', {name: 'Language', exact: true});
  assert.equal(await language.isVisible(), false);
  assert.equal(await page.getByRole('button', {name: 'Sign out', exact: true}).isVisible(), false);
  if (width === 390) await page.getByRole('button', {name: 'Menu', exact: true}).click();
  await page.evaluate(() => scrollTo(0, 16));
  await accountButton.press('Enter');
  await language.waitFor();
  const [menuBox, headerBox] = await layoutPair(page.locator('#account-menu'), page.locator('header'));
  assert.equal(menuBox.y, headerBox.y + 56);
  if (width === 390) assert.equal(await page.getByRole('navigation', {name: 'Cloud account'}).isVisible(), false);
  await page.keyboard.press('Escape');
  await language.waitFor({state: 'hidden'});
  assert.ok(await accountButton.evaluate(el => document.activeElement === el));
  await accountButton.click();
  await page.mouse.click(10, 500);
  await language.waitFor({state: 'hidden'});
  await accountButton.click();
  await language.selectOption('es');
  await page.getByRole('button', {name: 'Cerrar sesión', exact: true}).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'es');
});

for (const name of ['Menu', 'Account menu']) test('Back closes ' + name + ' before focusing the phone heading', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 390, height: 812});
  await page.goto(origin + '/account/business');
  await page.getByRole('button', {name: 'Menu', exact: true}).click();
  await page.getByRole('link', {name: 'Venue'}).click();
  await page.getByRole('button', {name, exact: true}).click();
  await page.locator(':popover-open').waitFor();
  await page.goBack();
  await page.locator('h1:focus').filter({hasText: 'Business'}).waitFor();
  assert.equal(await page.locator(':popover-open').count(), 0);
});

test('a session outage keeps the account column and offers language without signed-in links', async t => {
  const {page} = await account(t);
  await page.route(origin + '/api/account/session', r => r.fulfill({status: 503}));
  await page.goto(origin + '/account/venues');
  await page.getByRole('combobox', {name: 'Language'}).waitFor();
  assert.equal((await page.locator('main').boundingBox())!.x, 280);
  assert.equal(await page.locator('#account-nav, .account-toggle').count(), 0);
  await page.setViewportSize({width: 390, height: 812});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok((await page.getByRole('combobox', {name: 'Language'}).boundingBox())!.height >= 44);
});

test('the public header keeps language available while Home checks the session', async t => {
  const {page} = await account(t);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route(origin + '/api/account/session', async r => { await wait; await r.fulfill({status: 401}); });
  try {
    await page.goto(origin + '/');
    await page.locator('wt-spinner').waitFor();
    assert.ok(await page.getByRole('combobox', {name: 'Language'}).isVisible());
  } finally { release(); }
});

test('a short phone can scroll to Sign out after a refusal', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 320, height: 256});
  await page.route(origin + '/api/account/logout', r => r.fulfill({status: 413}));
  await page.goto(origin + '/account/business');
  await openAccountMenu(page);
  const signout = page.getByRole('button', {name: 'Sign out', exact: true});
  await signout.click();
  await page.locator('#account-menu wt-form-actions:focus-within').waitFor();
  assert.ok(await page.locator('#account-menu').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await signout.scrollIntoViewIfNeeded();
  assert.ok(await signout.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
});

test('the signed-in logo keeps the account frame until Home finishes checking', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/venues');
  await page.locator('.account-toggle').waitFor();
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/account\/session(\/activity)?$/, async r => { await wait; await r.fallback(); });
  try {
    await page.locator('header .brand').click();
    await page.waitForURL(origin + '/');
    assert.ok(await page.locator('.account-toggle').isVisible());
    assert.equal((await page.locator('main').boundingBox())!.x, 280);
  } finally { release(); }
  await page.waitForURL(origin + '/account');
});

test('the tablet boundary uses the full height drawer below the banner', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 768, height: 900});
  await page.goto(origin + '/account/business');
  await page.locator('.account-toggle').waitFor();
  const menu = page.getByRole('button', {name: 'Menu', exact: true});
  assert.ok(await menu.isVisible());
  await menu.click();
  const nav = page.locator('#account-nav');
  assert.equal((await nav.boundingBox())!.height, 804);
  assert.notEqual(await nav.evaluate(el => getComputedStyle(el, '::backdrop').backgroundColor), 'rgba(0, 0, 0, 0)');
});

test('pressing the dimmed page dismisses the drawer without opening the venue underneath', async t => {
  const {page} = await account(t, true, false, [installation('2', 'Alba'), installation('3', 'Sol')]);
  await page.setViewportSize({width: 390, height: 1100});
  await page.goto(origin + '/account');
  const venue = page.locator('main .venue-group a').filter({hasText: 'Alba'});
  await venue.waitFor();
  const box = (await venue.boundingBox())!;
  const x = box.x + box.width - 12, y = box.y + box.height / 2;
  assert.ok(x > 248 && y > 96 && y < 1100, JSON.stringify(box));
  await venue.click({trial: true, position: {x: box.width - 12, y: box.height / 2}});
  await venue.evaluate(el => el.addEventListener('click', () => el.setAttribute('data-pressed', 'yes')));
  await page.locator('.phone-menu').click();
  await page.mouse.click(x, y);
  await page.locator('#account-nav').waitFor({state: 'hidden'});
  assert.equal(await venue.getAttribute('data-pressed'), null);
});

test('More opens one venue section at a time without starting an action', async t => {
  const venue = {...installation('3','Zest'), countryFeatureRequestsAvailable:true};
  const {page,calls} = await account(t,true,false,[venue]);
  const base = '/account/venues/'+venue.venueId;
  await page.goto(origin+base);
  await page.getByRole('heading',{name:'Zest'}).waitFor();
  assert.equal(await page.locator('main wt-disclosure').count(),1);
  for(const section of ['details','email','translation','reports','requests','diagnostics','remove']){
    await page.getByRole('button',{name:'More'}).click();
    assert.equal(await page.getByRole('link',{name:'Diagnostics',exact:true}).count(),1);
    await page.locator('a[href="'+base+'/'+section+'"]').click();
    await page.waitForURL(origin+base+'/'+section);
    await page.reload();
    await page.locator('main a[href="'+base+'"]').waitFor();
    assert.equal(await page.locator('main wt-disclosure').count(),0);
    assert.equal(await page.getByRole('button',{name:'Download diagnostic report'}).count(),Number(section==='diagnostics'));
    assert.equal(await page.getByRole('button',{name:'Remove Zest'}).count(),Number(section==='remove'));
    await page.locator('main a[href="'+base+'"]').click();
    await page.waitForURL(origin+base);
  }
  assert.ok(!calls.some(path=>/diagnostic|remove/.test(path)),calls.join(','));
});

test('direct links obey the same permissions as More', async t => {
  const venue = {...installation('4','Zest'),canRevoke:false};
  const {page,calls} = await account(t,true,false,[venue]);
  const base = '/account/venues/'+venue.venueId;
  for(const section of ['backups','remote-access','email','translation','reports','requests','diagnostics','remove']){
    await page.goto(origin+base+'/'+section);
    await page.getByRole('heading',{name:'Zest'}).waitFor();
    assert.equal(page.url(),origin+base);
    assert.deepEqual(await page.locator('wt-disclosure a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),[base+'/details']);
  }
  assert.equal(calls.includes('/backups/list'),false);
});

test('the sole venue loads its backups once on entry and again on Refresh',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue]);
  const requests:unknown[]=[];
  await page.route('**/api/account/backups/list',route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({json:{venueId:venue.venueId,points:[],nextCursor:null,defaultPointId:null,continuousRecovery:null}});
  });
  await page.goto(origin+'/account/venues');
  await page.getByRole('link',{name:/^Backups/}).click();
  await page.getByText('No backups',{exact:true}).waitFor();
  await page.goBack();
  await page.locator('.venue-fact').last().waitFor();
  assert.deepEqual(requests,[{venueId:venue.venueId}]);
  const refreshed=page.waitForResponse('**/api/account/backups/list');
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await refreshed;
  assert.deepEqual(requests,[{venueId:venue.venueId},{venueId:venue.venueId}]);
});

test('the venue page keeps the backup warning on the Backups row and its rows compact',async t=>{
  const now=new Date().toISOString();
  const check={status:'healthy',checkedAt:now,certificateNotAfter:null};
  const venue={...installation('6','Olive'),lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',monitoring:{enabled:true,fresh:true,checkedAt:now,
    incidents:[{kind:'verification_failed',openedAt:now,changedAt:now}],remoteChecks:{public:check,staff:check}}};
  Object.assign(venue.overview,{latestSnapshotAt:now});
  venue.services[2]!.state='ready';
  const {page}=await account(t,true,false,[venue]);
  await page.goto(origin+'/account/venues');
  await page.getByRole('heading',{name:'Olive'}).waitFor();
  assert.match(await page.locator('.venue-step').innerText(),/Latest backup failed its check/);
  const rows=page.locator('.venue-fact');
  assert.match(await page.locator('.venue-step').innerText(),/Check Backups in the Dashboard/);
  assert.doesNotMatch(await rows.nth(1).innerText(),/backup|Monitoring/);
  for(const index of [1,3])assert.ok((await rows.nth(index).boundingBox())!.height>=44);
  const file={id:first,capturedAt:now,verification:'failed',retention:'daily',expiresAt:'2099-01-01T00:00:00.000Z',protection:'fallback'};
  await page.route('**/api/account/backups/list',route=>route.fulfill({json:{
    venueId:venue.venueId,points:[file],nextCursor:null,defaultPointId:null,continuousRecovery:null
  }}));
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await rows.nth(3).click();
  await page.locator('main wt-lozenge').filter({hasText:'Failed'}).waitFor();
  assert.equal(await page.locator('main wt-banner').count(),0);
});

test('retry a venue link after the first read fails',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue,installation('3','Zest')]);
  const url=origin+'/account/venues/'+venue.venueId+'/details';
  await page.route('**/api/account/installations',route=>route.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
  await page.goto(url);
  await page.getByRole('alert').waitFor();
  assert.equal(page.url(),url);
  await page.getByRole('heading',{name:'Venue details',exact:true}).waitFor();
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.locator('.venue-details').waitFor();
  await page.getByRole('heading',{name:'Venue details',exact:true}).waitFor();
  assert.match(await page.title(),/Venue details.*Alba/);
  const labels=await page.locator('.venue-details dt').allTextContents();
  assert.ok(labels.includes('Last contact'));
  assert.ok(!labels.includes('Cloud access expires'));
  assert.equal(await page.getByRole('region',{name:'Venue details',exact:true}).count(),1);
});

test('Venue details marks a test or preparation venue once, and says nothing about an ordinary one',async t=>{
  for(const [environment,preparation,mark] of [['test',true,'Preparation'],['test',false,'Test venue'],['production',false,'']] as const){
    const venue=installation('2','Alba');
    Object.assign(venue,{environment});
    Object.assign(venue.overview!,{countryCode:'ES',...(preparation&&{preparation:true})});
    const {page}=await account(t,true,false,[venue]);
    await page.goto(origin+'/account/venues/'+venue.venueId+'/details');
    const details=page.locator('.venue-details');
    await details.waitFor();
    assert.equal((await details.locator('dl').first().evaluate(list=>[...list.parentElement!.children].slice(0,[...list.parentElement!.children].indexOf(list)).map(part=>part.textContent!.trim()).join('|'))),mark);
    assert.equal(await details.getByText('ES',{exact:true}).count(),0);
    assert.equal(await page.locator('main wt-lozenge').count(),mark?1:0);
  }
});

test('the sole venue takes focus from the loading heading',async t=>{
  const {page}=await account(t,true,false,[installation('2','Alba')]);
  await page.route('**/api/account/installations',async route=>{
    await new Promise(resolve=>setTimeout(resolve,500));
    await route.fallback();
  });
  await page.goto(origin+'/account/business');
  await page.getByRole('link',{name:'Venue',exact:true}).click();
  await page.getByText('Please wait',{exact:false}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Refresh',exact:true}).count(),0);
  await page.getByRole('heading',{name:'Alba'}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'Alba');
});

test('a removal warning and confirmation stay off other venues',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue,installation('3','Zest')]);
  await page.route('**/api/account/installations/remove',r=>r.fulfill({status:503,json:{error:'temporarily_unavailable'}}));
  await page.goto(origin+'/account/venues/'+venue.venueId);
  await openVenueSection(page,'remove');
  await page.getByRole('button',{name:'Remove Alba',exact:true}).click();
  await page.locator('.action-window').getByRole('button',{name:'Remove',exact:true}).click();
  await page.getByRole('alert').waitFor();
  await page.goBack();
  await page.locator('main a[href="/account/venues"]').click();
  await page.getByRole('link',{name:/Zest/}).click();
  assert.equal(await page.getByRole('alert').count(),0);
  await page.goBack();await page.goBack();await openVenueSection(page,'remove');
  assert.equal(await page.locator('.action-window').count(),0);
});

test('a blocked menu changes the status of an otherwise working service',async t=>{
  const venue={...installation('7','Olive'),environment:'production',lastContactAt:new Date().toISOString(),leaseExpiresAt:'2099-01-01T00:00:00Z',menuBlockedByWaitron:true};
  Object.assign(venue.services.find(s=>s.service==='remote_access')!,
    {state:'ready',health:'healthy',observedAt:new Date().toISOString()});
  const {page}=await account(t,true,false,[venue]);
  await page.goto(origin+'/account/venues');
  await page.getByRole('heading',{name:'Olive'}).waitFor();
  const remote=page.locator('.venue-fact').nth(1);
  assert.ok((await remote.boundingBox())!.height>=44);
  const block=page.getByRole('link',{name:'Guest menu blocked by Waitron'});
  assert.equal(await block.getAttribute('href'),'/account/venues/'+venue.venueId+'/remote-access#guest-menu-status-'+venue.installationId);
  assert.match(await remote.innerText(),/Blocked by Waitron/);
  assert.doesNotMatch(await remote.innerText(),/Guest menu ·/);
  await page.route('**/api/account/remote-access/status',route=>route.fulfill({json:{
    installationId:venue.installationId,revision:1,revoked:false,names:null,
    service:{state:'unconfigured',health:'unknown',observedAt:null,validUntil:null},
    guestMenu:{version:1,venueId:venue.venueId,live:true,revision:1,state:'blocked',
      waitronBlock:{ground:'law',rule:'Example',facts:'The notice facts.',explanation:'Example rule.',reportLed:true,
        authority:null,orderReference:null,orderDate:null,scope:null,challenge:null,since:'2026-12-22T10:00:00.000Z',ownerBlocked:false}}
  }}));
  const href=await block.getAttribute('href');
  await block.click();
  await page.getByText('The notice facts.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'guest-menu-status-'+venue.installationId);
  await page.goto('about:blank');
  await page.goto(origin+href);
  await page.getByText('The notice facts.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'guest-menu-status-'+venue.installationId);
});

test('leaving removal keeps the server wait without showing a stale refusal',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue]);
  const held=page.waitForRequest('**/api/account/installations/remove');
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  t.after(release);
  await page.route('**/api/account/installations/remove',async route=>{
    await reply;
    await route.fulfill({status:429,headers:{'retry-after':'60'},json:{error:'limited'}});
  });
  await page.goto(origin+'/account/venues/'+venue.venueId);
  await openVenueSection(page,'remove');
  await page.getByRole('button',{name:'Remove Alba',exact:true}).click();
  await page.locator('.action-window').getByRole('button',{name:'Remove',exact:true}).click();
  await held;
  await page.goBack();
  const refresh=page.locator('main wt-button[shape=round]');
  const response=page.waitForResponse('**/api/account/installations/remove');
  release();
  await response;
  await page.waitForFunction(()=>document.querySelector<HTMLElement & {loading:boolean}>('main wt-button[shape=round]')?.loading===false);
  assert.equal(await refresh.getByRole('button').isDisabled(),true);
  assert.equal(await page.getByRole('alert').count(),0);
});

test('after a failed Refresh, Venues stays on the list until a successful read',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue]);
  await page.goto(origin+'/account/venues/'+venue.venueId);
  await page.getByRole('heading',{name:'Alba'}).waitFor();
  await page.route('**/api/account/installations',r=>r.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('link',{name:'Venue',exact:true}).click();
  assert.equal(page.url(),origin+'/account');
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.waitForURL(origin+'/account/venues/'+venue.venueId);
});

test('trading venues show overdue backups without monitoring and hide healthy reports while offline',async t=>{
  const now=new Date().toISOString(),old=new Date(Date.now()-49*3600000).toISOString();
  const base=installation('2','Olive');
  const venue={...base,environment:'production',lastContactAt:'2020-12-21T12:00:00Z',leaseExpiresAt:'2099-01-01T00:00:00Z',
    services:base.services.map(s=>({...s,state:'ready',health:'healthy',observedAt:now})),
    monitoring:{enabled:false,fresh:false,checkedAt:null,incidents:[],remoteChecks:null}};
  const {page}=await account(t,true,false,[{...venue,overview:{...base.overview,latestSnapshotAt:now,verifiedSnapshotAt:old}}]);
  await page.goto(origin+'/account/venues');
  const remote=page.locator('.venue-fact').nth(1);
  await remote.waitFor();
  assert.equal(await page.getByRole('region',{name:'Olive',exact:true}).count(),1);
  assert.match(await page.locator('.venue-fact').first().locator('time').innerText(),/21 Dec/);
  assert.equal(await page.locator('.venue-fact').last().locator('time').getAttribute('datetime'),old);
  assert.match(await remote.innerText(),/Not known/);
  assert.match(await page.locator('.venue-step').innerText(),/Selling doesn’t need Cloud/);
  assert.equal(await page.getByRole('link',{name:/^Backups/}).getAttribute('aria-description'),'Last checked backup too old');
  assert.equal(await page.locator('.venue-fact').last().locator('dashboard-status-dot[tone=warning]').count(),1);
  assert.equal(await page.locator('main wt-banner').count(),0);
});

test('an old unverified first file warns until access stops',async t=>{
  const base=installation('2','Olive'),old=new Date(Date.now()-49*3600000).toISOString();
  const venue={...base,environment:'production',lastContactAt:new Date().toISOString(),leaseExpiresAt:'2099-01-01T00:00:00Z',overview:{...base.overview,latestSnapshotAt:old,verificationOverdue:true},
    services:base.services.map(s=>s.service==='retained_snapshots'?{...s,state:'ready'}:s)};
  const {page}=await account(t,true,false,[venue,{...venue,venueId:first,installationId:first,revokedAt:old}]);
  for(const id of [venue.venueId,first]){
    await page.goto(origin+'/account/venues/'+id);
    await page.locator('.venue-fact').nth(1).waitFor();
    assert.match(await page.locator('.venue-step').innerText(),id===first?/This venue no longer uses Cloud/:/No checked backup/);
  }
});

test('a fresh upload does not clear an open missing verification warning',async t=>{
  const now=new Date().toISOString(),base=installation('2','Olive');
  const venue={...base,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',overview:{...base.overview,latestSnapshotAt:now},
    monitoring:{enabled:true,fresh:true,checkedAt:now,incidents:[{kind:'snapshot_stale',openedAt:now,changedAt:now}],remoteChecks:null}};
  const {page}=await account(t,true,false,[venue]);
  await page.goto(origin+'/account/venues');
  await page.getByRole('heading',{name:'Olive'}).waitFor();
  assert.match(await page.locator('.venue-step').innerText(),/No checked backup/);
});

test('only the worst problem gives advice, with Contact when served and dots for other faults',async t=>{
  const now=new Date().toISOString(),base=installation('2','Olive');
  const venue={...base,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',
    services:base.services.map(s=>({...s,state:'ready',health:'degraded',observedAt:now}))};
  const {page}=await account(t,true,false,[venue]);
  await page.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
    const meta=document.createElement('meta');meta.name='contact-page';document.head.append(meta);
  }));
  await page.goto(origin+'/account/venues');
  await page.locator('.venue-fact').last().waitFor();
  const step=page.locator('.venue-step');
  assert.equal(await step.count(),1);
  assert.equal(await step.getByRole('link',{name:'Remote access not working'}).getAttribute('href'),'/account/venues/'+venue.venueId+'/remote-access');
  assert.equal(await step.getByRole('link',{name:'Contact Waitron'}).getAttribute('href'),'/contact#lang=en');
  assert.equal(await page.locator('.venue-fact:nth-child(n+3) dashboard-status-dot').count(),2);
  assert.doesNotMatch(await page.locator('main').innerText(),/Check Backups|Set up backups/);
  assert.match(await page.locator('.venue-fact').nth(1).innerText(),/Not working/);
  assert.match(await page.locator('.venue-fact').nth(2).innerText(),/Not working/);
});

test('a venue without backups offers a trial only when Billing confirms that venue',async t=>{
  const base=installation('2','Olive');
  const venue={...base,lastContactAt:new Date().toISOString(),leaseExpiresAt:'2099-01-01T00:00:00Z'};
  const {page,calls}=await account(t,true,false,[venue]);
  await page.goto(origin+'/account/venues');
  await page.locator('.venue-fact').last().waitFor();
  const step=page.locator('.venue-step');
  assert.match(await step.innerText(),/Set up backups in the Dashboard/);
  assert.equal(await step.getByRole('link').count(),0);
  assert.ok(!calls.includes('/billing/read'));
  Object.assign(venue.overview,{needsPlan:true});
  for(const canStartTrial of [false,true]){
    const offer={level:'registered',trial:null,connectedPrice:{currency:'EUR',netCents:1000,grossCents:1210}};
    await page.route('**/api/account/billing/read',route=>route.fulfill({json:{venues:[
      {...offer,venueId:first,canStartTrial:true},{...offer,venueId:venue.venueId,canStartTrial}
    ]}}));
    await Promise.all([page.waitForResponse('**/api/account/billing/read'),page.reload()]);
    await page.locator('.venue-fact').last().waitFor();
    assert.match(await step.innerText(),/Remote access and backups come with the Connected plan/);
    const trial=step.getByRole('button',{name:'Start free trial'});
    assert.equal(await trial.count(),Number(canStartTrial));
    if(canStartTrial){
      await step.getByText('€10 a month + VAT, free for 30 days.',{exact:true}).waitFor();
      assert.equal(await step.locator('wt-button').getAttribute('variant'),'primary');
      await trial.click();
      await page.locator('#connected-trial-start').waitFor();
      assert.equal(await page.locator('#billing-venue').inputValue(),venue.venueId);
      await page.route('**/api/account/billing/start-trial',route=>{
        Reflect.deleteProperty(venue.overview,'needsPlan');
        return route.fulfill({json:{venues:[{venueId:venue.venueId,level:'connected',canStartTrial:false,
          trial:{level:'connected',state:'active',extended:false,startedOn:'2026-12-29',endsOn:'2027-01-28'}}]}});
      });
      await page.getByRole('button',{name:'Start free trial'}).click();
      await page.getByText('Trial ends',{exact:true}).waitFor();
      await page.goBack();
      await step.getByText('Set up backups in the Dashboard.',{exact:true}).waitFor();
    }else assert.doesNotMatch(await step.innerText(),/Start free trial|€|30 days/);
  }
});

test('businesses with the same legal name keep their number through transfer confirmation', async t => {
  const {page} = await account(t);
  const organisations = [first, first.slice(0,-1)+'7'].map(id => ({id, name:'Private', canRegister:true}));
  const businesses = organisations.map(({id}) => ({id, organisationId:id, legalName:'Sol SL', countryCode:'ES', taxNumber:null}));
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', r => r.fulfill({json:{organisations:[...organisations].reverse(), offers:[]}}));
  await page.route('**/api/account/businesses', r => r.fulfill({json:{organisations, businesses, countryCode:'ES', canStartOrganisation:false}}));
  await page.goto(origin+'/account/business');
  const links = page.locator('#account-businesses a');
  await links.first().waitFor();
  assert.deepEqual(await links.locator('.fact-label').allTextContents(), ['Sol SL · 1','Sol SL · 2']);
  await links.last().click();
  await page.waitForURL(origin+'/account/business/'+businesses[1]!.id);
  await page.locator('#transfer-business').waitFor();
  assert.equal(await page.locator('main h1').innerText(), 'Sol SL · 2');
  await page.getByRole('button',{name:'Transfer business',exact:true}).click();
  await page.getByLabel('Recipient email*',{exact:true}).fill('recipient@example.test');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  const question = page.locator('.action-window');
  await question.locator('strong').filter({hasText:/^Sol SL · 2$/}).waitFor();
  assert.match(await question.innerText(),/Sol SL · 2/);
});

const pastTransfer = {id:first, organisationId:first, organisationName:'Hidden', businessNames:['Past SL'],
  senderEmail:'owner@example.test',recipientEmail:'other@example.test',incoming:false,state:'cancelled',expiresAt:'2026-12-01T00:00:00Z'};

test('Business distinguishes pending businesses for the same recipient and shortens deadlines within this year', async t => {
  const {page} = await account(t);
  await page.clock.setFixedTime(new Date('2027-03-10T10:00:00Z'));
  const offers = ['Sol SL', 'Mar SL'].map((name, index) => {
    const id = first.slice(0,-1) + (index + 1);
    return {...pastTransfer, id, organisationId: id, businessNames: [name], recipientEmail:'two@example.test', state: 'pending', expiresAt: '2027-03-11T09:00:00Z'};
  });
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {organisations: [], offers}}));
  await page.goto(origin + '/account/business');
  const sent = page.locator('#owner-transfer-section');
  await sent.locator('wt-card').getByText('two@example.test', {exact: true}).first().waitFor();
  for (const {businessNames} of offers)
    assert.equal(await sent.getByRole('button', {name: 'Cancel transfer · ' + businessNames[0], exact: true}).count(), 1);
  assert.doesNotMatch(await sent.innerText(), /2027/);
});

test('Business refresh retries all three reads even without any transfers', async t => {
  const {page}=await account(t);
  const business={id:first,organisationId:first,legalName:'Luna SL',countryCode:'ES',taxNumber:null};
  await page.route('**/api/account/businesses',r=>r.fulfill({json:{businesses:[business],organisations:[{id:first,name:null,canRegister:true}],countryCode:'ES',canStartOrganisation:false}}));
  await page.route('**/api/account/installations',r=>r.abort(),{times:1});
  await page.goto(origin+'/account/business/'+first);
  await page.locator('h1').filter({hasText:'Luna SL'}).waitFor();
  await page.locator('main [data-first-read-failed]').waitFor();
  const notice=page.locator('main [data-first-read-failed]');
  assert.match(await notice.innerText(),/Can’t reach Waitron Cloud/);
  const venues=page.locator('#account-businesses wt-card').last();
  assert.equal(await page.locator('#account-businesses wt-card').count(),1);
  assert.doesNotMatch(await venues.innerText(),/No venues/);
  let release!: () => void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/account/installations',async r=>{await pending;await r.fallback();});
  const refresh=page.locator('h1 + wt-button[aria-label="Refresh"]');
  const reads=['businesses','installations','owner-transfers'].map(name=>page.waitForRequest('**/api/account/'+name));
  await Promise.all([...reads,refresh.click()]);
  try { assert.doesNotMatch(await venues.innerText(),/No venues/); }
  finally { release(); }
  await venues.filter({hasText:'No venues'}).waitFor();
  assert.equal(await page.locator('main [data-first-read-failed]').count(),0);
  await page.route('**/api/account/installations',async r=>{
    await page.locator('main h1').focus();
    await r.fulfill({status:503,json:{error:'temporarily_unavailable'}});
  },{times:1});
  await refresh.click();
  await notice.getByText('Venues could not be loaded.',{exact:true}).waitFor();
  await refresh.filter({visible:true}).waitFor();
  assert.equal(await page.locator('main h1:focus').count(),1);
  await notice.getByRole('button',{name:'Try again'}).click();
  await notice.waitFor({state:'detached'});
});

test('Refresh transfers reads names again and offers only the sets with businesses', async t => {
  const {page} = await account(t);
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  const organisations = ['Demo','West','East'].map((name,i)=>({id:first.slice(0,-1)+i,name,canRegister:true}));
  const businesses = organisations.slice(1).map(({id})=>({id,organisationId:id,legalName:'Sol SL',countryCode:'ES',taxNumber:null}));
  await page.route('**/api/account/owner-transfers',r=>r.fulfill({json:{organisations,offers:[pastTransfer]}}));
  await page.route('**/api/account/businesses',r=>r.fulfill({json:{organisations:organisations.slice(1),businesses,countryCode:'ES',canStartOrganisation:false}}));
  await page.goto(origin+'/account/settings/alerts');
  await page.locator('#service-alerts-enabled').waitFor();
  await page.getByRole('link',{name:'Businesses',exact:true}).first().waitFor({state:'attached'});
  assert.equal(await page.locator('#account-businesses, #owner-transfer-section').count(),0);
  await page.goto(origin+'/account/business');
  const section=page.locator('#owner-transfer-section');
  const add=page.locator('#account-businesses');
  const links=add.getByRole('link');
  await links.last().waitFor();
  assert.deepEqual(await links.locator('.fact-label').allTextContents(),['Sol SL · 1','Sol SL · 2']);
  assert.equal(await page.locator('wt-input[name=ownerTransferEmail]').count(),0);
  const refresh=page.getByRole('button',{name:'Refresh',exact:true});
  const refusal=add.locator('[role=alert]');
  const right = (e: Element) => Math.round(e.getBoundingClientRect().right);
  assert.equal(await refresh.evaluate(right),await section.evaluate(right));
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/account/businesses',r=>r.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
  await refresh.click();
  await add.locator('[role=alert]:focus').waitFor();
  const title=await page.locator('h1').boundingBox();
  const message=await refusal.boundingBox();
  assert.ok(title && message && message.y >= title.y + title.height, 'the refusal has room below the phone heading');
  businesses[1]!.legalName='Olive SL';
  await refresh.click();
  await links.last().filter({hasText:'Olive SL'}).waitFor();
  assert.deepEqual(await links.locator('.fact-label').allTextContents(),['Sol SL','Olive SL']);
  assert.equal(await refusal.count(),0);
  await page.route('**/api/account/businesses',r=>r.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
  await refresh.click();
  await add.locator('[role=alert]:focus').waitFor();
  await add.locator('#add-business').click();
  assert.equal(await add.locator('form [role=alert]').count(),0);
  assert.equal(await add.locator('[name=organisationId]').count(),0);
  await add.locator('#business-name input').fill('Rose SL');
  await add.locator('#business-name input').blur();
  assert.equal(await add.locator('wt-input .field').last().evaluate(el=>getComputedStyle(el).boxShadow),await add.locator('wt-input .field').first().evaluate(el=>getComputedStyle(el).boxShadow));
  assert.equal(await refusal.count(),1);
  await page.route('**/api/account/businesses',r=>r.fulfill({status:429,headers:{'retry-after':'30'},json:{error:'limited'}}));
  await add.locator('#business-tax-number input').fill('B12345678');
  await add.getByRole('form').getByRole('button',{name:'Add business'}).click();
  await add.locator('form [role=alert]').waitFor();
  assert.equal(await add.locator('#business-name input').inputValue(),'Rose SL');
  assert.equal(await add.locator('#business-tax-number input').inputValue(),'B12345678');
  assert.ok(await refresh.isDisabled());
});

test('a transfer names the venue and requires a valid recipient before asking', async t => {
  const stamp = '2026-12-01T10:00:00Z';
  const removed = {...installation('3', 'Old Market'), revokedAt:stamp, portalRemovedAt:stamp};
  const {page, calls} = await account(t, true, false, [installation('2', 'Market Square'), removed]);
  const business = {id:first, organisationId:first, legalName:'Cloud Company SL', countryCode:'ES', taxNumber:null};
  const businesses = [business];
  const organisations = [{id:first, name:'Cloud Company', canRegister:true}];
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json:{organisations, offers:[pastTransfer]}}));
  await page.route('**/api/account/businesses', route => route.fulfill({json:{
    organisations, canStartOrganisation:false, countryCode:'ES',
    businesses,
  }}));
  await page.goto(origin + '/account/business');
  const open = page.locator('#transfer-business');
  await open.click();
  const address = page.getByLabel('Recipient email*', {exact:true});
  await address.fill('invalid');
  await page.locator('#owner-transfer-create').click();
  await page.locator('wt-input[name=ownerTransferEmail] input:focus').waitFor();
  assert.equal(await page.getByRole('button',{name:'Send transfer'}).count(), 0);
  await page.route('**/api/account/installations',r=>r.fulfill({status:503,json:{error:'temporarily_unavailable'}}),{times:1});
  await address.fill('new@example.test');
  await address.press('Enter');
  const dialog = page.locator('.action-window');
  await dialog.getByRole('alert').waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Send transfer',exact:true}).isDisabled());
  assert.ok(await dialog.getByRole('button',{name:'Try again'}).isVisible());
  await page.keyboard.press('Escape');
  await page.getByRole('link',{name:'Venue',exact:true}).click();
  await page.getByRole('heading',{name:'Market Square',exact:true}).waitFor();
  await page.goBack();
  await page.locator('main h1').filter({hasText:'Cloud Company SL'}).waitFor();
  await open.click();
  businesses.push({...business,id:first.slice(0,-1)+'4',legalName:'Added Later SL'});
  await address.fill('new@example.test');
  await address.press('Enter');
  await dialog.getByText('Market Square', {exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Back',exact:true}).click();
  await page.locator('wt-input[name=ownerTransferEmail] input:focus').waitFor();
  assert.equal(await address.inputValue(),'new@example.test');
  await address.fill('corrected@example.test');
  await address.press('Enter');
  await page.getByRole('dialog',{name:/corrected@example.test/}).waitFor();
  await dialog.getByText('Added Later SL',{exact:true}).waitFor();
  await dialog.getByText('Old Market (removed)',{exact:true}).waitFor();
  await dialog.getByText('They have 24 hours to accept. When they accept, you will lose access and each venue’s email address and email domain will be cleared. The payment method and the choice of paid plan will also be removed.', {exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.ok(!calls.includes('/owner-transfers/create'));

  const refresh=page.locator('h1 + wt-button[aria-label="Refresh"]');
  const askAgain=async()=>{
    businesses.splice(1);
    await refresh.click();
    await open.click();
    await address.fill('new@example.test');
    await address.press('Enter');
    await dialog.getByText('Market Square',{exact:true}).waitFor();
  };
  await askAgain();
  businesses.push({...business,id:first.slice(0,-1)+'5',legalName:'Another SL'});
  await refresh.dispatchEvent('click');
  await page.locator('#account-businesses').getByText('Another SL',{exact:true}).waitFor();
  assert.equal(await dialog.count(),0,'a changed business list must dismiss the original question');
  await page.getByRole('link',{name:'Another SL'}).click({trial:true});
  assert.ok(!calls.includes('/owner-transfers/create'));

  await askAgain();
  organisations[0] = {id:first.slice(0,-1)+'2', name:'Second Company', canRegister:true};
  businesses.splice(0,businesses.length,{...business,organisationId:organisations[0]!.id,legalName:'Second SL'});
  await refresh.dispatchEvent('click');
  await page.locator('main h1').filter({hasText:'Second SL'}).waitFor();
  assert.equal(await dialog.count(), 0, 'a changed organisation must dismiss the original question');
  assert.ok(!calls.includes('/owner-transfers/create'));
});

test('Home shows only live invitations and Business history names the other party and invitation date', async t => {
  const {page} = await account(t);
  await page.route('**/api/account/businesses', route => route.fulfill({json:{
    organisations:[{id:first,name:'Shared',canRegister:true}], businesses:[{id:first,organisationId:first,legalName:'Own Co',taxNumber:null,countryCode:'ES'}],
    countryCode:'ES',canStartOrganisation:false,
  }}));
  await page.setViewportSize({width:390,height:844});
  const offers = ['accepted','cancelled','pending','pending'].map((state,index) => ({
    id:first.slice(0,-1)+index, organisationId:first, organisationName:'Hidden', businessNames:index>1?[index===2?'Old Co':'New Co']:[],
    senderEmail:'sender@example.test', recipientEmail:'administracion.contabilidad@restaurantesolhosteleria.example', incoming:index!==1, state, createdAt:'2026-12-30T12:00:00Z',
    expiresAt:index===2?'2020-01-01T00:00:00Z':'2099-01-01T00:00:00Z',
  }));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json:{
    organisations:[{id:first,name:'Own Co'}], offers,
  }}));
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.goto(origin+'/account');
  const incoming=page.getByRole('region',{name:'Receive a business'});
  await incoming.getByText('sender@example.test wants to transfer New Co to you.',{exact:true}).waitFor();
  assert.match(await incoming.innerText(),/Accept by .*2099/);
  assert.doesNotMatch(await incoming.innerText(),/Old Co|Hidden/);
  assert.ok(await incoming.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await incoming.getByRole('button',{name:'Refuse'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.waitFor();
  offers.pop();
  await page.route('**/api/account/owner-transfers/cancel',route=>route.fulfill({status:404,json:{error:'not_found'}}));
  await page.locator('.action-window').getByRole('button',{name:'Refuse'}).click();
  await dialog.waitFor({state:'detached'});
  assert.equal(await incoming.count(),0);
  await page.goto(origin+'/account/business');
  const section=page.locator('#owner-transfer-section');
  await section.getByText('Past transfers',{exact:true}).click();
  assert.equal(await section.locator('li.installation').first().evaluate(row=>getComputedStyle(row).listStyleType),'none');
  assert.deepEqual(await section.locator('li.installation time').evaluateAll(times=>times.map(t=>t.parentElement!.textContent?.trim())),
    ['From sender@example.test · 30 Dec 2026','To administracion.contabilidad@restaurantesolhosteleria.example · 30 Dec 2026','From sender@example.test · 30 Dec 2026']);
  assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.doesNotMatch(await section.innerText(), /Hidden|Old Co/);
  assert.deepEqual(await section.locator('li.installation span').allTextContents(),['Accepted','Cancelled','Expired']);
  assert.equal(await page.locator('h1 + wt-button[aria-label="Refresh"]').getAttribute('shape'),'round');
  assert.ok(await page.locator('.restaurant-title').evaluate(el=>el.querySelector('h1')!.getBoundingClientRect().bottom>=el.querySelector('wt-button')!.getBoundingClientRect().top));
});

test('a recipient without a business sees no warning about losing access', async t => {
  const {page,calls} = await account(t);
  await page.route('**/api/account/action-proof', route => mockActionProof(route));
  await page.route('**/api/account/owner-transfers', route => route.fulfill({json:{organisations:[],offers:[{
    id:first, organisationId:first, organisationName:'Group', businessNames:['Gift Co',''], incoming:true, state:'pending',
    senderEmail:'sender@example.test', recipientEmail:'recipient@example.test', expiresAt:'2099-01-01T00:00:00Z',
  }]}}));
  await page.goto(origin+'/account');
  const section=page.getByRole('region',{name:'Receive a business'});
  await section.getByText('sender@example.test wants to transfer Gift Co and Unnamed business to you.',{exact:true}).waitFor();
  assert.doesNotMatch(await section.innerText(),/lose access/);
  const buttons=section.locator('.snapshot-actions wt-button');
  await buttons.first().click();
  const accept=page.locator('.action-window');
  await page.getByRole('dialog',{name:'Accept Gift Co and Unnamed business from sender@example.test?',exact:true}).waitFor();
  const consequences=await accept.innerText();
  assert.match(consequences,/own this business and its venues/);
  assert.match(consequences,/sender will lose access/);
  assert.match(consequences,/email address and email domain will be cleared/);
  assert.match(consequences,/The payment method and the choice of paid plan will also be removed/);
  await accept.getByText('Your account has no passkey or authenticator app.',{exact:false}).waitFor();
  assert.equal(await accept.getByRole('button',{name:'Accept',exact:true}).isDisabled(),true);
  await accept.getByRole('button',{name:'Cancel'}).click();
  assert.ok(!calls.includes('/owner-transfers/accept'));
  assert.deepEqual(await buttons.allTextContents(),['Accept','Refuse']);
  await buttons.last().click();
  const refuse=page.locator('.action-window');
  await page.getByRole('dialog',{name:'Refuse Gift Co and Unnamed business from sender@example.test?',exact:true}).waitFor();
  assert.ok(!calls.includes('/owner-transfers/cancel'));
  const sent=page.waitForRequest('**/api/account/owner-transfers/cancel');
  await refuse.getByRole('button',{name:'Refuse',exact:true}).click();
  assert.deepEqual((await sent).postDataJSON(),{id:first});
});

async function enterRecipient(page:Page){
  await page.getByRole('button',{name:'Transfer business',exact:true}).click();
  await page.getByLabel('Recipient email*',{exact:true}).fill('new@example.test');
  await page.locator('#owner-transfer-create').click();
}

async function transferQuestion(t:TestContext,venues:unknown[]=[]){
  const {page}=await account(t,true,false,venues);
  const organisations=[{id:first,name:'Market',canRegister:true}];
  await page.route('**/api/account/action-proof',route=>mockActionProof(route));
  await page.route('**/api/account/owner-transfers',route=>route.fulfill({json:{organisations,offers:[]}}));
  await page.route('**/api/account/businesses',route=>route.fulfill({json:{organisations,canStartOrganisation:false, countryCode:'ES',
    businesses:[{id:first,organisationId:first,legalName:'Market SL',countryCode:'ES',taxNumber:null}]}}));
  await page.goto(origin+'/account/business');
  await enterRecipient(page);
  const dialog=page.locator('.action-window');
  return {page,dialog};
}

test('a venue without a matching business blocks the transfer',async t=>{
  const venue={...installation('2','Market Square'),legalBusinessId:first.slice(0,-1)+'4'};
  const {page,dialog}=await transferQuestion(t,[venue]);
  await dialog.getByRole('alert').filter({hasText:'This transfer is unavailable.'}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Send transfer',exact:true}).isDisabled());
  await page.route('**/api/account/installations',r=>r.fulfill({json:{installations:[installation('2','Market Square')]}}));
  const reread=page.waitForRequest('**/api/account/businesses');
  await dialog.getByRole('button',{name:'Try again'}).click();
  await reread;
  await dialog.getByText('Market Square',{exact:true}).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'Send transfer',exact:true}).isEnabled());
});

test('a refused transfer shows its error only in the open window',async t=>{
  const {page,dialog}=await transferQuestion(t);
  let release!: () => void;
  const reply=new Promise<void>(resolve=>{release=resolve;});
  t.after(release);
  await page.route('**/api/account/owner-transfers/create',async route=>{
    await reply;
    await route.fulfill({status:409,json:{error:'recovery_in_progress'}});
  });
  await dialog.getByRole('button',{name:'Send transfer',exact:true}).click();
  assert.ok(await dialog.getByText('Market SL',{exact:true}).isVisible());
  release();
  const message='Backup recovery is in progress.';
  await dialog.getByText(message,{exact:true}).waitFor();
  assert.equal(await page.getByText(message,{exact:true}).count(),1);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.getByText(message,{exact:true}).count(),0);
});

test('a removal permission refusal keeps Account and Sign out inside the question',async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue]);
  await page.route('**/api/account/installations/remove',r=>r.fulfill({status:403,json:{error:'permission_denied'}}));
  await page.goto(origin+'/account/venues/'+venue.venueId+'/remove');
  await page.getByRole('button',{name:'Remove Alba',exact:true}).click();
  const dialog=page.locator('.action-window');
  await dialog.getByRole('button',{name:'Remove',exact:true}).click();
  await dialog.getByText('This account cannot remove this venue.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Sign out'}).click({trial:true});
  await dialog.getByRole('link',{name:'Account'}).click();
  await page.waitForURL(origin+'/account/settings');
});

test('a venue list retry delay leaves Refresh visible on the first page',async t=>{
  const {page,dialog}=await transferQuestion(t);
  await dialog.getByText('Market SL',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await page.route('**/api/account/installations',route=>route.fulfill({
    status:429,headers:{'retry-after':'60'},json:{error:'limited'},
  }));
  await enterRecipient(page);
  await dialog.getByRole('alert').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('link',{name:'Venue',exact:true}).click();
  assert.ok(await page.getByRole('button',{name:'Refresh',exact:true}).isDisabled());
});

for(const lostRead of [true,false])test(`lost removal reply with ${lostRead?'no list':'the venue still listed'} reports the read result before retrying`,async t=>{
  const venue=installation('2','Alba');
  const {page}=await account(t,true,false,[venue,installation('3','Zest')]);
  await page.goto(origin+'/account/venues/'+venue.venueId+'/remove');
  await page.getByRole('button',{name:'Remove Alba',exact:true}).click();
  let writes=0;
  const stamp='2026-12-01T10:00:00Z';
  await page.route('**/api/account/installations/remove',async route=>{
    if(++writes>1)return route.fulfill({json:{...venue,revokedAt:stamp,portalRemovedAt:stamp}});
    // Only the read after the lost reply fails.
    if(lostRead)await page.route('**/api/account/installations',read=>read.abort(),{times:1});
    return route.abort();
  });
  const dialog=page.locator('.action-window');
  const confirm=dialog.getByRole('button',{name:'Remove',exact:true});
  await confirm.click();
  await dialog.getByText(lostRead?'We could not confirm removal.':'Request unsuccessful, please try again.',{exact:true}).waitFor({timeout:3000});
  assert.equal(writes,1);
  await confirm.click();
  await dialog.waitFor({state:'detached'});
  assert.equal(writes,2);
});

test('accepting a transfer with a duplicate tax ID explains why the offer remains pending', async t => {
  const {page}=await account(t);
  const offer={id:first,organisationId:first,organisationName:'Sol',businessNames:['Sol SL'],
    senderEmail:'owner@example.test',recipientEmail:'new@example.test',incoming:true,
    state:'pending',expiresAt:'2099-01-01T00:00:00Z'};
  await page.route('**/api/account/action-proof',r=>mockActionProof(r,true));
  await page.route('**/api/account/owner-transfers',r=>r.fulfill({json:{organisations:[],offers:[offer]}}));
  await page.route('**/api/account/owner-transfers/accept',r=>r.fulfill({status:409,json:{error:'duplicate_tax_number'}}));
  await page.goto(origin+'/account');
  await page.getByRole('region',{name:'Receive a business'}).getByRole('button',{name:'Accept',exact:true}).click();
  const dialog=page.locator('.action-window');
  await dialog.getByRole('button',{name:'Accept',exact:true}).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal((await dialog.getByRole('alert').innerText()).trim(),'You already have a business with the same tax ID as the one in this transfer.');
});

test('cancelling an already accepted transfer tells the sender what happened', async t => {
  const {page}=await account(t);
  const offer={id:first,organisationId:first,organisationName:'Sol',businessNames:['Sol SL'],
    senderEmail:'owner@example.test',recipientEmail:'new@example.test',incoming:false,
    state:'pending',expiresAt:'2099-01-01T00:00:00Z'};
  await page.route('**/api/account/action-proof',route=>mockActionProof(route));
  await page.route('**/api/account/owner-transfers',route=>route.fulfill({json:{organisations:[],offers:[offer]}}));
  await page.route('**/api/account/owner-transfers/cancel',route=>{
    offer.state='accepted';
    return route.fulfill({json:offer});
  });
  await page.goto(origin+'/account/business');
  const section=page.locator('#owner-transfer-section');
  await section.getByRole('button',{name:'Cancel transfer'}).click();
  await page.locator('.action-window').getByRole('button',{name:'Cancel transfer'}).click();
  await page.locator('#owner-transfer-heading:focus').waitFor();
  assert.deepEqual(await section.getByRole('alert').allTextContents(), ['This transfer was already accepted.']);
});

test('sending again during the server wait keeps the refusal without sending twice',async t=>{
  const {page,dialog}=await transferQuestion(t);
  let writes=0;
  await page.route('**/api/account/owner-transfers/create',route=>{
    writes++;
    return route.fulfill({status:429,headers:{'retry-after':'60'},body:''});
  });
  const send=dialog.getByRole('button',{name:'Send transfer',exact:true});
  await send.click();
  const message=dialog.getByText('Too many requests.',{exact:true});
  await message.waitFor();
  await send.click();
  await message.waitFor();
  assert.equal(writes,1);
});

test('the business with a blocked menu comes before a business with backups off and files kept',async t=>{
  const now=new Date().toISOString(),base=installation('2','Alba'),blocked=installation('3','Zest');
  blocked.legalBusinessId=blocked.venueId;
  blocked.overview.businessName='Zest SL';
  const {page}=await account(t,true,false,[{...base,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',
    overview:{...base.overview,latestSnapshotAt:now,verifiedSnapshotAt:now}},{...blocked,menuBlockedByWaitron:true}]);
  await page.goto(origin+'/account/venues');
  await page.locator('.venue-link').first().waitFor();
  assert.deepEqual((await page.locator('main h2,main .venue-link').allTextContents()).map(text=>text.trim()),
    ['Zest SL','Zest Guest menu blocked by Waitron','Cloud Company SL','Alba Backups off']);
});

test('without files an old alert gives setup advice and an ineligible account never reads Billing',async t=>{
  const now=new Date().toISOString(),base=installation('2','Olive');
  const venue={...base,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',
    monitoring:{enabled:true,fresh:true,checkedAt:now,incidents:[{kind:'snapshot_stale',openedAt:now,changedAt:now}],remoteChecks:null}};
  const {page,calls}=await account(t,false,false,[venue]);
  await page.goto(origin+'/account/venues');
  await page.locator('.venue-fact').last().waitFor();
  assert.match(await page.locator('.venue-step').innerText(),/Set up backups/);
  Object.assign(venue.overview,{needsPlan:true});
  await page.reload();
  await page.locator('.venue-fact').last().waitFor();
  assert.match(await page.locator('.venue-step').innerText(),/Connected plan/);
  assert.ok(!calls.includes('/billing/read'));
});

test('an ended plan with failed files still explains how to restore service',async t=>{
  const now=new Date().toISOString(),base=installation('2','Olive');
  const {page}=await account(t,false,false,[{...base,lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z',
    overview:{...base.overview,latestSnapshotAt:now,latestSnapshotVerification:'failed',needsPlan:true}}]);
  await page.goto(origin+'/account/venues');
  await page.locator('.venue-fact').last().waitFor();
  assert.match(await page.locator('.venue-step').innerText(),/Connected plan/);
});

test('service setup ends with the first backup and distinguishes a switched-off guest menu',async t=>{
  const now=new Date().toISOString(),base=installation('2','Harbour');
  const venue={...base,environment:'production',lastContactAt:now,leaseExpiresAt:'2099-01-01T00:00:00Z'};
  const {page}=await account(t,true,false,[venue]);
  const url=origin+'/account/venues/'+venue.venueId;
  const details=async()=>{
    await page.goto(url+'/details');
    const value=(label:string)=>page.locator('.venue-details dt:text-is("'+label+'") + dd').innerText();
    return [await value('Scheduled backups'),await value('Remote access')];
  };
  venue.services[1]!.state=venue.services[2]!.state='provisioning';
  assert.deepEqual(await details(),['Setting up','Setting up']);
  Object.assign(venue.overview,{latestSnapshotAt:now,guestMenuOff:true});
  assert.deepEqual(await details(),['Configured','Guest menu off']);
  await page.goto(url);
  const remote=page.locator('.venue-fact').nth(1);
  assert.match(await remote.innerText(),/Guest menu off/);
  assert.equal(await remote.locator('dashboard-status-dot[tone=warning]').count(),0);
  venue.services[2]!.state='unconfigured';
  Object.assign(venue,{menuBlockedByWaitron:true});
  assert.deepEqual(await details(),['Off','Blocked by Waitron']);
});

test('settings tabs keep edits and replace the address so reload opens Email alerts', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/settings');
  await page.locator('#edit-password').click();
  const password = page.getByLabel('New password', {exact: true});
  await password.fill('unfinished');
  await page.keyboard.press('Escape');
  const signIn = page.getByRole('tab', {name: 'Sign-in'});
  const alerts = page.getByRole('tab', {name: 'Email alerts'});
  const length = await page.evaluate(() => history.length);
  assert.deepEqual(await page.getByRole('tab', {selected: true}).allTextContents(), ['Sign-in']);
  await signIn.press('ArrowRight');
  assert.ok(await alerts.evaluate(el => el.matches(':focus')));
  assert.equal(page.url(), origin + '/account/settings/alerts');
  assert.equal(await password.isVisible(), false);
  const panel = page.getByRole('tabpanel', {name: 'Email alerts'});
  const toggle = panel.getByRole('switch', {name: 'When a venue has a problem'});
  await page.emulateMedia({forcedColors: 'active'});
  for (const checked of [false, true]) {
    const colours = await toggle.evaluate(el => [getComputedStyle(el).backgroundColor, getComputedStyle(el, '::before').backgroundColor]);
    assert.notEqual(colours[0], colours[1], 'the switch thumb contrasts with its track in forced colours');
    assert.equal(await toggle.isChecked(), checked);
    await toggle.click();
  }
  await page.emulateMedia({forcedColors: 'none'});
  await toggle.click();
  assert.ok(await toggle.isChecked());
  assert.equal(await page.locator('#alert-language').inputValue(), 'en');
  await toggle.click();
  assert.equal(await toggle.isChecked(), false);
  assert.ok(await page.locator('#alert-language').isVisible());
  await page.locator('#alert-language').selectOption('es');
  await alerts.press('ArrowLeft');
  assert.equal(page.url(), origin + '/account/settings');
  assert.ok(await page.getByText('Unsaved changes', {exact:true}).isVisible());
  await page.locator('#edit-password').click();
  assert.equal(await password.inputValue(), '', 'Escape forgets the password');
  await page.keyboard.press('Escape');
  await alerts.click();
  assert.equal(await page.locator('#alert-language').inputValue(), 'es');
  assert.equal(await panel.locator('option:checked').textContent(), 'Español');
  assert.equal(await page.evaluate(() => history.length), length);
  await page.reload();
  await page.getByRole('tabpanel', {name: 'Email alerts'}).waitFor();
  assert.equal(await page.getByRole('tabpanel', {name: 'Sign-in'}).count(), 0);
});

test('Sign-in offers Add a passkey beside the Passkeys heading', async t => {
  const {page} = await account(t);
  await page.addInitScript(() => Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {value: async () => ({passkeyPlatformAuthenticator: true})}));
  await page.goto(origin + '/account/settings');
  const heading = await page.getByRole('heading', {name: 'Passkeys', exact: true}).boundingBox();
  const add = await page.getByRole('button', {name: 'Add a passkey', exact: true}).boundingBox();
  assert.ok(heading && add);
  assert.ok(add.y <= heading.y + heading.height && add.y + add.height >= heading.y);
  assert.ok(add.x >= heading.x + heading.width);
  await page.getByText('None', {exact: true}).waitFor();
  assert.ok((await page.getByText('None', {exact: true}).boundingBox())!.y < add.y + add.height);
});

for (const exit of ['Close', 'Escape']) for (const tab of ['Sign-in', 'Email alerts']) test(exit + ' from ' + tab + ' returns focus to the person menu', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/business');
  await openAccountMenu(page);
  await page.getByRole('link', {name: 'Account settings', exact: true}).click();
  await page.getByRole('tab', {name: tab}).click();
  assert.equal(await page.getByRole('dialog', {name: 'Account settings', exact: true}).count(), 1);
  if (exit === 'Escape') await page.keyboard.press('Escape');
  else await page.getByRole('button', {name: 'Close', exact: true}).click();
  await page.waitForURL(origin + '/account');
  await page.getByRole('heading', {name: 'Connect your venue'}).waitFor();
  assert.ok(await page.getByRole('button', {name: 'Account menu'}).evaluate(el => el.matches(':focus')));
  await page.goBack();
  assert.equal(page.url(), origin + '/account/business');
});

for (const count of [0, 1, 2]) test('settings opens over the first page with ' + count + ' venues', async t => {
  const {page} = await account(t, true, false, [installation('2', 'Alba'), installation('3', 'Sol')].slice(0, count));
  await page.goto(origin + '/account/settings');
  await page.getByRole('dialog', {name: 'Account settings'}).waitFor();
  await page.locator('main h1').filter({hasText: ['Connect your venue', 'Alba', 'Venues'][count]}).waitFor();
  assert.equal(await page.locator('main .installation').count(), count === 1 ? 1 : 0);
  assert.equal(await page.locator('main .venue-group a').count(), count === 2 ? 2 : 0);
  assert.equal(page.url(), origin + '/account/settings');
});

test('settings fills the phone and returns to a window on a wider screen', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(origin + '/account/settings');
  const dialog = page.getByRole('dialog', {name: 'Account settings'});
  await dialog.waitFor();
  assert.deepEqual(await dialog.boundingBox(), {x: 0, y: 0, width: 390, height: 844});
  await page.locator('.account-settings #sessions-heading').click();
  assert.ok(await page.locator('.account-settings .sessions details').evaluate(el => el.hasAttribute('open')));
  await page.setViewportSize({width: 1280, height: 844});
  await page.waitForFunction(() => document.querySelector('.account-settings')!.shadowRoot!
    .querySelector('dialog')!.getBoundingClientRect().x > 0);
  assert.ok((await dialog.boundingBox())!.width < 1280);
});

test('the settings tab strip stays in place on a wide screen', async t => {
  const {page} = await account(t);
  await page.setViewportSize({width: 1280, height: 900});
  await page.goto(origin + '/account/settings');
  await page.locator('#edit-password').waitFor();
  const tabs = page.getByRole('tablist');
  const top = (await tabs.boundingBox())!.y;
  await tabs.getByRole('tab', {name: 'Email alerts'}).click();
  assert.equal((await tabs.boundingBox())!.y, top);
});

test('settings leaves browser Back shortcuts alone', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account/settings');
  const tab = page.getByRole('tab', {name: 'Sign-in'});
  for (const modifier of ['altKey', 'metaKey']) {
    assert.equal(await tab.evaluate((el, key) => el.dispatchEvent(new KeyboardEvent('keydown',
      {key: 'ArrowLeft', [key]: true, bubbles: true, cancelable: true})), modifier), true);
    assert.equal(page.url(), origin + '/account/settings');
  }
});

test('email confirmation explains sign-out once and Cancel leaves an ordinary email change', async t => {
  const {page} = await account(t);
  await page.goto(origin + '/account#change=' + 'A'.repeat(43));
  const step = page.locator('#email-fields');
  await step.getByRole('button', {name: 'Confirm new email'}).waitFor();
  assert.equal((await step.innerText()).match(/signs you out/g)?.length, 1);
  await step.locator('[slot=cancel]').click();
  await page.locator('#edit-email').click();
  await page.locator('#email-fields').getByLabel('New email', {exact: true}).waitFor();
  assert.equal(await step.getByRole('button', {name: 'Confirm new email'}).count(), 0);
});
