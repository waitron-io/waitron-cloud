import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseLocale, translations } from '../src/locale.ts';
test('saved explicit language wins, then first supported browser language, then English', () => {
  assert.equal(chooseLocale('es', ['en-US']), 'es');
  assert.equal(chooseLocale(null, ['fr', 'es-ES', 'en']), 'es');
  assert.equal(chooseLocale('fr', ['EN-gb', 'es']), 'en');
  assert.equal(chooseLocale(null, ['fr', 'de']), 'en');
});

test('a browser in Catalan, Galician or Basque gets Spanish, unless English comes first or was chosen', () => {
  for (const language of ['ca', 'ca-ES', 'ca-ES-valencia', 'CA-valencia', 'gl', 'gl-ES', 'eu', 'eu-ES'])
    assert.deepEqual([chooseLocale(null, [language, 'en-GB', 'en']), chooseLocale(null, ['fr', language]), chooseLocale(null, ['en', language]), chooseLocale('en', [language])],
      ['es', 'es', 'en', 'en'], language);
  assert.deepEqual([chooseLocale(null, ['cs', 'en']), chooseLocale(null, ['et', 'gd'])], ['en', 'en']);
});

for(const locale of ['en','es'] as const)test(`${locale}: a refused request says only what failed, on every page`,()=>{
  const c=translations[locale];
  for(const context of ['account','accountCreate','accountReset','accountPassword','factorSignIn','factorVerify','factor','sessionRevoke','sessionSignOut','logout','alerts','snapshots','diagnostic','installations','recovery','recoveryInspect','pairing','pairingApprove','remote','translationConsent'] as const)
    for(const cause of ['Interrupted','Size','Format'] as const)assert.equal(c[`${context}Request${cause}`],c[`requestBody${cause}`],context+cause);
});

test('the plain wording the owner approved for D815', () => {
  const words = {
    translationConsentSent: ['Sent when you press Translate all in the Dashboard:', 'Se envían al pulsar Traducir todo en el panel de Waitron:'],
    translationConsentSentWhat: ['your menu’s names and categories, including names only staff see.', 'los nombres y las categorías de tu carta, también los nombres que solo ve el personal.'],
    translationConsentTo: ['To an AI service:', 'A un servicio de inteligencia artificial:'],
    translationConsentToWhom: ['OpenAI, Anthropic or Google.', 'OpenAI, Anthropic o Google.'],
    translationConsentDeleted: ['Deleted from Waitron Cloud:', 'Se borran de Waitron Cloud:'],
    translationConsentDeletedWhen: ['when your box has the translations, or after 24 hours.', 'cuando tu servidor tenga las traducciones, o a las 24 horas.'],
    translationConsentPersonal: ['Don’t put personal details in these names.', 'No pongas datos personales en estos nombres.'],
    translationConsentOn: ['Menu translation is allowed.', 'La traducción de la carta está permitida.'],
    translationConsentUncertain: ['We could not confirm your choice.', 'No hemos podido confirmar tu elección.'],
    remoteConnectedRequired: ['Remote access comes with the Connected plan.', 'El plan Connected incluye el acceso remoto.'],
    guestMenuPlanRequired: ['Guest menus come with the Connected plan.', 'El plan Connected incluye las cartas para clientes.'],
    venueEmailConnectedRequired: ['Email settings come with the Connected plan.', 'El plan Connected incluye los ajustes del correo.'],
    pairIntro: ['Enter the code shown in the Dashboard, in Cloud services.', 'Introduce el código que aparece en Servicios Cloud, en el panel de Waitron.'],
    connectAdvice: ['Finish connecting in the Dashboard, in Cloud services.', 'Termina la conexión en Servicios Cloud, en el panel de Waitron.'],
    checkAdvice: ['Check Backups in the Dashboard.', 'Revisa las copias de seguridad en el panel de Waitron.'],
    setupAdvice: ['Set up backups in the Dashboard.', 'Configura las copias de seguridad en el panel de Waitron.'],
    diagnosticHelp: ['The state of this venue’s Cloud services. No names or sales.', 'El estado de los servicios de Cloud de este local. Sin nombres ni ventas.'],
    businessRegister: ['Add business', 'Añadir negocio'],
    pairMissing: ['Open this page from Cloud services in the Dashboard.', 'Abre esta página desde Servicios Cloud, en el panel de Waitron.'],
    pairUnavailable: ['This request is unavailable.', 'Esta solicitud no está disponible.'],
    pairPermission: ['This account cannot connect this venue.', 'Esta cuenta no puede conectar este local.'],
    requestBodyInterrupted: ['This request was interrupted.', 'Esta solicitud se interrumpió.'],
    requestBodySize: ['This request’s size wasn’t accepted.', 'No se ha aceptado el tamaño de esta solicitud.'],
    requestBodyFormat: ['This request arrived in an unsupported format.', 'Esta solicitud llegó en un formato no admitido.'],
    refreshStatus: ['Refresh', 'Actualizar'],
    remotePublic: ['Guests', 'Clientes'],
    remoteStaff: ['Staff', 'Personal'],
    remoteCurrent: ['Address in use', 'Dirección en uso'],
    remoteAssigned: ['Waitron address', 'Dirección de Waitron'],
    remoteUseAssigned: ['Use the Waitron address', 'Usar la dirección de Waitron'],
    remoteHostname: ['Address on your domain', 'Dirección en tu dominio'],
    remoteHostnameExample: ['For example menu.your-cafe.es, not your-cafe.es.', 'Por ejemplo carta.tu-cafe.es, no tu-cafe.es.'],
    remoteInvalid: ['This address is not valid.', 'Esta dirección no es válida.'],
    remoteReview: ['Continue', 'Continuar'],
    remoteDnsHelp: ['Add this record where you manage your domain, and keep it while you use this address. It can take a while to work.', 'Añade este registro donde gestionas tu dominio y consérvalo mientras uses esta dirección. Puede tardar en funcionar.'],
    remoteInterruption: ['Remote access may stop for a while during the change.', 'El acceso remoto puede dejar de funcionar un rato durante el cambio.'],
    remoteConfirm: ['Use this address', 'Usar esta dirección'],
    remoteDnsWait: ['The record does not point to the target yet. A change can take a while to show.', 'El registro todavía no apunta al destino. Un cambio puede tardar en verse.'],
    remoteRecordMoved: ['{hostname} no longer points to Waitron Cloud. Its record must point to {target}.', '{hostname} ya no apunta a Waitron Cloud. Su registro debe apuntar a {target}.'],
    remoteNameSaved: ['Address saved.', 'Dirección guardada.'],
    remoteSaved: ['Address saved. It will work when setup is finished.', 'Dirección guardada. Funcionará cuando termine la configuración.'],
    remoteNameTaken: ['This address is unavailable.', 'Esta dirección no está disponible.'],
    remoteBoxSwitch: ['Remote access can be turned off in the Dashboard.', 'El acceso remoto se puede desactivar en el panel de Waitron.'],
    remoteRevoked: ['Cloud access stopped.', 'Acceso a Cloud detenido.'],
    remoteNoAnswer: ['The box did not answer.', 'El servidor no ha respondido.'],
    remoteAnswerError: ['The box answered with an error.', 'El servidor ha respondido con un error.'],
    remotePublicUnreachable: ['Waitron Cloud could not open the guest address.', 'Waitron Cloud no ha podido abrir la dirección para clientes.'],
    healthHealthy: ['Working', 'Funcionando'],
    healthFailed: ['Not working', 'No funciona'],
    remoteUnknown: ['Not known', 'No se sabe'],
    monitorPublic: ['Guest address', 'Dirección para clientes'],
    monitorStaff: ['Staff address', 'Dirección del personal'],
    monitorRecordMoved: ['The address no longer points to Waitron Cloud.', 'La dirección ya no apunta a Waitron Cloud.'],
    monitorDisconnected: ['Not connected for at least 15 minutes.', 'Sin conexión desde hace al menos 15 minutos.'],
    monitorSnapshotStale: ['There is no checked backup from the last 48 hours.', 'No hay ninguna copia comprobada de las últimas 48 horas.'],
    remoteStaffUnreachable: ['Waitron Cloud could not open the staff address.', 'Waitron Cloud no ha podido abrir la dirección del personal.'],
    countryUnavailable: ['This country is not available.', 'Este país no está disponible.'],
    businessTaxNumber: ['Tax ID', 'NIF'],
    billingTaxNumber: ['Tax number', 'Número fiscal'],
    businessAdded: ['Business added.', 'Negocio añadido.'],
    pairTest: ['Test venue', 'Local de pruebas'],
    snapshotPractice: ['Preparation', 'Preparación'],
    pairVenue: ['Venue ID', 'ID del local'],
    recoveryRestaurantId: ['Venue ID', 'ID del local'],
    recoveryOldInstallation: ['Box being replaced', 'Servidor que se sustituye'],
    recoveryNewInstallation: ['New box', 'Servidor nuevo'],
    recoveryReplacementReady: ['The restored box has asked to reconnect.', 'El servidor restaurado ha pedido volver a conectarse.'],
    recoveryReplacementComplete: ['The new box is registered with Waitron Cloud.', 'El servidor nuevo está registrado en Waitron Cloud.'],
    recoveryReplacementCheck: ['Check the new box’s connection, remote access and backups. Being registered does not allow it to sell.', 'Comprueba la conexión, el acceso remoto y las copias de seguridad del servidor nuevo. Estar registrado no le permite vender.'],
    pairBusiness: ['Business', 'Negocio'],
    recoveryBusiness: ['Business', 'Negocio'],
    alertsHelp: ['Choose email alerts for venues you own.', 'Elige las alertas por correo de los locales de los que eres titular.'],
    activeSessions: ['Signed-in devices', 'Dispositivos con sesión iniciada'],
    currentSession: ['This device', 'Este dispositivo'],
    signout: ['Sign out', 'Cerrar sesión'],
    sessionRevoked: ['Device signed out.', 'Se ha cerrado la sesión en el dispositivo.'],
    sessionRevokeUncertain: ['We could not confirm the sign-out.', 'No hemos podido confirmar el cierre de sesión.'],
  } as const;
  const keys = Object.keys(words) as (keyof typeof words)[];
  assert.deepEqual(Object.fromEntries(keys.map(key => [key, [translations.en[key], translations.es[key]]])), words);
});

test('the portal says venue, never restaurant, and the recovery page says what stops Cloud access', () => {
  for (const locale of ['en', 'es'] as const)
    assert.deepEqual(Object.values(translations[locale]).flatMap(text => typeof text === 'string' ? text : Object.values(text)).filter(text => /restaurant/i.test(text)), []);
  assert.equal(translations.en.recoveryReplacementStopAccess, 'Closing recovery access only stops new recovery requests. Removing the venue stops the box’s Cloud access.');
  assert.equal(translations.es.recoveryReplacementStopAccess, 'Cerrar el acceso de recuperación solo impide nuevas solicitudes. Al quitar el local, el servidor pierde el acceso a Cloud.');
});

test('Spanish calls the menu a carta, because a menú is a set meal', () => {
  assert.deepEqual(Object.values(translations.es).flatMap(text=>typeof text==='string'?text:Object.values(text)).filter(text=>/men[uú]s?\b/i.test(text)),[]);
  assert.equal(translations.es.guestMenuTitle,'Carta para clientes');
});

test('Spanish translates passkeys, including the fallback name', () => {
  const words = Object.values(translations.es).flatMap(text => typeof text === 'string' ? text : Object.values(text));
  assert.deepEqual(words.filter(text => /\bpasskeys?\b/i.test(text)), []);
  assert.equal(translations.es.passkeyUnnamed, 'Llave de acceso {number}');
});

test('Spanish calls the box a servidor, never an equipo', () => {
  const words = Object.values(translations.es).flatMap(text => typeof text === 'string' ? text : Object.values(text));
  assert.deepEqual(words.filter(text => /\bequipos?\b/i.test(text)), []);
  assert.equal(translations.es.ownerRecoveryBox, 'Servidor vinculado');
});

test('Portal text uses names in both languages', () => {
  for (const locale of ['en', 'es'] as const) {
    const words = Object.values(translations[locale]).flatMap(text => typeof text === 'string' ? text : Object.values(text));
    assert.deepEqual(words.filter(text => /\b(?:organi[sz]ations?|organizaci(?:ón|ones))\b/iu.test(text)), [], locale);
  }
});
