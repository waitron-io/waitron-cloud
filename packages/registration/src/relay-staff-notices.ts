import {emailChanged, securityChangeEmail, SECURITY_CHANGE_EMAIL_WORDS, BACKUP_STOPPED_EMAIL_WORDS, boxEmailMessage, mailLanguage, mailWords, renderNotice} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import {mailDayTime} from './mail-dates.ts';
import type {RelayStaffNotice} from './relay-payload.ts';

export const securityChanges = SECURITY_CHANGE_EMAIL_WORDS.en.changes;

export const builtInRoles = {
  staff: {en: 'Staff', es: 'Empleado'},
  supervisor: {en: 'Supervisor', es: 'Supervisor'},
  manager: {en: 'Manager', es: 'Encargado'},
  admin: {en: 'Admin', es: 'Administrador'},
} as const;

export function relayStaffNotice(body: Exclude<RelayStaffNotice, {class: 'attendance_question' | 'monthly_hours_reminder' | 'certificate_reminder'}>): {subject: string; text: string; html?: string} {
  const language = body.locale.startsWith('es') ? 'es' : 'en';
  if (body.class === 'box_alert') return relayBoxNotice(body);
  const {displayName: sender, locale: tag, timeZone, facts} = body;
  const locale = tag === 'es' ? 'es-ES' : tag;
  if (body.class === 'email_changed' || body.class === 'security_change') {
    const message = body.class === 'email_changed'
      ? emailChanged({...body.facts, locale, venue: sender}, timeZone)
      : securityChangeEmail(locale, sender, facts.at, timeZone, body.facts);
    return renderNotice(WAITRON_DEFAULTS, {sender, language: tag, ...message});
  }
  const at = mailDayTime(facts.at, tag, timeZone);
  const venue = sender;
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

type BoxNotice = Extract<RelayStaffNotice, {class: 'box_alert'}>;

function relayBoxNotice({displayName: sender, locale: language, facts}: BoxNotice) {
  const locale = mailLanguage(language === 'es' ? 'es-ES' : language);
  if ('backupsUrl' in facts) {
    const {backupsUrl, ...params} = facts;
    const message = boxEmailMessage(facts.code, locale, sender, params);
    const label = mailWords(BACKUP_STOPPED_EMAIL_WORDS, locale).link.slice(0, -1);
    return renderNotice(WAITRON_DEFAULTS, {sender, language, ...message, action: {label, url: backupsUrl}});
  }
  const params = facts.code === 'clock.corrected'
    ? {...facts, direction: facts.stepMs < 0 ? 'back' : 'forward'}
    : facts.code === 'backup.archives_deleted'
      ? {...facts, severalDays: facts.date !== facts.lastDate}
      : facts;
  const message = boxEmailMessage(facts.code, locale, sender, params);
  return renderNotice(WAITRON_DEFAULTS, {sender, language, ...message});
}
