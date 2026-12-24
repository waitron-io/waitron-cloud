import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountMail} from '../src/account-mail.ts';
import type {ServiceAlert} from '../src/service-alert.ts';

const base = {email: 'owner@example.test', incidentId: '11111111-1111-4111-8111-111111111111',
  venueId: '22222222-2222-4222-8222-222222222222', revision: 1, state: 'open' as const};
const checkedAt = '2026-10-24T12:00:00.000Z';

for (const locale of ['en', 'es'] as const) for (const kind of ['public', 'staff'] as const) {
  for (const condition of ['route_failed', 'probe_stale'] as const) {
    const issue = `${kind}_${condition}` as ServiceAlert['issue'];
    test(`${locale} ${issue}: email points to available checks`, () => {
      const alert: ServiceAlert = {...base, locale, issue, checkedAt};
      const mail = accountMail(new URL('https://cloud.example.test'), 'service_alert', alert);
      assert.ok(mail.text.includes('https://cloud.example.test/account'));
      assert.ok(mail.text.includes(base.venueId));
      if (condition === 'probe_stale') {
        assert.ok(mail.text.includes(locale === 'en' ? 'Refresh status' : 'Actualizar estado'));
        assert.match(mail.text, locale === 'en' ? /Refresh status at the top of the venue page/ : /Actualizar estado en la parte superior de la página del local/);
        assert.match(mail.text, locale === 'en' ? /does not confirm an outage/ : /no confirma una caída/);
        assert.doesNotMatch(mail.text, locale === 'en' ? /failed its latest/ : /falló en la última/);
      } else {
        assert.ok(mail.text.includes(locale === 'en' ? 'Open Remote access' : 'Abre Acceso remoto'));
        assert.match(mail.text, locale === 'en' ? /selected hostname and status/ : /nombre seleccionado y el estado/);
        assert.doesNotMatch(mail.text, /Gateway changes still require operator tools|Los cambios de pasarela aún requieren herramientas de operador/);
        assert.match(mail.text, locale === 'en' ? /venue internet connection/ : /conexión a internet del local/);
        assert.doesNotMatch(mail.text, locale === 'en' ? /certificate expires soon/ : /certificado .*caduca pronto/);
      }
      for (const patch of [{state: 'recovered' as const}, {notification: 'reminder' as const}]) {
        const update = accountMail(new URL('https://cloud.example.test'), 'service_alert', {...alert, ...patch});
        assert.doesNotMatch(update.text, /Open Remote access|Abre Acceso remoto|Set up remote access|Configurar acceso remoto|require operator tools|requieren herramientas de operador/);
        assert.ok(update.text.includes('https://cloud.example.test/account'));
        assert.match(update.text, locale === 'en' ? /current service status/ : /estado actual de los servicios/);
      }
    });
  }
}

for (const locale of ['en', 'es'] as const) test(`${locale} backup alerts identify the affected copy`, () => {
  const render = (issue: 'snapshot_stale' | 'verification_failed') =>
    accountMail(new URL('https://cloud.example.test'), 'service_alert', {...base, locale, issue}).text;
  assert.ok(render('snapshot_stale').includes(locale === 'en'
    ? 'Backup age\nThere is no verified daily or monthly backup from the last 48 hours. Check the server’s backups.'
    : 'Antigüedad de las copias de seguridad\nNo hay una copia diaria o mensual verificada de las últimas 48 horas. Comprueba las copias de seguridad del servidor.'));
  assert.ok(render('verification_failed').includes(locale === 'en'
    ? 'Backup verification\nThe latest backup failed its restore check.'
    : 'Verificación de copias de seguridad\nLa comprobación de restauración de la última copia de seguridad ha fallado.'));
});
