import type {Browser, Page} from 'playwright';
import {contactPortalAssets, loadPortalAssets, portalResponse} from '../../../packages/account-http/src/portal.ts';
import {openAccountMenu} from './open-account-menu.ts';
import {translations, type Locale} from '../src/locale.ts';

// The built pages over invented answers, at 29 December 2026, 16:25 in Madrid.
const contact = {email: 'contact@example.test', company: {name: 'Waitron', address: 'Calle Uno 1', taxNumber: 'B00000000'}};
const {assets, forms} = contactPortalAssets(await loadPortalAssets(new URL('../dist', import.meta.url).pathname),
  {contactEmail: contact.email, company: contact.company, production: false} as unknown as Parameters<typeof contactPortalAssets>[1]);
const origin = 'https://portal.test', now = '2026-12-29T15:25:00.000Z', late = '2099-01-01T00:00:00.000Z';
const id = (digit: string) => digit.repeat(8) + '-1111-4111-8111-111111111111';
const cafe = id('2'), bar = id('3'), terrace = id('4'), north = id('5'), sol = id('1'), luna = id('6');
const file = '2026-12-29T04:10:00.000Z', off = {state: 'unconfigured', health: 'unknown', observedAt: null};
const none = {latestSnapshotAt: null, verifiedSnapshotAt: null, latestSnapshotVerification: null};
const nothingSetUp = {continuous_backup: off, remote_access: off, retained_snapshots: off};

type Change = {row?: object; overview?: object; states?: Record<string, object>};
const venue = (venueId: string, venueName: string, {row = {}, overview = {}, states = {}}: Change = {}, businessId = sol, businessName = 'Sol Hostelería SL') => ({
  installationId: venueId, venueId, organisationId: businessId, legalBusinessId: businessId, environment: 'production', revision: 1,
  revokedAt: null as string | null, lastContactAt: now, leaseExpiresAt: late, canRevoke: true, ...row,
  overview: {venueName, organisationName: 'Stored group', businessName, countryCode: 'ES', latestSnapshotAt: file as string | null,
    latestSnapshotVerification: 'verified', verifiedSnapshotAt: file, ...overview},
  services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'ready', health: 'healthy', failure: null, observedAt: now, ...states[service]}))});
type Venue = ReturnType<typeof venue>;
const friday = '2026-12-26T04:10:00.000Z';
const lost = {row: {lastContactAt: '2026-12-26T11:17:00.000Z'}, overview: {latestSnapshotAt: friday, verifiedSnapshotAt: friday}}, noPlan = {row: {environment: 'test'}, overview: {...none, needsPlan: true}, states: nothingSetUp};
const two = [venue(cafe, 'Café Sol'), venue(bar, 'Bar Luna', lost)];
const many = [...two, venue(terrace, 'Terraza Sol', noPlan), venue(north, 'Sala Norte', {states: {remote_access: {health: 'failed'}}}, luna, 'Luna Eventos SL')];
const offer = {id: id('9'), organisationId: luna, organisationName: 'Bar Luna', businessNames: ['Luna Eventos SL'], senderEmail: 'marta@example.test',
  recipientEmail: 'ana@example.test', incoming: true, state: 'pending', expiresAt: '2026-12-30T15:24:00.000Z'};
const law = {ground: 'law', rule: 'Synthetic law, article 1', facts: 'A synthetic fact.', explanation: 'Article 1 forbids it.', reportLed: false, authority: null,
  orderReference: null, orderDate: null, scope: null, challenge: null, since: '2026-12-22T11:04:00.000Z', ownerBlocked: false, contactEmail: contact.email};
const event = (digit: string, type: string, minutes: number) => ({id: id(digit), organisationId: sol, venueId: cafe, venueName: 'Café Sol', type, actorKind: 'account', actorId: id('7'),
  isYou: true, subjectKind: 'venue', subjectId: cafe, occurredAt: new Date(Date.parse(now) - minutes * 60_000).toISOString()});
const days = ['2026-12-29', '2026-12-28', '2026-12-27', '2026-12-26', '2026-12-20', '2026-12-13', '2026-12-06', '2026-11-30', '2026-10-31'];
const point = (day: string, index: number, failed = 3) => ({id: id('a').slice(0, -1) + index, capturedAt: day + 'T04:10:00.000Z', verification: index === failed ? 'failed' : 'verified',
  retention: 'daily', expiresAt: late, protection: null});

type Scene = {path: string; owned?: Venue[]; offers?: typeof offer[]; files?: 'none' | 'old' | 'failed'; blocked?: boolean; trial?: boolean; then?: (page: Page, c: typeof translations.en) => Promise<void>};
const at = (section = '') => '/account/venues/' + cafe + section;
const press = (page: Page, name: string) => page.getByRole('main').getByRole('button', {name, exact: true}).click();
const blockedVenue = [venue(cafe, 'Café Sol', {row: {menuBlockedByWaitron: true}})], stoppedVenue = [venue(cafe, 'Café Sol', {row: {revokedAt: '2026-12-26T11:17:00.000Z'}})];
/** The pages in the order a person meets them. A page without `owned` belongs to the owner of one venue that is all right. */
export const scenes = {
  'first-none': {path: '/account', owned: []},
  'first-one': {path: '/account'},
  'first-two': {path: '/account', owned: two},
  'first-many': {path: '/account', owned: many},
  'offer-none': {path: '/account', owned: [], offers: [offer]},
  'offer-one': {path: '/account', offers: [offer]},
  'offer-two': {path: '/account', owned: two, offers: [offer]},
  'offer-many': {path: '/account', owned: many, offers: [{...offer, organisationId: id('8'), organisationName: 'Mar Azul', businessNames: ['Mar Azul SL']}]},
  'venue-not-connected': {path: at(), files: 'old', owned: [venue(cafe, 'Café Sol', lost)]},
  'venue-no-plan': {path: at(), trial: true, files: 'none', owned: [venue(cafe, 'Café Sol', noPlan)]},
  'venue-preparation': {path: at(), owned: [venue(cafe, 'Café Sol', {row: {environment: 'test'}, overview: {preparation: true}})]},
  'venue-blocked': {path: at(), owned: blockedVenue, blocked: true},
  'venue-stopped': {path: at(), owned: stoppedVenue},
  'venue-not-yet': {path: at(), files: 'none', owned: [venue(cafe, 'Café Sol', {row: {lastContactAt: null, leaseExpiresAt: null}, overview: none, states: nothingSetUp})]},
  'venue-remote-trouble': {path: at(), owned: [venue(cafe, 'Café Sol', {states: {remote_access: {health: 'failed'}}})]},
  'venue-live-trouble': {path: at(), owned: [venue(cafe, 'Café Sol', {states: {continuous_backup: {health: 'failed'}}})]},
  'venue-out-of-date': {path: at(), owned: [venue(cafe, 'Café Sol', {row: {leaseExpiresAt: file}})]},
  'venue-backup-failed': {path: at(), files: 'failed', owned: [venue(cafe, 'Café Sol', {overview: {latestSnapshotVerification: 'failed', verifiedSnapshotAt: '2026-12-28T04:10:00.000Z'}})]},
  'venue-no-backups': {path: at(), files: 'none', owned: [venue(cafe, 'Café Sol', {overview: none})]},
  'venue-from-list': {path: at(), owned: two},
  'venue-more': {path: at(), then: async (page, c) => { await press(page, c.more); await page.locator('main wt-disclosure a').last().click({trial: true}); }},
  'backups': {path: at('/backups')},
  'backups-selecting': {path: at('/backups'), then: async (page, c) => { await press(page, c.selectFiles); await page.locator('.picking input').first().check(); }},
  'backups-none': {path: at('/backups'), files: 'none', owned: [venue(cafe, 'Café Sol', {overview: none, states: {retained_snapshots: off}})]},
  'remote': {path: at('/remote-access')},
  'remote-blocked': {path: at('/remote-access'), owned: blockedVenue, blocked: true},
  'remote-stopped': {path: at('/remote-access'), owned: stoppedVenue},
  'details': {path: at('/details')},
  'translation': {path: at('/translation')},
  'reports': {path: at('/reports')},
  'diagnostics': {path: at('/diagnostics')},
  'remove': {path: at('/remove')},
  'menu': {path: '/account', then: async (page, c) => { const menu = page.getByRole('button', {name: c.menu, exact: true}); if (await menu.isVisible()) await menu.click(); }},
  'person': {path: '/account', then: page => openAccountMenu(page)},
  'account': {path: '/account/settings'},
  'history': {path: '/account/staff-history'},
} satisfies Record<string, Scene>;
export type SceneName = keyof typeof scenes;

export async function openScene(browser: Browser, name: SceneName, {locale = 'en' as Locale, theme = 'light' as 'light' | 'dark', width = 390, height = 844, text = 100} = {}) {
  const scene: Scene = scenes[name], c = translations[locale] as typeof translations.en;
  const owned = scene.owned ?? [venue(cafe, 'Café Sol')], state = {owned: [...owned], offers: [...scene.offers ?? []], deleting: [] as string[]};
  const page = await browser.newPage({locale, colorScheme: theme, reducedMotion: 'reduce', timezoneId: 'Europe/Madrid', viewport: {width, height}});
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(now));
  await page.route(origin + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/account/')) {
      const response = portalResponse(new Request(request.url()), assets, false, false, undefined, false, forms);
      return route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
    }
    const endpoint = path.slice('/api/account'.length), body = request.method() === 'POST' ? request.postDataJSON() ?? {} : {};
    if (endpoint === '/owner-transfers/accept' || endpoint === '/owner-transfers/cancel') {
      const accepted = endpoint.endsWith('accept');
      const decided = {...offer, state: accepted ? 'accepted' : 'cancelled'};
      state.offers = [decided];
      if (accepted) state.owned.push(venue(north, 'Sala Norte', {}, luna, 'Luna Eventos SL'));
      return route.fulfill({json: decided});
    }
    if (endpoint === '/backups/delete') { state.deleting.push(...body.pointIds); return route.fulfill({status: 204}); }
    const host = (assigned: string) => ({assigned, current: assigned, recordMoved: false, certificateNotAfter: null});
    const stopped = !!state.owned[0]?.revokedAt, session = {accountId: 'owner', email: 'ana@example.test', expiresAt: late, ...(scene.trial && {billingTrialAvailable: true})};
    const data: Record<string, unknown> = {
      '/session': session, '/session/activity': session, '/installations': {installations: state.owned},
      '/owner-transfers': {organisations: [{id: sol, name: 'Sol Hostelería SL'}], offers: state.offers},
      '/action-proof': {methods: ['app', 'recovery'], freshUntil: late}, '/translation-consent': {consents: []},
      '/sessions': {sessions: [{id: id('7'), createdAt: file, lastUsedAt: now, expiresAt: late, current: true}]}, '/passkeys': {passkeys: [{id: id('8'), providerName: 'Office', createdAt: file, lastUsedAt: null}]},
      '/alerts': {enabled: true, locale}, '/authenticator': {active: true, version: 1, recoveryCodesRemaining: 8, available: true}, '/billing/read': {venues: scene.trial ? [{venueId: cafe, level: 'registered', trial: null, canStartTrial: true, connectedPrice: {currency: 'EUR', netCents: 1000, grossCents: 1210}}] : []},
      '/businesses': {organisations: [{id: sol, name: 'Sol Hostelería', canRegister: true}], canStartOrganisation: false, countryCode: 'ES', businesses: [{id: sol, organisationId: sol, legalName: 'Sol Hostelería SL', taxNumber: null, countryCode: 'ES'}]},
      '/sent-reports/list': {venueId: cafe, nextCursor: null, reports: [
        {installationId: cafe, reportId: id('a'), reportedAt: file, version: '1.2.3', bugStatus: 'fixed', fixedVersion: '1.2.4'}]},
      '/security-audit/read': {version: 1, nextCursor: null, events: [event('b', 'backup.downloaded', 35), event('c', 'installation.revoked', 1500), event('d', 'recovery.approved', 9000)]},
      '/backups/list': {venueId: body.venueId, points: scene.files === 'none' ? [] : (scene.files === 'old' ? days.slice(4) : days).map((day, index) => point(day, index, scene.files === 'failed' ? 0 : 3)).map(p => state.deleting.includes(p.id) ? {...p, deleting: true} : p), nextCursor: null, defaultPointId: null, exportAvailable: true, deletionAvailable: true,
        continuousRecovery: scene.files === 'none' || scene.files === 'old' ? null : {recoverableAt: '2026-12-29T15:24:00.000Z', checkedAt: now, sourceNodeId: cafe}},
      '/remote-access/status': {installationId: body.installationId, revision: 1, revoked: stopped,
        names: {staff: host('staff-7hq2x9m4tk.es.waitron.io'), public: host('7hq2x9m4tk.es.waitron.io')}, openedAddresses: ['7hq2x9m4tk.es.waitron.io'],
        guestMenu: {version: 1, venueId: cafe, live: true, revision: 1, state: scene.blocked || stopped ? 'blocked' : 'off', ...(scene.blocked && {waitronBlock: law})},
        service: {state: 'ready', health: 'healthy', observedAt: now, validUntil: late}},
    };
    return endpoint in data ? route.fulfill({json: data[endpoint]}) : route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
  });
  await page.goto(origin + scene.path);
  if (text !== 100) await page.evaluate(percent => { document.documentElement.style.fontSize = percent + '%'; }, text);
  await page.locator('main h1').waitFor();
  await page.waitForLoadState('networkidle');
  await scene.then?.(page, c);
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().map(a => a.finished.catch(() => undefined))); });
  return {page, c, state};
}
