import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 window.signoutApp = new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const current = {id: '12345678-1234-4234-8234-123456789abc', createdAt: '2026-09-26T00:00:00Z',
  lastUsedAt: '2026-09-26T00:20:00Z', expiresAt: '2099-01-01T00:00:00Z', current: true};
const other = {...current, id: '22345678-1234-4234-8234-123456789abc', current: false};
const venue = {
  installationId: current.id, venueId: current.id, organisationId: current.id, legalBusinessId: current.id,
  environment: 'test', revision: 0, revokedAt: null, lastContactAt: null, leaseExpiresAt: null, canRevoke: false,
  services: ['continuous_backup', 'remote_access', 'retained_snapshots'].map(service => ({service, state: 'unconfigured', health: 'unknown', failure: null, observedAt: null})),
};
const usage = {
  version: 1, organisationId: venue.organisationId, latestEventAt: null, measuredThrough: null,
  storage: {currentBytes: '0', addedBytes: '0', removedBytes: '0'}, transfer: {uploadedBytes: '0', restoredBytes: '0'},
  operations: {installationCompleted: '0', monitoringProbes: '0'}, messages: {sent: '0', failed: '0', expired: '0', cancelled: '0'},
};
type Scenario = 'body-refusal' | 'current' | 'lost-reply' | 'other' | 'stale-revoke' | 'passive' | 'expired' | 'logout' | 'recheck-expired' | 'navigate-away' | 'single-navigation' | 'navigate-signup' | 'rejected-revoke' | 'passive-list' | 'recheck-unavailable' | 'new-session' | 'navigate-protected';
type Readiness = 'account sign-out' | 'session revoke' | 'venues sign-out' | 'venues sign-out with usage';

for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
  const scenarios: Scenario[] = theme === 'light' && width === 390
    ? ['body-refusal', 'current', 'lost-reply', 'other', 'stale-revoke', 'passive', 'expired', 'logout', 'recheck-expired', 'navigate-away', 'single-navigation', 'navigate-signup', 'rejected-revoke', 'passive-list', 'recheck-unavailable', 'new-session', 'navigate-protected'] : ['current', 'body-refusal'];
  for (const scenario of scenarios) sessionSignoutCase(locale, theme, width, scenario);
}
for (const readiness of ['account sign-out', 'session revoke', 'venues sign-out', 'venues sign-out with usage'] as const) {
  sessionSignoutCase('en', 'light', 390, readiness === 'session revoke' ? 'other' : 'logout', readiness);
}

function sessionSignoutCase(locale: 'en' | 'es', theme: 'light' | 'dark', width: number, scenario: Scenario, readiness?: Readiness) {
  test(readiness ? `${readiness} route-entry readiness` : `${locale} ${theme} ${width}: ${scenario} session sign-out feedback`, async () => {
    const browser = await chromium.launch({headless: true});
    let releaseCheck!: () => void;
    const checkReply = new Promise<void>(resolve => {releaseCheck = resolve;});
    let releaseEntryCheck!: () => void;
    let releaseEntryList!: () => void;
    const entryCheck = new Promise<void>(resolve => {releaseEntryCheck = resolve;});
    const entryList = new Promise<void>(resolve => {releaseEntryList = resolve;});
    let holdEntry = false;
    const waitsForUsage = readiness === 'venues sign-out with usage';
    const onVenues = readiness === 'venues sign-out' || waitsForUsage;
    try {
      const page = await browser.newPage({locale, colorScheme: theme, viewport: {width, height: 900}});
      page.setDefaultTimeout(4000);
      const authenticator = await page.context().newCDPSession(page);
      await authenticator.send('WebAuthn.enable');
      await authenticator.send('WebAuthn.addVirtualAuthenticator', {options: {
        protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
        isUserVerified: true, automaticPresenceSimulation: true,
      }});
      const c = translations[locale];
      let ended = false;
      let revoked = false;
      let rechecks = 0;
      const writes: {path: string; body: unknown}[] = [];
      await page.route('https://portal.test/account', route => route.fulfill({contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
      await page.route('**/api/account/**', async route => {
        const path = new URL(route.request().url()).pathname.replace('/api/account', '');
        const anonymous = () => route.fulfill({status: 401, json: {error: scenario === 'expired' || scenario === 'recheck-expired' ? 'session_expired' : 'unauthenticated'}});
        const usageRead = waitsForUsage && path === '/usage/read';
        if (route.request().method() === 'POST' && path !== '/session/activity' && !usageRead) writes.push({path, body: route.request().postDataJSON()});
        if (path === '/session' || path === '/session/activity') {
          if (holdEntry && path === '/session') await entryCheck;
          if (ended && ['navigate-away', 'single-navigation', 'navigate-signup', 'navigate-protected'].includes(scenario)) await checkReply;
          if (ended && path === '/session' && rechecks++ === 0) {
            if (scenario === 'recheck-unavailable') return route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
            if (scenario === 'new-session') await checkReply;
          }
          return ended ? anonymous() : route.fulfill({json: {accountId: 'owner', expiresAt: current.expiresAt}});
        }
        if (path === '/sessions/revoke') {
          if (scenario === 'body-refusal') return route.fulfill({status: 408, json: {error: 'invalid_input'}});
          revoked = true;
          ended = scenario !== 'other';
          if (scenario === 'lost-reply') return route.abort('connectionreset');
          if (scenario === 'stale-revoke') return anonymous();
          if (scenario === 'rejected-revoke') return route.fulfill({status: 403, json: {error: 'forbidden'}});
          return route.fulfill({status: 204});
        }
        if (path === '/logout') { ended = true; return route.fulfill({status: 204}); }
        if (path === '/sessions') {
          if (holdEntry && !onVenues) await entryList;
          return ended ? anonymous() : route.fulfill({json: {sessions: revoked ? [current] : [current, other]}});
        }
        if (path === '/passkeys') return route.fulfill({json: {passkeys: []}});
        if (path === '/installations') {
          if (holdEntry && readiness === 'venues sign-out') await entryList;
          return route.fulfill({json: {installations: waitsForUsage ? [venue] : []}});
        }
        if (path === '/usage/read' && waitsForUsage) {
          if (holdEntry) await entryList;
          return route.fulfill({json: usage});
        }
        if (path === '/authenticator') return route.fulfill({json: {active: false, version: 0, recoveryCodesRemaining: 0, available: false}});
        if (path === '/alerts') return route.fulfill({json: {enabled: false, locale}});
        if (path === '/translation-consent') return route.fulfill({json: {consents: []}});
        return route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
      });
      await page.goto('https://portal.test/account');
      await page.addStyleTag({content: styles});
      await page.addScriptTag({content: bundle.outputFiles[0]!.text});
      const activity = readiness && page.waitForResponse('**/api/account/session/activity');
      await page.locator('.sessions summary').click();
      await page.locator('.sessions').getByRole('button', {name: c.sessionSignOut, exact: true}).waitFor();
      if (readiness) {
        await activity;
        const venues = page.getByRole('link', {name: c.venues, exact: true});
        const signOut = page.getByRole('button', {name: c.signout, exact: true});
        if (!onVenues || waitsForUsage) {
          const installations = page.waitForResponse('**/api/account/installations');
          await (waitsForUsage ? page.getByRole('link', {name: c.remoteAccess, exact: true}) : venues).click();
          await installations;
          await signOut.click({trial: true});
          if (waitsForUsage) await page.waitForFunction(organisationId => {
            const app = (window as unknown as {signoutApp: import('../src/app.ts').PortalApp}).signoutApp;
            return app.installations.loaded && app.usage.organisationId === organisationId && !app.usage.loaded;
          }, venue.organisationId);
        }
        holdEntry = true;
        const check = page.waitForRequest('**/api/account/session');
        await (onVenues ? venues : page.getByRole('link', {name: c.accountLink, exact: true})).click();
        await check;
        if (!onVenues) await page.locator('.sessions summary').click();
        const button = readiness === 'session revoke'
          ? page.getByRole('button', {name: c.sessionRevoke, exact: true}) : signOut;
        await button.evaluate(element => element.scrollIntoView({block: 'center'}));
        assert.equal(await button.isDisabled(), true, 'disabled while the route session check is held');
        const point = await button.evaluate(element => {
          const box = element.getBoundingClientRect();
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          const root = element.getRootNode();
          const host = root instanceof ShadowRoot ? root.host : element;
          return {x, y, reachesButton: host.contains(document.elementFromPoint(x, y))};
        });
        assert.ok(point.reachesButton, 'the pointer reaches the intended control');
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        const followUp = waitsForUsage ? 'usage/read' : onVenues ? 'installations' : 'sessions';
        const list = page.waitForRequest(`**/api/account/${followUp}`);
        releaseEntryCheck();
        await list;
        assert.equal(await button.isDisabled(), true, 'disabled while the follow-up read is held');
        await page.mouse.up();
        releaseEntryList();
        await button.click({trial: true});
        assert.deepEqual(writes, [], 'pressing while the control was disabled sent no write');
        await button.click();
      } else if (scenario === 'passive' || scenario === 'expired' || scenario === 'passive-list') {
        ended = true;
        await page.evaluate(async scenario => {
          const app = (window as unknown as {signoutApp: {session: {check(): Promise<void>}; security: {load(): Promise<void>}}}).signoutApp;
          if (scenario === 'passive-list') await app.security.load();
          else await app.session.check();
        }, scenario);
      } else if (scenario === 'logout') {
        await page.getByRole('button', {name: c.signout, exact: true}).click();
      } else {
        const recheck = ['navigate-away', 'single-navigation', 'navigate-signup', 'new-session', 'navigate-protected'].includes(scenario) ? page.waitForRequest('**/api/account/session') : undefined;
        await page.locator('.sessions').getByRole('button', {name: scenario === 'other' ? c.sessionRevoke : c.sessionSignOut, exact: true}).click();
        if (recheck) {
          await recheck;
          await page.evaluate(scenario => {
            if (scenario === 'new-session') {
              window.dispatchEvent(new PageTransitionEvent('pagehide'));
              window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true}));
              return;
            }
            const app = (window as unknown as {signoutApp: {navigate(path: string): void}}).signoutApp;
            if (scenario === 'navigate-protected') { app.navigate('/recover'); return; }
            if (scenario !== 'single-navigation') app.navigate('/signup');
            if (scenario !== 'navigate-signup') app.navigate('/login');
          }, scenario);
          if (scenario !== 'new-session') releaseCheck();
          await page.waitForFunction(() => (window as unknown as {signoutApp: {session: {state: {kind: string}}}}).signoutApp.session.state.kind === 'anonymous');
          releaseCheck();
        }
        if (scenario === 'recheck-unavailable') {
          await page.getByRole('status').filter({hasText: c.sessionUnavailable}).waitFor();
          // The finished failed check must not leave intent for a later passive read.
          await page.evaluate(async () => {
            await (window as unknown as {signoutApp: {session: {check(): Promise<void>}}}).signoutApp.session.check();
          });
        }
      }
      if (scenario === 'body-refusal') {
        const message = page.locator('.sessions').getByRole('alert'); await message.waitFor();
        assert.equal(await message.textContent(), `${c.requestBodyInterrupted} ${c.sessionSignOut}.`);
        assert.equal(new URL(page.url()).pathname, '/account'); assert.equal(await page.locator('.session-list li').count(), 2);
        assert.equal(await page.locator('.sessions').getByRole('button', {name: c.sessionSignOut, exact: true}).isEnabled(), true);
        if (process.env.SIGNOUT_RECEIPT_DIR) {await mkdir(process.env.SIGNOUT_RECEIPT_DIR, {recursive: true}); await page.locator('.sessions').screenshot({path: `${process.env.SIGNOUT_RECEIPT_DIR}/${locale}-${theme}-${width}-refused.png`});}
      } else if (scenario === 'other') {
        await page.locator('.sessions').getByRole('status').filter({hasText: c.sessionRevoked}).waitFor();
        assert.equal(new URL(page.url()).pathname, '/account');
        assert.equal(await page.locator('.session-list li').count(), 1);
      } else if (scenario === 'navigate-signup') {
        await page.getByRole('heading', {name: c.signup, exact: true}).waitFor();
        assert.equal(new URL(page.url()).pathname, '/signup');
        assert.equal(await page.getByRole('status').count(), 0);
      } else {
        await page.getByRole('heading', {name: c.login, exact: true}).waitFor();
        assert.equal(new URL(page.url()).pathname, '/login');
        const expected = scenario === 'expired' || scenario === 'recheck-expired' ? c.sessionExpired
          : ['passive', 'passive-list', 'stale-revoke', 'navigate-away', 'single-navigation', 'rejected-revoke', 'recheck-unavailable', 'new-session', 'navigate-protected'].includes(scenario) ? undefined : c.signedOut;
        if (expected) await page.getByRole('status').filter({hasText: expected}).waitFor();
        else assert.equal(await page.getByRole('status').count(), 0);
        assert.equal(await page.getByRole('alert').count(), 0);
        assert.equal(await page.getByText(c.sessionRevoked, {exact: true}).count(), 0);
        if (scenario === 'current' && process.env.SIGNOUT_RECEIPT_DIR) {
          await mkdir(process.env.SIGNOUT_RECEIPT_DIR, {recursive: true});
          await page.screenshot({path: `${process.env.SIGNOUT_RECEIPT_DIR}/${locale}-${theme}-${width}.png`});
        }
        await page.getByRole('link', {name: c.signup, exact: true}).click();
        assert.equal(await page.getByText(c.signedOut, {exact: true}).count(), 0, 'navigation clears sign-out feedback');
      }
      assert.deepEqual(writes, scenario === 'passive' || scenario === 'expired' || scenario === 'passive-list' ? []
        : [{path: scenario === 'logout' ? '/logout' : '/sessions/revoke',
          body: scenario === 'logout' ? {} : {id: scenario === 'other' ? other.id : current.id}}]);
    } finally { releaseCheck(); releaseEntryCheck(); releaseEntryList(); await browser.close(); }
  });
}
