import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from 'node:crypto';
import {normaliseEmail} from './account-input.ts';
import {isPairingUuid} from './pairing-proof.ts';
import {builtInRoles, securityChanges} from './relay-staff-notices.ts';
export class RelayMessageError extends Error {
 readonly code:'invalid_message'|'relay_unavailable'|'grant_unavailable'|'retry_blocked'|'provider_suppressed'|'retry_cooldown'|'message_conflict'|'paid_mail_paused';
 readonly retryAfter:number|undefined;
 constructor(code:RelayMessageError['code'],retryAfter?:number){super(code);this.code=code;this.retryAfter=retryAfter;}
}
export function messageError(code:RelayMessageError['code']):never{throw new RelayMessageError(code);}
type RelayV1Class = 'invitation' | 'password_reset' | 'email_change';
interface RelayRequest {
  messageId: string;
  grantId: string;
  grantRevision: number;
  recipient: string;
  displayName: string;
  locale: string;
  timeZone: string;
  expiresAt: string;
}
interface RelayV1Body extends RelayRequest {
  version: 1;
  class: RelayV1Class;
  token?: string;
  code?: string;
  codeExpiresAt?: string;
}
type RoleFacts = {change: 'added' | 'removed'; editorName: string; at: string}
  & ({builtInKey: keyof typeof builtInRoles} | {roleName: string});
type ClockFacts = {
  code: 'clock.corrected';
  before: string;
  after: string;
  beforeOffsetMinutes: number;
  afterOffsetMinutes: number;
  stepMs: number;
  source: 'admin' | 'staff' | 'setup';
  unverified: boolean;
  person?: string;
  device?: string;
};
type BoxAlertFacts =
  | {code: 'storage.space_low' | 'storage.disk_full'}
  | {code: 'backup.archives_deleted'; count: number; date: string; lastDate: string}
  | {code: 'backup.run_stopped'; neededBytes: number; availableBytes: number}
  | {code: 'upgrade.rolled_back'; fromVersion: string; toVersion: string}
  | ClockFacts
  | {code: 'start.unplanned_stop'; lastRunningAt: string; lastRunningOffsetMinutes: number}
  | {code: 'start.shutdown_paused'; errorCode: string}
  | {code: 'start.shutdown_upload_stalled' | 'start.selling_unconfirmed'}
  | {code: 'venue.bank_account_changed'; editorName: string | null; previousAccount: string | null;
      newAccount: string | null; changedAt: string; changedAtOffset: number};
type CertificateFacts = {date: string}
  & ({stage: 'due'; daysLeft: number} | {stage: 'expired'});
export type RelayStaffNotice = RelayRequest & {version: 2} & (
  | {class: 'email_changed'; facts: {editorName: string; at: string}}
  | {class: 'security_change'; facts: {change: keyof typeof securityChanges; at: string}}
  | {class: 'role_membership_changed'; facts: RoleFacts}
  | {class: 'box_alert'; facts: BoxAlertFacts}
  | {class: 'certificate_reminder'; facts: CertificateFacts}
  | {class: 'attendance_question'; facts: {businessDay: string; missing: 'in' | 'out' | 'both'}}
  | {class: 'monthly_hours_reminder'; facts: {periodStart: string; scheduledCloseAt: string; count: number; hoursUrl: string}}
);
interface ContentProof {length: number; sha256: string}
interface ClosedBills {count: number; total: string}
interface ReportTotals {received: string; deferredPayments: string; billsClosed: ClosedBills; tips: string; gross: string}
const tenders = ['cash', 'card', 'voucher', 'deferred', 'other'] as const;
interface TenderLine {method: typeof tenders[number]; amount: string; tip: string}
interface Seller {name: string; quantity: string; total: string}
interface RelayReportDetails {
  counts: {sales: number; corrections: number; voids: number};
  byOrigin: {deviceName: string | null; byMethod: TenderLine[]}[];
  outsidePayments: {orderNumber: number; amount: string; refunded: string}[];
  vat: {byRate: {rate: string; base: string; tax: string}[]; baseTotal: string; taxTotal: string};
  drawerCloses: {name: string; counted: string; difference: string}[];
  drawerReminders: {name: string; needsTill: boolean}[];
  openFloats: string[];
  departments: {departmentName: string | null; byMethod: TenderLine[]; billsClosed: ClosedBills}[];
  topSellers: (Seller & {variants: Seller[]})[];
}
const invoiceTypes = ['F1', 'F2', 'R1', 'R4', 'R5'] as const;
export type RelayInvoice = RelayRequest & {version: 2; class: 'invoice';
  facts: {invoiceNumber: string; invoiceType: typeof invoiceTypes[number]; total: string; duplicate: boolean;
    privacy?: {privacyNoticeUrl: string | null; privacyEmail: string | null; taxRecord: boolean}};
  attachment: ContentProof & {filename: string; contentType: 'application/pdf'};
};
export type RelayDailyReport = RelayRequest & {version: 2; class: 'daily_report';
  facts: {businessDay: string; salesUrl: string; totals: ReportTotals}; report?: ContentProof;
};
export type RelayDetached = {attachment: string} | {report: string};
export type RelayBody = (RelayV1Body | RelayStaffNotice | RelayInvoice | RelayDailyReport) & {typedRetry?:true};
export type RelayContent = RelayBody & {managementOrigin: string; detached?: RelayDetached; verifiedReport?: true};
export type RelayClass = RelayBody['class'];

export function paidRelayMessage(body: RelayBody): boolean {
  return body.version === 2 && (body.class === 'invoice' || body.class === 'daily_report'
    || body.class === 'attendance_question' || body.class === 'monthly_hours_reminder'
    || body.class === 'box_alert' && [
      'start.unplanned_stop', 'start.shutdown_paused', 'start.shutdown_upload_stalled', 'start.selling_unconfirmed', 'venue.bank_account_changed',
    ].includes(body.facts.code));
}

export function relayHoursLink(body: RelayBody, managementOrigin: string): string | undefined {
  if (body.class !== 'monthly_hours_reminder') return;
  const link = new URL('/hours', managementOrigin).href;
  if (link !== body.facts.hoursUrl) messageError('invalid_message');
  return link;
}

export function relayDailyReportLink(body: RelayDailyReport, managementOrigin: string | URL): string | undefined {
  const link = new URL('/sales/daily-report/' + body.facts.businessDay, managementOrigin).href;
  if (link === body.facts.salesUrl) return link;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function exact(value: unknown, fields: string[]): value is Record<string, unknown> {
  return object(value) && Object.keys(value).length === fields.length
    && fields.every(field => Object.hasOwn(value, field));
}
function date(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}
function paidTimestamp(value: unknown): boolean {
  return date(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)
    ? value.slice(0, -1) + '.000Z' : value);
}
export function validRelayDisplayName(value: unknown): value is string {
  return typeof value === 'string' && [...value].length <= 200 && !/[\p{Cc}\p{Cf}<>]/u.test(value);
}
function noticeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && [...value].length <= 80
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}
function calendarDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && date(value + 'T00:00:00.000Z');
}
function whole(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function releaseVersion(value: unknown): boolean {
  // Match the release versions the box host accepts.
  return typeof value === 'string' && value.length <= 50
    && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9]\d*))?$/.test(value);
}
function maskedAccount(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length > 130) return false;
  const parts = /^([A-Z0-9• ]+?)(?: \((.+)\))?$/u.exec(value);
  if (!parts) return false;
  const bank = parts[2];
  if (bank !== undefined && (!noticeLabel(bank)
    || /\p{Nd}{5,}/u.test(bank.replace(/[^\p{L}\p{N}]/gu, '')))) return false;
  const compact = parts[1]!.replaceAll(' ', '');
  return /^[A-Z]{2}\d{2}•{7,26}[A-Z0-9]{4}$/u.test(compact)
    && compact.match(/.{1,4}/gu)!.join(' ') === parts[1];
}
function validBoxAlert(facts: unknown): boolean {
  if (!object(facts)) return false;
  switch (facts.code) {
    case 'storage.space_low':
    case 'storage.disk_full':
    case 'start.shutdown_upload_stalled':
    case 'start.selling_unconfirmed':
      return exact(facts, ['code']);
    case 'start.unplanned_stop':
      return exact(facts, ['code', 'lastRunningAt', 'lastRunningOffsetMinutes'])
        && paidTimestamp(facts.lastRunningAt) && whole(facts.lastRunningOffsetMinutes, -840, 840);
    case 'start.shutdown_paused':
      return exact(facts, ['code', 'errorCode']) && typeof facts.errorCode === 'string'
        && /^[a-z0-9_.-]{1,100}$/i.test(facts.errorCode);
    case 'venue.bank_account_changed':
      return exact(facts, ['code', 'editorName', 'previousAccount', 'newAccount', 'changedAt', 'changedAtOffset'])
        && (facts.editorName === null || noticeLabel(facts.editorName))
        && maskedAccount(facts.previousAccount) && maskedAccount(facts.newAccount)
        && paidTimestamp(facts.changedAt) && whole(facts.changedAtOffset, -840, 840);
    case 'backup.archives_deleted':
      return exact(facts, ['code', 'count', 'date', 'lastDate']) && whole(facts.count, 1)
        && calendarDate(facts.date) && calendarDate(facts.lastDate) && facts.date <= facts.lastDate;
    case 'backup.run_stopped':
      return exact(facts, ['code', 'neededBytes', 'availableBytes'])
        && whole(facts.neededBytes, 0) && whole(facts.availableBytes, 0);
    case 'upgrade.rolled_back':
      return exact(facts, ['code', 'fromVersion', 'toVersion'])
        && releaseVersion(facts.fromVersion) && releaseVersion(facts.toVersion);
    case 'clock.corrected': {
      const fields = ['code', 'before', 'after', 'beforeOffsetMinutes', 'afterOffsetMinutes',
        'stepMs', 'source', 'unverified'];
      if (Object.hasOwn(facts, 'person')) {
        if (facts.unverified !== false || !noticeLabel(facts.person)) return false;
        fields.push('person');
      }
      if (Object.hasOwn(facts, 'device')) {
        if (facts.unverified !== false || facts.source !== 'staff' || !noticeLabel(facts.device)) return false;
        fields.push('device');
      }
      return exact(facts, fields) && date(facts.before) && date(facts.after)
        && whole(facts.beforeOffsetMinutes, -840, 840) && whole(facts.afterOffsetMinutes, -840, 840)
        && whole(facts.stepMs, Number.MIN_SAFE_INTEGER)
        && (facts.source === 'admin' || facts.source === 'staff' || facts.source === 'setup')
        && typeof facts.unverified === 'boolean';
    }
    default:
      return false;
  }
}
function validNotice(kind: unknown, facts: unknown): boolean {
  switch (kind) {
    case 'attendance_question':
      return exact(facts, ['businessDay', 'missing']) && calendarDate(facts.businessDay)
        && (facts.missing === 'in' || facts.missing === 'out' || facts.missing === 'both');
    case 'monthly_hours_reminder':
      return exact(facts, ['periodStart', 'scheduledCloseAt', 'count', 'hoursUrl'])
        && calendarDate(facts.periodStart) && paidTimestamp(facts.scheduledCloseAt) && whole(facts.count, 1)
        && typeof facts.hoursUrl === 'string' && facts.hoursUrl.length <= 259;
    case 'email_changed':
      return exact(facts, ['editorName', 'at']) && noticeLabel(facts.editorName) && date(facts.at);
    case 'security_change':
      return exact(facts, ['change', 'at']) && typeof facts.change === 'string'
        && Object.hasOwn(securityChanges, facts.change) && date(facts.at);
    case 'role_membership_changed': {
      const fields = ['change', 'editorName', 'at'];
      if (!object(facts) || (facts.change !== 'added' && facts.change !== 'removed')
        || !noticeLabel(facts.editorName) || !date(facts.at)) return false;
      if (Object.hasOwn(facts, 'builtInKey')) {
        return exact(facts, [...fields, 'builtInKey']) && typeof facts.builtInKey === 'string'
          && Object.hasOwn(builtInRoles, facts.builtInKey);
      }
      return exact(facts, [...fields, 'roleName']) && noticeLabel(facts.roleName);
    }
    case 'box_alert':
      return validBoxAlert(facts);
    case 'certificate_reminder':
      if (!object(facts) || !calendarDate(facts.date)) return false;
      if (facts.stage === 'due') return exact(facts, ['stage', 'date', 'daysLeft']) && whole(facts.daysLeft, 0);
      return facts.stage === 'expired' && exact(facts, ['stage', 'date']);
    default:
      return false;
  }
}
const maxPdfBytes = 1048576;
const maxReportBytes = 1572864;

function detachedField(value: unknown) {
  if (!object(value) || value.version !== 2) return;
  if (value.class === 'invoice') return 'attachment';
  if (value.class === 'daily_report' && Object.hasOwn(value, 'report')) return 'report';
}

/** Determine the request class from the authenticated body, before the larger byte limit applies. */
export function relayDetachedField(text: string) {
  try {return detachedField(JSON.parse(text));} catch {return undefined;}
}

function decimal(value: unknown): value is string {
  return typeof value === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)
    && Number.isFinite(Number(value));
}
function plainUrl(value: unknown, length: number): boolean {
  if (typeof value !== 'string' || [...value].length > length || !/^https?:\/\//i.test(value)
    || /[\s\p{Cc}\p{Cf}]/u.test(value)) return false;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
}
function contentProof(value: Record<string, unknown>, maxBytes: number): boolean {
  return whole(value.length, 1, maxBytes) && typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.sha256);
}
function closedBills(value: unknown): boolean {
  return exact(value, ['count', 'total']) && whole(value.count, 0) && decimal(value.total);
}
function invoiceFacts(value: unknown): boolean {
  if (!object(value)) return false;
  const fields = ['invoiceNumber', 'invoiceType', 'total', 'duplicate'];
  const privacy = value.privacy;
  return exact(value, privacy === undefined ? fields : [...fields, 'privacy'])
    && typeof value.invoiceNumber === 'string' && value.invoiceNumber.trim().length > 0
    && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value.invoiceNumber)
    && invoiceTypes.some(type => type === value.invoiceType) && decimal(value.total) && typeof value.duplicate === 'boolean'
    && (privacy === undefined || exact(privacy, ['privacyNoticeUrl', 'privacyEmail', 'taxRecord'])
      && (privacy.privacyNoticeUrl === null || plainUrl(privacy.privacyNoticeUrl, 500))
      && (privacy.privacyEmail === null || typeof privacy.privacyEmail === 'string'
        && privacy.privacyEmail.trim() === privacy.privacyEmail && normaliseEmail(privacy.privacyEmail) !== undefined)
      && typeof privacy.taxRecord === 'boolean');
}
function reportFacts(value: unknown): boolean {
  return exact(value, ['businessDay', 'salesUrl', 'totals']) && calendarDate(value.businessDay)
    && plainUrl(value.salesUrl, 259) && exact(value.totals, ['received', 'deferredPayments', 'billsClosed', 'tips', 'gross'])
    && decimal(value.totals.received) && decimal(value.totals.deferredPayments) && decimal(value.totals.tips)
    && decimal(value.totals.gross) && closedBills(value.totals.billsClosed);
}
function rows(value: unknown, valid: (row: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(valid);
}
function tenderLines(value: unknown): boolean {
  return rows(value, row => exact(row, ['method', 'amount', 'tip']) && tenders.some(method => method === row.method)
    && decimal(row.amount) && decimal(row.tip));
}
function seller(value: Record<string, unknown>): boolean {
  return typeof value.name === 'string' && decimal(value.quantity) && decimal(value.total);
}
function reportDetails(value: unknown): value is RelayReportDetails {
  return exact(value, ['counts', 'byOrigin', 'outsidePayments', 'vat', 'drawerCloses', 'drawerReminders', 'openFloats', 'departments', 'topSellers'])
    && exact(value.counts, ['sales', 'corrections', 'voids'])
    && whole(value.counts.sales, 0) && whole(value.counts.corrections, 0) && whole(value.counts.voids, 0)
    && rows(value.byOrigin, row => exact(row, ['deviceName', 'byMethod'])
      && (row.deviceName === null || typeof row.deviceName === 'string') && tenderLines(row.byMethod))
    && rows(value.outsidePayments, row => exact(row, ['orderNumber', 'amount', 'refunded'])
      && whole(row.orderNumber, 0) && decimal(row.amount) && decimal(row.refunded))
    && exact(value.vat, ['byRate', 'baseTotal', 'taxTotal'])
    && decimal(value.vat.baseTotal) && decimal(value.vat.taxTotal)
    && rows(value.vat.byRate, row => exact(row, ['rate', 'base', 'tax']) && decimal(row.rate) && decimal(row.base) && decimal(row.tax))
    && rows(value.drawerCloses, row => exact(row, ['name', 'counted', 'difference']) && typeof row.name === 'string'
      && decimal(row.counted) && decimal(row.difference))
    && rows(value.drawerReminders, row => exact(row, ['name', 'needsTill']) && typeof row.name === 'string'
      && typeof row.needsTill === 'boolean')
    && rows(value.openFloats, name => typeof name === 'string')
    && rows(value.departments, row => exact(row, ['departmentName', 'byMethod', 'billsClosed'])
      && (row.departmentName === null || typeof row.departmentName === 'string') && tenderLines(row.byMethod) && closedBills(row.billsClosed))
    && rows(value.topSellers, row => exact(row, ['name', 'quantity', 'total', 'variants']) && seller(row)
      && rows(row.variants, variant => exact(variant, ['name', 'quantity', 'total']) && seller(variant)));
}

function matchesProof(proof: ContentProof, content: Buffer | string): boolean {
  return Buffer.byteLength(content) === proof.length && createHash('sha256').update(content).digest('hex') === proof.sha256;
}

export function relayDetachedContent(body: RelayBody, detached: unknown) {
  if (body.class === 'invoice') {
    if (!exact(detached, ['attachment']) || typeof detached.attachment !== 'string'
      || detached.attachment.length !== Math.ceil(body.attachment.length / 3) * 4) messageError('invalid_message');
    const content = Buffer.from(detached.attachment, 'base64');
    if (content.toString('base64') !== detached.attachment || !matchesProof(body.attachment, content)) messageError('invalid_message');
    return {attachment: {filename: body.attachment.filename, contentType: body.attachment.contentType, content}};
  }
  if (body.class === 'daily_report' && body.report) {
    if (!exact(detached, ['report']) || typeof detached.report !== 'string' || !matchesProof(body.report, detached.report)) {
      messageError('invalid_message');
    }
    let report: unknown;
    try {report = JSON.parse(detached.report);} catch {return messageError('invalid_message');}
    if (!reportDetails(report)) messageError('invalid_message');
    return {report};
  }
  if (detached !== undefined) messageError('invalid_message');
}
const submitFields = [
  'version', 'messageId', 'grantId', 'grantRevision', 'class', 'recipient',
  'displayName', 'locale', 'timeZone', 'expiresAt',
];

type RelayLookup = {version: 1; messageId: string};
export function relayBody(text: string, submit: true): RelayBody;
export function relayBody(text: string, submit: boolean): RelayBody | RelayLookup;
export function relayBody(text: string, submit: boolean): RelayBody | RelayLookup {
  if (Buffer.byteLength(text) > 4096) messageError('invalid_message');
  let value: unknown;
  try {value = JSON.parse(text);} catch {return messageError('invalid_message');}
  if (!submit) {
    if (!exact(value, ['version', 'messageId']) || value.version !== 1 || !isPairingUuid(value.messageId)) {
      messageError('invalid_message');
    }
    return {version: 1, messageId: value.messageId};
  }
  if (!object(value) || (value.version !== 1 && value.version !== 2)
    || !isPairingUuid(value.messageId) || !isPairingUuid(value.grantId)
    || !Number.isSafeInteger(value.grantRevision) || Number(value.grantRevision) < 1
    || typeof value.recipient !== 'string' || normaliseEmail(value.recipient) !== value.recipient
    || Buffer.byteLength(value.recipient) > 254 || !validRelayDisplayName(value.displayName)
    || typeof value.locale !== 'string' || !['en', 'en-GB', 'en-US', 'es', 'es-ES'].includes(value.locale)
    || typeof value.timeZone !== 'string' || value.timeZone.length > 100 || !date(value.expiresAt)) {
    messageError('invalid_message');
  }
  try {new Intl.DateTimeFormat('en', {timeZone: value.timeZone});}
  catch {return messageError('invalid_message');}
  if (value.version === 2) {
    const fields = Object.hasOwn(value, 'typedRetry') ? [...submitFields, 'typedRetry'] : submitFields;
    if (value.class === 'invoice') {
      if (!exact(value, [...fields, 'facts', 'attachment']) || !invoiceFacts(value.facts)
        || !exact(value.attachment, ['filename', 'contentType', 'length', 'sha256'])
        || typeof value.attachment.filename !== 'string' || !/^[A-Za-z0-9_.-]+\.pdf$/.test(value.attachment.filename)
        || value.attachment.contentType !== 'application/pdf' || !contentProof(value.attachment, maxPdfBytes)) messageError('invalid_message');
    } else if (value.class === 'daily_report') {
      const hasReport = Object.hasOwn(value, 'report');
      if (!exact(value, hasReport ? [...fields, 'facts', 'report'] : [...fields, 'facts']) || !reportFacts(value.facts)
        || (hasReport && (!exact(value.report, ['length', 'sha256']) || !contentProof(value.report, maxReportBytes)))) {
        messageError('invalid_message');
      }
    } else if (!exact(value, [...fields, 'facts']) || !validNotice(value.class, value.facts)) {
      messageError('invalid_message');
    }
  } else if (value.class === 'email_change') {
    if (!exact(value, [...submitFields, 'code', 'codeExpiresAt'])
      || typeof value.code !== 'string' || !/^\d{6}$/.test(value.code) || !date(value.codeExpiresAt)) {
      messageError('invalid_message');
    }
  } else if ((value.class !== 'invitation' && value.class !== 'password_reset')
    || !exact(value, [...submitFields, 'token']) || typeof value.token !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(value.token)
    || Buffer.from(value.token, 'base64url').toString('base64url') !== value.token) {
    messageError('invalid_message');
  }
  const body = value as unknown as RelayBody;
  if (Object.hasOwn(value, 'typedRetry') && (value.typedRetry !== true || !paidRelayMessage(body))) messageError('invalid_message');
  return body;
}
export interface RelayKeyConfig {activeKeyId:string;keys:Record<string,string>}
export interface RelayPayloadBinding {installation_id:string;message_id:string;grant_id:string;grant_revision:number;class:RelayClass;key_id:string}
export class RelayKeys {
 readonly active:string;readonly #keys=new Map<string,Buffer>();
 constructor(config:RelayKeyConfig){
  if(!config||!config.keys||typeof config.keys!=='object'||Array.isArray(config.keys))messageError('relay_unavailable');
  for(const [id,key] of Object.entries(config.keys)){
   if(!/^[A-Za-z0-9_-]{1,64}$/.test(id)||typeof key!=='string'||!/^[a-fA-F0-9]{64}$/.test(key))messageError('relay_unavailable');
   this.#keys.set(id,Buffer.from(key,'hex'));
  }
  if(!this.#keys.has(config.activeKeyId))messageError('relay_unavailable');this.active=config.activeKeyId;
 }
 #key(id:string):Buffer{const key=this.#keys.get(id);if(!key)messageError('relay_unavailable');return key;}
 fingerprint(id:string,installationId:string,messageId:string,body:string):string{
  return id+':'+createHmac('sha256',this.#key(id)).update(JSON.stringify(['waitron-relay-v1',installationId,messageId,body])).digest('hex');
 }
 #aad(row:RelayPayloadBinding){return Buffer.from(JSON.stringify(['waitron-relay-v1',row.installation_id,row.message_id,row.grant_id,row.grant_revision,row.class,row.key_id]));}
 seal(row:RelayPayloadBinding,content:RelayContent):Buffer{
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.#key(row.key_id),nonce);cipher.setAAD(this.#aad(row));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(content),'utf8'),cipher.final()]);return Buffer.concat([nonce,cipher.getAuthTag(),encrypted]);
 }
 open(row:RelayPayloadBinding&{payload:Buffer}):RelayContent{
  try{
   const decipher=createDecipheriv('aes-256-gcm',this.#key(row.key_id),row.payload.subarray(0,12));decipher.setAAD(this.#aad(row));decipher.setAuthTag(row.payload.subarray(12,28));
   return JSON.parse(Buffer.concat([decipher.update(row.payload.subarray(28)),decipher.final()]).toString('utf8'));
  }catch{return messageError('relay_unavailable');}
 }
}
