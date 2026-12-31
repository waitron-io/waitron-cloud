import type {AddressLookupCap} from './address-lookup-admission.ts';
import {trialReminderDates} from './billing-trials.ts';

export type AccountLocale = 'en' | 'es';
export interface AccountNotification { email: string; locale?: AccountLocale; }
export interface EmailChangedNotice extends AccountNotification { contactEmail:string; }
export interface AccountEmail extends AccountNotification { token: string; expiresAt: string; }
export interface AccountSignInCheck extends AccountEmail { code: string; }
export const validLocale = (value: unknown): value is AccountLocale => value === 'en' || value === 'es';

export function validNewPassword(value: unknown): value is string {
  return typeof value === 'string' && Buffer.byteLength(value) <= 1024 && [...value].length >= 15;
}

export function normaliseEmail(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 254) return undefined;
  const email = value.trim().toLowerCase();
  const parts = email.split('@');
  const local = parts[0] ?? '';
  const domain = parts[1] ?? '';
  const labels = domain.split('.');
  // Start with ASCII dot-atom addresses; quoted local parts and SMTPUTF8 need provider support.
  if (parts.length !== 2 || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)
    || labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return undefined;
  return email;
}

export interface OwnerTransferMail extends AccountNotification {offerId:string;businessNames?:string[];event:'invitation'|'accepted'|'cancelled'}
export function validOwnerTransferMail(message:AccountNotification):message is OwnerTransferMail {
 return 'offerId' in message&&typeof message.offerId==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(message.offerId)
  &&(!('businessNames' in message)||Array.isArray(message.businessNames)&&message.businessNames.every(name=>typeof name==='string'))
  &&'event' in message&&['invitation','accepted','cancelled'].includes(String(message.event));
}

export interface SignupVolumeNotice extends AccountNotification {
  event: 'signup_volume';
  accountId: string;
  day: string;
  threshold: number;
}

const noticeId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export type BackupDownloadNotice = AccountNotification & {downloadedAt:string;venueId:string;venueName:string|null};
export function validBackupDownloadNotice(message:AccountNotification):message is BackupDownloadNotice {
  const {venueId,venueName,downloadedAt}=message as Partial<BackupDownloadNotice>;
  return typeof downloadedAt==='string' && Number.isFinite(Date.parse(downloadedAt)) && typeof venueId==='string' && noticeId.test(venueId)
    && (venueName===null || typeof venueName==='string' && venueName.length<=320);
}

export type BackupsDeletedNotice = AccountNotification & {deletedAt:string;venueId:string;venueName:string|null;count:number;noneLeft:boolean};
export function validBackupsDeletedNotice(message:AccountNotification):message is BackupsDeletedNotice {
  const {venueId,venueName,deletedAt,count,noneLeft}=message as Partial<BackupsDeletedNotice>;
  return validBackupDownloadNotice({email:message.email,venueId,venueName,downloadedAt:deletedAt} as AccountNotification)
    && Number.isSafeInteger(count) && count!>0 && typeof noneLeft==='boolean';
}

export interface BillingTrialReminder extends AccountNotification {
  accountId: string;
  organisationId: string;
  venueId: string;
  venueName: string | null;
  trialEndsOn: string;
  dueOn: string;
}

export function validBillingTrialReminder(message: AccountNotification): message is BillingTrialReminder {
  const fields = message as Partial<BillingTrialReminder>;
  const ends = fields.trialEndsOn;
  return [fields.accountId, fields.organisationId, fields.venueId].every(id => typeof id === 'string' && noticeId.test(id))
    && (fields.venueName === null || typeof fields.venueName === 'string' && fields.venueName.length <= 320)
    && typeof ends === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ends) && Number.isFinite(Date.parse(ends))
    && new Date(ends).toISOString().slice(0, 10) === ends
    && typeof fields.dueOn === 'string' && trialReminderDates(ends).includes(fields.dueOn);
}

export interface PaidMailPauseNotice extends AccountNotification {
  accountId:string;organisationId:string;venueId:string;pauseId:string;
  operator:boolean;operatorRequired:boolean;venueName:string|null;
}
export function validPaidMailPauseNotice(message:AccountNotification):message is PaidMailPauseNotice {
  const fields=message as Partial<PaidMailPauseNotice>;
  return [fields.accountId,fields.organisationId,fields.venueId,fields.pauseId]
    .every(id=>typeof id==='string'&&noticeId.test(id))
    &&typeof fields.operator==='boolean'&&typeof fields.operatorRequired==='boolean'
    &&(fields.venueName===null||typeof fields.venueName==='string'&&fields.venueName.length<=320);
}

export interface MenuBlockReasons {
  ground:'law'|'terms'|'order';
  /** The legal or contract ground; null for an order. */
  rule:string|null;
  /** What we found; null for an order, whose notice gives only the authority's reason. */
  facts:string|null;
  /** Why the content breaks the rule; for an order, the authority's stated reason. */
  explanation:string;
  reportLed:boolean;
  /** The order; null for our own blocks, as are the two fields after it. The date is YYYY-MM-DD. */
  authority:string|null;
  orderReference:string|null;
  orderDate:string|null;
  /** The places an order is limited to; null if it names no limit, and for our own blocks. */
  scope:string|null;
  /** How an order says it can be challenged; null otherwise, because that notice has fixed words. */
  challenge:string|null;
}
export interface MenuBlockedNotice extends AccountNotification,MenuBlockReasons {
  accountId:string;organisationId:string;venueId:string;blockId:string;venueName:string|null;blockedAt:string;contactEmail:string;
}
/** A real calendar day written YYYY-MM-DD. */
export const validCalendarDay=(value:unknown):value is string=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)
  &&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
export function validMenuBlockedNotice(message:AccountNotification):message is MenuBlockedNotice {
  const fields=message as Partial<MenuBlockedNotice>,order=fields.ground==='order';
  const text=(value:unknown)=>typeof value==='string'&&value.trim()!=='';
  return [fields.accountId,fields.organisationId,fields.venueId,fields.blockId].every(id=>typeof id==='string'&&noticeId.test(id))
    &&(order||fields.ground==='law'||fields.ground==='terms')&&text(fields.explanation)
    &&(order?fields.rule===null&&fields.facts===null&&validCalendarDay(fields.orderDate)
        &&[fields.authority,fields.orderReference,fields.challenge].every(text)&&(fields.scope===null||text(fields.scope))
      :text(fields.rule)&&text(fields.facts)
        &&[fields.authority,fields.orderReference,fields.orderDate,fields.scope,fields.challenge].every(value=>value===null))
    &&typeof fields.reportLed==='boolean'&&(fields.venueName===null||text(fields.venueName))
    &&typeof fields.blockedAt==='string'&&Number.isFinite(Date.parse(fields.blockedAt))
    &&typeof fields.contactEmail==='string'&&normaliseEmail(fields.contactEmail)===fields.contactEmail;
}

/** The most characters each typed value may have, counted as a browser's maxlength does. */
const contactLimits={address:2000,name:200,text:5000};
/** What was typed in the report or contact form, for our own mailbox. */
export interface ContactMessage extends AccountNotification {
  form:'report'|'contact';
  /** The two forms' free text, the only value that may hold line breaks. */
  text:string;
  /** Where to answer. Null only for a report of child abuse without a name and email. */
  from:string|null;
  name:string|null;
  /** The page a report is about; null for a contact message. */
  address:string|null;
  childAbuse:boolean;
  sentAt:string;
}
export function validContactMessage(message:AccountNotification):message is ContactMessage {
  const fields=message as Partial<ContactMessage>,report=fields.form==='report';
  const text=(value:unknown,limit:number)=>typeof value==='string'&&value.trim()!==''&&value.length<=limit;
  const line=(value:unknown,limit:number)=>text(value,limit)&&!/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value as string);
  return text(fields.text,contactLimits.text)&&typeof fields.childAbuse==='boolean'
    &&typeof fields.sentAt==='string'&&Number.isFinite(Date.parse(fields.sentAt))
    &&(fields.from===null?fields.childAbuse:typeof fields.from==='string'&&normaliseEmail(fields.from)===fields.from)
    &&(report?line(fields.address,contactLimits.address)&&(fields.name===null?fields.childAbuse:line(fields.name,contactLimits.name))
      :fields.form==='contact'&&fields.address===null&&fields.name===null&&!fields.childAbuse);
}

/** To the person who reported. It repeats nothing they typed, because anyone can enter someone else's address. */
export interface ReportReceipt extends AccountNotification {sentAt:string}
export function validReportReceipt(message:AccountNotification):message is ReportReceipt {
  return 'sentAt' in message&&typeof message.sentAt==='string'&&Number.isFinite(Date.parse(message.sentAt));
}

export interface VenueSigningNotice extends AccountNotification {accountId:string;organisationId:string;venueId:string;domain:string}
export function validVenueSigningNotice(message:AccountNotification):message is VenueSigningNotice {
 return 'accountId' in message&&typeof message.accountId==='string'&&noticeId.test(message.accountId)
  &&'organisationId' in message&&typeof message.organisationId==='string'&&noticeId.test(message.organisationId)
  &&'venueId' in message&&typeof message.venueId==='string'&&noticeId.test(message.venueId)
  &&'domain' in message&&typeof message.domain==='string'&&normaliseEmail(`mail@${message.domain}`)===`mail@${message.domain}`;
}

export function validSignupVolumeNotice(message: AccountNotification): message is SignupVolumeNotice {
  return 'event' in message && message.event === 'signup_volume'
    && 'accountId' in message && typeof message.accountId === 'string' && noticeId.test(message.accountId)
    && 'day' in message && typeof message.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(message.day)
    && 'threshold' in message && typeof message.threshold === 'number' && Number.isSafeInteger(message.threshold) && message.threshold > 0;
}

export interface AddressCapNotice extends AccountNotification {
  event:'address_cap';
  accountId:string;
  bucket:AddressLookupCap['bucket'];
  period:string;
  venueId?:string;
  operatorVenueLink?:true;
}

export function validAddressCapNotice(message:AccountNotification):message is AddressCapNotice {
  if(!('event' in message)||message.event!=='address_cap'
    ||!('accountId' in message)||typeof message.accountId!=='string'||!noticeId.test(message.accountId)
    ||!('bucket' in message)||!('period' in message)||typeof message.period!=='string'
    ||'operatorVenueLink' in message&&(message.operatorVenueLink!==true||!('venueId' in message)))return false;
  switch(message.bucket){
    case 'paid_venue_month':
    case 'free_account_month':
      return /^\d{4}-\d{2}$/.test(message.period)&&'venueId' in message&&typeof message.venueId==='string'&&noticeId.test(message.venueId);
    case 'cloud_month':
    case 'free_month':
      return /^\d{4}-\d{2}$/.test(message.period)&&!('venueId' in message);
    case 'cloud_day':
    case 'free_day':
      return /^\d{4}-\d{2}-\d{2}$/.test(message.period)&&!('venueId' in message);
    default:
      return false;
  }
}

export interface MenuBlockMailFailedNotice extends AccountNotification {event:'menu_block_mail_failed';accountId:string;venueId:string}
export function validMenuBlockMailFailedNotice(message:AccountNotification):message is MenuBlockMailFailedNotice {
  const fields=message as Partial<MenuBlockMailFailedNotice>;
  return fields.event==='menu_block_mail_failed'
    &&[fields.accountId,fields.venueId].every(id=>typeof id==='string'&&noticeId.test(id));
}

export interface ContactMessageFailedNotice extends AccountNotification {event:'contact_message_failed';accountId:string;form:ContactMessage['form'];sentAt:string}
export function validContactMessageFailedNotice(message:AccountNotification):message is ContactMessageFailedNotice {
  const fields=message as Partial<ContactMessageFailedNotice>;
  return fields.event==='contact_message_failed'&&typeof fields.accountId==='string'&&noticeId.test(fields.accountId)
    &&(fields.form==='report'||fields.form==='contact')&&validReportReceipt(message);
}

export interface BackupTransferNotice extends AccountNotification {event:'backup_transfer_failed';accountId:string;venueId:string}
export function validBackupTransferNotice(message:AccountNotification):message is BackupTransferNotice {
  const fields=message as Partial<BackupTransferNotice>;
  return fields.event==='backup_transfer_failed'
    &&[fields.accountId,fields.venueId].every(id=>typeof id==='string'&&noticeId.test(id));
}

export const backupProblemCodes=['refused','unchecked','large','stopped','weekly_stopped','arrived','month_not_copied','check_gave_up','no_checked_copy','too_many_due','clock_wrong','second_place_unknown',
  'copy_on_its_way','copy_state_unknown','copy_still_stored','storage_refused','operation_failed','cleanup_not_run','unrecorded'] as const;
export type BackupProblem=typeof backupProblemCodes[number];
/** dueDays goes with too_many_due and files, at most five, with unrecorded. */
export interface BackupProblemVenue {venueId:string;reasons:BackupProblem[];dueDays?:number;files?:string[]}
export interface BackupAlarmNotice extends AccountNotification {event:'backup_alarm';accountId:string;venues:BackupProblemVenue[]}
export function validBackupAlarmNotice(message:AccountNotification):message is BackupAlarmNotice {
  const {event,accountId,venues}=message as Partial<BackupAlarmNotice>;
  return event==='backup_alarm'&&typeof accountId==='string'&&noticeId.test(accountId)
    &&Array.isArray(venues)&&venues.length>0&&venues.every(venue=>typeof venue?.venueId==='string'&&noticeId.test(venue.venueId)
      &&Array.isArray(venue.reasons)&&venue.reasons.length>0&&venue.reasons.every(reason=>backupProblemCodes.includes(reason))
      &&(venue.reasons.includes('too_many_due')?Number.isSafeInteger(venue.dueDays):venue.dueDays===undefined)
      &&(venue.reasons.includes('unrecorded')?Array.isArray(venue.files)&&venue.files.length>0&&venue.files.length<=5&&venue.files.every(id=>typeof id==='string'&&noticeId.test(id)):venue.files===undefined));
}
export interface AutomaticCode {country:string|null;environment:string;code:string}
interface AutomaticNotice extends AccountNotification {accountId:string;event:'automatic_codes';codes:AutomaticCode[]}
export function validAutomaticNotice(message:AccountNotification):message is AutomaticNotice{
  const {accountId,event,codes}=message as AutomaticNotice;
  return event==='automatic_codes'&&typeof accountId==='string'&&noticeId.test(accountId)
    &&Array.isArray(codes)&&codes.length>0&&codes.every(item=>item&&
      (item.country===null||typeof item.country==='string'&&/^[A-Z]{2}$/.test(item.country))
      &&(item.environment==='production'||item.environment==='test')&&typeof item.code==='string'
      &&item.code.length<=128&&/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/.test(item.code));
}
export function validGatewayLimit(limit:unknown){
 return (limit===undefined||typeof limit==='string'&&(
   ['menus','ordering','checks'].includes(limit)||/^(orders|open|burst|early)-[1-9]\d*$/.test(limit)&&Number.isSafeInteger(Number(limit.split('-')[1]))));
}
type GatewayNotice=AccountNotification & {accountId:string;event:'gateway_full';at:string} &
 ({limit?:string;venueId:string;venueName:string|null}|{limit:string;cell:string});
export function validGatewayNotice(message:AccountNotification):message is GatewayNotice{
 const notice=message as GatewayNotice;
 const {accountId,event,at,limit}=notice;
 const connection=typeof limit==='string'&&/^(open|burst|early)-/.test(limit);
 return event==='gateway_full'&&validGatewayLimit(limit)
  &&typeof accountId==='string'&&noticeId.test(accountId)
  &&('cell' in notice?connection&&typeof notice.cell==='string'&&noticeId.test(notice.cell)
   :!connection&&typeof notice.venueId==='string'&&noticeId.test(notice.venueId)
    &&(notice.venueName===null||typeof notice.venueName==='string'&&notice.venueName.length<=320))
  &&typeof at==='string'&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at;
}
export type OperatorWarning=GatewayNotice|AutomaticNotice|BackupAlarmNotice|BackupTransferNotice|SignupVolumeNotice|AddressCapNotice|MenuBlockMailFailedNotice|ContactMessageFailedNotice;
export function validOperatorWarning(message:AccountNotification):message is OperatorWarning {
  return validGatewayNotice(message)||validAutomaticNotice(message)||validBackupAlarmNotice(message)||validBackupTransferNotice(message)||validSignupVolumeNotice(message)||validAddressCapNotice(message)||validMenuBlockMailFailedNotice(message)||validContactMessageFailedNotice(message);
}
