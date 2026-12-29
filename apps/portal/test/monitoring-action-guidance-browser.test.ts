import {openNavigation} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {translations} from '../src/locale.ts';
import type {AccountInstallation} from '../src/installation-types.ts';

const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const id = '12345678-1234-4234-8234-123456789abc';
const checkedAt = '2026-10-24T12:00:00Z';

for (const setupDelay of [0, 1100])
for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
  test(`${locale} ${theme} ${width}${setupDelay ? ' with delayed clock setup' : ''}: monitoring guidance leads to read-only owner checks`, async t => {
    const browser = await chromium.launch({headless: true});
    try {
      const page = await browser.newPage({locale, reducedMotion:'reduce', colorScheme: theme, viewport: {width, height: 1000}});
      page.setDefaultTimeout(4000);
      // The clock runs after installation; freeze before registering application timers.
      await page.clock.install({time: new Date('2026-10-23T12:01:01Z')});
      if (setupDelay) await delay(setupDelay);
      await page.clock.pauseAt(new Date('2026-10-24T12:01:01Z'));
      const c = translations[locale], writes: string[] = [], reads: unknown[] = [];
      let condition: 'failed' | 'stale' | 'healthy' = 'failed';
      const installation = (): AccountInstallation => ({
        installationId: id, venueId: id, organisationId: id, legalBusinessId: id, environment: 'test',
        revision: 1, revokedAt: null, lastContactAt: checkedAt, leaseExpiresAt: null, canRevoke: true,
        services: (['continuous_backup', 'remote_access', 'retained_snapshots'] as const).map(service => ({
          service, state: 'ready', health: 'healthy', failure: null, observedAt: checkedAt,
        })),
        monitoring: {enabled: true, fresh: true, checkedAt, incidents: (['public', 'staff'] as const).flatMap(kind =>
          condition === 'healthy' ? [] : [{kind: `${kind}_${condition === 'failed' ? 'route_failed' : 'probe_stale'}` as const,
            openedAt: checkedAt, changedAt: checkedAt}]),
          remoteChecks: {
            public: {status: condition === 'failed' || condition === 'stale' ? 'failed' : 'healthy', checkedAt,
              certificateNotAfter: null},
            staff: condition === 'stale' ? null : {status: condition === 'failed' ? 'failed' : 'healthy', checkedAt,
              certificateNotAfter: null},
          }},
      });
      await page.route('https://portal.test/account/venues', route => route.fulfill({contentType: 'text/html',
        body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="portal" class="portal"></div></body></html>'}));
      await page.route('**/api/account/**', route => {
        const request = route.request(), endpoint = new URL(request.url()).pathname.replace('/api/account', '');
        if (endpoint === '/backups/list' && request.method() === 'POST') {
          assert.deepEqual(request.postDataJSON(), {venueId: id});
          return route.fulfill({json: {venueId: id, points: [], nextCursor: null, defaultPointId: null, continuousRecovery: null}});
        }
        if (request.method() !== 'GET' && !['/session/activity', '/remote-access/status'].includes(endpoint)) writes.push(endpoint);
        if (endpoint === '/session' || endpoint === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
        if (endpoint === '/installations') return route.fulfill({json: {installations: [installation()]}});
        if (endpoint === '/remote-access/status') {
          reads.push(request.postDataJSON());
          return route.fulfill({json: {installationId: id, revision: 1, revoked: false,
            names: {staff: {assigned: 'staff.venue.example', current: 'staff.cafe.example'}, public: {assigned: 'public.venue.example', current: 'cafe.example'}},
            service: {state: 'provisioning', health: 'unknown', observedAt: null, validUntil: null}}});
        }
        return route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
      });
      await page.goto('https://portal.test/account/venues');
      await page.addStyleTag({content: styles});
      await page.addScriptTag({content: bundle.outputFiles[0]!.text});
      const venue = page.locator('article.installation'), monitoring = venue.getByRole('group', {name: c.monitoring, exact: true});
      await page.locator('wt-disclosure').getByRole('button').click();
      await page.locator('a[href$="/details"]').click();
      await monitoring.waitFor();
      for (const scenario of ['failed', 'stale'] as const) await t.test(scenario, async () => {
        condition = scenario;
        const response = page.waitForResponse('**/api/account/installations');
        await page.getByRole('button', {name: c.refreshStatus, exact: true}).last().click();
        await response;
        for (const kind of ['Public', 'Staff'] as const) {
          const group = monitoring.getByRole('group', {name: c[`monitor${kind}`], exact: true});
          const message = group.getByText(c[`monitor${kind}${scenario === 'failed' ? 'Failed' : 'Unknown'}`], {exact: true});
          await message.waitFor();
          const text = await message.innerText();
          if (scenario === 'stale') {
            assert.doesNotMatch(text, /Refresh status|Actualizar estado/);
            assert.match(text, locale === 'en' ? /no recent external check/ : /no hay una comprobación externa reciente/);
            assert.match(text, locale === 'en' ? /does not confirm an outage/ : /no confirma una caída/);
            assert.equal(await group.getByText(c[`monitor${kind}Failed`], {exact: true}).count(), 0);
          } else {
            assert.ok(text.includes(c.remoteSetup));
            assert.match(text, locale === 'en' ? /selected hostname and status/ : /nombre seleccionado y el estado/);
            assert.doesNotMatch(text, /Gateway changes still require operator tools|Los cambios de pasarela aún requieren herramientas de operador/);

          }
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.MONITORING_ACTION_RECEIPT_DIR) {
          await mkdir(process.env.MONITORING_ACTION_RECEIPT_DIR, {recursive: true});
          await monitoring.screenshot({path: `${process.env.MONITORING_ACTION_RECEIPT_DIR}/${locale}-${theme}-${width}-${scenario}.png`});
        }
      });
      await t.test('the named remote access and refresh controls expose current evidence without changing setup', async () => {
        const nav = page.getByRole('navigation', {name: c.accountNav});
        await openNavigation(page, c);
        await nav.getByRole('link', {name: c.venues, exact: true}).click();
        await page.locator('main a[href$="/remote-access"]').click();
        await venue.getByRole('button', {name: c.remoteSetup, exact: true}).click();
        const remote = venue.locator('.remote-setup');
        await remote.getByText(c.remotePending, {exact: true}).waitFor();
        assert.equal(await remote.getByText('staff.cafe.example', {exact: true}).isVisible(), true);
        assert.equal(await remote.getByText('cafe.example', {exact: true}).isVisible(), true);
        assert.equal(await remote.getByText(c.remoteBoxSwitch, {exact: true}).isVisible(), true);
        assert.deepEqual(reads, [{installationId: id}]);
        const response = page.waitForResponse('**/api/account/remote-access/status');
        await remote.getByRole('button', {name: c.refreshStatus, exact: true}).click();
        await response;
        await remote.getByText(c.remotePending, {exact: true}).waitFor();
        assert.deepEqual(reads, [{installationId: id}, {installationId: id}]);
        assert.deepEqual(writes, []);
        if (process.env.MONITORING_ACTION_RECEIPT_DIR) await remote.screenshot({path: `${process.env.MONITORING_ACTION_RECEIPT_DIR}/${locale}-${theme}-${width}-setup.png`});
        condition = 'healthy';
        await remote.getByRole('button', {name: c.remoteClose, exact: true}).click();
        await openNavigation(page, c);
        await nav.getByRole('link', {name: c.venues, exact: true}).click();
        await page.getByRole('button', {name: c.refreshStatus, exact: true}).last().click();
        await page.locator('wt-disclosure').getByRole('button').click();
        await page.locator('a[href$="/details"]').click();
        await monitoring.getByText(c.monitorNoAlerts, {exact: true}).waitFor();
        for (const kind of ['Public', 'Staff'] as const) {
          const group = monitoring.getByRole('group', {name: c[`monitor${kind}`], exact: true});
          assert.equal(await group.getByText(c[`monitor${kind}Healthy`], {exact: true}).isVisible(), true);
        }
        assert.deepEqual(writes, []);
      });
    } finally { await browser.close(); }
  });
}
