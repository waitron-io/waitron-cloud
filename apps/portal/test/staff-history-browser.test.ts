import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {recordSecurityAuditEvent, SignupStore, transaction, type SecurityAuditInput} from '@waitron-cloud/registration';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import {contextSignIn, startPortalFixture} from './fixtures.ts';

const examples = [
 ['pairing.cloud_approved', 'account', 'pairing_request', 'Cloud pairing approved'],
 ['pairing.local_approved', 'local_authority', 'pairing_request', 'Local pairing approved'],
 ['installation.credentials_renewed', 'installation', 'installation', 'Box credentials renewed'],
 ['installation.revoked', 'account', 'installation', 'Box access revoked'],
 ['recovery.approved', 'account', 'recovery', 'Recovery approved'],
 ['replacement.approved', 'account', 'replacement', 'Replacement approved'],
 ['support.granted', 'account', 'support_grant', 'Support access approved'],
 ['support.revoked', 'account', 'support_grant', 'Support access revoked'],
 ['support.accessed', 'platform_account', 'support_grant', 'Waitron support used its access'],
 ['venue.viewed', 'platform_account', 'venue', 'Venue viewed'],
 ['venue.address_lookup_stopped', 'platform_account', 'venue', 'Address suggestions stopped'],
 ['venue.address_lookup_allowed', 'platform_account', 'venue', 'Address suggestions allowed'],
 ['venue.paid_mail_resumed', 'installation', 'venue', 'Paid email service resumed'],
 ['feature_request.hidden', 'platform_account', 'feature_request', 'Feature request hidden'],
 ['feature_request_comment.hidden', 'platform_account', 'feature_request_comment', 'Feature request comment hidden'],
 ['installation.staff_reports_read', 'platform_account', 'installation', 'Reports and diagnostics viewed'],
 ['installation.staff_reports_listed', 'platform_account', 'installation', 'Sent reports listed'],
 ['installation.bug_status_changed', 'platform_account', 'installation', 'Sent report status changed',
  {reportVersion: '1.2.3', status: 'fixed', fixedVersion: '1.2.4'}],
 ['installation.bug_status_changed', 'platform_account', 'installation', 'Sent report status changed',
  {reportVersion: '1.2.2', status: 'open', fixedVersion: null}],
 ['installation.bug_status_change_refused', 'platform_account', 'installation', 'Sent report status change refused'],
 ['account.email_displayed', 'platform_account', 'account', 'Account email shown'],
 ['venue.address_lookup_refused', 'platform_account', 'venue', 'Address suggestion change refused'],
 ['venue.paid_mail_resume_refused', 'platform_account', 'venue', 'Paid email resume refused'],
 ['feature_request.hide_refused', 'platform_account', 'feature_request', 'Refused to hide a feature request'],
 ['feature_request_comment.hide_refused', 'platform_account', 'feature_request_comment', 'Refused to hide a feature request comment'],
 ['venue.view_refused', 'platform_account', 'venue', 'Venue view refused'],
 ['backup.downloaded', 'account', 'venue', 'Backup downloaded'],
 ['backup.deleted', 'account', 'backup', 'Backup deletion requested'],
] as const satisfies readonly [
 SecurityAuditInput['type'], SecurityAuditInput['actorKind'], SecurityAuditInput['subjectKind'], string,
 SecurityAuditInput['bugStatusChange']?,
][];

test('an owner reads staff history without a connected box', async () => {
 const f = await startPortalFixture();
 const email = 'history-owner@example.test', password = 'A long enough staff history password';
 try {
  const signup = new SignupStore(f.db.pool, f.db.outbox);
  await signup.request(email);
  const {token} = await signupVerification(f.db, email);
  const owner = await signup.complete(token, {password, organisationName: 'Café Group', legalBusinessName: 'First SL', countryCode: 'ES'});
  const venueId = randomUUID(), emptyOrg = randomUUID(), receipt = randomUUID();
  await f.db.pool.query("INSERT INTO venues (id,organisation_id,legal_business_id,environment,display_name) SELECT $1,organisation_id,id,'test','Harbour' FROM legal_businesses WHERE organisation_id=$2", [venueId, owner.organisationId]);
  await f.db.pool.query("INSERT INTO organisations (id,name) VALUES ($1,'Empty Group')", [emptyOrg]);
  await f.db.pool.query('INSERT INTO organisation_memberships (account_id,organisation_id,is_owner,can_register_venues) VALUES ($1,$2,true,false)', [owner.accountId, emptyOrg]);
  const recorded = await transaction(f.db.pool, async client => {
   const rows = [];
   for (const [type, actorKind, subjectKind, label, bugStatusChange] of examples) {
    const actorId = type === 'pairing.cloud_approved' ? owner.accountId : actorKind === 'local_authority' ? receipt : randomUUID();
    const subjectId = subjectKind === 'venue' ? venueId : subjectKind === 'account' ? owner.accountId : randomUUID();
    const row = await recordSecurityAuditEvent(client, {
     organisationId: owner.organisationId, venueId: type === 'pairing.cloud_approved' ? null : venueId,
     type, actorKind, actorId,
     subjectKind, subjectId,
     sourceId: randomUUID(),
     ...(bugStatusChange ? {bugStatusChange} : {}),
    });
    rows.push({...row, type, actorId, subjectId, label});
   }
   const ordered = await client.query<{id: string}>(
    'SELECT id FROM security_audit_events WHERE organisation_id=$1 ORDER BY occurred_at DESC, id DESC', [owner.organisationId]);
   const byId = new Map(rows.map(row => [row.id, row]));
   return ordered.rows.map(row => byId.get(row.id)!).filter(row => row.type !== 'installation.credentials_renewed');
  });

  const context = await f.browser.newContext({locale: 'en', viewport: {width: 390, height: 900}});
  assert.equal((await contextSignIn(f, context, email, password)).status(), 200);
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const path = '/account/staff-history';
  async function open(locale: 'en' | 'es') {
   const label = locale === 'en' ? 'Activity history' : 'Historial de actividad';
   const [document, response] = await Promise.all([
    page.goto(f.origin + path + '#lang=' + locale),
    page.waitForResponse('**/api/account/security-audit/read'),
   ]);
   assert.equal(document?.status(), 200);
   assert.equal(response.status(), 200, await response.text());
   assert.deepEqual(response.request().postDataJSON(), {organisationId: owner.organisationId, limit: 50, omitRenewals: true});
   await page.getByRole('heading', {name: label, level: 1}).waitFor();
   await page.getByRole('listitem').filter({has: page.locator('time')}).last().waitFor();
  }
  await open('en');
  const rows = page.getByRole('listitem').filter({has: page.locator('time')});
  assert.equal(await rows.filter({hasText: 'Box credentials renewed'}).count(), 0);
  assert.deepEqual(await rows.locator('strong').allTextContents(), recorded.map(row => row.label));
  assert.deepEqual(await rows.locator('time').evaluateAll(times => times.map(time => time.getAttribute('datetime'))),
   recorded.map(row => row.occurredAt));
  assert.match(await rows.filter({hasText: 'Cloud pairing approved'}).innerText(), /Organisation Café Group/);
  assert.equal(await page.getByText('Who did what in your venues, newest first.', {exact: true}).count(), 1);
  for (const [action, label] of [['Venue viewed', 'Harbour'], ['Venue view refused', 'Harbour'],
   ['Venue view refused', 'Waitron'], ['Waitron support used its access', 'Waitron'],
   ['Local pairing approved', 'The box'],
   ['Cloud pairing approved', 'You'], ['Box access revoked', 'Another owner']] as const) {
   assert.equal(await rows.filter({hasText: action}).getByText(label, {exact: true}).count(), 1, action);
  }
  for (const text of await rows.allInnerTexts()) assert.doesNotMatch(text, /\b[0-9a-f]{8}\b/);
  const changedEn = rows.filter({hasText: 'Sent report status changed'});
  assert.equal(await changedEn.getByText('Report 1.2.3 · Fixed in version 1.2.4', {exact: true}).count(), 1);
  assert.equal(await changedEn.getByText('Report 1.2.2 · Open', {exact: true}).count(), 1);
  assert.doesNotMatch(await rows.filter({hasText: 'Sent report status change refused'}).innerText(), /Report 1\.2\.|Fixed in version/);
 assert.equal(await rows.filter({hasText: 'Backup deletion requested'}).getByText('Backup', {exact: true}).count(), 1);
 const emailEvent = await rows.filter({hasText: 'Account email shown'}).innerText();
 assert.ok(emailEvent.includes('Cloud account'));
 assert.ok(!emailEvent.includes(email));

  await page.goto(f.origin + '/account');
  await open('es');
  for (const label of ['Consulta del local rechazada', 'Informes y diagnósticos consultados', 'Cambio de sugerencias de direcciones rechazado',
   'Copia de seguridad descargada', 'Eliminación de copia de seguridad solicitada', 'Informes enviados listados', 'Correo de la cuenta mostrado',
   'Cambio de estado del informe enviado rechazado',
   'Reanudación de correo de pago rechazada', 'Solicitud de ocultar una sugerencia rechazada',
   'Solicitud de ocultar un comentario rechazada']) {
   assert.equal(await rows.getByText(label, {exact: true}).count(), 1);
  }
  assert.equal(await rows.filter({hasText: 'Eliminación de copia de seguridad solicitada'}).getByText('Copia de seguridad', {exact: true}).count(), 1);
  const changedEs = rows.filter({hasText: 'Estado del informe enviado cambiado'});
  assert.equal(await changedEs.getByText('Informe 1.2.3 · Corregido en la versión 1.2.4', {exact: true}).count(), 1);
  assert.equal(await changedEs.getByText('Informe 1.2.2 · Abierto', {exact: true}).count(), 1);
  assert.doesNotMatch(await rows.filter({hasText: 'Cambio de estado del informe enviado rechazado'}).innerText(), /Informe 1\.2\.|Corregido en la versión/);

  const screenshots = process.env.STAFF_HISTORY_SCREENSHOTS;
  if (screenshots) for (const locale of ['en', 'es'] as const) {
   await page.goto(f.origin + '/account');
   await open(locale);
   for (const colorScheme of ['light', 'dark'] as const) for (const width of [390, 1280]) {
    await page.emulateMedia({colorScheme});
    await page.setViewportSize({width, height: 900});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({path: `${screenshots}/${locale}-${colorScheme}-${width}.png`});
   }
  }

  await page.goto(f.origin + '/account');
  await open('en');
  const choice = page.getByLabel('Organisation', {exact: true});
  await choice.selectOption(emptyOrg);
  await page.getByText('No recorded activity for this organisation.', {exact: true}).waitFor();
  assert.equal(await rows.count(), 0);
  await choice.selectOption(owner.organisationId);
  await rows.first().waitFor();
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1 AND organisation_id=$2', [owner.accountId, owner.organisationId]);
  await page.getByRole('button', {name: 'Refresh', exact: true}).click();
  await page.getByRole('alert').getByText('Only the organisation owner can view this history.').waitFor();
  assert.equal(await rows.count(), 0);
  const actions = page.locator('.permission-actions');
  await actions.getByRole('link', {name: 'Account', exact: true}).waitFor();
  await actions.getByRole('button', {name: 'Sign out', exact: true}).click();
  await page.waitForURL(f.origin + '/login');
 } finally {
  await f.close();
 }
});
