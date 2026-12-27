import {
  BACKUP_STOPPED_EMAIL_WORDS, ROLE_MEMBERSHIP_EMAIL_WORDS, SECURITY_CHANGE_EMAIL_WORDS,
  boxEmailMessage, emailChanged, mailLanguage, mailWords, renderNotice,
  roleMembershipEmail, securityChangeEmail, shownRoleName,
} from '@waitron-io/ui-core/email';
import {WAITRON_DEFAULTS} from '@waitron-io/ui-core/theme/waitron';
import type {RelayStaffNotice} from './relay-payload.ts';

export const securityChanges = SECURITY_CHANGE_EMAIL_WORDS.en.changes;

export const builtInRoles = {staff: true, supervisor: true, manager: true, admin: true} as const;

export function relayStaffNotice(body: Exclude<RelayStaffNotice, {class: 'attendance_question' | 'monthly_hours_reminder' | 'certificate_reminder'}>) {
  if (body.class === 'box_alert') return relayBoxNotice(body);
  const {displayName: sender, locale: tag, timeZone, facts} = body;
  const locale = tag === 'es' ? 'es-ES' : tag;
  if (body.class === 'email_changed' || body.class === 'security_change') {
    const message = body.class === 'email_changed'
      ? emailChanged({...body.facts, locale, venue: sender}, timeZone)
      : securityChangeEmail(locale, sender, facts.at, timeZone, body.facts);
    return renderNotice(WAITRON_DEFAULTS, {sender, language: tag, ...message});
  }
  const role = 'builtInKey' in body.facts
    ? shownRoleName({builtInKey: body.facts.builtInKey, name: null}, [], locale).label
    : body.facts.roleName;
  const message = roleMembershipEmail({...body.facts, locale}, role, timeZone);
  // A restaurant's own words may appear only in the body.
  if ('roleName' in body.facts) {
    const copy = mailWords(ROLE_MEMBERSHIP_EMAIL_WORDS, mailLanguage(locale));
    message.subject = copy[body.facts.change].subject('').replace(/: $/, '');
  }
  return renderNotice(WAITRON_DEFAULTS, {sender, language: tag, ...message});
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
