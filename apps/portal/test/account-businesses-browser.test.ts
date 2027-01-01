import {SignupStore} from '@waitron-cloud/registration';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {prepareConnectionProof} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {contextSignIn, startPortalFixture} from './fixtures.ts';

const copy = {
  en: {section: 'Businesses', name: 'Legal business name', country: 'Country', tax: 'Tax ID', spain: 'Spain', added: 'Business added.', refused: 'This country is not available.',
    register: 'Add business', rename: 'Name for all your businesses', save: 'Save name'},
  es: {section: 'Negocios', name: 'Nombre legal del negocio', country: 'País', tax: 'NIF', spain: 'España', added: 'Negocio añadido.', refused: 'Este país no está disponible.',
    register: 'Añadir negocio', rename: 'Nombre para todos tus negocios', save: 'Guardar nombre'},
};

test('Account owners can register a business without a shared name', async t => {
  const f = await startPortalFixture();
  const password = 'A long enough business password';
  const email = 'business-owner@example.test';
  try {
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    const {token} = await signupVerification(f.db, email);
    const owner = await signup.complete(token, {password, organisationName: 'Café Group', legalBusinessName: 'First SL', countryCode: 'ES'});
    const second = randomUUID();
    await f.db.pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)', [second,'Second SL']);
    await f.db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)', [owner.accountId,second]);
    await f.db.pool.query('INSERT INTO legal_businesses (id,organisation_id,name,country_code,tax_number) VALUES (gen_random_uuid(),$1,$2,$3,$4)',
      [second, 'Second SL', 'ES', 'ES-0123']);
    // An abandoned setup leaves an unnamed group alongside the business being transferred.
    const blank = randomUUID();
    await f.db.pool.query('INSERT INTO organisations(id) VALUES($1)', [blank]);
    await f.db.pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner,can_register_venues) VALUES($1,$2,true,true)', [owner.accountId,blank]);
    await f.db.pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES(gen_random_uuid(),$1)', [blank]);
    const allIpKey = createHmac('sha256', Buffer.from(f.db.rateKey, 'hex')).update(JSON.stringify(['all-ip', '127.0.0.1'])).digest('hex');
    for (const locale of ['en', 'es'] as const) for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
      // Eight visits share one minute of the fixture’s request limit; the limit itself is unchanged.
      await f.db.pool.query("UPDATE account_rate_limits SET expires_at=clock_timestamp()-interval '1 second' WHERE key=$1", [allIpKey]);
      await t.test(`${locale} ${colorScheme} ${width}`, async () => {
        const c = copy[locale];
        const context = await f.browser.newContext({locale, colorScheme, viewport: {width, height: 844}});
        try {
          const signedIn = await contextSignIn(f, context, email, password, locale);
          assert.equal(signedIn.status(), 200);
          const cookies = await context.cookies();
          await prepareConnectionProof(f.db.pool, owner.accountId, cookies.find(cookie => cookie.name === 'cloud_session')!.value);
          const page = await context.newPage();
          page.setDefaultTimeout(3000);
          await page.goto(f.origin + '/account/business#lang=' + locale);
          let panel = page.getByRole('region', {name: c.section, exact:true});
          await panel.getByText('First SL', {exact: true}).waitFor();
          await panel.getByRole('link', {name: 'Second SL'}).click();
          panel = page.getByRole('region', {name:'Second SL',exact:true});
          await panel.getByText('ES-0123', {exact: true}).waitFor();
          assert.deepEqual(await panel.locator('wt-card').first().locator('.fact-label').allTextContents(), [c.tax]);
          await panel.locator('#transfer-business').waitFor();
          assert.equal(await panel.locator('wt-card').filter({hasText: 'ES-0123'}).locator('#transfer-business').count(), 1);
          assert.equal(await panel.getByRole('button', {name: c.register, exact: true}).count(), 0);
          await page.getByRole('link', {name: c.section, exact: true}).first().click();
          panel = page.getByRole('region', {name: c.section, exact:true});
          await panel.getByRole('link', {name: 'Second SL'}).waitFor();
          assert.equal(await panel.locator('#transfer-business').count(), 0);
          const open = panel.getByRole('button', {name: c.register, exact: true});
          await open.click();
          await page.getByRole('dialog', {name: c.register}).waitFor();
          const registration = panel.getByRole('form', {name: c.register});
          const add = registration.getByRole('button', {name: c.register, exact: true});
          assert.equal(await registration.locator('wt-button[variant=primary]').count(), 1);
          let writes = 0;
          page.on('request', request => {
            if (request.method() === 'POST' && /\/(businesses|organisations\/rename)$/.test(request.url())) writes++;
          });
          await add.click();
          assert.equal(await registration.locator('#business-name input:focus[aria-invalid=true]').count(), 1);
          assert.equal(await registration.locator('input[aria-invalid=true]').count(), 2);
          assert.ok(await add.isDisabled());
          assert.doesNotMatch(await panel.innerText(), /Café Group/);
          assert.equal(await panel.getByLabel(c.rename).count(), 0);
          assert.equal(await panel.getByRole('button', {name: c.save}).count(), 0);
          await panel.getByLabel(c.name + '*', {exact: true}).fill('Third SL');
          await panel.getByLabel(c.name + '*', {exact: true}).press('Enter');
          assert.equal(await registration.locator('#business-tax-number input:focus[aria-invalid=true]').count(), 1);
          assert.equal(writes, 0);
          await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0456');
          assert.deepEqual(await registration.locator('dt, dd').allTextContents(), [c.country, c.spain]);
          assert.equal(await registration.locator('select').count(), 0);
          await page.route('**/api/account/businesses', route => route.fulfill({status: 400, json: {error: 'country_unavailable'}}), {times: 1});
          const sent = page.waitForRequest(request => request.url().endsWith('/api/account/businesses') && request.method() === 'POST');
          await add.click();
          assert.equal((await sent).postDataJSON().countryCode, 'ES');
          const countryError = registration.getByRole('alert');
          await countryError.waitFor();
          assert.equal(writes, 1);
          assert.equal(await panel.getByLabel(c.name + '*', {exact: true}).inputValue(), 'Third SL');
          assert.equal(await panel.getByLabel(c.tax + '*', {exact: true}).inputValue(), 'ES-0456');
          assert.equal((await countryError.textContent())?.trim(), c.refused);
          assert.equal(await countryError.count(), 1);
          assert.ok(await countryError.evaluate(line => {
            const box = line.getBoundingClientRect();
            return line.matches(':focus') && box.top >= 0 && box.bottom <= innerHeight;
          }), 'a refused registration holds keyboard focus inside the visible page');
          await panel.getByRole('dialog').screenshot({path: new URL(`../dist/registration-refused-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
          if (locale === 'en' && colorScheme === 'light' && width === 390) {
            await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0123');
            await add.click();
            const tax = registration.locator('#business-tax-number');
            const duplicate = tax.getByText('Another business in your account already uses this tax ID.', {exact:true});
            await duplicate.waitFor();
            assert.equal(await tax.locator('input:focus[aria-invalid=true]').count(), 1);
            await panel.getByLabel(c.name + '*', {exact:true}).fill('Second SL');
            assert.ok(await duplicate.isVisible());
            await add.click();
            await tax.locator('input:focus[aria-invalid=true]').waitFor();
            await panel.getByLabel(c.name + '*', {exact:true}).fill('Third SL');
            assert.equal(await panel.getByText(c.added, {exact: true}).count(), 0);
            await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0456');
            await page.route('**/api/account/businesses', async route => { assert.ok((await route.fetch()).ok()); await route.abort(); }, {times:1});
            await add.click(); await registration.getByRole('alert').waitFor();
            await add.click();
            await panel.getByRole('status').getByText(c.added, {exact: true}).waitFor();
            assert.equal(await registration.count(), 0);
            await open.click();
            assert.equal(await panel.getByLabel(c.name + '*', {exact: true}).inputValue(), '');
            assert.equal(await panel.getByLabel(c.tax + '*', {exact: true}).inputValue(), '');
            await panel.getByRole('dialog').screenshot({path: new URL('../dist/registration-added.png', import.meta.url).pathname});
            assert.equal(writes, 5);
            assert.equal(await registration.locator('[name="organisationId"]').count(), 0);
            await page.keyboard.press('Escape');
            await panel.getByRole('link', {name: 'Second SL'}).click();
            await page.getByRole('button', {name: 'Transfer business'}).click();
            await page.getByLabel('Recipient email*', {exact: true}).fill('recipient@example.test');
            await page.getByRole('button', {name: 'Continue', exact: true}).click();
            const names = page.locator('.action-window strong');
            await names.filter({hasText: 'Second SL'}).waitFor();
            assert.deepEqual(await names.allTextContents(), ['Second SL']);
            await page.keyboard.press('Escape');
            panel = page.getByRole('region', {name:'Second SL',exact:true});
          }
          if (await registration.count()) await page.keyboard.press('Escape');
          await panel.getByRole('dialog').waitFor({state:'hidden'});
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await panel.screenshot({path: new URL(`../dist/account-businesses-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
          if (locale === 'es' && colorScheme === 'dark' && width === 1280) {
            await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1', [owner.accountId]);
            await Promise.all([
              page.waitForResponse(response => response.url().endsWith('/api/account/businesses') && response.ok()),
              page.reload(),
            ]);
            panel = page.getByRole('region',{name:'Negocio',exact:true});
            await panel.getByText('Todavía no tienes negocios.', {exact: true}).waitFor();
            assert.equal(await panel.locator('a, wt-button').count(), 0);
          }
        } finally {
          await context.close();
        }
      });
    }
  } finally {
    await f.close();
  }
});
