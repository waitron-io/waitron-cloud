import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {connectedVenue} from '../../../packages/translation/test/fixtures.ts';
import {contextSignIn, startPortalFixture} from './fixtures.ts';

test('a test venue owner sees a signed box suggestion under Feature requests', async () => {
 const f = await startPortalFixture(undefined, undefined, undefined, undefined, false,
  undefined, undefined, undefined, {code: 'ES', planMode: 'test-venue-levels'});
 try {
  const box = await connectedVenue(f.db, f.issuer, f.origin);
  const email = (await f.db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1', [box.accountId])).rows[0].email;
  const suggestion = {title: 'Show keyboard shortcuts', description: 'Keep <em>the keys</em> visible.\n' + 'Á'.repeat(120)};
  const body = JSON.stringify(suggestion);
  const signed = box.proof('staff-report', {version: 1, kind: 'feature-request',
   bodySha256: createHash('sha256').update(body).digest('hex'), bodyBytes: Buffer.byteLength(body)}, randomUUID(), box.lease);
  const response = await fetch(f.origin + '/api/installations/staff-report', {method: 'POST',
   headers: {'content-type': 'application/json'}, body: JSON.stringify({...signed, body})});
  assert.equal(response.status, 200, await response.clone().text());

  const context = await f.browser.newContext({locale: 'en', colorScheme: 'light', viewport: {width: 390, height: 900}});
  const login = await contextSignIn(f, context, email, 'A long enough test password');
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const screenshots = process.env.COUNTRY_FEATURE_REQUESTS_SCREENSHOTS;
  const layouts = screenshots
   ? (['en', 'es'] as const).flatMap(locale => (['light', 'dark'] as const).flatMap(colorScheme => [390, 1280].map(width => ({locale, colorScheme, width}))))
   : [{locale: 'en', colorScheme: 'light', width: 390} as const];
  for (const {locale, colorScheme, width} of layouts) {
   const label = locale === 'en' ? 'Feature requests' : 'Sugerencias';
   await page.setViewportSize({width, height: 900});
   await page.emulateMedia({colorScheme});
   await page.goto(f.origin + '/account/venues#lang=' + locale);
   await page.getByRole('button', {name: label, exact: true}).press('Enter');
   await page.getByRole('heading', {name: suggestion.title, exact: true}).waitFor();
   const item = page.getByRole('listitem').filter({has: page.getByRole('heading', {name: suggestion.title, exact: true})});
   assert.equal(await item.locator('p').textContent(), suggestion.description);
   assert.equal(await item.locator('em').count(), 0);
   if (screenshots) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('article.installation').screenshot({path: `${screenshots}/${locale}-${colorScheme}-${width}.png`});
   }
   await page.getByRole('button', {name: locale === 'en' ? 'Close' : 'Cerrar', exact: true}).press('Enter');
  }
 } finally {
  await f.close();
 }
});
