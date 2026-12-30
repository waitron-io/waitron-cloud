import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {build} from 'esbuild';
import {chromium, type Page} from 'playwright';
import axe from 'axe-core';
import {translations} from '../src/locale.ts';

const requestId = '10000000-0000-4000-8000-000000000001';
const business = {organisationId: '20000000-0000-4000-8000-000000000001', legalBusinessId: '30000000-0000-4000-8000-000000000001',
  organisationName: 'Casa Prueba', legalBusinessName: 'Casa Prueba SL', countryCode: 'ES'};
const address = 'v-693750b4-95de-4cd5-8a65-d663e5d80885.es.waitron.io';
const view = {requestId, venueId: '693750b4-95de-4cd5-8a65-d663e5d80885', venueName: 'Casa Prueba', environment: 'production',
  state: 'awaiting_cloud', expiresAt: '2099-01-01T00:00:00Z'};
const replacing = {installationId: '50000000-0000-4000-8000-000000000001', address, lastContactAt: '2026-12-23T02:55:00.000Z', recentContact: false};
const words = {
  en: {address: 'Printed menu address', box: 'Box being replaced', contact: 'Last contact: 23 Dec 2026 03:55', never: 'Not yet contacted',
    loss: 'The box being replaced loses its Waitron Cloud connection for good.', codes: 'The printed codes will open the menu on the new box.',
    title: 'Replace the box?', confirm: 'Check that this is the venue whose box you want to replace.', name: 'Venue name',
    replace: 'Replace the box', approve: 'Approve this venue', active: 'The box being replaced was in contact with Waitron Cloud less than five minutes ago.',
    interrupted: 'This request was interrupted.'},
  es: {address: 'Dirección impresa de la carta', box: 'Servidor que se sustituye', contact: 'Último contacto: 23 dic 2026 03:55', never: 'Sin contacto todavía',
    loss: 'El servidor que se sustituye pierde para siempre su conexión con Waitron Cloud.', codes: 'Los códigos impresos abrirán la carta en el servidor nuevo.',
    title: '¿Sustituir el servidor?', confirm: 'Comprueba que este es el local cuyo servidor quieres sustituir.', name: 'Nombre del local',
    replace: 'Sustituir el servidor', approve: 'Aprobar este local', active: 'El servidor que se sustituye estuvo en contacto con Waitron Cloud hace menos de cinco minutos.',
    interrupted: 'Esta solicitud se interrumpió.'},
};
const bundle = await build({stdin: {contents: `
 import {applyTokens} from '@waitron-io/ui-core/tokens';
 import {PortalApp} from './src/app.ts';
 applyTokens(document.body);
 new PortalApp(document.querySelector('#portal'));
`, resolveDir: new URL('..', import.meta.url).pathname}, bundle: true, write: false, format: 'iife', target: 'es2023'});
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

async function inspected(locale: 'en' | 'es', width: number, extra: object, run: (page: Page, api: {approvals: number; verify?: boolean; body?: unknown; refusal?: {status: number; error: string}}) => Promise<void>) {
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage({locale, timezoneId: 'Europe/Madrid', viewport: {width, height: 844}});
    page.setDefaultTimeout(4000);
    const api: Parameters<typeof run>[1] = {approvals: 0};
    await page.route('https://portal.test/connect', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="portal" class="portal"></div>'}));
    await page.route('**/api/account/**', route => {
      const path = new URL(route.request().url()).pathname.replace('/api/account', '');
      if (path === '/session' || path === '/session/activity') return route.fulfill({json: {accountId: 'owner', expiresAt: '2099-01-01T00:00:00Z'}});
      if (path === '/action-proof') return route.fulfill({json: {methods: ['app', 'recovery'], freshUntil: api.verify ? null : '2099-01-01T00:00:00Z'}});
      if (path === '/action-proof/factor') {api.verify=false;return route.fulfill({json:{}});}
      if (path === '/pairing/businesses') return route.fulfill({json: {businesses: [business]}});
      if (path === '/pairing/inspect') return route.fulfill({json: {...view, ...extra}});
      if (path === '/pairing/approve') {
        api.approvals++;api.body=route.request().postDataJSON();
        return api.refusal ? route.fulfill({status: api.refusal.status, json: {error: api.refusal.error}})
          : route.fulfill({json: {...view, ...extra, ...business, state: 'awaiting_local'}});
      }
      return route.fulfill({status: 503, json: {error: 'unavailable'}});
    });
    await page.goto(`https://portal.test/connect#request=${requestId}`);
    await page.addStyleTag({content: styles}); await page.addScriptTag({content: bundle.outputFiles[0]!.text});
    await page.locator('input[name=pairingCode]').fill('12345678');
    await page.getByRole('button', {name: translations[locale].pairInspect, exact: true}).click();
    await page.locator('.pairing-details').waitFor();
    await run(page, api);
  } finally { await browser.close(); }
}
const fact = (page: Page, label: string) => page.locator('.pairing-details dt').getByText(label, {exact: true}).locator('+ dd');
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const locale of ['en', 'es'] as const) {
  const w = words[locale];
  for (const width of [375, 390, 1280]) test(`${locale} ${width}: the approval page says which box is replaced and what it loses`, async () => {
    await inspected(locale, width, {replacing}, async (page, api) => {
      const button = page.getByRole('button', {name: w.replace, exact: true});
      await button.waitFor();
      assert.equal(await fact(page, w.address).textContent(), address);
      assert.equal(await fact(page, w.box).textContent(), w.contact);
      assert.equal(await fact(page, w.box).locator('time').getAttribute('datetime'), replacing.lastContactAt);
      const c = translations[locale];
      assert.deepEqual(await page.locator('.pairing-details dt').allTextContents(),
        [w.name, w.box, w.address, c.pairVenue, c.pairInstallation, c.chooseOrganisation, c.pairBusiness]);
      assert.equal(await page.getByRole('heading', {name: w.title, exact: true}).count(), 1);
      assert.equal(await page.title(), `${w.title} · Waitron Cloud`);
      assert.equal(await page.getByText(w.confirm, {exact: true}).count(), 1);
      assert.equal(await page.getByText(`${w.loss} ${w.codes}`, {exact: true}).count(), 1);
      for (const text of [c.pairIntro, c.pairConfirm]) assert.equal(await page.getByText(text, {exact: true}).count(), 0);
      if (width === 390) {
        assert.equal(await page.evaluate(() => scrollY), 0);
        const buttons = (await page.locator('wt-form-actions').filter({has: button}).boundingBox())!;
        for (const line of [page.getByText(`${w.loss} ${w.codes}`, {exact: true}), fact(page, w.box)]) {
          const box = (await line.boundingBox())!;
          assert.ok(box.y + box.height <= buttons.y, `a line ends at ${box.y + box.height}, under the buttons at ${buttons.y}`);
        }
      }
      assert.equal(await page.getByText(w.active, {exact: true}).count(), 0, 'no warning after five minutes');
      assert.equal(await page.getByRole('button', {name: w.approve, exact: true}).count(), 0);
      assert.equal(await fits(page), true);
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
      api.verify=true;
      await button.click();
      const dialog=page.locator('.action-window');
      await dialog.getByRole('dialog',{name:locale==='en'?'Verify it’s you to replace the box':'Verifica que eres tú para sustituir el servidor'}).waitFor();
      await dialog.locator('wt-input[name=actionProofCode] input').fill('123456');
      assert.equal(api.approvals,0);
      await dialog.locator('[data-confirm]:not([aria-disabled=true])').getByRole('button',{name:c.factorVerify,exact:true}).click();
      await page.getByText(translations[locale].pairApproved, {exact: true}).waitFor();
      assert.equal(api.approvals, 1);
      assert.deepEqual(api.body,{requestId,code:'12345678',organisationId:business.organisationId,legalBusinessId:business.legalBusinessId,replacingInstallationId:replacing.installationId});
      assert.equal(await page.getByRole('heading', {name: c.connect, exact: true}).count(), 1);
      for (const text of [w.title, w.address, w.box, `${w.loss} ${w.codes}`, w.replace])
        assert.equal(await page.getByText(text, {exact: true}).count(), 0, 'nothing is left to replace after approval');
    });
  });

  test(`${locale}: a box never in contact and without a printed address says so briefly`, async () => {
    await inspected(locale, 390, {replacing: {...replacing, address: null, lastContactAt: null}}, async page => {
      await page.getByRole('button', {name: w.replace, exact: true}).waitFor();
      assert.equal(await fact(page, w.box).textContent(), w.never);
      assert.equal(await page.getByText(w.address, {exact: true}).count(), 0);
      assert.equal(await page.getByText(w.loss, {exact: true}).count(), 1);
      assert.equal(await page.getByText(w.codes).count(), 0, 'no address means no promise about printed codes');
    });
  });

  test(`${locale}: without a box to replace the page keeps its button and its message`, async () => {
    await inspected(locale, 390, {}, async (page, api) => {
      const button = page.getByRole('button', {name: w.approve, exact: true});
      await button.waitFor();
      const c = translations[locale];
      for (const text of [w.title, w.confirm, w.address, w.box, `${w.loss} ${w.codes}`, w.replace]) assert.equal(await page.getByText(text, {exact: true}).count(), 0);
      assert.equal(await page.getByRole('heading', {name: c.connect, exact: true}).count(), 1);
      for (const text of [c.pairIntro, c.pairConfirm]) assert.equal(await page.getByText(text, {exact: true}).count(), 1);
      assert.deepEqual(await page.locator('.pairing-details dt').allTextContents(),
        [w.name, c.pairVenue, c.pairInstallation, c.chooseOrganisation, c.pairBusiness]);
      api.refusal = {status: 400, error: 'registration_conflict'};
      await button.click();
      await page.getByRole('alert').getByText(translations[locale].unavailable, {exact: true}).waitFor();
      assert.equal(await page.getByText(w.active, {exact: true}).count(), 0);
    });
  });

  test(`${locale}: after the old box has ended the ordinary page says the printed address moves`, async () => {
    await inspected(locale, 390, {keptAddress: address}, async (page, api) => {
      const button = page.getByRole('button', {name: w.approve, exact: true}), c = translations[locale];
      await button.waitFor();
      assert.equal(await page.getByRole('heading', {name: c.connect, exact: true}).count(), 1);
      for (const text of [c.pairIntro, c.pairConfirm, w.codes]) assert.equal(await page.getByText(text, {exact: true}).count(), 1);
      assert.equal(await page.locator('.pairing-details').evaluate(list => list.previousElementSibling?.textContent), w.codes);
      assert.equal(await fact(page, w.address).textContent(), address);
      assert.deepEqual(await page.locator('.pairing-details dt').allTextContents(),
        [w.name, w.address, c.pairVenue, c.pairInstallation, c.chooseOrganisation, c.pairBusiness]);
      for (const text of [w.title, w.confirm, w.box, w.replace]) assert.equal(await page.getByText(text, {exact: true}).count(), 0);
      assert.equal(await page.getByText(w.loss).count(), 0);
      assert.equal(await fits(page), true);
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
      await button.click();
      await page.getByText(c.pairApproved, {exact: true}).waitFor();
      assert.equal(api.approvals, 1);
      for (const text of [w.address, w.codes]) assert.equal(await page.getByText(text, {exact: true}).count(), 0);
    });
  });

  // The contact time is long past on this clock, so only the server's answer can show the warning.
  for (const width of [390, 1280]) test(`${locale} ${width}: a box in contact moments ago is warned about before the press, and can be replaced`, async () => {
    await inspected(locale, width, {replacing: {...replacing, recentContact: true}}, async (page, api) => {
      const button = page.getByRole('button', {name: w.replace, exact: true}), warning = page.getByRole('status').getByText(w.active, {exact: true});
      await warning.waitFor();
      assert.equal(api.approvals, 0);
      assert.equal(await button.isEnabled(), true);
      assert.equal(await page.getByText(w.active, {exact: true}).count(), 1);
      assert.equal(await page.getByRole('alert').count(), 0, 'nothing has been refused');
      assert.equal(await page.evaluate(() => scrollY), 0);
      const buttons = (await page.locator('wt-form-actions').filter({has: button}).boundingBox())!;
      for (const line of [page.getByText(`${w.loss} ${w.codes}`, {exact: true}), warning, fact(page, w.box)]) {
        const box = (await line.boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= Math.min(844, buttons.y), `a line ends at ${box.y + box.height}, under the buttons at ${buttons.y}`);
      }
      assert.equal(await fact(page, w.box).textContent(), w.contact);
      assert.equal(await fits(page), true);
      await page.evaluate(axe.source);
      assert.deepEqual(await page.evaluate(async () => (await window.axe.run(document)).violations), []);
      await button.click();
      await page.getByText(translations[locale].pairApproved, {exact: true}).waitFor();
      assert.equal(api.approvals, 1);
      assert.equal(await page.getByText(w.active, {exact: true}).count(), 0);
    });
  });

  test(`${locale}: an interrupted approval says only what failed`, async () => {
    await inspected(locale, 390, {replacing}, async (page, api) => {
      api.refusal = {status: 408, error: 'invalid_input'};
      await page.getByRole('button', {name: w.replace, exact: true}).click();
      await page.getByRole('alert').getByText(w.interrupted, {exact: true}).waitFor();
    });
  });
}
