import {validServiceAlert,type ServiceAlert} from './service-alert.ts';
import {mailDateTime, mailDay, mailPeriod, mailZonedTime} from './mail-dates.ts';
import {trialReminderDates} from './billing-trials.ts';
import { validGatewayNotice,validAutomaticNotice, validBackupAlarmNotice, validBackupDownloadNotice, validBackupsDeletedNotice, type BackupsDeletedNotice, validBackupTransferNotice, validBillingTrialReminder, type BillingTrialReminder, validPaidMailPauseNotice, validOwnerTransferMail, validAddressCapNotice, validMenuBlockedNotice, validMenuBlockMailFailedNotice, type MenuBlockedNotice, validContactMessage, validContactMessageFailedNotice, validReportReceipt, type ContactMessage, validSignupVolumeNotice, validVenueSigningNotice, type OwnerTransferMail, validLocale, type AccountLocale, type AccountEmail, type AccountNotification, type EmailChangedNotice, type AccountSignInCheck } from './account-input.ts';
export type AccountMailKind = 'backups_deleted' | 'backup_downloaded' | 'contact_message' | 'report_receipt' | 'menu_blocked' | 'billing_trial_reminder' | 'paid_mail_pause' | 'email_recovery' | 'venue_signing_lost' | 'owner_transfer' | 'operator_notice' | 'verification' | 'password_reset' | 'password_changed' | 'service_alert' | 'sign_in_check' | 'email_change' | 'email_changed' | 'email_code';
const addressCapLabels={
  en:{paid_venue_month:'Monthly cap for a paying venue',free_account_month:'Monthly cap for a free account',
    cloud_month:'Cloud monthly cap',cloud_day:'Cloud daily cap',free_month:'Shared monthly cap for free accounts',free_day:'Shared daily cap for free accounts'},
  es:{paid_venue_month:'Límite mensual de un local de pago',free_account_month:'Límite mensual de una cuenta gratuita',
    cloud_month:'Límite mensual de Cloud',cloud_day:'Límite diario de Cloud',free_month:'Límite mensual compartido de cuentas gratuitas',free_day:'Límite diario compartido de cuentas gratuitas'},
};
const backupProblems={
  en:{refused:'The newest backup with a check result was refused.',
    unchecked:'A backup more than 24 hours old needs checking, and no newer one has a current pass.',
    large:'The newest backup is over 256 MB. The limit is 512 MB.',
    stopped:'No backup has arrived for over three days. The box is still connected.',
    weekly_stopped:'No weekly backup has arrived for over nine days. The box is still connected.',
    arrived:'A new backup has arrived.',
    month_not_copied:'A monthly backup has not reached the second storage place.',
    check_gave_up:'Cloud stopped checking a weekly backup after several tries. It is being kept because its month has no usable backup in the second storage place.',
    no_checked_copy:'Expired backups are being kept: no other backup has passed its latest check and reached both storage places.',
    too_many_due:'Expired backups are being kept: too many days’ backups are due at once.',
    clock_wrong:'Backups due for deletion are being kept: the worker’s clock differs from Amazon’s or the database’s by over five minutes.',
    second_place_unknown:'Backups due for deletion are being kept: the worker’s second storage settings or Amazon’s copy rule are missing or wrong.',
    copy_on_its_way:'Cloud is waiting for confirmation of a second copy. This can delay backups due for deletion.',
    copy_state_unknown:'A backup due for deletion is being kept: Amazon does not say whether it reached the second storage place.',
    copy_still_stored:'Cloud tried to delete a backup due for deletion, but it is still stored.',
    storage_refused:'Backups or uploads due for deletion are not being deleted: the storage refused the worker access.',
    operation_failed:'Backups or uploads due for deletion have not been deleted for over 24 hours.',
    cleanup_not_run:'The clean-up of backups and uploads due for deletion has not run for over 24 hours.',
    unrecorded:'Cloud has no record of this stored backup and has kept it for review. After a database restore it can be the newest good one. Check first; if it is not needed, remove it by hand from both storage places:'},
  es:{refused:'Se rechazó la copia más reciente con resultado de comprobación.',
    unchecked:'Una copia de más de 24 horas está pendiente de comprobar y ninguna más reciente tiene una comprobación vigente.',
    large:'La copia más reciente supera los 256 MB. El límite es de 512 MB.',
    stopped:'No llega ninguna copia desde hace más de tres días. El servidor sigue conectado.',
    weekly_stopped:'No llega ninguna copia semanal desde hace más de nueve días. El servidor sigue conectado.',
    arrived:'Ha llegado una copia nueva.',
    month_not_copied:'Una copia mensual no ha llegado al segundo almacenamiento.',
    check_gave_up:'Cloud dejó de comprobar una copia semanal tras varios intentos. Se conserva porque su mes no tiene ninguna copia válida en el segundo almacenamiento.',
    no_checked_copy:'Se conservan copias caducadas: ninguna otra ha superado su última comprobación y llegado a los dos almacenamientos.',
    too_many_due:'Se conservan copias caducadas: caducan a la vez las de demasiados días.',
    clock_wrong:'Se conservan copias pendientes de borrar: el reloj del proceso difiere del de Amazon o del de la base de datos en más de cinco minutos.',
    second_place_unknown:'Se conservan copias pendientes de borrar: la configuración del segundo almacenamiento o la regla de copia de Amazon falta o es incorrecta.',
    copy_on_its_way:'Cloud espera la confirmación de una segunda copia. Esto puede retrasar la eliminación de las copias pendientes de borrar.',
    copy_state_unknown:'Se conserva una copia pendiente de borrar: Amazon no indica si llegó al segundo almacenamiento.',
    copy_still_stored:'Cloud ha intentado borrar una copia pendiente de borrar, pero sigue almacenada.',
    storage_refused:'No se están borrando las copias o cargas pendientes de borrar: el almacenamiento denegó el acceso al proceso.',
    operation_failed:'Hace más de 24 horas que no se borran las copias o cargas pendientes de borrar.',
    cleanup_not_run:'La limpieza de copias y cargas pendientes de borrar no se ejecuta desde hace más de 24 horas.',
    unrecorded:'Cloud no tiene registro de esta copia almacenada y la ha conservado para su revisión. Tras restaurar la base de datos puede ser la copia buena más reciente. Compruébalo antes; si no hace falta, elimínala a mano de los dos almacenamientos:'},
};
const copy = {
  en: {
    verification: 'Verify your Waitron Cloud email', password_reset: 'Reset your Waitron Cloud password',
    password_changed: 'Your Waitron Cloud password changed',
    changed: 'Your Waitron Cloud password has changed. Existing sessions have ended.\nIf you did not make this change, request another password reset.',
    expiry: 'This single-use link expires on', ignore: 'If you did not request this email, you can ignore it.',
  },
  es: {
    verification: 'Verifica tu correo de Waitron Cloud', password_reset: 'Restablece tu contraseña de Waitron Cloud',
    password_changed: 'Tu contraseña de Waitron Cloud ha cambiado',
    changed: 'Tu contraseña de Waitron Cloud ha cambiado. Se han cerrado las sesiones existentes.\nSi no has realizado este cambio, solicita otro restablecimiento de contraseña.',
    expiry: 'Este enlace de un solo uso caduca el', ignore: 'Si no has solicitado este correo, puedes ignorarlo.',
  },
};
const unended=(text:string)=>text.trim().replace(/\.$/,'');
const sentence=(text:string)=>/[.!?…]$/.test(text.trim())?text.trim():`${text.trim()}.`;

/** The restriction's reasons, which the law asks us to send with every block. */
function menuBlockedMail(origin:URL,message:MenuBlockedNotice,locale:AccountLocale):{subject:string;text:string}{
  const {ground,rule,facts,explanation,reportLed,authority,orderReference,scope,challenge,contactEmail}=message;
  const when=mailDateTime(message.blockedAt,locale);
  const orderDay=ground==='order'?mailDay(message.orderDate!,locale,'UTC'):'';
  const link=new URL('/account/remote-access',origin);
  link.hash=new URLSearchParams({lang:locale}).toString();
  if(locale==='es'){
    const reason=ground==='order'
      ?`una orden oficial. ${authority} envió a Waitron la orden ${orderReference} el ${orderDay}. Su motivo: «${unended(explanation)}».${scope===null?'':` La orden se aplica en ${unended(scope)}. Waitron no puede limitar un bloqueo a determinados lugares.`}`
      :`${ground==='law'?'contenido ilegal, según':'contrario a las condiciones de Waitron, apartado'} ${unended(rule!)}. ${sentence(explanation)}`;
    return {subject:'Waitron ha bloqueado tu carta para clientes',text:[
      message.venueName??`ID del local: ${message.venueId}`,
      `Waitron bloqueó tu carta para clientes el ${when}.`,
      'Qué se ha bloqueado: todas tus cartas en internet. No se ha bloqueado nada más de Waitron.\nDónde: en todos los países.\nCuánto tiempo: hasta que Waitron retire su bloqueo.',
      ...(ground==='order'?[]:[
        `Hechos: ${sentence(facts!)} ${reportLed?'Waitron recibió una denuncia sobre este contenido.':'Waitron no recibió ninguna denuncia sobre este contenido.'}`,
        'Lo ha decidido una persona. No se ha usado ningún programa para encontrar el contenido ni para decidir.',
      ]),
      `Motivo: ${reason}`,
      ...(ground==='order'?[`Cómo impugnar la orden: ${sentence(challenge!)}`,`Preguntas: ${contactEmail}`]
        :[`Cómo impugnarlo: escribe a ${contactEmail} o acude a los tribunales.`]),
      `Abrir Acceso remoto: ${link.href}`,
    ].join('\n\n')};
  }
  const reason=ground==='order'
    ?`an official order. ${authority} sent Waitron order ${orderReference} on ${orderDay}. Its reason: “${unended(explanation)}”.${scope===null?'':` The order applies in ${unended(scope)}. Waitron cannot limit a block to certain places.`}`
    :`${ground==='law'?'illegal content, under':'against Waitron’s terms, section'} ${unended(rule!)}. ${sentence(explanation)}`;
  return {subject:'Waitron blocked your guest menu',text:[
    message.venueName??`Venue ID: ${message.venueId}`,
    `Waitron blocked your guest menu on ${when}.`,
    'What is blocked: all your online menus. Nothing else in Waitron is blocked.\nWhere: in every country.\nHow long: until Waitron lifts its block.',
    ...(ground==='order'?[]:[
      `Facts: ${sentence(facts!)} ${reportLed?'Waitron received a report about this content.':'Waitron received no report about this content.'}`,
      'A person decided this. No software was used to find the content or to decide.',
    ]),
    `Reason: ${reason}`,
    ...(ground==='order'?[`How to challenge the order: ${sentence(challenge!)}`,`Questions: ${contactEmail}`]
      :[`How to challenge this: write to ${contactEmail} or go to court.`]),
    `Open Remote access: ${link.href}`,
  ].join('\n\n')};
}
/** What someone typed in the report or contact form. The free text comes last, so it cannot pass for one of our own lines. */
function contactMessageMail({form,text,from,name,address,childAbuse,sentAt}:ContactMessage,locale:AccountLocale){
  const es=locale==='es',when=mailDateTime(sentAt,locale),replyTo=from===null?{}:{replyTo:from};
  if(form==='contact'){
    const subject=es?'Mensaje de la página de contacto':'Message from the contact page';
    return {subject,...replyTo,text:es?`${subject}, enviado el ${when}.\n\nCorreo electrónico: ${from}\n\nMensaje:\n${text}`
      :`${subject}, sent on ${when}.\n\nEmail: ${from}\n\nMessage:\n${text}`};
  }
  const subject=es?'Denuncia de contenido ilegal':'Report of illegal content';
  return {subject,...replyTo,text:(es?[`${subject}, enviada el ${when}.`,'',`Dirección web: ${address}`,`Abuso sexual de menores: ${childAbuse?'Sí':'No'}`,
    `Nombre: ${name??'No indicado'}`,`Correo electrónico: ${from??'No indicado'}`,'','¿Qué es ilegal y por qué?',text]
    :[`${subject}, sent on ${when}.`,'',`Web address: ${address}`,`Sexual abuse of children: ${childAbuse?'Yes':'No'}`,
    `Name: ${name??'Not given'}`,`Email: ${from??'Not given'}`,'','What is illegal, and why?',text]).join('\n')};
}
export function accountMail(origin: URL, kind: AccountMailKind, message: AccountEmail | AccountNotification | EmailChangedNotice | AccountSignInCheck | ServiceAlert | OwnerTransferMail | BillingTrialReminder | BackupsDeletedNotice): {subject: string; text: string; replyTo?: string} {
  if (message.locale !== undefined && !validLocale(message.locale)) throw new Error('Invalid account email');
  const locale = message.locale ?? 'en';
  const text = copy[locale];
  const venueLabel = ({venueId, venueName}: {venueId: string; venueName: string | null}) => venueName?.trim().replace(/[\r\n]+/g,' ') || (locale==='es'?'ID del local: ':'Venue ID: ')+venueId;
  const resetHref=()=>{const reset=new URL('/forgot-password',origin);reset.hash=new URLSearchParams({lang:locale}).toString();return reset.href;};
  const notYou=()=>`\n\n${locale==='es'?'Si no has sido tú, restablece tu contraseña.':'If you did not do this, reset your password.'}\n${resetHref()}`;
  if (kind === 'backups_deleted') {
    if (!validBackupsDeletedNotice(message)) throw new Error('Invalid account email');
    const venue=venueLabel(message),{count,email,noneLeft}=message,one=count===1,time=mailDateTime(message.deletedAt,locale);
    if(locale==='es')return {subject:`${one?'Se está eliminando una copia':`Se están eliminando ${count} copias`} de seguridad de ${venue}`,
      text:`Eliminación solicitada por ${email} el ${time}${noneLeft?'\nNo queda ninguna copia verificada en Waitron Cloud.':''}${notYou()}`};
    return {subject:one?`A backup of ${venue} is being deleted`:`${count} backups of ${venue} are being deleted`,
      text:`Deletion requested by ${email} on ${time}${noneLeft?'\nNo verified backup is left in Waitron Cloud.':''}${notYou()}`};
  }
  if (kind === 'backup_downloaded') {
    if (!validBackupDownloadNotice(message)) throw new Error('Invalid account email');
    const venue = venueLabel(message);
    const subject=locale==='es'?`Se ha descargado una copia de seguridad de ${venue}`:`A backup of ${venue} was downloaded`;
    const time=mailDateTime(message.downloadedAt,locale);
    return {subject,text:(locale==='es'?`Descargada por ${message.email} el ${time}`:`Downloaded by ${message.email} on ${time}`)+notYou()};
  }
  if (kind === 'billing_trial_reminder') {
    if (!validBillingTrialReminder(message)) throw new Error('Invalid account email');
    const [,lastDay] = trialReminderDates(message.trialEndsOn);
    const date = mailDay(lastDay, locale, 'UTC');
    const venue = message.venueName ?? `${locale === 'es' ? 'ID del local' : 'Venue ID'} ${message.venueId}`;
    const link = new URL('/account/billing', origin);
    link.hash = new URLSearchParams({lang: locale}).toString();
    if (locale === 'es') return {subject: 'Tu prueba Connected termina pronto', text: [
      venue,
      `La prueba termina: ${date} (UTC).`,
      'Test Cloud no realiza cobros. Guardar un método de pago no cambia el fin de la prueba ni la fecha programada de fin de las copias de seguridad.',
      `Abre Facturación: ${link.href}`,
    ].join('\n')};
    return {subject: 'Your Connected trial ends soon', text: [
      venue,
      `Trial ends: ${date} (UTC).`,
      'Test Cloud collects no payment. Saving a payment method changes neither the trial end nor any scheduled backup cutoff.',
      `Open Billing: ${link.href}`,
    ].join('\n')};
  }
  if(kind==='contact_message'){
    if(!validContactMessage(message))throw new Error('Invalid account email');
    return contactMessageMail(message,locale);
  }
  if(kind==='report_receipt'){
    if(!validReportReceipt(message))throw new Error('Invalid account email');
    const when=mailDateTime(message.sentAt,locale);
    return locale==='es'
      ?{subject:'Hemos recibido tu denuncia',text:`Waitron recibió tu denuncia de contenido ilegal el ${when}.\n\nLa leerá una persona. Te enviaremos nuestra decisión por correo.`}
      :{subject:'We received your report',text:`Waitron received your report of illegal content on ${when}.\n\nA person will read it. We will email you our decision.`};
  }
  if(kind==='menu_blocked'){
    if(!validMenuBlockedNotice(message))throw new Error('Invalid account email');
    return menuBlockedMail(origin,message,locale);
  }
  if(kind==='paid_mail_pause'){
    if(!validPaidMailPauseNotice(message))throw new Error('Invalid account email');
    const venue=message.venueName??`${locale==='es'?'ID del local':'Venue ID'}: ${message.venueId}`;
    if(message.operator){
      const subject=locale==='es'?'Waitron Cloud: se pausó el correo de pago de un local':'Waitron Cloud: paid venue mail was paused';
      const link=new URL('/operator/venues',origin);
      link.hash=new URLSearchParams({venue:message.venueId,lang:locale}).toString();
      const detail=locale==='es'?'Abre el local para revisar la pausa.':'Open the venue to review the pause.';
      return {subject,text:`${venue}
${detail}
${link.href}`};
    }
    const subject=locale==='es'?'Se pausaron facturas, informes y otros correos':'Invoices, reports and other emails were paused';
    const paused=locale==='es'?'Se pausaron las facturas, los tickets, los informes diarios, los avisos de pedido listo, los recordatorios de fichajes y algunas alertas del servidor.'
      :'Invoices, receipts, daily reports, “order ready” emails, hours reminders and some box alerts were paused.';
    const detail=locale==='es'?'Revisa los envíos fallidos en Waitron.':'Review failed deliveries in Waitron.';
    const help=locale==='es'?'Una pausa repetida requiere la intervención de un operador.':'An operator handles repeat pauses.';
    return {subject,text:[venue,paused,detail,...(message.operatorRequired?[help]:[])].join('\n')};
  }
  if(kind==='venue_signing_lost'){
    if(!validVenueSigningNotice(message))throw new Error('Invalid account email');
    const subject=locale==='es'?'Tu dominio de correo dejó de verificarse':'Your email domain is no longer verified';
    const detail=locale==='es'?`El correo de ${message.domain} usa la dirección de Waitron. Tus registros de correo están en Más → Correo del local.`
      :`Email for ${message.domain} uses the Waitron address. Your email records are under More → Venue email.`;
    const link=new URL('/account',origin);
    link.hash=new URLSearchParams({lang:locale}).toString();
    return {subject,text:`${detail}\n${link.href}`};
  }
  if(kind==='owner_transfer'){
    if(!validOwnerTransferMail(message))throw new Error('Invalid account email');
    const subject=locale==='en'?'Waitron Cloud ownership handover':'Traspaso de titularidad de Waitron Cloud';
    // Mail readers can turn plain text supplied by the sender into clickable addresses.
    const names = new Intl.ListFormat(locale).format((message.businessNames ?? []).map(name =>
      (name || (locale === 'en' ? 'Unnamed business' : 'Negocio sin nombre')).replace(/@(?!\s)/g, '[@]').replace(/:(?=\/\/)/g, '[:]').replace(/[.。．｡](?=[\p{L}\p{M}\p{N}-]{2}|\d\.)/gu, '[.]')));
    if (message.event === 'invitation') {
      const detail = locale === 'en' ? 'Sign in or create an account with the invited email, then accept the transfer on the first page.' : 'Inicia sesión o crea una cuenta con el correo de la invitación y acepta el traspaso en la primera página.';
      const invitation = locale === 'en' ? 'Transfer of ownership: ' : 'Traspaso de titularidad: ';
      const link = new URL('/receive-business', origin);
      link.hash = new URLSearchParams({lang: locale}).toString();
      return {subject, text: [subject, '', ...(names ? [invitation + names, ''] : []), detail, link.href].join('\n')};
    }
    const detail=message.event==='accepted'?(locale==='en'?'The ownership handover was accepted.':'Se ha aceptado el traspaso de titularidad.'):(locale==='en'?'The ownership handover was cancelled.':'Se ha cancelado el traspaso de titularidad.');
    return {subject,text:[subject,'',...(names?[names,'']:[]),detail,new URL('/account',origin).href].join('\n')};
  }
  if(kind==='operator_notice'){
    if(validGatewayNotice(message)){
      const time=mailDateTime(message.at,locale);
      if('cell' in message){
        const [kind,count]=message.limit.split('-'),es=locale==='es';
        const gateway=(es?'Pasarela ':'Gateway ')+message.cell+' · '+time;
        if(kind==='early')return es
          ?{subject:'Waitron Cloud: pasarela casi llena',text:count+' de 400 conexiones de clientes en uso.\n'+gateway}
          :{subject:'Waitron Cloud: gateway nearly full',text:count+' of 400 guest connections in use.\n'+gateway};
        const open=kind==='open';
        return es
          ?{subject:'Waitron Cloud: conexiones rechazadas',text:count+(count==='1'?' rechazo':' rechazos')+' en la primera muestra del día UTC por superar el límite por dirección de '+(open?'200 conexiones abiertas.':'400 conexiones nuevas en 10 segundos.')+'\n'+gateway}
          :{subject:'Waitron Cloud: connections refused',text:count+(count==='1'?' refusal':' refusals')+' in the first affected sample of the UTC day above the per-address limit of '+(open?'200 open connections.':'400 new connections in 10 seconds.')+'\n'+gateway};
      }
      const venue=venueLabel(message);
      if(message.limit){
        const {limit}=message;
        const [name,rate]=locale==='es'
          ?limit==='menus'?['consultas de menú','1200 consultas de menú por minuto']
          :limit==='ordering'?['consultas de pedidos','1200 consultas de pedidos por minuto']
          :limit==='checks'?['consultas de precios', '60 consultas de precios para recogida por minuto']
          :['pedidos para recoger',limit.slice(7)+' pedidos para recoger en 10 minutos']
          :limit==='menus'?['menu request','1,200 menu requests per minute']
          :limit==='ordering'?['ordering page','1,200 ordering page requests per minute']
          :limit==='checks'?['price check','60 collection price checks per minute']
          :['collection order',limit.slice(7)+' collection orders in 10 minutes'];
        return locale==='es'
          ?{subject:`Waitron Cloud: límite de ${name}`,text:`Se alcanzó el límite de ${rate} por dirección de internet. Primera solicitud rechazada el ${time}. Este es el único aviso de este límite para todos los restaurantes de esta pasarela durante el día UTC.\n${venue}`}
          :{subject:`Waitron Cloud: ${name} limit`,text:`One internet address reached the limit of ${rate}. First request refused on ${time}. This gateway sends one warning for this limit per UTC day across all restaurants.\n${venue}`};
      }
      return locale==='es'
        ?{subject:'Waitron Cloud: visitas rechazadas',text:`Las 400 conexiones para clientes estaban ocupadas. La primera visita se rechazó el ${time}.\n${venue}`}
        :{subject:'Waitron Cloud: visitors turned away',text:`All 400 guest connections were in use. The first visitor was turned away on ${time}.\n${venue}`};
    }
    if(validAutomaticNotice(message))return {
      subject:locale==='es'?'Waitron Cloud: nuevos códigos de error':'Waitron Cloud: new error codes',
      text:message.codes.map(({country,environment,code})=>[country??'—',
        locale==='en'?environment:environment==='production'?'producción':'pruebas',code].join(' · ')).join('\n'),
    };
    if(validBackupAlarmNotice(message))return {
      subject:message.venues.every(({reasons})=>reasons.every(reason=>reason==='arrived'))
        ?locale==='es'?'Waitron Cloud: ha llegado una copia nueva':'Waitron Cloud: a new backup has arrived'
        :locale==='es'?'Waitron Cloud: problemas con las copias de seguridad':'Waitron Cloud: backup problems',
      text:message.venues.map(({venueId,reasons,dueDays,files})=>[`${locale==='es'?'ID del local':'Venue ID'}: ${venueId}`,
        ...reasons.map(reason=>[`- ${backupProblems[locale][reason]}`,
          ...reason==='too_many_due'?[`  ${locale==='es'?'Días':'Days'}: ${dueDays}`,`  ${locale==='es'?'Para permitirlo una vez':'To allow it once'}: pnpm backup:worker --allow-cleanup ${venueId} ${dueDays}`]
            :reason==='check_gave_up'?[`  ${locale==='es'?'Para reintentarlo':'To try again'}: pnpm backup:worker --retry-failed`]
            :reason==='unrecorded'?files!.map(id=>`  snapshots/${id}`):[]].join('\n'))].join('\n')).join('\n\n'),
    };
    if(validBackupTransferNotice(message))return locale==='es'
      ?{subject:'Waitron Cloud: fallo al transferir las copias',text:`El nuevo servidor no recibió la ubicación de las copias de seguridad. Las copias están detenidas. Usa provision-snapshot-cli.ts para recuperar la ubicación.\nID del local: ${message.venueId}`}
      :{subject:'Waitron Cloud: backup transfer failed',text:`The replacement box did not receive the backup location. Backups have stopped. Run provision-snapshot-cli.ts to repair the assignment.\nVenue ID: ${message.venueId}`};
    if(validAddressCapNotice(message)){
      const subject=locale==='es'?'Waitron Cloud: límite de búsqueda de direcciones':'Waitron Cloud: address lookup cap';
      const detail=`${addressCapLabels[locale][message.bucket]} · ${mailPeriod(message.period,locale)} (${locale==='es'?'hora del Pacífico':'Pacific time'})`;
      if(message.operatorVenueLink&&message.venueId){
        const link=new URL('/operator/venues',origin);
        link.hash=new URLSearchParams({venue:message.venueId,lang:locale}).toString();
        return {subject,text:`${detail}\n${locale==='es'?'Abrir el local':'Open the venue'}\n${link.href}`};
      }
      const venue=message.venueId?`\n${locale==='es'?'ID del local':'Venue ID'}: ${message.venueId}`:'';
      return {subject,text:detail+venue};
    }
    if(validMenuBlockMailFailedNotice(message))return locale==='es'
      ?{subject:'Waitron Cloud: no se entregó el correo sobre el bloqueo de una carta',text:`Un titular de este local no recibió el correo que explica por qué Waitron bloqueó la carta.\nID del local: ${message.venueId}`}
      :{subject:'Waitron Cloud: menu block email not delivered',text:`An owner of this venue did not get the email saying why Waitron blocked the menu.\nVenue ID: ${message.venueId}`};
    if(validContactMessageFailedNotice(message)){
      const report=message.form==='report',when=mailDateTime(message.sentAt,locale);
      return locale==='es'
        ?{subject:`Waitron Cloud: no se entregó ${report?'una denuncia':'un mensaje de contacto'}`,text:`${report?'Una denuncia de contenido ilegal enviada':'Un mensaje de la página de contacto enviado'} el ${when} no llegó a la dirección de contacto.`}
        :{subject:`Waitron Cloud: ${report?'report':'contact message'} not delivered`,text:`${report?'A report of illegal content':'A message from the contact page'} sent on ${when} did not reach the contact address.`};
    }
    if (validSignupVolumeNotice(message)) {
      const subject = locale === 'es' ? 'Waitron Cloud: volumen de registros' : 'Waitron Cloud: sign-up volume';
      const day = mailDay(message.day, locale, 'UTC');
      const detail = locale === 'es' ? `Se crearon más de ${message.threshold} cuentas el ${day} (UTC).`
        : `More than ${message.threshold} accounts were created on ${day} (UTC).`;
      return {subject, text: detail};
    }
    const subject=locale==='es'?'Waitron Cloud: acción para revisar':'Waitron Cloud: action to review';
    return {subject,text:[subject,'',locale==='es'?'Abre la consola de operador para revisar la solicitud.':'Open the operator console to review the request.',new URL('/operator/actions',origin).href].join('\n')};
  }
  if(kind==='email_changed'){
    const subject=locale==='en'?'Your Waitron Cloud email changed':'Tu correo de Waitron Cloud ha cambiado';
    const link=new URL('/login',origin);
    link.hash=new URLSearchParams({lang:locale}).toString();
    const contact='contactEmail' in message?message.contactEmail:undefined;
    const warning=locale==='en'
      ?'Existing sessions have ended. If you did not make this change, '+(contact?'write to '+contact+'.':'contact support.')
      :'Se han cerrado las sesiones existentes. Si no has realizado este cambio, '+(contact?'escribe a '+contact+'.':'contacta con soporte.');
    const label=locale==='en'?'Sign in with the new email address':'Inicia sesión con el nuevo correo';
    return {subject,text:[subject,warning,'',label+':',link.href].join('\n')};
  }
  if(kind==='email_change'){
    if(!('token' in message)||!/^[A-Za-z0-9_-]{43}$/.test(message.token)||!Number.isFinite(Date.parse(message.expiresAt)))throw new Error('Invalid account email');
    const subject=locale==='en'?'Verify your new Waitron Cloud email':'Verifica tu nuevo correo de Waitron Cloud';
    const link=new URL('/account',origin);link.hash=new URLSearchParams({change:message.token,lang:locale}).toString();
    const expiry=mailDateTime(message.expiresAt,locale);
    return {subject,text:[subject,'',link.href,'',`${text.expiry} ${expiry}.`,locale==='en'?'Open this link in the browser where you requested the change.':'Abre este enlace en el navegador donde solicitaste el cambio.',text.ignore].join('\n')};
  }
  if (kind==='sign_in_check' || kind==='email_code') {
    if (!('code' in message) || typeof message.code!=='string' || !/^[0-9]{6}$/.test(message.code)
      || !('expiresAt' in message) || !Number.isFinite(Date.parse(message.expiresAt))) throw new Error('Invalid account email');
    if (kind === 'email_code') {
      const end = mailZonedTime(message.expiresAt, locale);
      const lines = locale === 'es'
        ? ['Código', message.code, `Caduca el ${end}.`, '', 'Introdúcelo en la página de Waitron Cloud donde lo has pedido.', '',
          'Nadie de Waitron te pedirá este código.', '', 'Si no lo has pedido, ignora este correo.']
        : ['Code', message.code, `Expires on ${end}.`, '', 'Enter it on the Waitron Cloud page where you asked for it.', '',
          'Nobody from Waitron will ask you for this code.', '', 'If you did not ask for it, ignore this email.'];
      return {subject: locale === 'es' ? 'Tu código de Waitron Cloud' : 'Your Waitron Cloud code', text: ['Waitron Cloud', '', ...lines].join('\n')};
    }
    const subject=locale==='es'?'Tu código de verificación de Waitron Cloud':'Your Waitron Cloud verification code';
    const expiry=mailDateTime(message.expiresAt,locale);
    return {subject,text:[subject,'',message.code,'',`${locale==='es'?'Este código de un solo uso caduca el':'This single-use code expires on'} ${expiry}.`,locale==='es'?'Si no has solicitado este código, restablece tu contraseña.':'If you did not request this code, reset your password.',resetHref()].join('\n')};
  }
  if(kind==='service_alert'){
    if(!validServiceAlert(message))throw new Error('Invalid account email');
    if(message.liveBackup){
      const es=locale==='es',name=message.venueName||(es?'tu restaurante':'your restaurant');
      const link='\n\n'+new URL('/account',origin).href;
      if(message.state==='open')return {
        subject:es?'Waitron Cloud no puede restaurar esta copia de seguridad':'Waitron Cloud can’t restore this backup',
        text:(es?'La copia de seguridad de '+name+' no ha superado la comprobación de restauración. Waitron Cloud no puede restaurar esta copia. Tu servidor intentará enviar otra copia automáticamente.'
          :'The backup from '+name+' failed its restore check. Waitron Cloud can’t restore this backup. Your box will try to send another backup automatically.')+link};
      return {subject:es?'Una copia más reciente ha superado la comprobación de restauración':'A newer backup passed its restore check',
        text:(es?'Waitron Cloud ha comprobado una copia de seguridad más reciente de '+name+'. Ha superado la comprobación de restauración.'
          :'Waitron Cloud checked a newer backup from '+name+'. It passed the restore check.')+link};
    }
    if(message.lastContactAt){
      const when=mailDateTime(message.lastContactAt,locale);
      const link=new URL('/account/venues',origin);
      link.hash=new URLSearchParams({lang:locale}).toString();
      if(locale==='es'){
        const box=message.venueName?'el servidor de '+message.venueName:'tu servidor';
        return {subject:'Sin contacto con '+box,text:[
          'Waitron Cloud tuvo contacto por última vez con '+box+' el '+when+'.',
          'Puede que esté apagado o sin conexión a internet.',
          'Estado del servidor: '+link.href].join('\n\n')};
      }
      const box=message.venueName?'the box at '+message.venueName:'your box';
      return {subject:'Lost contact with '+box,text:[
        'Waitron Cloud last heard from '+box+' on '+when+'.',
        'The box may be off or its internet connection may be down.',
        'Box status: '+link.href].join('\n\n')};
    }
    const subjects=locale==='es'?{open:'Waitron Cloud: un local necesita atención',recovered:'Waitron Cloud: comprobación recuperada'}:{open:'Waitron Cloud: a venue needs attention',recovered:'Waitron Cloud: venue check recovered'};
    const recordMoved=locale==='es'
      ? `${message.hostname} ya no apunta a Waitron Cloud. Su registro DNS debe apuntar a ${message.target}.`
      : `${message.hostname} no longer points to Waitron Cloud. Its DNS record must point to ${message.target}.`;
    const issues=locale==='es'?{
      public_record_moved:recordMoved,
      staff_record_moved:recordMoved,
      disconnected:'Cloud no recibe contacto de este local desde hace al menos 15 minutos. Comprueba su conexión a internet y el servidor Waitron.',
      snapshot_stale:message.weekly?'No hay ninguna copia verificada de los últimos ocho días.':'No hay ninguna copia verificada de las últimas 48 horas. Comprueba las copias de seguridad del servidor.',
      verification_failed:'La comprobación de restauración de la última copia de seguridad ha fallado. Cloud vuelve a intentarlo automáticamente.',
      public_route_failed:'La dirección para clientes no funciona.',
      staff_route_failed:'La dirección del personal no funciona.',
      public_probe_stale:'No hay ninguna comprobación reciente de la dirección para clientes.',
      staff_probe_stale:'No hay ninguna comprobación reciente de la dirección del personal.',
    }:{
      public_record_moved:recordMoved,
      staff_record_moved:recordMoved,
      disconnected:'Cloud has not heard from this venue for at least 15 minutes. Check its internet connection and its Waitron box.',
      snapshot_stale:message.weekly?'There is no verified backup from the last eight days.':'There is no verified backup from the last 48 hours. Check the box’s backups.',
      verification_failed:'The latest backup failed its restore check. Cloud retries automatically.',
      public_route_failed:'The guest address is not working.',
      staff_route_failed:'The staff address is not working.',
      public_probe_stale:'There is no recent check of the guest address.',
      staff_probe_stale:'There is no recent check of the staff address.',
    };
    const labels=locale==='es'?{disconnected:'Contacto con Cloud',snapshot_stale:'Antigüedad de las copias de seguridad',verification_failed:'Verificación de copias de seguridad',public_route_failed:'Dirección para clientes',staff_route_failed:'Dirección del personal',public_probe_stale:'Dirección para clientes',staff_probe_stale:'Dirección del personal',public_record_moved:'Dirección para clientes',staff_record_moved:'Dirección del personal'}:{disconnected:'Contact with Cloud',snapshot_stale:'Backup age',verification_failed:'Backup verification',public_route_failed:'Guest address',staff_route_failed:'Staff address',public_probe_stale:'Guest address',staff_probe_stale:'Staff address',public_record_moved:'Guest address',staff_record_moved:'Staff address'};
    const subject=message.notification==='reminder'?(locale==='es'?'Waitron Cloud: un local sigue necesitando atención':'Waitron Cloud: a venue still needs attention'):subjects[message.state];
    const status=locale==='es'?'Abre Waitron Cloud para consultar el estado actual de los servicios.':'Open Waitron Cloud to check current service status.';
    const detail=message.notification==='reminder'
      ? (locale==='es'?'Esta incidencia sigue abierta. ':'This issue is still open. ')+status
      : message.state==='open'?`${issues[message.issue]}\n${status}`
      : (locale==='es'?'La condición que provocó esta alerta ya no está presente. ':'The condition that caused this alert is no longer present. ')+status;
    const when=(value:string,label:string)=>`${label}: ${mailDateTime(value,locale)}.`;
    return {subject,text:[subject,'',message.venueName??`${locale==='es'?'ID del local':'Venue ID'}: ${message.venueId}`,labels[message.issue],detail,...(message.checkedAt?['',when(message.checkedAt,locale==='es'?'Última comprobación externa':'Last external check')]:[]),'',new URL('/account',origin).href].join('\n')};
  }
  if (kind === 'password_changed')
    return {subject: text.password_changed, text: [text.changed, '', resetHref()].join('\n')};
  if (!('token' in message)) throw new Error('Invalid account email');
  const link = new URL(kind === 'verification' ? '/signup' : '/reset-password', origin);
  if(kind==='email_recovery'){
    if(!/^[A-Za-z0-9_-]{43}$/.test(message.token))throw new Error('Invalid account email');
    link.hash=new URLSearchParams({cancel:message.token,lang:locale}).toString();
    const subject=locale==='en'?'Waitron Cloud account recovery requested':'Solicitud de recuperación de tu cuenta de Waitron Cloud';
    const detail=locale==='en'
      ? 'Someone requested account recovery. If it was you, wait 72 hours from this email. Then open a new password reset link and choose “Lost your sign-in method?” If it was someone else, open this link to cancel recovery.'
      : 'Se ha solicitado recuperar tu cuenta. Si fuiste tú, espera 72 horas desde este correo. Luego abre un enlace nuevo para restablecer tu contraseña y elige «¿Has perdido tu método de acceso?». Si fue otra persona, abre este enlace para cancelar la recuperación.';
    return {subject,text:`${detail}\n\n${link.href}`};
  }
  link.hash = new URLSearchParams({token: message.token, lang: locale}).toString();
  const expiry = mailDateTime(message.expiresAt, locale);
  return {subject: text[kind], text: [text[kind], '', link.href, '', `${text.expiry} ${expiry}.`, text.ignore].join('\n')};
}
