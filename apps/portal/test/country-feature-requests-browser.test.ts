import {openVenueSection} from './open-venue-section.ts';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createSession} from '@waitron-cloud/identity';
import {transaction} from '@waitron-cloud/registration';
import {connectedVenue} from '../../../packages/translation/test/fixtures.ts';
import {contextSignIn, mailFor, startPortalFixture} from './fixtures.ts';

test('an owner votes on a signed suggestion and an operator hides it from the country list', async () => {
 const operator = randomUUID();
 const operatorEmail = `operator-${operator}@example.test`;
 const f = await startPortalFixture(undefined, undefined, undefined, undefined, false,
  undefined, {id: operator, venues: true}, undefined, {code: 'ES', planMode: 'test-venue-levels'});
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
   await page.goto(f.origin + '/account/venues#lang=' + locale);await openVenueSection(page,'requests');
   await page.getByRole('button', {name: label, exact: true}).press('Enter');
   await page.getByRole('heading', {name: suggestion.title, exact: true}).waitFor();
   const item = page.getByRole('listitem').filter({has: page.getByRole('heading', {name: suggestion.title, exact: true})});
   assert.equal(await item.locator('p').textContent(), suggestion.description);
   assert.equal(await item.locator('em').count(), 0);
   if (screenshots) {
    await item.getByRole('button', {name: locale === 'en' ? /^Comments/ : /^Comentarios/}).press('Enter');
    await item.getByRole('textbox', {name: locale === 'en' ? 'Comment' : 'Comentario', exact: true}).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('article.installation').screenshot({path: `${screenshots}/${locale}-${colorScheme}-${width}.png`});
   }
   await page.getByRole('button', {name: locale === 'en' ? 'Close' : 'Cerrar', exact: true}).press('Enter');
  }
  await page.goto(f.origin + '/account/venues#lang=en');await openVenueSection(page,'requests');
  await page.getByRole('button', {name: 'Feature requests', exact: true}).click();
  await page.getByRole('button', {name: /^Vote/}).click();
  await page.getByText('1 vote', {exact: true}).waitFor();
  await page.getByText('Voted', {exact: true}).waitFor();

  const comment = 'Keep <em>all</em> the shortcuts.';
  await page.getByRole('button', {name: /^Comments/}).click();
  const field = page.getByRole('textbox', {name: 'Comment', exact: true});
  const post = page.getByRole('button', {name: 'Post comment', exact: true});
  await field.fill('   ');
  await post.click();
  await page.getByText('Enter a comment of up to 2,000 characters.', {exact: true}).waitFor();
  await field.fill(comment);
  const commentPath = '**/api/account/country-feature-requests/comments/post';
  await page.route(commentPath, route => route.fulfill({status: 503, json: {error: 'unavailable'}}), {times: 1});
  await post.click();
  await page.getByRole('alert').waitFor();
  assert.equal(await field.inputValue(), comment);
  assert.equal(await field.evaluate(element => element.matches(':focus')), true, 'failed post leaves focus on the comment');
  await post.click();
  const commentText = page.getByText(comment, {exact: true});
  await commentText.waitFor();
  assert.equal(await field.inputValue(), '');
  assert.equal(await field.evaluate(element => element.matches(':focus')), true, 'successful post leaves focus on the comment');
  assert.equal(await field.getAttribute('dir'), 'auto');
  assert.equal(await commentText.locator('em').count(), 0);

  const peer = await connectedVenue(f.db, f.issuer, f.origin);
  const peerEmail = (await f.db.pool.query('SELECT email FROM cloud_credentials WHERE account_id=$1', [peer.accountId])).rows[0].email;
  const peerContext = await f.browser.newContext();
  assert.equal((await contextSignIn(f, peerContext, peerEmail, 'A long enough test password')).status(), 200);
  const peerPage = await peerContext.newPage();
  peerPage.setDefaultTimeout(7000);
  const readComments = async () => {
   await peerPage.goto(f.origin + '/account/venues#lang=en');await openVenueSection(peerPage,'requests');
   await peerPage.getByRole('button', {name: 'Feature requests', exact: true}).click();
   await peerPage.getByRole('button', {name: /^Comments/}).click();
  };
  await readComments();
  await peerPage.getByText(comment, {exact: true}).waitFor();

  await f.db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [operator]);
  await f.db.pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
   VALUES($1,$2,'synthetic',clock_timestamp())`, [operator, operatorEmail]);
  const actor = await transaction(f.db.pool, client => createSession(client, operator));
  const staff = await f.browser.newContext();
  await staff.addCookies([{name: 'cloud_session', value: actor.token, url: f.origin, httpOnly: true},
   {name: 'cloud_csrf', value: actor.csrfToken, url: f.origin}]);
  const staffPage = await staff.newPage();
  staffPage.setDefaultTimeout(7000);
  for (const {locale, colorScheme, width} of layouts) {
   const title = locale === 'en' ? 'Feature requests' : 'Sugerencias';
   await staffPage.setViewportSize({width, height: 900});
   await staffPage.emulateMedia({colorScheme});
   await staffPage.goto(f.origin + '/operator/venues#lang=' + locale);
   await staffPage.getByRole('button', {name: title, exact: true}).click();
   await staffPage.getByRole('heading', {name: suggestion.title, exact: true}).waitFor();
   if (screenshots) {
    await staffPage.getByRole('button', {name: locale === 'en' ? /^Comments/ : /^Comentarios/}).press('Enter');
    await staffPage.getByText(comment, {exact: true}).waitFor();
    assert.ok(await staffPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await staffPage.locator('main').screenshot({path: `${screenshots}/operator-${locale}-${colorScheme}-${width}.png`});
    await staffPage.getByRole('button', {name: locale === 'en' ? /^Hide comment/ : /^Ocultar comentario/}).press('Enter');
    assert.ok(await staffPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await staffPage.locator('main').screenshot({path: `${screenshots}/confirm-${locale}-${colorScheme}-${width}.png`});
   }
  }
  await staffPage.goto(f.origin + '/operator/venues#lang=en');
  await staffPage.getByRole('button', {name: 'Feature requests', exact: true}).click();
  await staffPage.getByRole('button', {name: /^Hide suggestion/}).click();
  await staffPage.getByRole('button', {name: 'Cancel', exact: true}).click();
  await staffPage.getByRole('heading', {name: suggestion.title, exact: true}).waitFor();
  await staffPage.getByRole('button', {name: /^Hide suggestion/}).click();
  const confirm = staffPage.getByRole('button', {name: 'Confirm hide', exact: true});
  await confirm.click();
  const proof = staffPage.locator('#action-proof-heading');
  await proof.waitFor();
  await staffPage.getByRole('button', {name: 'Email a code', exact: true}).click();
  const input = staffPage.locator('wt-input[name=actionProofCode] input');
  await input.waitFor();
  await f.drainMail();
  const mail = await mailFor(operatorEmail, 'Your Waitron Cloud verification code', f.mailEvidence);
  const code = mail.match(/^([0-9]{6})$/m)?.[1];
  assert.ok(code);
  await input.fill(code);
  await staffPage.locator('#action-proof-verify').click();
  await proof.waitFor({state: 'detached'});
  await staffPage.getByRole('button', {name: 'Cancel', exact: true}).click();
  await staffPage.getByRole('button', {name: /^Comments/}).click();
  await staffPage.getByText(comment, {exact: true}).waitFor();
  await staffPage.getByRole('button', {name: /^Hide comment/}).click();
  await confirm.click();
  await staffPage.getByText('No comments yet.', {exact: true}).waitFor();
  await readComments();
  await peerPage.getByText('No comments yet.', {exact: true}).waitFor();
  await peerPage.getByText('1 vote', {exact: true}).waitFor();
  await staffPage.getByRole('button', {name: /^Hide suggestion/}).click();
  await confirm.click();
  await staffPage.getByRole('heading', {name: suggestion.title, exact: true}).waitFor({state: 'detached'});
  await page.reload();
  await page.getByRole('button', {name: 'Feature requests', exact: true}).click();
  await page.getByText('No feature requests in this country yet.', {exact: true}).waitFor();
 } finally {
  await f.close();
 }
});
