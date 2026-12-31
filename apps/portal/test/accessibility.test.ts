import {openVenueSection} from './open-venue-section.ts';
import {mockActionProof} from './action-proof-fixture.ts';
import {openAccountMenu, openNavigation} from './open-account-menu.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import axe from 'axe-core';
import { startPortalFixture } from './fixtures.ts';
import { translations } from '../src/locale.ts';
declare global { interface Window {axe: typeof axe;} }
for(const locale of ['en','es'] as const) for(const colorScheme of ['light','dark'] as const)
  test(`${locale} ${colorScheme} account screens fit a phone and pass accessibility checks`,async()=>{
    const f=await startPortalFixture(undefined,undefined,undefined,undefined,false,undefined,undefined,undefined,undefined,undefined,undefined,'contact@example.test');
    try {
      const page=await f.browser.newPage({locale,colorScheme,viewport:{width:375,height:812}});page.setDefaultTimeout(5000);
      await page.route(/\/api\/account\/session(\/activity)?$/,route=>route.fulfill({json:{accountId:'owner',expiresAt:new Date(Date.now()+600_000).toISOString(),billingTrialAvailable:true}}));
      const id='12345678-1234-4234-8234-123456789abc',services=['continuous_backup','remote_access','retained_snapshots'].map(service=>({service,state:'unconfigured',health:'unknown',failure:null,observedAt:null}));
      await page.route('**/api/account/installations',route=>route.fulfill({json:{installations:[{installationId:id,venueId:id,organisationId:id,legalBusinessId:id,environment:'test',revision:0,revokedAt:null,lastContactAt:null,leaseExpiresAt:null,canRevoke:true,overview:{organisationName:'Café Sol',businessName:'Sol SL',countryCode:'ES',latestSnapshotAt:null,verifiedSnapshotAt:null},services}]}}));
      await page.route('**/api/account/action-proof', route => mockActionProof(route));
      await page.route('**/api/account/translation-consent', route => route.fulfill({json: {consents: []}}));
      await page.route('**/api/account/businesses', route => route.fulfill({json: {organisations: [{id,name:'Café Sol',canRegister:true}], businesses: [{id,organisationId:id,legalName:'Sol SL',countryCode:'ES',taxNumber:null}], canStartOrganisation: false, countryCode: 'ES'}}));
      await page.route('**/api/account/owner-transfers', route => route.fulfill({json: {organisations: [{id,name:'Café Sol',canRegister:true}], offers: []}}));
      await page.route('**/api/account/passkeys', route => route.fulfill({json: {passkeys: [{id, providerName: 'Office', createdAt: '2026-10-24T12:00:00Z', lastUsedAt: null}]}}));
      await page.route('**/api/account/authenticator', route => route.fulfill({json: {active: false, version: 0, recoveryCodesRemaining: 0, available: true}}));
      await page.route('**/api/account/sessions', route => route.fulfill({json: {sessions: []}}));
      await page.route('**/api/account/alerts', route => route.fulfill({json: {enabled: false, locale}}));
      await page.route('**/api/account/billing/read', route => route.fulfill({json: {venues: []}}));
      const c = translations[locale];
      const remote = '/account/venues/'+id+'/remote-access', backups = '/account/venues/'+id+'/backups';
      const headings: Record<string, string> = {
        '/account/settings': c.venueTitle+' · '+id.slice(0,8), '/account/business': 'Sol SL', '/account': c.venueTitle+' · '+id.slice(0,8), '/account/venues': c.venueTitle+' · '+id.slice(0,8), [remote]: c.remoteAccess, [backups]: c.snapshotHistory, '/account/billing': c.billing,
      };
      for(const route of ['/login','/signup','/signup#token='+'a'.repeat(43),'/receive-business','/forgot-password','/reset-password#token='+'b'.repeat(43),'/reset-password','/report','/contact',...Object.keys(headings)]) {
        await page.goto(f.origin+route);
        if (route === remote) await page.locator('.remote-setup').getByRole('button', {name: c.remoteSetup, exact: true}).waitFor();
        else await page.locator('wt-card').first().waitFor();
        if (route === '/receive-business') await page.getByRole('link', {name: c.seeOffer, exact: true}).waitFor();
        if (route in headings) {
          await page.getByRole('heading', {level: 1, name: headings[route], exact: true}).waitFor();
          if (route === backups) await page.locator('.backup-list').waitFor();
          if (route === '/account/settings') {
            await page.getByRole('dialog', {name: c.accountSettings}).waitFor();
            assert.deepEqual(await page.locator('#account-nav [aria-current=page]').allTextContents(), [c.venueTitle]);
            await page.getByRole('button', {name: c.close, exact: true}).click();
          }
          await openNavigation(page, c);
          const nav = page.getByRole('navigation', {name: c.accountNav});
          await nav.waitFor();
          const current = nav.locator('a[aria-current="page"]');
          await current.waitFor();
          await page.evaluate(axe.source);
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await openAccountMenu(page);
          await page.getByRole('button', {name: c.signout, exact: true}).waitFor();
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          if (route === '/account/settings') await page.getByRole('link', {name: c.accountSettings}).click();
          else await page.keyboard.press('Escape');
        }
        if (route === '/account/settings') {
          await page.getByRole('heading', {name: c.accountSecurity, exact: true}).waitFor();
          await page.getByRole('tab', {name: c.emailAlerts}).click();
          await page.getByRole('switch', {name: c.alertsEvent, exact: true}).waitFor();
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          await page.getByRole('tab', {name: c.signInTab}).click();
          await page.getByRole('button', {name: c.passkeyRemove + ' · Office', exact: true}).click();
          const dialog = page.locator('.action-window');
          await dialog.getByRole('button', {name: c.passkeyRemove, exact: true}).waitFor();
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          await page.keyboard.press('Escape');
          await dialog.waitFor({state: 'detached'});
        }
        if (route === '/account/business') {
          const dialog = page.locator('.action-window');
          await page.getByRole('button', {name: c.transferOne, exact: true}).click();
          const recipient = page.getByLabel(c.transferEmail+'*', {exact:true});
          await recipient.fill('recipient@example.test');
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          await recipient.press('Enter');
          await dialog.getByText('Sol SL', {exact:true}).waitFor();
          assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.keyboard.press('Escape');
          await dialog.waitFor({state: 'detached'});
        }
        if (route === '/account/venues') {
          await openVenueSection(page,'diagnostics');
          await page.getByRole('button', {name: c.diagnosticDownload, exact: true}).waitFor();
        }
        if (route === '/account/billing') await page.getByText(c.billingEmpty, {exact: true}).waitFor();
        await page.evaluate(axe.source);
        const violations=await page.evaluate(async()=> (await window.axe.run(document)).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
        assert.deepEqual(violations,[],route);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route);
        assert.equal(await page.locator('html').getAttribute('lang'),locale);
        if(route==='/login') {
          for(const width of [390,1280]) {
            await page.setViewportSize({width,height:812});
            await page.getByRole('button',{name:translations[locale].login,exact:true}).hover();
            const hoverViolations=await page.evaluate(async()=>
              (await window.axe.run(document,{runOnly:['color-contrast']})).violations
                .map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
            assert.deepEqual(hoverViolations,[],`hover ${locale} ${colorScheme} ${width}`);
            await page.screenshot({path:new URL(`../dist/hover-${locale}-${colorScheme}-${width}.png`,import.meta.url).pathname,fullPage:true});
          }
          await page.setViewportSize({width:375,height:812});
        }
        if(route.startsWith('/signup#')) await page.screenshot({path:new URL(`../dist/preview-${locale}-${colorScheme}.png`,import.meta.url).pathname,fullPage:true});
        if (route in headings) {
          for (const width of [390, 1280]) {
            await page.setViewportSize({width, height: 812});
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} ${width}`);
            const name = route.slice(1).replaceAll('/', '-');
            await page.screenshot({path: new URL(`../dist/${name}-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname, fullPage: true});
          }
          await page.setViewportSize({width: 375, height: 812});
        }
      }
      await page.goto(`${f.origin}/report`);await page.getByRole('button',{name:translations[locale].send,exact:true}).click();
      await page.locator('input[name=goodFaith][aria-invalid=true]').waitFor();
      await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>await window.axe.run(document))).violations,[]);
      await page.goto(`${f.origin}/login`);await page.getByRole('button',{name:translations[locale].login,exact:true}).click();
      await page.locator('input[name=email][aria-invalid=true]').waitFor();
      await page.evaluate(axe.source);assert.deepEqual((await page.evaluate(async()=>await window.axe.run(document))).violations,[]);
      assert.equal(await page.evaluate(()=>document.activeElement?.shadowRoot?.activeElement?.getAttribute('name')),'email');
      await page.locator('input[name=password]').fill('visible-password');
      await page.getByRole('button',{name:translations[locale].show,exact:true}).click();
      assert.equal(await page.locator('input[name=password]').getAttribute('type'),'text');
      await page.getByRole('button',{name:translations[locale].hide,exact:true}).click();
      assert.equal(await page.locator('input[name=password]').getAttribute('type'),'password');
    } finally {await f.close();}
  });
