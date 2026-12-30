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

for(const locale of ['en','es'] as const)test(`${locale}: size and format messages offer only a different read`,()=>{
  const c=translations[locale];
  for(const context of ['account','accountCreate','accountReset','accountPassword','factorSignIn','factorVerify','sessionRevoke','sessionSignOut','logout','alerts','snapshots','diagnostic','recovery','recoveryInspect','remote'] as const)
    for(const cause of ['Size','Format'] as const)assert.equal(c[`${context}Request${cause}`],c[`requestBody${cause}`]);
  for(const context of ['factor','sessionRevoke','sessionSignOut','alerts','remote'] as const)
    for(const cause of ['Interrupted','Size','Format'] as const)assert.equal(c[`${context}Request${cause}`],c[`requestBody${cause}`]);
  for(const [context,action] of [['installations','refreshStatus'],['translationConsent','translationConsentRefresh']] as const)
    for(const cause of ['Size','Format'] as const)assert.equal(c[`${context}Request${cause}`],`${c[`requestBody${cause}`]} ${c[action]}.`);
});

test('the portal says venue, never restaurant, and the recovery page names the way to Remove', () => {
  for (const locale of ['en', 'es'] as const)
    assert.deepEqual(Object.values(translations[locale]).flatMap(text => typeof text === 'string' ? text : Object.values(text)).filter(text => /restaurant/i.test(text)), []);
  assert.equal(translations.en.recoveryReplacementStopAccess, 'Closing recovery access only stops new recovery requests. To stop this installation’s Cloud access, open the venue’s page, then More, and choose Remove.');
  assert.equal(translations.es.recoveryReplacementStopAccess, 'Cerrar el acceso de recuperación solo impide nuevas solicitudes. Para detener el acceso Cloud de esta instalación, abre la página del local, luego Más, y elige Quitar.');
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
