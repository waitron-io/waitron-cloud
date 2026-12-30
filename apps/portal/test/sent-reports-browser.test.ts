import {openAccountMenu} from './open-account-menu.ts';
import {openVenueSection} from './open-venue-section.ts';
import assert from 'node:assert/strict';
import {createHash, createHmac, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {connectedVenue} from '../../../packages/translation/test/fixtures.ts';
import {completeBrowserEmail, startPortalFixture} from './fixtures.ts';
import {translations} from '../src/locale.ts';

test('an owner sees refreshed bug status and opens exact signed reports from the venue card', async () => {
 const f = await startPortalFixture(undefined, undefined, undefined, undefined, false,
  undefined, undefined, undefined, {code: 'ES', planMode: 'test-venue-levels'});
 try {
  const box = await connectedVenue(f.db, f.issuer, f.origin);
  const email = (await f.db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1', [box.accountId])).rows[0].email;
  const reportId = randomUUID();
  const original = JSON.stringify({version: '1.2.3', time: Date.now(), logs: [],
   details: {device: 'till', equipment: ['printer'], upgradedAt: null, hosting: 'on_prem'}}, null, 2) + '\n';
  const later = JSON.stringify({reportId, description: 'Paper jam\n<em>plain text</em>\n' + 'Á'.repeat(210), time: Date.now()}) + '\n';
  const suggestion = {title: '  Atajos de teclado  ', description: ' \n Deja <em>las teclas</em> visibles.\n' + 'Á'.repeat(210) + ' \t'};
  const featureBody = JSON.stringify(suggestion, null, 2) + '\n';
  for (const [action, body, operationId, kind] of [
   ['staff-report', original, reportId, undefined], ['staff-description', later, randomUUID(), undefined],
   ['staff-report', featureBody, randomUUID(), 'feature-request'],
  ] as const) {
   const signed = box.proof(action, {version: 1, bodySha256: createHash('sha256').update(body).digest('hex'),
    bodyBytes: Buffer.byteLength(body), ...(kind ? {kind} : {})}, operationId, box.lease);
   const reply = await fetch(f.origin + '/api/installations/' + action, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({...signed, body})});
   assert.equal(reply.status, 200, await reply.clone().text());
  }
  const automatic = {code: 'storage.disk_full', source: 'disk.ts#write', time: Date.now(), version: '2.3.4', count: 1, logs: []};
  const automaticBody = JSON.stringify(automatic);
  const automaticSend = await fetch(f.origin + '/api/installations/error-report', {
   method: 'POST', headers: {'content-type': 'application/json'},
   body: JSON.stringify(box.proof('error-report', automatic, randomUUID(), box.lease)),
  });
  assert.equal(automaticSend.status, 200, await automaticSend.clone().text());
  const context = await f.browser.newContext({locale: 'en', colorScheme: 'light', viewport: {width: 390, height: 844}});
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  await page.goto(f.origin + '/login#lang=en');
  await page.getByLabel(translations.en.email).fill(email);
  await page.locator('input[name=password]').fill('A long enough test password');
  await page.getByRole('button', {name: translations.en.login, exact: true}).click();
  await completeBrowserEmail(f, page, email, 'en');
  await page.waitForURL(f.origin + '/account/venues/' + box.venueId);

  let statusSaved = false;
  let compared = false;
  const screenshots = process.env.SENT_REPORTS_SCREENSHOTS;
  const layouts = screenshots
   ? (['en', 'es'] as const).flatMap(locale => (['light', 'dark'] as const).flatMap(colorScheme => [390, 1280].map(width => ({locale, colorScheme, width}))))
   : [{locale: 'en', colorScheme: 'light', width: 390} as const];
  const sentReportsRateKey = createHmac('sha256', Buffer.from(f.db.rateKey, 'hex'))
   .update(JSON.stringify(['sent-reports-account', box.accountId])).digest('hex');
  for (const {locale, colorScheme, width} of layouts) {
   // Each screenshot layout gets its own request budget.
   if (screenshots) await f.db.pool.query('DELETE FROM account_rate_limits WHERE key=$1', [sentReportsRateKey]);
   const label = locale === 'en' ? 'Sent reports' : 'Informes enviados';
   await page.setViewportSize({width, height: 900});
   await page.emulateMedia({colorScheme});
   await page.goto(f.origin + '/account');
   await page.goto(f.origin + '/account/venues#lang=' + locale);await openVenueSection(page,'reports');
   assert.equal(await page.getByRole("button",{name:label,exact:true}).count(),0);
   const region = page.getByRole('region', {name: label, exact: true});
   const heading = page.getByRole('heading', {name: label, exact: true});
   assert.equal(await heading.count(), 1);
   assert.equal(await heading.evaluate(node => node.tagName === 'H1' && node === document.activeElement), true);
   if (!statusSaved) {
    await region.getByRole('button', {name: /1\.2\.3.*Open/}).waitFor();
    await f.db.pool.query("UPDATE installation_error_reports SET bug_status='fixed',fixed_version='1.2.4' WHERE installation_id=$1 AND operation_id=$2",
     [box.installationId, reportId]);
    await region.getByRole('button', {name: 'Refresh', exact: true}).click();
    await region.getByRole('button', {name: /Fixed in version/}).waitFor();
    await page.route('**/api/account/logout', route => route.fulfill({status: 503}), {times: 1});
    await openAccountMenu(page);
    await page.getByRole('button', {name: translations.en.signout, exact: true}).click();
    await page.getByText(translations.en.logoutFailed, {exact: true}).waitFor();
    statusSaved = true;
   }
   const item = region.getByRole('button', {name: locale === 'en' ? /1\.2\.3.*Fixed in version 1\.2\.4/ : /1\.2\.3.*Corregido en la versión 1\.2\.4/});
   await item.waitFor();
   const reportList = region.getByRole('list');
   assert.equal(await reportList.getByRole('listitem').first().evaluate(row => getComputedStyle(row).listStyleType),
    'none', 'Sent reports should use the same marker-free list as Activity history');
   await item.focus();
   await page.keyboard.press('Enter');
   await region.locator('pre').nth(1).waitFor();
   assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H3');
   assert.deepEqual(await region.locator('pre').allTextContents(), [original, later]);
   assert.equal(await region.locator('pre em').count(), 0);
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
   if (screenshots) await region.screenshot({path: `${screenshots}/${locale}-${colorScheme}-${width}.png`});
   const suggestionButton = region.getByRole('button', {name: locale === 'en' ? /Feature suggestion/ : /Sugerencia/});
   await suggestionButton.press('Enter');
   await region.getByRole('heading', {name: locale === 'en' ? 'Title' : 'Título', exact: true}).waitFor();
   assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H3');
   assert.deepEqual(await region.locator('pre').allTextContents(), [suggestion.title, suggestion.description]);
   assert.equal(await region.locator('pre em').count(), 0);
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
   if (screenshots) await region.screenshot({path: `${screenshots}/feature-${locale}-${colorScheme}-${width}.png`});
   const automaticButton = region.getByRole('button', {
    name: locale === 'en' ? /Automatic report.*2\.3\.4$/ : /Informe automático.*2\.3\.4$/,
   });
   await automaticButton.press('Enter');
   await region.getByRole('heading', {name: locale === 'en' ? 'Report' : 'Informe', exact: true}).waitFor();
   assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H3');
   assert.deepEqual(await region.locator('pre').allTextContents(), [automaticBody]);
   assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
   if (screenshots) await region.screenshot({path: `${screenshots}/automatic-${locale}-${colorScheme}-${width}.png`});
   await region.getByRole('button', {name: locale === 'en' ? 'Close' : 'Cerrar', exact: true}).press('Enter');
   await page.waitForURL(f.origin + '/account/venues/' + box.venueId);
   assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'H1');
   if (!compared) {
    await openVenueSection(page,'requests');
    await page.getByRole('button', {name: 'Feature requests', exact: true}).press('Enter');
    const country = page.locator('.country-feature-requests');
    const item = country.getByRole('listitem');
    assert.deepEqual([await item.getByRole('heading').textContent(), await item.locator('p').textContent()],
     [suggestion.title.trim(), suggestion.description.trim()]);
    await country.getByRole('button', {name: 'Close', exact: true}).press('Enter');
    compared = true;
   }

  }
 } finally {
  await f.close();
 }
});
