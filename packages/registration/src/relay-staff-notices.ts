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

export function relayStaffNotice(body: RelayStaffNotice) {
  const language = body.locale.startsWith('es') ? 'es' : 'en';
  if (body.class === 'box_alert' || body.class === 'certificate_reminder') return relayBoxNotice(body);
  if (body.class === 'attendance_question') {
    const day = mailDay(body.facts.businessDay, body.locale, 'UTC');
    const missing = {
      in: {en: 'a clock-in', es: 'el fichaje de entrada'},
      out: {en: 'a clock-out', es: 'el fichaje de salida'},
      both: {en: 'a clock-in and a clock-out', es: 'los fichajes de entrada y salida'},
    }[body.facts.missing][language];
    return language === 'es'
      ? {subject: 'Revisa tus fichajes', text: `${body.displayName}\n\nEl ${day} ${body.facts.missing==='both'?'faltan':'falta'} ${missing}. Revisa tus fichajes en Waitron.\n`}
      : {subject: 'Check your timesheet', text: `${body.displayName}\n\nOn ${day}, you’re missing ${missing}. Check your timesheet in Waitron.\n`};
  }
  if (body.class === 'monthly_hours_reminder') {
    const {periodStart, scheduledCloseAt, count} = body.facts;
    const day = mailDay(periodStart, body.locale, 'UTC');
    const closes = mailDayTime(scheduledCloseAt, body.locale, body.timeZone);
    const number = new Intl.NumberFormat(body.locale).format(count);
    return language === 'es'
      ? {subject: 'Revisa las horas del mes', text: `${body.displayName}\n\nFichajes pendientes de revisar: ${number}. Periodo desde el ${day}. El cierre está previsto para el ${closes}.\n`}
      : {subject: 'Review the month’s hours', text: `${body.displayName}\n\nClock entries to review: ${number}. The period started on ${day}. It is due to close on ${closes}.\n`};
  }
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

type BoxNotice = Extract<RelayStaffNotice, {class: 'box_alert' | 'certificate_reminder'}>;
type BoxAlertFacts = Extract<BoxNotice, {class: 'box_alert'}>['facts'];
type ClockFacts = Extract<BoxAlertFacts, {code: 'clock.corrected'}>;
type BackupFacts = Extract<BoxAlertFacts, {code: 'backup.overdue' | 'backup.resumed'}>;

function observedTime(locale: string, timestamp: string, offset: number): string {
  const minutes = Math.abs(offset);
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const remainder = String(minutes % 60).padStart(2, '0');
  return mailDayTime(timestamp, locale, `${offset < 0 ? '-' : '+'}${hours}:${remainder}`);
}

function duration(locale: string, milliseconds: number): string {
  const units = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1_000]] as const;
  const parts: string[] = [];
  let remaining = Math.abs(milliseconds);
  for (const [unit, size] of units) {
    const value = unit === 'second' && parts.length === 0 ? remaining / size : Math.floor(remaining / size);
    remaining -= value * size;
    if (value || parts.length === 0 && unit === 'second') {
      parts.push(new Intl.NumberFormat(locale, {style: 'unit', unit, unitDisplay: 'long'}).format(value));
    }
    if (parts.length === 2) break;
  }
  return new Intl.ListFormat(locale).format(parts);
}

function bytes(locale: string, count: number): string {
  const gigabytes = Math.round(count / 1e6) >= 1000;
  return new Intl.NumberFormat(locale, {
    style: 'unit', unit: gigabytes ? 'gigabyte' : 'megabyte', maximumFractionDigits: gigabytes ? 1 : 0,
  }).format(count / (gigabytes ? 1e9 : 1e6));
}

function clockNotice(locale: string, spanish: boolean, facts: ClockFacts): [string, string] {
  const before = observedTime(locale, facts.before, facts.beforeOffsetMinutes);
  const after = observedTime(locale, facts.after, facts.afterOffsetMinutes);
  const amount = duration(locale, facts.stepMs);
  const step = spanish
    ? `${facts.stepMs > 0 ? 'adelantó' : facts.stepMs < 0 ? 'atrasó' : 'cambió'} ${amount}`
    : `${facts.stepMs > 0 ? 'moved forward' : facts.stepMs < 0 ? 'moved back' : 'moved'} ${amount}`;
  if (facts.unverified) return spanish ? [
    'El servidor no pudo confirmar el cambio de hora',
    `El reloj marcaba ${before} antes y ${after} después. El servidor intentó corregirlo (${step}). Comprueba la hora en Sistema → Estado del servidor.`,
  ] : [
    'The box could not confirm the clock correction',
    `The clock read ${before} before and ${after} after. The box tried to correct it (${step}). Check the box's clock under System → Box status.`,
  ];

  let source: string;
  if (facts.source === 'staff') {
    const device = facts.device ? (spanish ? `la caja ${facts.device}` : `till ${facts.device}`) : (spanish ? 'una caja' : 'a till');
    const person = facts.person ?? (spanish ? 'un miembro del personal' : 'a staff member');
    source = spanish ? `Hora de ${device}, confirmada por ${person}.` : `Time from ${device}, confirmed by ${person}.`;
  } else if (facts.source === 'setup') {
    const device = spanish ? 'Hora del dispositivo de configuración o restauración' : 'Time from the setup or restore device';
    source = facts.person ? `${device} (${facts.person}).` : device + '.';
  } else {
    source = spanish ? `Hora del dispositivo de ${facts.person ?? 'un administrador'}.`
      : (facts.person ? `Time from ${facts.person}'s device.` : 'Time from an administrator’s device.');
  }
  return spanish
    ? ['Se corrigió el reloj del servidor', `${source} El reloj se ${step}, de ${before} a ${after}.`]
    : ["The box's clock was set", `${source} The clock ${step}, from ${before} to ${after}.`];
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
  if (body.class === 'certificate_reminder') {
    const {facts} = body;
    const date = day(facts.date);
    if (facts.stage === 'expired') return spanish
      ? render('Caducó el certificado de la AEAT', `El certificado de la AEAT caducó el ${date}. Las ventas continúan, pero los registros fiscales esperan hasta que instales uno nuevo en Ajustes del local.`)
      : render('AEAT certificate expired', `The AEAT certificate expired on ${date}. Sales continue, but fiscal records wait until you install a new one in Venue settings.`);
    const days = new Intl.NumberFormat(body.locale, {style: 'unit', unit: 'day', unitDisplay: 'long'}).format(facts.daysLeft);
    return spanish
      ? render(facts.daysLeft === 0 ? 'Caduca hoy el certificado de la AEAT' : 'Caduca pronto el certificado de la AEAT', `El certificado de la AEAT caduca el ${date} (${facts.daysLeft === 0 ? 'hoy' : `dentro de ${days}`}). Instala uno nuevo en Ajustes del local antes de que caduque para evitar que los registros fiscales queden en espera.`)
      : render(facts.daysLeft === 0 ? 'AEAT certificate expires today' : 'AEAT certificate expires soon', `The AEAT certificate expires on ${date} (${facts.daysLeft === 0 ? 'today' : `in ${days}`}). Install a new certificate in Venue settings before it expires to keep fiscal records flowing.`);
  }
  switch (body.facts.code) {
    case 'storage.space_low':
      return spanish
        ? render('Al servidor le queda poco espacio en disco', 'Al servidor le quedan unos 2 GB o menos. Si se llena, no podrá guardar nada. Mira qué ocupa espacio en Sistema → Estado del servidor.')
        : render('The box is nearly out of disk space', 'The box has about 2 GB left or less. If it fills up, it cannot save anything. See what is using space under System → Box status.');
    case 'storage.disk_full':
      return spanish
        ? render('El servidor se ha quedado sin espacio', 'El servidor no puede guardar pedidos, cobros ni fichajes. En Sistema → Estado del servidor, pulsa Liberar. El botón borra solo archivos que el servidor ya no necesita.')
        : render('The box is out of disk space', 'The box cannot save orders, payments or clock-ins. Under System → Box status, choose Free. This button deletes only files the box no longer needs.');
    case 'backup.archives_deleted': {
      const {count, date, lastDate} = body.facts;
      const first = day(date);
      const dates = date === lastDate ? first : (spanish ? `del ${first} al ${day(lastDate)}` : `${first} to ${day(lastDate)}`);
      const copies = new Intl.NumberFormat(body.locale).format(count);
      return spanish
        ? render('Se borraron copias antiguas por falta de espacio', `El servidor borró ${count === 1 ? 'su copia de seguridad más antigua' : `sus ${copies} copias más antiguas`} (${dates}).`)
        : render('Old backups deleted due to low disk space', `The box deleted its ${count === 1 ? 'oldest backup' : `${copies} oldest backups`} (${dates}).`);
    }
    case 'backup.run_stopped': {
      const needed = bytes(body.locale, body.facts.neededBytes);
      const available = bytes(body.locale, body.facts.availableBytes);
      if (needed === available && body.facts.availableBytes < body.facts.neededBytes) {
        return spanish
          ? render('No se hizo la copia por falta de espacio', `Hay menos espacio libre del que necesita la copia (unos ${needed}).`)
          : render('Backup skipped due to low disk space', `There is less free space than the backup needs (about ${needed}).`);
      }
      return spanish
        ? render('No se hizo la copia por falta de espacio', `La copia necesita ${needed} libres y el disco tiene ${available}.`)
        : render('Backup skipped due to low disk space', `The backup needs ${needed} free and the disk has ${available}.`);
    }
    case 'backup.downloaded': {
      const {editorName, downloadedAt, downloadedAtOffset} = body.facts;
      const at = observedTime(body.locale, downloadedAt, downloadedAtOffset);
      return spanish
        ? render(`${body.displayName}: se ha descargado una copia de seguridad`, `${editorName} ha descargado una copia de seguridad el ${at}. Contiene los datos de ventas y personal.`)
        : render(`${body.displayName}: a backup was downloaded`, `${editorName} downloaded a backup on ${at}. It holds your sales and staff data.`);
    }
    case 'backup.overdue':
    case 'backup.resumed':
      return render(...backupNotice(spanish, body.facts, day));
    case 'upgrade.rolled_back': {
      const {fromVersion, toVersion} = body.facts;
      return spanish
        ? render('El servidor revirtió una actualización', `La actualización a ${toVersion} no se completó. El servidor ha vuelto a la versión ${fromVersion}. Consulta Sistema → Estado del servidor.`)
        : render('The box rolled back an upgrade', `The upgrade to ${toVersion} did not complete. The box is back on ${fromVersion}. See System → Box status.`);
    }
    case 'clock.corrected':
      return render(...clockNotice(body.locale, spanish, body.facts));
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
