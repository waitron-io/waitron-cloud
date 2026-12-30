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
 window.app=new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const checkedAt = '2026-10-24T12:00:00Z', openedAt = '2026-10-24T11:00:00Z', expiresAt = '2026-10-29T12:00:00Z';
const receiptPaths = new Set<string>();

for (const setupDelay of [0, 1100])
for (const locale of ['en', 'es'] as const) for (const theme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
  test(`${locale} ${theme} ${width}${setupDelay ? ' with delayed clock setup' : ''}: two monitored venues create no repeated regions`, async t => {
    const browser = await chromium.launch({headless: true});
    try {
      const page = await browser.newPage({locale, colorScheme: theme, viewport: {width, height: 900}});
      page.setDefaultTimeout(4000);
      // The clock runs after installation; freeze before registering application timers.
      await page.clock.install({time: new Date('2026-10-23T12:01:01Z')});
      if (setupDelay) await delay(setupDelay);
      await page.clock.pauseAt(new Date('2026-10-24T12:01:01Z'));
      const c = translations[locale], writes: string[] = [];
      let enabled = true;
      const installations = (): AccountInstallation[] => [1, 2].map(n => ({
        installationId: `00000000-0000-4000-8000-00000000000${n}`,
        venueId: `${n}0000000-0000-4000-8000-000000000000`,
        organisationId: '00000000-0000-4000-8000-000000000010',
        legalBusinessId: '00000000-0000-4000-8000-000000000020',
        environment: 'test', revision: 0, revokedAt: null, lastContactAt: checkedAt,
        leaseExpiresAt: '2026-10-24T12:05:00Z', canRevoke: false,
        overview: {organisationName: 'Café Sol', businessName: 'Sol SL', countryCode: 'ES', latestSnapshotAt: null, verifiedSnapshotAt: null},
        services: (['continuous_backup', 'remote_access', 'retained_snapshots'] as const).map(service => ({
          service, state: 'ready', health: 'healthy', failure: null, observedAt: checkedAt,
        })),
        monitoring: {enabled, fresh: n === 1, checkedAt, incidents: [
          {kind: 'disconnected', openedAt, changedAt: checkedAt},
          {kind: 'public_route_failed', openedAt, changedAt: checkedAt},
        ], remoteChecks: {
          public: {status: 'failed', checkedAt, certificateNotAfter: expiresAt},
          staff: {status: 'healthy', checkedAt, certificateNotAfter: null},
        }},
      }));
      await page.route('https://portal.test/account/venues', route => route.fulfill({contentType: 'text/html',
        body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="portal" class="portal"></div></body></html>'}));
      await page.route('**/api/account/**', route => {
        const path = new URL(route.request().url()).pathname.replace('/api/account', '');
        if (route.request().method() !== 'GET' && path !== '/session/activity') writes.push(path);
        if (path === '/session' || path === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
        if (path === '/installations') return route.fulfill({json: {installations: installations()}});
        if (path === '/alerts') return route.fulfill({json: {enabled: false, locale}});
        if (path === '/passkeys') return route.fulfill({json: {passkeys: []}});
        if (path === '/sessions') return route.fulfill({json: {sessions: []}});
        if (path === '/authenticator') return route.fulfill({json: {active: false, version: 0, recoveryCodesRemaining: 0, available: false}});
        if (path === '/translation-consent') return route.fulfill({json: {consents: []}});
        return route.fulfill({status: 503, json: {error: 'temporarily_unavailable'}});
      });
      await page.goto('https://portal.test/account/venues');
      await page.addStyleTag({content: styles});
      await page.addScriptTag({content: bundle.outputFiles[0]!.text});
      const venues = page.locator('article.installation');
      const visit=async(n:number)=>{
        await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/details'),installations()[n]!.venueId);
        await venues.waitFor();
      };
      await page.locator('main a.venue-link').nth(1).waitFor();
      await t.test('monitoring and route groups stay inside each named venue', async () => {
        for (let n = 0; n < 2; n++) {
          await visit(n);
          assert.equal(await venues.count(),1);
          assert.equal(await page.getByRole('link',{name: c.venueTitle+' · '+(n+1)+'0000000',exact:true}).count(),1);
          for (const name of [c.monitoring,c.monitorPublic,c.monitorStaff]){
            assert.equal(await page.getByRole('region',{name,exact:true}).count(),0);
            assert.equal(await page.getByRole('group',{name,exact:true}).count(),1);
          }
          const venue = venues, monitoring = venue.getByRole('group', {name: c.monitoring, exact: true});
          assert.equal(await page.getByRole('heading', {name: c.venueDetails, exact: true}).count(), 1);
          for (const name of [c.monitorPublic, c.monitorStaff]) assert.equal(await monitoring.getByRole('group', {name, exact: true}).count(), 1);
        }
      });
      await t.test('headings, evidence dates and fresh or unknown warnings remain visible', async () => {

        for (let n = 0; n < 2; n++) {
          await visit(n);const venue = venues;
          for (const name of [c.monitoring, c.monitorPublic, c.monitorStaff]) assert.equal(await venue.getByRole('heading', {name, exact: true}).count(), 1);
          assert.equal(await venue.getByText(c.monitorDisconnected, {exact: true}).isVisible(), true);
          for (const [name, text] of [[c.monitorPublic, n === 0 ? c.healthFailed : c.remoteUnknown], [c.monitorStaff, n === 0 ? c.healthHealthy : c.remoteUnknown]] as const)
            assert.equal(await venue.getByRole('group', {name, exact: true}).getByText(text, {exact: true}).isVisible(), true);
          assert.deepEqual(await venue.getByRole('group', {name: c.monitoring, exact: true}).getByRole('status').allTextContents(), n === 0 ? [] : [c.remoteUnknown]);
          const times = venue.locator('time');
          assert.ok((await times.evaluateAll(nodes => nodes.map(node => node.getAttribute('datetime')))).includes(openedAt));
          assert.equal(await times.filter({hasText: locale === 'en' ? '24 Oct 2026' : '24 oct 2026'}).count() > 0, true);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.MONITORING_REGIONS_RECEIPT_DIR) {
          const path = `${process.env.MONITORING_REGIONS_RECEIPT_DIR}/${locale}-${theme}-${width}${setupDelay ? '-delayed' : ''}.png`;
          assert.equal(receiptPaths.has(path), false, 'each clock setup keeps its own screenshot');
          receiptPaths.add(path);
          await mkdir(process.env.MONITORING_REGIONS_RECEIPT_DIR, {recursive: true});
          await venues.first().scrollIntoViewIfNeeded();
          await page.screenshot({path, fullPage: true});
        }
        enabled = false;
        await page.getByRole('button', {name: c.refreshStatus, exact: true}).click();
        await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/details'),installations()[1]!.venueId);await venues.getByRole('group', {name: c.monitoring, exact: true}).waitFor({state: 'detached'});
        assert.equal(await page.getByRole('heading', {name: c.monitoring, exact: true}).count(), 0);
        assert.equal(await venues.locator('.venue-details > :last-child').evaluate(node => node.tagName), 'DL');
        await page.evaluate(id=>(window as any).app.navigate('/account/venues/'+id+'/details'),installations()[0]!.venueId);await page.getByRole('link',{name:c.venueTitle+' · 10000000',exact:true}).waitFor();
        assert.equal(await venues.locator('.venue-details > :last-child').evaluate(node => node.tagName), 'DL');
        assert.deepEqual(writes, []);
      });
    } finally { await browser.close(); }
  });
}
