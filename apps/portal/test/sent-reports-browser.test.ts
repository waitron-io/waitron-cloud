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
  const installationRateKey = createHmac('sha256', Buffer.from(f.db.rateKey, 'hex'))
   .update(JSON.stringify(['installation-account', box.accountId])).digest('hex');
  const allIpKey = createHmac('sha256', Buffer.from(f.db.rateKey, 'hex'))
   .update(JSON.stringify(['all-ip', '127.0.0.1'])).digest('hex');
  for (const {locale, colorScheme, width} of layouts) {
   // Each screenshot layout gets its own request budget.
   if (screenshots) await f.db.pool.query('DELETE FROM account_rate_limits WHERE key IN ($1,$2,$3)', [sentReportsRateKey, allIpKey, installationRateKey]);
   const label = locale === 'en' ? 'Sent reports' : 'Informes enviados';
   await page.setViewportSize({width, height: 900});
   await page.emulateMedia({colorScheme});
   await page.goto(f.origin + '/account');
   await page.goto(f.origin + '/account/venues#lang=' + locale);
   const c = translations[locale];
   const list = '**/api/account/sent-reports/list';
   let fail!: () => void;
   const hold = new Promise<void>(resolve => {fail = resolve;});
   const first = page.waitForRequest(list);
   await page.route(list, async route => {await hold; await route.fulfill({status: 503});}, {times: 1});
   await openVenueSection(page,'reports');
   assert.equal(await page.getByRole("button",{name:label,exact:true}).count(),0);
   const region = page.getByRole('region', {name: label, exact: true}).and(page.locator('.sent-reports'));
   const heading = page.getByRole('heading', {name: label, exact: true});
   assert.equal(await heading.count(), 1);
   assert.equal(await heading.evaluate(node => node.tagName === 'H1' && node === document.activeElement), true);
   const refresh = page.locator('.restaurant-title wt-button');
   await first;
   assert.equal(await region.innerText(), '');
   const picture = async (state: string) => {
    if (screenshots) await page.screenshot({path: `${screenshots}/${state}-${locale}-${colorScheme}-${width}.png`});
   };
   if (!statusSaved || screenshots && width === 390) {
    await region.locator('wt-placeholder').first().waitFor();
    await region.getByText(c.historyWaiting).waitFor();
    await picture('waiting');
   }
   fail();
   await region.getByText(locale === 'en' ? 'Sent reports could not be loaded.' : 'No se pudieron cargar los informes enviados.').waitFor();
   await picture('failed');
   assert.equal(await region.evaluate(el => !!el.closest('wt-card')), false);
   await page.route(list, route => route.fulfill({json: {venueId: box.venueId, reports: [], nextCursor: null}}), {times: 1});
   await region.getByRole('button', {name: c.historyRetry}).click();
   await region.getByText(c.noSentReports).waitFor();
   assert.equal(await region.getByRole('button').count(), 0);
   await picture('empty');
   const newest = (long = false) => page.route(list, async route => {
    const response = await route.fetch();
    const data = await response.json();
    if (long) data.reports = Array.from({length: 50}, (_, i) => ({...data.reports[i % 3], reportId: randomUUID()}));
    await route.fulfill({response, json: {...data, nextCursor: 'older'}});
   }, {times: 1});
   await newest();
   await refresh.click();
   await region.getByRole('button', {name: c.olderSentReports, disabled: false}).waitFor();
   await picture('several');
   const retry = region.getByRole('button', {name: c.historyRetry});
   const older = region.getByRole('button', {name: c.olderSentReports, disabled: false});
   const olderPage = () => page.route(list, route => route.fulfill({json: {
    venueId: box.venueId, reports: [], nextCursor: null,
   }}), {times: 1});
   await page.route(list, route => route.abort(), {times: 1});
   await older.click();
   await region.getByText(c.historyOffline).waitFor();
   assert.equal(await region.locator('wt-card .first-read-notice.inline').getByRole('button', {name: c.historyRetry}).count(), 1);
   await olderPage();
   const retried = page.waitForRequest(list);
   await retry.click();
   assert.equal((await retried).postDataJSON().cursor, 'older');
   await region.getByText(c.noSentReports).waitFor();
   await newest(true);
   await refresh.click();
   await older.waitFor();
   await page.route(list, route => route.fulfill({status: 503}), {times: 1});
   await older.click();
   await retry.waitFor();
   assert.equal(await region.getByText(locale === 'en' ? 'Older reports could not be loaded.' : 'No se pudieron cargar los informes anteriores.').count(), 1);
   await picture('older-failed');
   await newest();
   await refresh.click();
   await older.waitFor();
   await olderPage();
   await older.click();
   await region.getByText(c.noSentReports).waitFor();
   await newest();
   await refresh.click();
   await older.waitFor();
   await page.route(list, route => route.fulfill({status: 503}), {times: 1});
   await page.route('**/api/account/installations', route => route.fulfill({status: 503}), {times: 1});
   await refresh.click();
   await region.getByText(c.sentReportsFailed).waitFor();
   await retry.waitFor();
   assert.equal(await region.locator('li').count(), 3);
   await picture('refresh-failed');
   await retry.click();
   await retry.waitFor({state: 'hidden'});
   await region.getByRole('button', {name: /1\.2\.3/, disabled: false}).waitFor();
   assert.equal(await page.getByText(c.unavailable, {exact: true}).count(), 0);
   if (!statusSaved) {
    await region.getByRole('button', {name: /1\.2\.3.*Open/}).waitFor();
    await f.db.pool.query("UPDATE installation_error_reports SET bug_status='fixed',fixed_version='1.2.4' WHERE installation_id=$1 AND operation_id=$2",
     [box.installationId, reportId]);
    await refresh.click();
    await region.getByRole('button', {name: /Fixed in version/}).waitFor();
    await page.route('**/api/account/logout', route => route.fulfill({status: 503}), {times: 1});
    await openAccountMenu(page);
    await page.getByRole('button', {name: translations.en.signout, exact: true}).click();
    await page.getByText(translations.en.logoutFailed, {exact: true}).waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#account-menu:popover-open").waitFor({state: "detached"});
    statusSaved = true;
   }
   const item = region.getByRole('button', {disabled: false, name: locale === 'en' ? /1\.2\.3.*Fixed in version 1\.2\.4/ : /1\.2\.3.*Corregido en la versión 1\.2\.4/});
   await item.waitFor();
   const reportList = region.getByRole('list');
   assert.equal(await reportList.getByRole('listitem').first().evaluate(row => getComputedStyle(row).listStyleType),
    'none', 'Sent reports should use the same marker-free list as Activity history');
   await page.route('**/api/account/sent-reports/read', route => route.fulfill({status: 503}), {times: 1});
   await item.focus();
   await page.keyboard.press('Enter');
   await region.getByText(locale === 'en' ? 'The report could not be loaded.' : 'No se pudo cargar el informe.').waitFor();
   assert.equal(await retry.evaluate(el => el.matches(':focus-within')), true);
   await retry.click();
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
   await page.locator('main a.tap-link[href="/account/venues/' + box.venueId + '"]').press('Enter');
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
