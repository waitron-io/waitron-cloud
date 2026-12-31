import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validBackupAlarmNotice } from '../src/account-input.ts';
import { accountMail } from '../src/account-mail.ts';
import { createLocalAccountMailer } from '../src/local-mailer.ts';
const token = 'a'.repeat(43);

const linkExpiry = {
  en: 'This single-use link expires on 1 Jan 2030 at 13:00 (Central European Time).',
  es: 'Este enlace de un solo uso caduca el 1 ene 2030 a las 13:00 (hora de Europa central).',
};
for (const locale of ['en', 'es'] as const) test(`Connected trial reminder explains the test trial in ${locale}`, () => {
  const origin = new URL('https://cloud.example.test');
  const reminder = {
    email: 'owner@example.test', locale, accountId: '11111111-2222-4333-8444-555555555555',
    organisationId: '22222222-3333-4444-8555-666666666666', venueId: '33333333-4444-4555-8666-777777777777',
    venueName: 'Café Olivo', trialEndsOn: '2030-01-08', dueOn: '2030-01-01',
  };
  const mail = accountMail(origin, 'billing_trial_reminder', reminder);
  assert.match(mail.subject, locale === 'en' ? /Connected trial/ : /prueba Connected/);
  assert.match(mail.text, /Café Olivo/);
  assert.match(mail.text, locale === 'en' ? /Trial ends: 7 Jan 2030 \(UTC\)\./ : /La prueba termina: 7 ene 2030 \(UTC\)\./);
  assert.match(mail.text, locale === 'en' ? /collects no payment/ : /no realiza cobros/);
  assert.match(mail.text, locale === 'en' ? /changes neither the trial end nor any scheduled backup cutoff/ : /no cambia el fin de la prueba ni la fecha programada de fin de las copias/);
  assert.ok(mail.text.includes(`https://cloud.example.test/account/billing#lang=${locale}`));
  const anonymousVenue = accountMail(origin, 'billing_trial_reminder', {...reminder, venueName: null});
  assert.match(anonymousVenue.text, locale === 'en' ? /Venue ID 33333333/ : /ID del local 33333333/);
});

for(const locale of ['en','es'] as const)test(`email recovery warning uses a private cancellation link in ${locale}`,()=>{
  const warning=accountMail(new URL('https://cloud.example.test'),'email_recovery', {
    email:'owner@example.test',token,expiresAt:'2030-01-01T12:00:00Z',locale,
  });
  assert.deepEqual(warning.text.match(/https?:\/\/\S+/g),[`https://cloud.example.test/reset-password#cancel=${token}&lang=${locale}`]);
  assert.match(warning.text,/72/);
  assert.ok(warning.text.includes(locale==='en'?'Lost your sign-in method?':'¿Has perdido tu método de acceso?'));
});
for(const locale of ['en','es'] as const)test(`email change verification and notices render ${locale}`,()=>{
  const check=accountMail(new URL('https://cloud.example'),'email_change',{email:'new@example.test',token,expiresAt:'2030-01-01T12:00:00Z',locale});
  assert.equal(check.subject,locale==='en'?'Verify your new Waitron Cloud email':'Verifica tu nuevo correo de Waitron Cloud');
  assert.ok(check.text.includes(`/account#change=${token}&lang=${locale}`));assert.ok(check.text.includes(linkExpiry[locale]));
  const notice=accountMail(new URL('https://cloud.example'),'email_changed',{email:'old@example.test',locale,contactEmail:'help@example.test'});
  assert.equal(notice.subject,locale==='en'?'Your Waitron Cloud email changed':'Tu correo de Waitron Cloud ha cambiado');
  const label=locale==='en'?'Sign in with the new email address':'Inicia sesión con el nuevo correo';
  assert.ok(notice.text.includes(label+':\nhttps://cloud.example/login#lang='+locale));
  assert.doesNotMatch(notice.text,/token=/);assert.doesNotMatch(notice.text,/forgot-password/);
  assert.ok(notice.text.includes(locale==='en'?'write to help@example.test':'escribe a help@example.test'));
  const unset=accountMail(new URL('https://cloud.example'),'email_changed',{email:'old@example.test',locale});
  assert.ok(unset.text.includes(locale==='en'?'contact support.':'contacta con soporte.'));
});
for (const locale of ['en', 'es'] as const) for (const kind of ['verification', 'password_reset', 'password_changed'] as const) {
  test(`${kind} renders ${locale} mail with private fragment links`, () => {
    const mail = accountMail(new URL('https://cloud.example'), kind, {
      email: 'owner@example.com', token, expiresAt: '2030-01-01T12:00:00.000Z', locale,
    });
    assert.match(mail.subject, locale === 'es' ? /tu|Tu/ : /your|Your/);
    if (kind === 'password_changed') { assert.doesNotMatch(mail.text, /token=/); return; }
    assert.ok(mail.text.includes(`#token=${token}&lang=${locale}`));
    assert.doesNotMatch(mail.text, /\?token=/);
    assert.ok(mail.text.includes(linkExpiry[locale]));
  });
}
test('old queued payloads retain English', () => {
  const message = {email: 'owner@example.com', token, expiresAt: '2030-01-01T12:00:00Z'};
  assert.deepEqual(accountMail(new URL('https://cloud.example'), 'verification', message),
    accountMail(new URL('https://cloud.example'), 'verification', {...message, locale: 'en'}));
});
test('unsupported and inherited locale names are rejected before rendering any mail kind', () => {
  for (const locale of ['fr','toString','valueOf','hasOwnProperty','constructor',null])
    for (const kind of ['verification','password_reset','password_changed'] as const)
      assert.throws(()=>accountMail(new URL('https://cloud.example'),kind,
        {email:'owner@example.test',token,expiresAt:'2030-01-01T12:00:00Z',locale} as never),/Invalid account email/);
});
test('direct local-mailer rendering failures are asynchronous promise rejections', async () => {
  const mailer = createLocalAccountMailer();
  let sending: ReturnType<typeof mailer.sendVerification> | undefined;
  assert.doesNotThrow(() => {
    sending = mailer.sendVerification({
      email: 'owner@example.test', token, expiresAt: '2030-01-01T12:00:00Z', locale: 'fr',
    } as never);
  });
  await assert.rejects(sending!, /Invalid account email/);
});

for (const locale of ['en', 'es', undefined] as const) {
  test(`password_changed links to the reset request page in ${locale ?? 'legacy English'}`, () => {
    for (const origin of ['https://cloud.example', 'http://localhost:3000']) {
      const mail = accountMail(new URL(origin), 'password_changed', {
        email: 'owner@example.com', ...(locale === undefined ? {} : {locale}),
      });
      const links = mail.text.match(/https?:\/\/\S+/g);
      assert.deepEqual(links, [`${origin}/forgot-password#lang=${locale ?? 'en'}`]);
      assert.equal(mail.subject, locale === 'es'
        ? 'Tu contraseña de Waitron Cloud ha cambiado' : 'Your Waitron Cloud password changed');
      assert.doesNotMatch(mail.text, /token=/);
    }
  });
}

for (const locale of ['en','es'] as const) test(`mailbox sign-in code renders ${locale} without exposing the browser challenge`, () => {
  const mail = accountMail(new URL('https://cloud.example'),'sign_in_check',{
    email:'owner@example.test',token,code:'000123',expiresAt:'2030-01-01T12:00:00.000Z',locale,
  });
  assert.equal(mail.subject,locale==='en'?'Your Waitron Cloud verification code':'Tu código de verificación de Waitron Cloud');
  assert.match(mail.text,/\b000123\b/); assert.ok(mail.text.includes(locale==='en'?'This single-use code expires on 1 Jan 2030 at 13:00 (Central European Time).':'Este código de un solo uso caduca el 1 ene 2030 a las 13:00 (hora de Europa central).'));
  assert.equal(mail.text.includes(token),false); assert.doesNotMatch(mail.text,/token=/);
  assert.match(mail.text,locale==='en'?/reset your password/:/restablece tu contraseña/);
  assert.ok(mail.text.includes(`/forgot-password#lang=${locale}`));
});

test('mailbox sign-in templates refuse malformed codes', () => {
  assert.throws(() => accountMail(new URL('https://cloud.example'),'sign_in_check',{
    email:'owner@example.test',token,code:'12345',expiresAt:'2030-01-01T12:00:00.000Z',
  }),/Invalid account email/);
});

for(const locale of ['en','es'] as const)test(`operator notice renders ${locale} without customer details or approval links`,()=>{
 const mail=accountMail(new URL('http://localhost:3000'),'operator_notice',{email:'operator@example.test',locale});
 assert.equal(mail.subject,locale==='en'?'Waitron Cloud: action to review':'Waitron Cloud: acción para revisar');
 assert.match(mail.text,/http:\/\/localhost:3000\/operator\/actions/);assert.doesNotMatch(mail.text,/token=|operator@example|approve|aprobar/);
});

test('a LAN demo cap email links to the venue while older notices keep the fallback',()=>{
 const venueId='11111111-2222-4333-8444-555555555555';
 const notice={email:'operator@example.test',locale:'es',event:'address_cap',accountId:'22222222-3333-4444-8555-666666666666',
  bucket:'paid_venue_month',period:'2026-11',venueId} as const;
 const origin=new URL('https://cloud.example.test');
 const forDemo={...notice,operatorVenueLink:true};
 const demo=accountMail(origin,'operator_notice',forDemo);
 assert.deepEqual(demo.text.match(/https?:\/\/\S+/g),[`https://cloud.example.test/operator/venues#venue=${venueId}&lang=es`]);
 const fallback=accountMail(origin,'operator_notice',notice);
 assert.doesNotMatch(fallback.text,/https?:\/\//);
 assert.match(fallback.text,new RegExp(venueId));
});

for (const [locale, day, month, accounts] of [
 ['en', 'Cloud daily cap · 22 Dec 2026 (Pacific time)', 'Cloud monthly cap · Sep 2026 (Pacific time)',
  'More than 10 accounts were created on 22 Dec 2026 (UTC).'],
 ['es', 'Límite diario de Cloud · 22 dic 2026 (hora del Pacífico)', 'Límite mensual de Cloud · sep 2026 (hora del Pacífico)',
  'Se crearon más de 10 cuentas el 22 dic 2026 (UTC).'],
] as const) test(`operator notices write their day or month as a short date in ${locale}`, () => {
 const operator = {email: 'operator@example.test', locale, accountId: '22222222-3333-4444-8555-666666666666'};
 const render = (notice: {event: 'address_cap'; bucket: 'cloud_day' | 'cloud_month'; period: string} | {event: 'signup_volume'; day: string; threshold: number}) =>
  accountMail(new URL('https://cloud.example.test'), 'operator_notice', {...operator, ...notice}).text;
 assert.equal(render({event: 'address_cap', bucket: 'cloud_day', period: '2026-12-22'}), day);
 assert.equal(render({event: 'address_cap', bucket: 'cloud_month', period: '2026-09'}), month);
 assert.equal(render({event: 'signup_volume', day: '2026-12-22', threshold: 10}), accounts);
});

test('the backup problems email lists each venue with what failed in both languages', () => {
 const [first, second] = ['11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666'];
 const mail = (locale: 'en' | 'es') => {
  const notice = {email: 'operator@example.test', locale, event: 'backup_alarm', accountId: '33333333-4444-4555-8666-777777777777',
   venues: [{venueId: first, reasons: ['refused']}, {venueId: second, reasons: ['unchecked', 'large']}]};
  return accountMail(new URL('https://cloud.example.test'), 'operator_notice', notice);
 };
 assert.deepEqual(mail('en'), {subject: 'Waitron Cloud: backup problems', text: `Venue ID: ${first}
- The newest backup with a check result was refused.

Venue ID: ${second}
- A backup more than 24 hours old needs checking, and no newer one has a current pass.
- The newest backup is over 256 MB. The limit is 512 MB.`});
 assert.deepEqual(mail('es'), {subject: 'Waitron Cloud: problemas con las copias de seguridad', text: `ID del local: ${first}
- Se rechazó la copia más reciente con resultado de comprobación.

ID del local: ${second}
- Una copia de más de 24 horas está pendiente de comprobar y ninguna más reciente tiene una comprobación vigente.
- La copia más reciente supera los 256 MB. El límite es de 512 MB.`});
});

test('the backup email says when copies stop and arrive, and its subject changes only when all is good news', () => {
 const [first, second] = ['11111111-2222-4333-8444-555555555555', '22222222-3333-4444-8555-666666666666'];
 const mail = (locale: 'en' | 'es', ...reasons: string[]) => {
  const notice = {email: 'operator@example.test', locale, event: 'backup_alarm', accountId: '33333333-4444-4555-8666-777777777777',
   venues: [first, second].slice(0, reasons.length).map((venueId, index) => ({venueId, reasons: [reasons[index]]}))};
  return accountMail(new URL('https://cloud.example.test'), 'operator_notice', notice);
 };
 assert.match(mail('en', 'weekly_stopped').text, /nine days/);
 assert.match(mail('es', 'weekly_stopped').text, /nueve días/);
 assert.deepEqual(mail('en', 'stopped', 'arrived'), {subject: 'Waitron Cloud: backup problems', text: `Venue ID: ${first}
- No backup has arrived for over three days. The box is still connected.

Venue ID: ${second}
- A new backup has arrived.`});
 assert.deepEqual(mail('es', 'stopped', 'arrived'), {subject: 'Waitron Cloud: problemas con las copias de seguridad', text: `ID del local: ${first}
- No llega ninguna copia desde hace más de tres días. El servidor sigue conectado.

ID del local: ${second}
- Ha llegado una copia nueva.`});
 assert.deepEqual(mail('en', 'arrived'), {subject: 'Waitron Cloud: a new backup has arrived', text: `Venue ID: ${first}\n- A new backup has arrived.`});
 assert.deepEqual(mail('es', 'arrived'), {subject: 'Waitron Cloud: ha llegado una copia nueva', text: `ID del local: ${first}\n- Ha llegado una copia nueva.`});
});

test('the backup email gives each reason the clean-up waits, with the command and the files it names', () => {
 const venueId = '11111111-2222-4333-8444-555555555555', file = '22222222-3333-4444-8555-666666666666';
 const mail = (locale: 'en' | 'es', venue: object) => accountMail(new URL('https://cloud.example.test'), 'operator_notice',
  {email: 'operator@example.test', locale, event: 'backup_alarm', accountId: '33333333-4444-4555-8666-777777777777', venues: [{venueId, ...venue}]} as never);
 assert.equal(mail('en', {reasons: ['too_many_due', 'unrecorded'], dueDays: 11, files: [file]}).text, `Venue ID: ${venueId}
- Expired backups are being kept: too many days’ backups are due at once.
  Days: 11
  To allow it once: pnpm backup:worker --allow-cleanup ${venueId} 11
- Cloud has no record of this stored backup and has kept it for review. After a database restore it can be the newest good one. Check first; if it is not needed, remove it by hand from both storage places:
  snapshots/${file}`);
 assert.equal(mail('es', {reasons: ['too_many_due', 'unrecorded'], dueDays: 11, files: [file]}).text, `ID del local: ${venueId}
- Se conservan copias caducadas: caducan a la vez las de demasiados días.
  Días: 11
  Para permitirlo una vez: pnpm backup:worker --allow-cleanup ${venueId} 11
- Cloud no tiene registro de esta copia almacenada y la ha conservado para su revisión. Tras restaurar la base de datos puede ser la copia buena más reciente. Compruébalo antes; si no hace falta, elimínala a mano de los dos almacenamientos:
  snapshots/${file}`);
 for (const reason of ['no_checked_copy', 'clock_wrong', 'second_place_unknown', 'copy_on_its_way', 'copy_state_unknown', 'copy_still_stored', 'storage_refused', 'operation_failed', 'cleanup_not_run'])
  for (const locale of ['en', 'es'] as const) assert.match(mail(locale, {reasons: [reason]}).text, /\n- .{40,}\.$/, reason);
 for (const reason of ['clock_wrong', 'second_place_unknown', 'copy_on_its_way', 'copy_state_unknown', 'copy_still_stored', 'storage_refused', 'operation_failed', 'cleanup_not_run']) {
  assert.match(mail('en', {reasons: [reason]}).text, /backups?( (or|and) uploads)? due for deletion/i, reason);assert.doesNotMatch(mail('en', {reasons: [reason]}).text, /expired/i, reason);
  assert.match(mail('es', {reasons: [reason]}).text, /copias?( (o|y) cargas)? pendientes? de borrar/i, reason);assert.doesNotMatch(mail('es', {reasons: [reason]}).text, /caducad/i, reason);
 }
 for (const [reason, en, es] of [
  ['month_not_copied', 'A monthly backup has not reached the second storage place.', 'Una copia mensual no ha llegado al segundo almacenamiento.'],
  ['check_gave_up', 'Cloud stopped checking a weekly backup after several tries. It is being kept because its month has no usable backup in the second storage place.\n  To try again: pnpm backup:worker --retry-failed',
   'Cloud dejó de comprobar una copia semanal tras varios intentos. Se conserva porque su mes no tiene ninguna copia válida en el segundo almacenamiento.\n  Para reintentarlo: pnpm backup:worker --retry-failed'],
  ['copy_on_its_way', 'Cloud is waiting for confirmation of a second copy. This can delay backups due for deletion.', 'Cloud espera la confirmación de una segunda copia. Esto puede retrasar la eliminación de las copias pendientes de borrar.'],
  ['storage_refused', 'Backups or uploads due for deletion are not being deleted: the storage refused the worker access.', 'No se están borrando las copias o cargas pendientes de borrar: el almacenamiento denegó el acceso al proceso.'],
  ['copy_still_stored', 'Cloud tried to delete a backup due for deletion, but it is still stored.', 'Cloud ha intentado borrar una copia pendiente de borrar, pero sigue almacenada.'],
  ['cleanup_not_run', 'The clean-up of backups and uploads due for deletion has not run for over 24 hours.', 'La limpieza de copias y cargas pendientes de borrar no se ejecuta desde hace más de 24 horas.'],
  ['clock_wrong', 'Backups due for deletion are being kept: the worker’s clock differs from Amazon’s or the database’s by over five minutes.', 'Se conservan copias pendientes de borrar: el reloj del proceso difiere del de Amazon o del de la base de datos en más de cinco minutos.'],
 ] as const) {
  assert(mail('en', {reasons: [reason]}).text.endsWith(`\n- ${en}`), reason);
  assert(mail('es', {reasons: [reason]}).text.endsWith(`\n- ${es}`), reason);
 }
 for (const wrong of [{reasons: ['too_many_due']}, {reasons: ['refused'], dueDays: 11}, {reasons: ['unrecorded']}, {reasons: ['unrecorded'], files: ['../other']}, {reasons: ['unrecorded'], files: Array(6).fill(file)}])
  assert.equal(validBackupAlarmNotice({email: 'operator@example.test', event: 'backup_alarm', accountId: file, venues: [{venueId, ...wrong}]} as never), false, JSON.stringify(wrong));
});

test('sender names cannot add a web or email link to a handover invitation',()=>{
  const mail=accountMail(new URL('https://cloud.example.test'),'owner_transfer',{
    email:'recipient@example.test',locale:'en',offerId:'11111111-2222-4333-8444-555555555555',event:'invitation',
    businessNames:['Sol S.L.', 'See https://evil.example/login', 'www.shop.example', 'user@example.test', '1.1.1.1/login', 'evil.भारत'],
  });
  assert.match(mail.text,/Sol S\.L\./);
  assert.deepEqual(mail.text.match(/https?:\/\/\S+/g),['https://cloud.example.test/receive-business#lang=en']);
  assert.doesNotMatch(mail.text,/evil\.example|shop\.example|user@|1[.]1[.]1[.]1|evil[.]भारत/);
});

test('handover invitations link to the public explanation in both languages',()=>{
 for(const locale of ['en','es'] as const){
  const message={email:'recipient@example.test',locale,offerId:'11111111-2222-4333-8444-555555555555',event:'invitation' as const,businessNames:['Ana SL','Sol SL']};
  const mail=accountMail(new URL('https://cloud.example.test'),'owner_transfer',message);
  assert.deepEqual(mail.text.match(/https?:\/\/\S+/g),[`https://cloud.example.test/receive-business#lang=${locale}`]);
  assert.ok(mail.text.includes(locale === 'en'
    ? 'Sign in or create an account with the invited email, then accept the transfer on the first page.'
    : 'Inicia sesión o crea una cuenta con el correo de la invitación y acepta el traspaso en la primera página.'));
  assert.ok(mail.text.includes(locale==='en'?'Ana SL and Sol SL':'Ana SL y Sol SL'));
  for(const event of ['accepted','cancelled'] as const){
    const result=accountMail(new URL('https://cloud.example.test'),'owner_transfer',{...message,event,businessNames:['Sol SL']});
    assert.ok(result.text.includes('Sol SL'));
  }
  const unnamed=accountMail(new URL('https://cloud.example.test'),'owner_transfer',{...message,businessNames:['Ana SL','']});
  assert.ok(unnamed.text.includes(locale==='en'?'Ana SL and Unnamed business':'Ana SL y Negocio sin nombre'));
  assert.equal(mail.text.includes(message.offerId),false);
  assert.equal(mail.text.includes(message.email),false,'invitation reveals no recipient address');
 }
});

test('backup download notice names the venue in the owner’s language and links only to the password reset',()=>{
  const origin=new URL('https://cloud.example.test');
  const message={email:'owner@example.test',venueName:'Café Olivo',downloadedAt:'2026-12-24T11:00:00Z',venueId:'33333333-4444-4555-8666-777777777777'};
  assert.deepEqual(accountMail(origin,'backup_downloaded',message),
    {subject:'A backup of Café Olivo was downloaded',text:'Downloaded by owner@example.test on 24 Dec 2026 at 12:00 (Central European Time)\n\nIf you did not do this, reset your password.\nhttps://cloud.example.test/forgot-password#lang=en'});
  assert.deepEqual(accountMail(origin,'backup_downloaded',{...message,locale:'es'}),
    {subject:'Se ha descargado una copia de seguridad de Café Olivo',text:'Descargada por owner@example.test el 24 dic 2026 a las 12:00 (hora de Europa central)\n\nSi no has sido tú, restablece tu contraseña.\nhttps://cloud.example.test/forgot-password#lang=es'});
  assert.throws(()=>accountMail(origin,'backup_downloaded',{email:message.email}),/Invalid account email/);
});

test('backup deletion notice counts the backups and says when none is left, in the owner’s language',()=>{
  const origin=new URL('https://cloud.example.test');
  const message={email:'owner@example.test',venueName:'Café Sol',deletedAt:'2026-12-26T11:00:00Z',venueId:'33333333-4444-4555-8666-777777777777',count:2,noneLeft:false};
  assert.deepEqual(accountMail(origin,'backups_deleted',message),
    {subject:'2 backups of Café Sol are being deleted',text:'Deletion requested by owner@example.test on 26 Dec 2026 at 12:00 (Central European Time)\n\nIf you did not do this, reset your password.\nhttps://cloud.example.test/forgot-password#lang=en'});
  assert.deepEqual(accountMail(origin,'backups_deleted',{...message,count:1,noneLeft:true}),
    {subject:'A backup of Café Sol is being deleted',text:'Deletion requested by owner@example.test on 26 Dec 2026 at 12:00 (Central European Time)\nNo verified backup is left in Waitron Cloud.\n\nIf you did not do this, reset your password.\nhttps://cloud.example.test/forgot-password#lang=en'});
  assert.deepEqual(accountMail(origin,'backups_deleted',{...message,locale:'es',noneLeft:true}),
    {subject:'Se están eliminando 2 copias de seguridad de Café Sol',text:'Eliminación solicitada por owner@example.test el 26 dic 2026 a las 12:00 (hora de Europa central)\nNo queda ninguna copia verificada en Waitron Cloud.\n\nSi no has sido tú, restablece tu contraseña.\nhttps://cloud.example.test/forgot-password#lang=es'});
  assert.deepEqual(accountMail(origin,'backups_deleted',{...message,locale:'es',count:1}),
    {subject:'Se está eliminando una copia de seguridad de Café Sol',text:'Eliminación solicitada por owner@example.test el 26 dic 2026 a las 12:00 (hora de Europa central)\n\nSi no has sido tú, restablece tu contraseña.\nhttps://cloud.example.test/forgot-password#lang=es'});
  assert.equal(accountMail(origin,'backups_deleted',{...message,venueName:null}).subject,'2 backups of Venue ID: 33333333-4444-4555-8666-777777777777 are being deleted');
  for(const wrong of [{count:0},{count:1.5},{noneLeft:undefined},{deletedAt:'yesterday'},{venueId:'x'},{venueName:undefined}])
    assert.throws(()=>accountMail(origin,'backups_deleted',{...message,...wrong} as typeof message),/Invalid account email/);
});
for(const locale of ['en','es'] as const)test(`the restaurant's paused email notice names every paused kind in ${locale}`,()=>{
  const message={email:'owner@example.test',locale,accountId:'11111111-2222-4333-8444-555555555555',
    organisationId:'22222222-3333-4444-8555-666666666666',venueId:'33333333-4444-4555-8666-777777777777',
    pauseId:'44444444-5555-4666-8777-888888888888',operator:false,operatorRequired:false,venueName:'Café Olivo'};
  assert.deepEqual(accountMail(new URL('https://cloud.example.test'),'paid_mail_pause',message),locale==='en'?{
    subject:'Invoices, reports and other emails were paused',
    text:'Café Olivo\nInvoices, receipts, daily reports, “order ready” emails, hours reminders and some box alerts were paused.\nReview failed deliveries in Waitron.',
  }:{
    subject:'Se pausaron facturas, informes y otros correos',
    text:'Café Olivo\nSe pausaron las facturas, los tickets, los informes diarios, los avisos de pedido listo, los recordatorios de fichajes y algunas alertas del servidor.\nRevisa los envíos fallidos en Waitron.',
  });
});
for(const locale of ['en','es'] as const)test(`the lost domain notice covers all the restaurant's email in ${locale}`,()=>{
  const message={email:'owner@example.test',locale,
    accountId:'11111111-2222-4333-8444-555555555555',organisationId:'22222222-3333-4444-8555-666666666666',
    venueId:'33333333-4444-4555-8666-777777777777',domain:'cafesol.example'};
  const notice=accountMail(new URL('https://cloud.example.test'),'venue_signing_lost',message);
  assert.equal(notice.text,(locale==='en'
    ?'Email for cafesol.example uses the Waitron address. Your email records are under More → Venue email.'
    :'El correo de cafesol.example usa la dirección de Waitron. Tus registros de correo están en Más → Correo del local.')
    +`\nhttps://cloud.example.test/account#lang=${locale}`);
});
