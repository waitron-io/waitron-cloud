import {boxEmailMessage, mailLanguage, renderNotice} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import {mailDay, mailDayTime} from './mail-dates.ts';
import type {RelayStaffNotice} from './relay-payload.ts';

export const securityChanges = {
  password_changed: {en: 'Your password was changed.', es: 'Se cambió tu contraseña.'},
  passkey_added: {en: 'A passkey was added.', es: 'Se añadió una llave de acceso.'},
  passkey_removed: {en: 'A passkey was removed.', es: 'Se eliminó una llave de acceso.'},
  authenticator_set_up: {en: 'An authenticator was set up.', es: 'Se configuró un autenticador.'},
  authenticator_removed: {en: 'Your authenticator was removed.', es: 'Se eliminó tu autenticador.'},
  recovery_codes_regenerated: {en: 'Your recovery codes were regenerated.', es: 'Se regeneraron tus códigos de recuperación.'},
  email_changed: {en: 'Your sign-in email address changed.', es: 'Cambió tu correo de acceso.'},
  google_connected: {en: 'Google sign-in was connected.', es: 'Se conectó el acceso con Google.'},
  google_disconnected: {en: 'Google sign-in was disconnected.', es: 'Se desconectó el acceso con Google.'},
} as const;

export const builtInRoles = {
  staff: {en: 'Staff', es: 'Empleado'},
  supervisor: {en: 'Supervisor', es: 'Supervisor'},
  manager: {en: 'Manager', es: 'Encargado'},
  admin: {en: 'Admin', es: 'Administrador'},
} as const;

export const backupPlaces = {
  folder: {en: 'Backup folder', es: 'Carpeta de copias'},
  off_box: {en: 'Off-box storage', es: 'Almacenamiento fuera del servidor'},
  cloud: {en: 'Waitron Cloud', es: 'Waitron Cloud'},
  spare: {en: 'Copy on the spare box', es: 'Copia en el servidor de reserva'},
  stream: {en: 'Continuous copy', es: 'Copia continua'},
} as const;

export function relayStaffNotice(body: Exclude<RelayStaffNotice, {class: 'attendance_question' | 'monthly_hours_reminder' | 'certificate_reminder'}>): {subject: string; text: string; html?: string} {
  const language = body.locale.startsWith('es') ? 'es' : 'en';
  if (body.class === 'box_alert') return relayBoxNotice(body);
  const at = mailDayTime(body.facts.at, body.locale, body.timeZone);
  const venue = body.displayName;
  switch (body.class) {
    case 'email_changed': {
      const {editorName} = body.facts;
      return language === 'es' ? {
        subject: 'Se cambió tu correo de acceso',
        text: `${editorName} cambió el correo con el que entras en ${venue} el ${at}. Los mensajes de tu cuenta ahora van a la nueva dirección. Si no esperabas este cambio, avisa a un administrador del local.\n`,
      } : {
        subject: 'Your sign-in email was changed',
        text: `${editorName} changed the email address you sign in with at ${venue} on ${at}. Messages for your account now go to the new address. If you weren’t expecting this, tell a venue administrator.\n`,
      };
    }
    case 'security_change': {
      if (body.facts.change === 'pin_changed_by_manager') {
        const {editorName} = body.facts;
        return language === 'es'
          ? {subject: 'Se cambió tu PIN de Waitron', text: `${editorName} ha cambiado tu PIN en ${venue} el ${at}.\n`}
          : {subject: 'Your Waitron PIN was changed', text: `${editorName} has changed your PIN at ${venue} on ${at}.\n`};
      }
      const change = securityChanges[body.facts.change][language];
      return language === 'es' ? {
        subject: 'Cambió la seguridad de tu cuenta',
        text: `${venue}\n\n${change} Cambio realizado el ${at}. Si no has sido tú, elimina los métodos de acceso que no reconozcas y cambia tu contraseña. Si no puedes entrar, pide ayuda a un administrador del local.\n`,
      } : {
        subject: 'Your account security changed',
        text: `${venue}\n\n${change} Changed on ${at}. If this wasn’t you, remove any sign-in method you don’t recognise and change your password. If you can’t sign in, ask a venue administrator for help.\n`,
      };
    }
    case 'role_membership_changed': {
      const {change, editorName} = body.facts;
      const role = 'builtInKey' in body.facts ? builtInRoles[body.facts.builtInKey][language] : body.facts.roleName;
      const added = change === 'added';
      const roleSuffix = 'builtInKey' in body.facts ? `: ${role}` : '';
      return language === 'es' ? {
        subject: added ? 'Rol añadido' + roleSuffix : 'Rol quitado',
        text: `${venue}\n\n${editorName} te ${added ? 'añadió al' : 'quitó del'} rol ${role} el ${at}.\n`,
      } : {
        subject: added ? 'Role added' + roleSuffix : 'Role removed',
        text: `${venue}\n\n${editorName} ${added ? 'added you to' : 'removed you from'} ${role} on ${at}.\n`,
      };
    }
  }
}

type BoxNotice = Extract<RelayStaffNotice, {class: 'box_alert'}>;
type BoxAlertFacts = BoxNotice['facts'];
type BackupFacts = Extract<BoxAlertFacts, {code: 'backup.overdue' | 'backup.resumed'}>;

function observedTime(locale: string, timestamp: string, offset: number): string {
  const minutes = Math.abs(offset);
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const remainder = String(minutes % 60).padStart(2, '0');
  return mailDayTime(timestamp, locale, `${offset < 0 ? '-' : '+'}${hours}:${remainder}`);
}

function backupNotice(spanish: boolean, facts: BackupFacts, day: (date: string) => string): [string, string] {
  const name = (place: keyof typeof backupPlaces) => backupPlaces[place][spanish ? 'es' : 'en'];
  const lastGood = (date: string) => `${spanish ? 'última copia correcta el' : 'last good backup'} ${day(date)}`;
  if (facts.code === 'backup.resumed') {
    const working = facts.working.map(entry => `${name(entry.place)}, ${lastGood(entry.day)}`).join('; ');
    const failing = facts.failing.map(entry => name(entry.place)).join(', ');
    return spanish ? [
      'Una copia de seguridad vuelve a funcionar',
      `${facts.working.length === 1 ? 'Vuelve' : 'Vuelven'} a funcionar: ${working}.`
        + (failing && ` ${facts.failing.length === 1 ? 'Sigue' : 'Siguen'} fallando: ${failing}.`),
    ] : [
      'A backup is working again',
      `Working again: ${working}.` + (failing && ` Still failing: ${failing}.`),
    ];
  }
  const since = spanish ? 'falla al menos desde el' : 'failing since at least';
  const refused = spanish ? ' Se rechazó el acceso.' : ' Access was refused.';
  const lines = facts.failing.map(entry => `${name(entry.place)}: `
    + ('lastGood' in entry ? `${lastGood(entry.lastGood)}.` : `${since} ${day(entry.failingSince)}.`)
    + (entry.refused ? refused : ''));
  const others = facts.others.map(entry => `${name(entry.place)}, `
    + ('lastGood' in entry ? lastGood(entry.lastGood) : spanish ? 'al día' : 'up to date')).join('; ');
  if (others) lines.push(`${spanish ? 'Otras copias' : 'Other backups'}: ${others}.`);
  const heading = !spanish ? 'Not working:' : facts.failing.length === 1 ? 'No funciona:' : 'No funcionan:';
  return [
    spanish ? 'Una copia de seguridad ha dejado de funcionar' : 'A backup has stopped working',
    [heading, ...lines].join('\n\n'),
  ];
}

function relayBoxNotice(body: BoxNotice) {
  const spanish = body.locale.startsWith('es');
  const day = (date: string) => mailDay(date, body.locale, 'UTC');
  const render = (subject: string, message: string) => ({subject, text: `${body.displayName}\n\n${message}\n`});
  switch (body.facts.code) {
    case 'storage.space_low':
    case 'storage.disk_full':
    case 'backup.archives_deleted':
    case 'upgrade.rolled_back':
    case 'backup.run_stopped':
    case 'clock.corrected':
    case 'backup.downloaded': {
      const sender = body.displayName;
      const language = body.locale;
      const facts = body.facts;
      const params = facts.code === 'clock.corrected'
        ? {...facts, direction: facts.stepMs < 0 ? 'back' : 'forward'}
        : facts.code === 'backup.archives_deleted'
          ? {...facts, severalDays: facts.date !== facts.lastDate}
          : facts;
      const message = boxEmailMessage(facts.code, mailLanguage(language === 'es' ? 'es-ES' : language), sender, params);
      return renderNotice(WAITRON_DEFAULTS, {sender, language, ...message});
    }
    case 'backup.overdue':
    case 'backup.resumed':
      return render(...backupNotice(spanish, body.facts, day));
    case 'start.unplanned_stop': {
      const at = observedTime(body.locale, body.facts.lastRunningAt, body.facts.lastRunningOffsetMinutes);
      return spanish
        ? render('El servidor se detuvo de forma inesperada', `El servidor se detuvo de forma inesperada. Última hora en funcionamiento: ${at}.`)
        : render('The box stopped unexpectedly', `The box stopped unexpectedly. It was last running at ${at}.`);
    }
    case 'start.shutdown_paused':
      return spanish
        ? render('Se pausó el apagado del servidor', `El servidor sigue encendido. Consulta Sistema → Estado del servidor (${body.facts.errorCode}).`)
        : render('The box shutdown paused', `The box is still running. See System → Box status (${body.facts.errorCode}).`);
    case 'start.shutdown_upload_stalled':
      return spanish
        ? render('La subida de la copia se ha detenido', 'El servidor sigue encendido porque la subida se ha detenido. Consulta Sistema → Estado del servidor.')
        : render('The backup upload stalled', 'The box is still running because the upload stalled. See System → Box status.');
    case 'start.selling_unconfirmed':
      return spanish
        ? render('El servidor arrancó sin confirmación de la copia', 'Al arrancar, el servidor no pudo confirmar que seguía siendo el principal. Seguirá comprobándolo. Si trasladaste el servicio a otro servidor, usa ese servidor y deja este apagado.')
        : render('The box started without backup confirmation', 'At startup, the box could not confirm it was still the main box. It will keep checking. If you moved service to another box, use that box and leave this one switched off.');
    case 'venue.bank_account_changed': {
      const {editorName, previousAccount, newAccount, changedAt, changedAtOffset} = body.facts;
      const at = observedTime(body.locale, changedAt, changedAtOffset);
      return spanish
        ? render('Cambió la cuenta bancaria del local', `${editorName ?? 'Un administrador'} cambió la cuenta bancaria el ${at}.\n\nCuenta anterior: ${previousAccount ?? 'ninguna'}\n\nCuenta nueva: ${newAccount ?? 'ninguna'}\n\nSi no esperabas este cambio, revisa los ajustes del local.`)
        : render('The venue’s bank account changed', `${editorName ?? 'An administrator'} changed the bank account on ${at}.\n\nPrevious account: ${previousAccount ?? 'none'}\n\nNew account: ${newAccount ?? 'none'}\n\nIf you weren’t expecting this change, check the venue settings.`);
    }
  }
}
