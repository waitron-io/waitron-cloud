import {SignupStore} from '@waitron-cloud/registration';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {test} from 'node:test';
import {prepareConnectionProof} from '../../../packages/registration/test/fixtures/action-proof.ts';
import {contextSignIn, startPortalFixture} from './fixtures.ts';

const copy = {
  en: {section: 'Your businesses', name: 'Legal business name', country: 'Country', tax: 'Tax ID', spain: 'Spain', added: 'Business added.', refused: 'This country is not available.',
    register: 'Add business', rename: 'Name for all your businesses', save: 'Save name'},
  es: {section: 'Tus negocios', name: 'Nombre legal del negocio', country: 'País', tax: 'NIF', spain: 'España', added: 'Negocio añadido.', refused: 'Este país no está disponible.',
    register: 'Añadir negocio', rename: 'Nombre para todos tus negocios', save: 'Guardar nombre'},
};

test('Account owners can register a business and rename the group', async t => {
  const f = await startPortalFixture();
  const password = 'A long enough business password';
  const email = 'business-owner@example.test';
  try {
    const signup = new SignupStore(f.db.pool, f.db.outbox);
    await signup.request(email);
    const {token} = await signupVerification(f.db, email);
    const owner = await signup.complete(token, {password, organisationName: 'Café Group', legalBusinessName: 'First SL', countryCode: 'ES'});
    await f.db.pool.query('INSERT INTO legal_businesses (id,organisation_id,name,country_code,tax_number) VALUES (gen_random_uuid(),$1,$2,$3,$4)',
      [owner.organisationId, 'Second SL', 'ES', 'ES-0123']);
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
          await page.goto(f.origin + '/account/settings#lang=' + locale);
          const panel = page.getByRole('region', {name: c.section});
          await panel.getByText('First SL', {exact: true}).waitFor();
          await panel.getByText('Second SL', {exact: true}).waitFor();
          await panel.getByText('ES-0123', {exact: true}).waitFor();
          assert.equal(await panel.getByRole('heading', {name: c.register, exact: true}).count(), 1);
          assert.deepEqual(await panel.locator('dl.details').first().locator('dt').allTextContents(), [c.tax, c.country]);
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
          const rename = panel.getByRole('form', {name: new RegExp(c.rename)});
          await rename.getByLabel(c.rename + '*', {exact: true}).fill('New\tGroup');
          await rename.getByRole('button', {name: c.save}).click();
          const nameError = rename.getByRole('alert');
          await panel.getByRole('alert').waitFor();
          assert.equal(await nameError.count(), 1);
          assert.ok(await nameError.evaluate(line => line.matches(':focus')));
          await rename.screenshot({path: new URL(`../dist/rename-refused-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
          await panel.getByLabel(c.name + '*', {exact: true}).fill('Third SL');
          await panel.getByLabel(c.name + '*', {exact: true}).press('Enter');
          assert.equal(await registration.locator('#business-tax-number input:focus[aria-invalid=true]').count(), 1);
          assert.equal(writes, 1);
          await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0456');
          assert.deepEqual(await registration.locator('dt, dd').allTextContents(), [c.country, c.spain]);
          assert.equal(await registration.locator('select').count(), 0);
          await page.route('**/api/account/businesses', route => route.fulfill({status: 400, json: {error: 'country_unavailable'}}), {times: 1});
          const sent = page.waitForRequest(request => request.url().endsWith('/api/account/businesses') && request.method() === 'POST');
          await panel.getByRole('button', {name: c.register, exact: true}).click();
          assert.equal((await sent).postDataJSON().countryCode, 'ES');
          const countryError = registration.getByRole('alert');
          await countryError.waitFor();
          assert.equal(writes, 2);
          assert.equal(await panel.getByLabel(c.name + '*', {exact: true}).inputValue(), 'Third SL');
          assert.equal(await panel.getByLabel(c.tax + '*', {exact: true}).inputValue(), 'ES-0456');
          assert.equal(await nameError.count(), 0);
          assert.equal((await countryError.textContent())?.trim(), c.refused);
          assert.equal(await countryError.count(), 1);
          assert.ok(await countryError.evaluate(line => {
            const box = line.getBoundingClientRect();
            return line.matches(':focus') && box.top >= 0 && box.bottom <= innerHeight;
          }), 'a refused registration holds keyboard focus inside the visible page');
          await registration.screenshot({path: new URL(`../dist/registration-refused-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
          if (locale === 'en' && colorScheme === 'light' && width === 390) {
            await registration.getByText('Café Group', {exact: true}).waitFor();
            await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0123');
            await panel.getByRole('button', {name: c.register, exact: true}).click();
            await panel.getByText('These details conflict with an existing registration.', {exact: true}).waitFor();
            assert.equal(await panel.getByText(c.added, {exact: true}).count(), 0);
            await panel.getByLabel(c.tax + '*', {exact: true}).fill('ES-0456');
            await panel.getByRole('button', {name: c.register, exact: true}).click();
            await panel.getByText('Third SL', {exact: true}).waitFor();
            await registration.getByRole('status').getByText(c.added, {exact: true}).waitFor();
            assert.equal(await panel.getByLabel(c.name + '*', {exact: true}).inputValue(), '');
            assert.equal(await panel.getByLabel(c.tax + '*', {exact: true}).inputValue(), '');
            await registration.screenshot({path: new URL('../dist/registration-added.png', import.meta.url).pathname});
            await panel.getByLabel(c.rename + '*', {exact: true}).fill('Renamed Group');
            await panel.getByLabel(c.rename + '*', {exact: true}).press('Enter');
            await panel.getByRole('heading', {name: 'Renamed Group', exact: true}).waitFor();
            assert.equal(await panel.getByText(c.added, {exact: true}).count(), 0);
            await page.locator('#owner-transfer-section').locator('option').filter({hasText: /^Renamed Group$/}).waitFor({state: 'attached'});
            assert.equal(writes, 5);
            await f.db.pool.query('UPDATE organisations SET name=NULL WHERE id=$1', [owner.organisationId]);
            await page.reload();
            await panel.getByRole('heading', {name: 'Unnamed', exact: true}).waitFor();
            assert.equal(await registration.getByText('Unnamed', {exact: true}).count(), 0);
            assert.equal(await registration.locator('input[name="organisationId"]').inputValue(), owner.organisationId);
          }
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await panel.screenshot({path: new URL(`../dist/account-businesses-${locale}-${colorScheme}-${width}.png`, import.meta.url).pathname});
          if (locale === 'es' && colorScheme === 'dark' && width === 1280) {
            await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1', [owner.accountId]);
            await Promise.all([
              page.waitForResponse(response => response.url().endsWith('/api/account/businesses') && response.ok()),
              page.reload(),
            ]);
            await panel.waitFor({state: 'hidden'});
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
