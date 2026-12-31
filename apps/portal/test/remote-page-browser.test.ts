import assert from 'node:assert/strict';
import {after, before, test, type TestContext} from 'node:test';
import {chromium, type Browser, type Page} from 'playwright';
import {loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {translations} from '../src/locale.ts';

const assets = await loadPortalAssets(new URL('../dist', import.meta.url).pathname);
const origin = 'https://portal.test', c = translations.en, lawBlock = {ground: 'law', rule: 'Synthetic law, article 1', facts: 'A synthetic fact.', explanation: 'Article 1 forbids it.',
  reportLed: false, authority: null, orderReference: null, orderDate: null, scope: null, challenge: null, since: '2026-12-22T11:04:00.000Z', ownerBlocked: false, contactEmail: 'contact@example.test'};
const id = (digit: string) => digit.repeat(8) + '-1111-4111-8111-111111111111';
const alba = id('2'), zest = id('3');
const venuePage = (venue: string) => '/account/venues/' + venue, remote = (venue: string) => venuePage(venue) + '/remote-access';
const staff = (venue: string) => 'staff-' + venue[0] + '.example.test';
let browser: Browser;
before(async () => { browser = await chromium.launch({headless: true}); });
after(async () => { await browser?.close(); });

function hold() {
  let release!: () => void;
  return {held: new Promise<void>(resolve => { release = resolve; }), release};
}

async function portal(t: TestContext, {stopped = false, ownerStopped = false, blocked = false, email = false, freshProof = true} = {}) {
  const page = await browser.newPage({locale: 'en'});
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  const state = {stopped, blocked, revoked: undefined as boolean | undefined, refusal: 0, status: undefined as Promise<void> | undefined, change: undefined as Promise<void> | undefined};
  const calls: string[] = [], reads: string[] = [];
  const venue = (venueId: string, venueName: string) => {
    const off = state.stopped && venueId === alba;
    return {installationId: venueId, venueId, organisationId: id('1'), legalBusinessId: id('1'), environment: 'test', revision: 1, canRevoke: true,
      revokedAt: off ? '2026-12-01T10:00:00Z' : null, lastContactAt: null, leaseExpiresAt: null, ...(state.blocked && venueId === alba && {menuBlockedByWaitron: true}),
      overview: {venueName, organisationName: 'Company', businessName: 'Company SL', countryCode: 'ES', latestSnapshotAt: null, verifiedSnapshotAt: null},
      services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null}))};
  };
  const menu = (venueId: string, off: boolean) => ({version: 1, venueId, live: true, revision: 1, state: off || state.blocked ? 'blocked' : 'off', ...(state.blocked && {waitronBlock: lawBlock})});
  await page.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const endpoint = path.slice('/api/account'.length), body = request.method() === 'POST' ? request.postDataJSON() ?? {} : {};
    calls.push(endpoint);
    if (endpoint === '/remote-access/status') {
      reads.push(body.installationId);
      const {status, refusal} = state, off = state.revoked ?? (state.stopped && body.installationId === alba);
      await status;
      if (refusal) return route.fulfill({status: refusal, json: {error: 'temporarily_unavailable'}});
      const name = (host: string) => ({assigned: host, current: host, recordMoved: false, certificateNotAfter: null});
      return route.fulfill({json: {installationId: body.installationId, revision: 1, revoked: off,
        names: {staff: name(staff(body.installationId)), public: name('menu.example.test')}, guestMenu: menu(body.installationId, ownerStopped),
        ...(email && {venueEmail: {replyTo: null, domain: {address: null, records: []}}}),
        service: {state: 'ready', health: 'unknown', observedAt: null, validUntil: null}}});
    }
    if (endpoint === '/guest-menu/enable') { await state.change; return route.fulfill({json: menu(body.venueId, false)}); }
    const data: Record<string, unknown> = {
      '/session': {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}, '/session/activity': {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'},
      '/action-proof': {methods: ['app', 'recovery'], freshUntil: freshProof ? '2099-01-01T00:00:00Z' : null},
      '/installations': {installations: [venue(alba, 'Alba'), venue(zest, 'Zest')]}, '/translation-consent': {consents: []},
      '/backups/list': {venueId: body.venueId, points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null},
    };
    return endpoint in data ? route.fulfill({json: data[endpoint]}) : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  const lists = () => calls.filter(call => call === '/installations').length;
  return {page, state, calls, reads, lists, open: (path: string) => page.goto(origin + path),
    at: (path: string) => page.waitForURL(origin + path),
    title: page.getByRole('heading', {level: 1, name: c.remoteAccess, exact: true}),
    settings: (venue: string) => page.getByRole('link', {name: staff(venue)}).or(page.getByText(staff(venue), {exact: true})).first(),
    hostname: page.locator('wt-input[name=remoteHostname] input'),
    refresh: page.getByRole('button', {name: c.refreshStatus, exact: true}),
    opener: page.getByRole('button', {name: c.remoteSetup, exact: true}),
    menuState: page.locator('#guest-menu-status-' + alba)};
}
const focused = (page: Page, selector: string) => page.waitForFunction(wanted => document.activeElement?.matches(wanted), selector);
/** Lets every reply that was already sent arrive and be drawn. */
const settle = (page: Page) => page.waitForLoadState('networkidle');

test('Remote access opens by itself under its title, with one way back and one Refresh', async t => {
  const {page, reads, open, at, title, settings, refresh, opener} = await portal(t, {email: true});
  await open(remote(alba));
  await settings(alba).waitFor();
  await title.waitFor();
  assert.equal(await page.getByRole('region', {name: c.guestMenuTitle, exact: true}).count(), 0);
  assert.equal(await page.getByText(c.guestMenuAllowed, {exact: true}).isVisible(), false);
  assert.deepEqual(reads, [alba]);
  assert.equal(await page.title(), 'Remote access · Alba · Waitron Cloud');
  assert.equal(await refresh.count(), 1);
  assert.equal(await opener.count(), 0);
  assert.equal(await page.getByRole('button', {name: 'Close details', exact: true}).count(), 0);
  assert.equal(await page.locator('#account-nav a[aria-current=page]').getAttribute('href'), '/account');
  const levels = await page.locator('main :is(h1,h2,h3,h4,h5,h6)').evaluateAll(headings => headings.map(heading => Number(heading.tagName[1])));
  assert.equal(levels[0], 1);
  assert.equal(levels.filter(level => level === 1).length, 1);
  assert.equal(await page.locator('#venue-email-reply').count(), 0, 'email settings have their own page');
  levels.reduce((before, level) => { assert.ok(level <= before + 1, levels.join()); return level; });
  await page.locator('main').getByRole('link', {name: 'Alba', exact: true}).click();
  await at(venuePage(alba));
});

for (const stopped of [false, true]) test(`a slow first reply for a ${stopped ? 'stopped' : 'working'} venue still draws after the list is read again`, async t => {
  const {page, state, reads, lists, open, settings, refresh} = await portal(t, {stopped}), {held, release} = hold();
  state.status = held;
  await open(remote(alba));
  await page.getByText(c.wait, {exact: true}).waitFor();
  const before = lists();
  await Promise.all([page.waitForResponse('**/installations'), refresh.click()]);
  await page.waitForFunction(() => !document.querySelector('.restaurant-title wt-button')?.shadowRoot?.querySelector('button')?.disabled);
  assert.equal(lists(), before + 1);
  release();
  await settings(alba).waitFor();
  assert.equal(await page.getByText(c.accessStopped, {exact: true}).count(), stopped ? 1 : 0);
  assert.deepEqual(reads, [alba]);
});

test('settings read before the venue stopped are dropped and read again', async t => {
  const {page, state, reads, open, hostname, settings, refresh} = await portal(t), {held, release} = hold();
  await open(remote(alba));
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  await hostname.fill('typed.example');
  await page.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  state.stopped = true; state.status = held;
  await refresh.click();
  await page.getByText(c.accessStopped, {exact: true}).waitFor();
  assert.equal(await settings(alba).count(), 0);
  release();
  await settings(alba).waitFor();
  assert.equal(await page.getByRole('region', {name: c.guestMenuTitle, exact: true}).count(), 0);
  assert.equal(await hostname.count(), 0);
  assert.deepEqual(reads, [alba, alba, alba]);
  await refresh.click();
  await settle(page);
  assert.deepEqual(reads, [alba, alba, alba, alba], 'a stopped venue is read once for each Refresh');
  await settings(alba).waitFor();
});

test('a first reply from before the venue stopped does not bring back what can be changed', async t => {
  const {page, state, reads, open, hostname, settings, refresh, menuState} = await portal(t, {blocked: true}), {held, release} = hold();
  state.status = held;
  await open(remote(alba));
  while (!reads.length) await page.waitForTimeout(5);
  state.stopped = true; state.status = undefined;
  await refresh.click();
  await page.getByText(c.accessStopped, {exact: true}).waitFor();
  release();
  await settings(alba).waitFor();
  await settle(page);
  assert.equal(await hostname.count(), 0);
  await menuState.getByText(c.menuBlockState, {exact: true}).waitFor();
  await page.getByText(lawBlock.facts, {exact: true}).waitFor();
  assert.deepEqual(reads, [alba, alba]);
});

test('settings asked for after the venue stopped are not read again when the two answers disagree', async t => {
  const {page, state, reads, open, settings, refresh} = await portal(t, {stopped: true});
  state.revoked = false;
  await open(remote(alba));
  await settings(alba).waitFor();
  await settle(page);
  assert.deepEqual(reads, [alba]);
  await refresh.click();
  await settle(page);
  await settings(alba).waitFor();
  assert.deepEqual(reads, [alba, alba]);
});

test('a refusal showing when the venue stops stays, with one read for the Refresh', async t => {
  const {page, state, reads, open, refresh} = await portal(t);
  state.refusal = 503;
  await open(remote(alba));
  const refused = page.getByRole('alert').getByText(c.unavailable, {exact: true});
  await refused.waitFor();
  state.stopped = true;
  await page.route('**/installations', async route => { await settled.held; await route.fallback(); });
  const settled = hold();
  await refresh.click();
  await refused.waitFor();
  settled.release();
  await page.getByText(c.accessStopped, {exact: true}).waitFor();
  await settle(page);
  await refused.waitFor();
  assert.deepEqual(reads, [alba, alba]);
});

test('settings and typed text stay inside the venue and are dropped on leaving it', async t => {
  const {page, reads, open, at, hostname, settings} = await portal(t);
  await open(remote(alba));
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  await hostname.fill('typed.example');
  await page.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  await page.locator('main').getByRole('link', {name: 'Alba', exact: true}).click();
  await at(venuePage(alba));
  await page.goBack();
  await at(remote(alba));
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  assert.equal(await hostname.inputValue(), 'typed.example');
  await page.getByRole('button',{name:c.billingBackupCancel,exact:true}).click();
  assert.deepEqual(reads, [alba]);
  await page.locator('#account-nav').getByRole('link', {name: c.venues, exact: true}).click();
  await at('/account');
  await page.goBack();
  await at(remote(alba));
  await settings(alba).waitFor();
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  assert.equal(await hostname.inputValue(), '');
  assert.deepEqual(reads, [alba, alba]);
});

test('a late reply for a venue already left does not draw', async t => {
  const {page, state, reads, open, at, settings} = await portal(t), {held, release} = hold();
  state.status = held;
  await open(remote(alba));
  await page.getByText(c.wait, {exact: true}).waitFor();
  state.status = undefined;
  await page.locator('#account-nav').getByRole('link', {name: c.venues, exact: true}).click();
  await page.getByRole('link', {name: /Zest/}).click();
  await page.locator('main a[href$="/remote-access"]').click();
  await at(remote(zest));
  await settings(zest).waitFor();
  release();
  await settle(page);
  assert.equal(await settings(alba).count(), 0);
  await settings(zest).waitFor();
  assert.deepEqual(reads, [alba, zest]);
});

test('Refresh reads the settings and the list, and nothing while a change is sent', async t => {
  const {page, state, reads, lists, open, settings, refresh} = await portal(t, {ownerStopped: true}), {held, release} = hold();
  await open(remote(alba));
  await settings(alba).waitFor();
  await refresh.click();
  await settle(page);
  assert.deepEqual([reads.length, lists()], [2, 2]);
  assert.equal(await page.locator('#guest-menu-status-' + alba).innerText(), 'Menu sharing stopped');
  state.change = held;
  await page.getByRole('button', {name: c.guestMenuEnable, exact: true}).click();
  assert.ok(await refresh.isDisabled());
  await refresh.evaluate(button => (button as HTMLElement).click());
  release();
  await page.getByText(c.guestMenuAllowed, {exact: true}).waitFor();
  await focused(page, '#guest-menu-status-' + alba);
  assert.equal(await page.getByRole('region', {name: c.guestMenuTitle, exact: true}).count(), 0);
  assert.deepEqual([reads.length, lists()], [2, 2]);
  assert.ok(await refresh.isEnabled());
});

test('Refresh reads nothing while a code is asked, and the typed name stays', async t => {
  const {page, reads, lists, open, hostname, settings} = await portal(t, {freshProof: false});
  await page.route('**/remote-access/dns', route => route.fulfill({json: {installationId: alba, kind: 'staff', hostname: 'staff.cafe.example',
    records: [{type: 'CNAME', name: 'staff.cafe.example', value: staff(alba)}]}}));
  await open(remote(alba));
  await settings(alba).waitFor();
  await page.getByRole('button',{name:c.remoteCustom,exact:true}).click();
  await hostname.fill('staff.cafe.example');
  await page.getByRole('button', {name: c.remoteReview, exact: true}).click();
  await page.getByRole('button', {name: c.remoteConfirm, exact: true}).click();
  const code = page.locator('.action-window wt-input[name=actionProofCode]');
  await code.waitFor();
  await page.locator('.restaurant-title wt-button').evaluate(button => button.shadowRoot!.querySelector('button')!.click());
  await settle(page);
  assert.deepEqual([reads.length, lists()], [1, 1]);
  await code.waitFor();
  await page.getByRole('button', {name: c.billingBackupCancel, exact: true}).click();
  await page.getByRole('button', {name: c.remoteCustom, exact: true}).click();
  assert.equal(await hostname.inputValue(), 'staff.cafe.example');
});

test('after a failed read the opening button tries again, and so does coming back', async t => {
  const {page, state, reads, open, at, opener, settings, title} = await portal(t);
  state.refusal = 503;
  await open(remote(alba));
  await page.getByRole('alert').getByText(c.unavailable, {exact: true}).waitFor();
  await opener.click();
  await page.getByRole('alert').getByText(c.unavailable, {exact: true}).waitFor();
  assert.deepEqual(reads, [alba, alba]);
  await page.locator('main').getByRole('link', {name: 'Alba', exact: true}).click();
  await at(venuePage(alba));
  state.refusal = 0;
  await page.goBack();
  await title.waitFor();
  await settings(alba).waitFor();
  assert.equal(await opener.count(), 0);
  assert.deepEqual(reads, [alba, alba, alba]);
});

for (const stopped of [false, true]) test(`the link to the menu's notice opens it with the keyboard there, for a ${stopped ? 'stopped' : 'working'} venue`, async t => {
  const {page, reads, open, at, menuState} = await portal(t, {stopped, blocked: true});
  await open(remote(alba) + '#guest-menu-status-' + alba);
  await menuState.getByText(c.menuBlockState, {exact: true}).waitFor();
  await focused(page, '#guest-menu-status-' + alba);
  await page.getByText(lawBlock.facts, {exact: true}).waitFor();
  assert.deepEqual(reads, [alba]);
  if (stopped) return;
  await page.locator('main').getByRole('link', {name: 'Alba', exact: true}).click();
  await at(venuePage(alba));
  await page.locator('.venue-step a').click();
  await at(remote(alba));
  await focused(page, '#guest-menu-status-' + alba);
  assert.deepEqual(reads, [alba], 'settings already read in this venue are kept');
});

test('the link to the guest address puts the keyboard there', async t => {
  const {page, open} = await portal(t);
  await open(remote(alba) + '#public-address');
  await focused(page, '#remote-name-public');
});
