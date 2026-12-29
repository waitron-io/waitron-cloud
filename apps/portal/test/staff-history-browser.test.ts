import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {recordSecurityAuditEvent, SignupStore, transaction, type SecurityAuditInput} from '@waitron-cloud/registration';
import {signupVerification} from '../../../packages/account-http/test/fixtures.ts';
import {contextSignIn, startPortalFixture} from './fixtures.ts';

const examples = [
 ['pairing.cloud_approved', 'account', 'pairing_request', 'A box of the organisation Café Group was allowed to connect to Waitron Cloud', 'Se permitió conectar un servidor de la organización Café Group a Waitron Cloud'],
 ['pairing.local_approved', 'local_authority', 'pairing_request', 'Harbour’s box connected to Waitron Cloud', 'El servidor de Harbour se conectó a Waitron Cloud'],
 ['installation.credentials_renewed', 'installation', 'installation', 'Box credentials renewed', 'Credenciales del servidor renovadas'],
 ['installation.revoked', 'account', 'installation', 'Cloud access was stopped for Harbour', 'Se detuvo el acceso de Harbour a Waitron Cloud'],
 ['recovery.approved', 'account', 'recovery', 'Recovery of Harbour on a replacement box was approved', 'Se autorizó recuperar Harbour en un servidor de sustitución'],
 ['replacement.approved', 'account', 'replacement', 'Harbour’s box was replaced', 'Se sustituyó el servidor de Harbour'],
 ['support.granted', 'account', 'support_grant', 'Waitron was given access to Harbour', 'Se dio a Waitron acceso a Harbour'],
 ['support.revoked', 'account', 'support_grant', 'Waitron’s access to Harbour was ended', 'Se retiró a Waitron el acceso a Harbour'],
 ['support.accessed', 'platform_account', 'support_grant', 'Waitron used its access to Harbour', 'Waitron usó su acceso a Harbour'],
 ['venue.viewed', 'platform_account', 'venue', 'Harbour’s details were viewed', 'Se consultaron los datos de Harbour'],
 ['venue.address_lookup_stopped', 'platform_account', 'venue', 'Address suggestions were stopped for Harbour', 'Se detuvieron las sugerencias de direcciones de Harbour'],
 ['venue.address_lookup_allowed', 'platform_account', 'venue', 'Address suggestions were allowed again for Harbour', 'Se volvieron a permitir las sugerencias de direcciones de Harbour'],
 ['venue.paid_mail_resumed', 'installation', 'venue', 'Email sending was resumed for Harbour', 'Se reanudó el envío de correos de Harbour'],
 ['feature_request.hidden', 'platform_account', 'feature_request', 'A feature request from Harbour was hidden', 'Se ocultó una sugerencia de Harbour'],
 ['feature_request_comment.hidden', 'platform_account', 'feature_request_comment', 'A comment from Harbour on a feature request was hidden', 'Se ocultó un comentario de Harbour en una sugerencia'],
 ['installation.staff_reports_read', 'platform_account', 'installation', 'Problem reports sent by Harbour were read', 'Se leyeron los informes de problemas enviados por Harbour'],
 ['installation.staff_reports_listed', 'platform_account', 'installation', 'The list of problem reports sent by Harbour was viewed', 'Se consultó la lista de informes de problemas enviados por Harbour'],
 ['installation.bug_status_changed', 'platform_account', 'installation', 'A problem report from Harbour was marked “Fixed in version 1.2.4”', 'Un informe de problema de Harbour se marcó como «Corregido en la versión 1.2.4»',
  {reportVersion: '1.2.3', status: 'fixed', fixedVersion: '1.2.4'}],
 ['installation.bug_status_changed', 'platform_account', 'installation', 'A problem report from Harbour was marked “Open”', 'Un informe de problema de Harbour se marcó como «Abierto»',
  {reportVersion: '1.2.2', status: 'open', fixedVersion: null}],
 ['installation.bug_status_change_refused', 'platform_account', 'installation', 'A change to the status of a problem report from Harbour was refused', 'Se rechazó un cambio de estado de un informe de problema de Harbour'],
 ['account.email_displayed', 'platform_account', 'account', 'The email address of Harbour’s owner was viewed', 'Se consultó la dirección de correo del titular de Harbour'],
 ['venue.address_lookup_refused', 'platform_account', 'venue', 'A change to Harbour’s address suggestions was refused', 'Se rechazó un cambio en las sugerencias de direcciones de Harbour'],
 ['venue.paid_mail_resume_refused', 'platform_account', 'venue', 'A request to resume email sending for Harbour was refused', 'Se rechazó una solicitud para reanudar el envío de correos de Harbour'],
 ['feature_request.hide_refused', 'platform_account', 'feature_request', 'A request to hide a feature request from Harbour was refused', 'Se rechazó una solicitud para ocultar una sugerencia de Harbour'],
 ['feature_request_comment.hide_refused', 'platform_account', 'feature_request_comment', 'A request to hide a comment from Harbour on a feature request was refused', 'Se rechazó una solicitud para ocultar un comentario de Harbour en una sugerencia'],
 ['venue.view_refused', 'platform_account', 'venue', 'A request to view Harbour’s details was refused', 'Se rechazó una consulta de los datos de Harbour'],
 ['backup.downloaded', 'account', 'venue', 'A backup of Harbour was downloaded', 'Se descargó una copia de seguridad de Harbour'],
 ['backup.deleted', 'account', 'backup', 'Deletion of a backup of Harbour was requested', 'Se solicitó eliminar una copia de seguridad de Harbour'],
] as const satisfies readonly [
 SecurityAuditInput['type'], SecurityAuditInput['actorKind'], SecurityAuditInput['subjectKind'], string, string,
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
   for (const [type, actorKind, subjectKind, label, spanish, bugStatusChange] of examples) {
    const actorId = type === 'pairing.cloud_approved' ? owner.accountId : actorKind === 'local_authority' ? receipt : randomUUID();
    const subjectId = subjectKind === 'venue' ? venueId : subjectKind === 'account' ? owner.accountId : randomUUID();
    const row = await recordSecurityAuditEvent(client, {
     organisationId: owner.organisationId, venueId: type === 'pairing.cloud_approved' ? null : venueId,
     type, actorKind, actorId,
     subjectKind, subjectId,
     sourceId: randomUUID(),
     ...(bugStatusChange ? {bugStatusChange} : {}),
    });
    rows.push({...row, type, actorId, subjectId, label, spanish});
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
  const sentences = rows.locator('p:first-child');
  assert.deepEqual(await sentences.allTextContents(), recorded.map(row => row.label));
  assert.deepEqual(await rows.locator('strong').allTextContents(), recorded.map(row => row.type === 'pairing.cloud_approved' ? 'Café Group' : 'Harbour'));
  assert.deepEqual(await rows.locator('time').evaluateAll(times => times.map(time => time.getAttribute('datetime'))),
   recorded.map(row => row.occurredAt));
  for (const [type, actor] of [['venue.viewed', 'Waitron'], ['venue.view_refused', 'Waitron'],
   ['support.accessed', 'Waitron'], ['pairing.local_approved', 'The box'],
   ['pairing.cloud_approved', 'You'], ['installation.revoked', 'A previous owner']] as const) {
   assert.equal(await rows.nth(recorded.findIndex(row => row.type === type)).getByText(actor, {exact: true}).count(), 1, type);
  }
  for (const text of await rows.allInnerTexts()) {
   assert.doesNotMatch(text, /\b[0-9a-f]{8}\b|1\.2\.[23]/);
   assert.ok(!text.includes(email));
  }
  await page.goto(f.origin + '/account');
  await open('es');
  assert.deepEqual(await sentences.allTextContents(), recorded.map(row => row.spanish));
  assert.doesNotMatch((await rows.allInnerTexts()).join(' '), /1\.2\.[23]/);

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
  await page.getByText('No activity yet.', {exact: true}).waitFor();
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
