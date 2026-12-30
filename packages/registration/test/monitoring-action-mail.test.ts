import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accountMail} from '../src/account-mail.ts';
import type {ServiceAlert} from '../src/service-alert.ts';

const base = {email: 'owner@example.test', incidentId: '11111111-1111-4111-8111-111111111111',
  venueId: '22222222-2222-4222-8222-222222222222', revision: 1, state: 'open' as const};
const checkedAt = '2026-10-24T12:00:00.000Z';

const sentences = {
  en: {
    public_route_failed: 'Guest address\nThe guest address is not working.\n',
    staff_route_failed: 'Staff address\nThe staff address is not working.\n',
    public_probe_stale: 'Guest address\nThere is no recent check of the guest address.\n',
    staff_probe_stale: 'Staff address\nThere is no recent check of the staff address.\n',
  },
  es: {
    public_route_failed: 'Dirección para clientes\nLa dirección para clientes no funciona.\n',
    staff_route_failed: 'Dirección del personal\nLa dirección del personal no funciona.\n',
    public_probe_stale: 'Dirección para clientes\nNo hay ninguna comprobación reciente de la dirección para clientes.\n',
    staff_probe_stale: 'Dirección del personal\nNo hay ninguna comprobación reciente de la dirección del personal.\n',
  },
} as const;

for (const locale of ['en', 'es'] as const) for (const kind of ['public', 'staff'] as const) {
  for (const condition of ['route_failed', 'probe_stale'] as const) {
    const issue = `${kind}_${condition}` as const;
    test(`${locale} ${issue}: email says what is wrong in one sentence`, () => {
      const alert: ServiceAlert = {...base, locale, issue, checkedAt};
      const mail = accountMail(new URL('https://cloud.example.test'), 'service_alert', alert);
      assert.ok(mail.text.includes('https://cloud.example.test/account'));
      assert.ok(mail.text.includes(base.venueId));
      assert.ok(mail.text.includes(sentences[locale][issue]), mail.text);
      assert.doesNotMatch(mail.text, /Remote access|Acceso remoto|outage|caída|certificat|certificad/);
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
    ? 'Backup age\nThere is no verified backup from the last 48 hours. Check the box’s backups.'
    : 'Antigüedad de las copias de seguridad\nNo hay ninguna copia verificada de las últimas 48 horas. Comprueba las copias de seguridad del servidor.'));
  assert.ok(render('verification_failed').includes(locale === 'en'
    ? 'Backup verification\nThe latest backup failed its restore check. Cloud retries automatically.\n'
    : 'Verificación de copias de seguridad\nLa comprobación de restauración de la última copia de seguridad ha fallado. Cloud vuelve a intentarlo automáticamente.\n'));
});
