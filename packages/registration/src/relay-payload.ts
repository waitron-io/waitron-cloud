import type {BookingEmail} from '@waitron-io/ui-core/email';
import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from 'node:crypto';
import {normaliseEmail} from './account-input.ts';
import {isPairingUuid} from './pairing-proof.ts';
import {canonicalOrigin} from './management-origin.ts';
import {builtInRoles, securityChanges} from './relay-staff-notices.ts';
export class RelayMessageError extends Error {
 readonly code:'invalid_message'|'relay_unavailable'|'grant_unavailable'|'retry_blocked'|'provider_suppressed'|'retry_cooldown'|'message_conflict'|'paid_mail_paused';
 readonly retryAfter:number|undefined;
 constructor(code:RelayMessageError['code'],retryAfter?:number){super(code);this.code=code;this.retryAfter=retryAfter;}
}
export function messageError(code:RelayMessageError['code']):never{throw new RelayMessageError(code);}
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
type RelayV1Body = RelayRequest & {version: 1} & (
  | {class: 'invitation' | 'password_reset'; token: string}
  | {class: 'password_reset'; code: string; dashboardOrigin?: string; greetingName?: string}
  | {class: 'invitation'; code: string; dashboardOrigin?: string; greetingName?: string; roles?: (keyof typeof builtInRoles)[]}
  | {class: 'password_reset'; purpose: 'sign_in'; code: string; dashboardOrigin: string; greetingName?: string}
  | {class: 'password_reset'; purpose: 'pin_recovery'; code: string; greetingName?: string}
  | {class: 'email_change'; code: string; codeExpiresAt: string; dashboardOrigin?: string; greetingName?: string}
);
type SecurityChangeFacts =
  | {change: keyof typeof securityChanges; at: string}
  | {change: 'pin_changed_by_manager'; editorName: string; at: string};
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
const backupPlaces = ['folder', 'off_box', 'cloud', 'spare', 'stream'] as const;
type BackupPlace = typeof backupPlaces[number];
type BackupFacts = {backupsUrl: string} & (
  | {code: 'backup.overdue';
      failing: (({place: BackupPlace; lastGood: string} | {place: BackupPlace; failingSince: string}) & {refused?: true})[];
      others: ({place: Exclude<BackupPlace, 'spare' | 'stream'>; lastGood: string} | {place: 'spare' | 'stream'; upToDate: true})[]}
  | {code: 'backup.resumed'; working: {place: BackupPlace; day: string}[]; failing: {place: BackupPlace}[]});
type BoxAlertFacts =
  | BackupFacts
  | {code: 'storage.space_low' | 'storage.disk_full'}
  | {code: 'backup.archives_deleted'; count: number; date: string; lastDate: string}
  | {code: 'backup.run_stopped'; neededBytes: number; availableBytes: number}
  | {code: 'backup.downloaded'; editorName: string; downloadedAt: string; downloadedAtOffset: number}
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
  | {class: 'security_change'; facts: SecurityChangeFacts}
  | {class: 'role_membership_changed'; facts: RoleFacts}
  | {class: 'box_alert'; facts: BoxAlertFacts}
  | {class: 'certificate_reminder'; facts: CertificateFacts}
  | {class: 'attendance_question'; facts: {businessDay: string; missing: 'in' | 'out' | 'both'}}
  | {class: 'monthly_hours_reminder'; facts: {periodStart: string; scheduledCloseAt: string; count: number; hoursUrl: string}}
);
interface ContentProof {length: number; sha256: string}
interface ClosedBills {count: number; total: string}
interface ReportTotals {received: string; deferredPayments: string; billsClosed: ClosedBills; tips: string; gross: string}
const invoiceTypes = ['F1', 'F2', 'R1', 'R4', 'R5'] as const;
export type RelayInvoice = RelayRequest & {version: 2; class: 'invoice';
  facts: {invoiceNumber: string; invoiceType: typeof invoiceTypes[number]; total: string; duplicate: boolean; orderUrl?: unknown;
    cancellation?: {number: number; amount: string};
    privacy?: {issuerName?: string; privacyNoticeUrl: string | null; privacyEmail: string | null; taxRecord: boolean}};
  logo?: ContentProof;
  attachment: ContentProof & {filename: string; contentType: 'application/pdf'};
};
export type RelayDailyReport = RelayRequest & {version: 2; class: 'daily_report';
  facts: {businessDay: string; salesUrl: string; totals: ReportTotals; stuckOrders?: {numbers: number[]; more: number}};
};
export type RelayCollectionReady = RelayRequest & {version: 2; class: 'collection_ready'; facts: {orderNumber: number}};
type RelayBooking = RelayRequest & {version: 2} & Pick<BookingEmail, 'class' | 'facts'>;
const bookingClasses = new Set<unknown>(['booking_confirmed', 'booking_changed', 'booking_requested',
  'booking_declined', 'booking_missed', 'booking_cancelled', 'booking_reminder']);
export function isBooking(body: RelayBody): body is RelayBooking {
  return bookingClasses.has(body.class);
}
export type RelayDetached = {attachment: string; logo?: string};
export type RelayBody = (RelayV1Body | RelayStaffNotice | RelayInvoice | RelayDailyReport | RelayCollectionReady | RelayBooking) & {typedRetry?:true};
export type RelayContent = RelayBody & {managementOrigin: string; linkOrigin?: string; detached?: RelayDetached};
export type RelayClass = RelayBody['class'];

export function paidRelayMessage(body: RelayBody): boolean {
  return body.version === 2 && (body.class === 'invoice' || body.class === 'daily_report'
    || isBooking(body) || body.class === 'collection_ready' || body.class === 'attendance_question' || body.class === 'monthly_hours_reminder'
    || body.class === 'box_alert' && [
      'start.unplanned_stop', 'start.shutdown_paused', 'start.shutdown_upload_stalled', 'start.selling_unconfirmed', 'venue.bank_account_changed',
    ].includes(body.facts.code));
}

/** The address a message asks its Dashboard link to open; absent means the box's own. */
export function relayLinkOrigin(body: RelayBody): string | undefined {
  let sent: string | undefined;
  if (body.class === 'daily_report') sent = body.facts.salesUrl;
  else if (body.class === 'monthly_hours_reminder') sent = body.facts.hoursUrl;
  else if (body.class === 'box_alert' && 'backupsUrl' in body.facts) sent = body.facts.backupsUrl;
  else if ('dashboardOrigin' in body) sent = body.dashboardOrigin;
  if (sent === undefined) return;
  try {return new URL(sent).origin;} catch {return messageError('invalid_message');}
}

/** The Dashboard link a staff notice carries, refused unless it is the page at the accepted address. */
export function relayNoticeLink(body: RelayBody, origin: string): string | undefined {
  let path: string, sent: string;
  if (body.class === 'monthly_hours_reminder') {
    sent = body.facts.hoursUrl;
    if (sent === new URL('/hours', origin).href) return sent;
    path = '/hours/month/' + body.facts.periodStart.slice(0, 7);
  } else if (body.class === 'box_alert' && 'backupsUrl' in body.facts)
    [path, sent] = ['/backup', body.facts.backupsUrl];
  else return;
  const link = new URL(path, origin).href;
  if (link !== sent) messageError('invalid_message');
  return link;
}

export function relayDailyReportLink(body: RelayDailyReport, origin: string | URL): string | undefined {
  const link = new URL('/sales/daily-report/' + body.facts.businessDay, origin).href;
  if (link === body.facts.salesUrl) return link;
}

/** The venue name in a link of the exact shape the gateway serves for an order. */
export function relayOrderHost(value: unknown): string | undefined {
  if (typeof value === 'string') return /^https:\/\/([a-z0-9.-]+)\/_order\/o\/[A-Za-z0-9._-]{16,512}$/.exec(value)?.[1];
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
function sixDigitCode(value: unknown): value is string {
  return typeof value === 'string' && /^\d{6}$/.test(value);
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
/** Each place can appear once in the whole message, so both lists share `seen`. */
function backupEntries(value: unknown, seen: Set<string>, valid: (entry: Record<string, unknown>) => boolean): value is unknown[] {
  return Array.isArray(value) && value.every(entry => {
    if (!object(entry) || typeof entry.place !== 'string' || !backupPlaces.some(place => place === entry.place)
      || seen.has(entry.place)) return false;
    seen.add(entry.place);
    return valid(entry);
  });
}
function datedBackup(entry: Record<string, unknown>, field: string, extra: string[] = []): boolean {
  return exact(entry, ['place', field, ...extra]) && calendarDate(entry[field]);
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
    case 'backup.downloaded':
      return exact(facts, ['code', 'editorName', 'downloadedAt', 'downloadedAtOffset'])
        && noticeLabel(facts.editorName) && date(facts.downloadedAt) && whole(facts.downloadedAtOffset, -840, 840);
    case 'backup.overdue': {
      const seen = new Set<string>();
      return exact(facts, ['code', 'backupsUrl', 'failing', 'others']) && plainUrl(facts.backupsUrl, 260)
        && backupEntries(facts.failing, seen, entry => {
          const refused = Object.hasOwn(entry, 'refused');
          return (!refused || entry.refused === true)
            && datedBackup(entry, Object.hasOwn(entry, 'lastGood') ? 'lastGood' : 'failingSince', refused ? ['refused'] : []);
        }) && facts.failing.length > 0
        && backupEntries(facts.others, seen, entry => entry.place === 'spare' || entry.place === 'stream'
          ? exact(entry, ['place', 'upToDate']) && entry.upToDate === true : datedBackup(entry, 'lastGood'));
    }
    case 'backup.resumed': {
      const seen = new Set<string>();
      return exact(facts, ['code', 'backupsUrl', 'working', 'failing']) && plainUrl(facts.backupsUrl, 260)
        && backupEntries(facts.working, seen, entry => datedBackup(entry, 'day')) && facts.working.length > 0
        && backupEntries(facts.failing, seen, entry => exact(entry, ['place']));
    }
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
export function bookingHost(field: 'bookingUrl' | 'bookAgainUrl', value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const pattern = field === 'bookingUrl' ? /^https:\/\/([a-z0-9.-]+)\/_book\/b\/[A-Za-z0-9._-]{16,512}$/
    : /^https:\/\/([a-z0-9.-]+)\/_book\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  return pattern.exec(value)?.[1];
}

function validBooking(kind: unknown, facts: unknown): boolean {
  if (!object(facts)) return false;
  const fields = ['businessDay', 'arrival', 'party', 'holdMinutes', 'guestName', 'venueAddress', 'venuePhone'];
  for (const field of ['until', 'area', 'changeUntil', 'bookingUrl', 'bookAgainUrl', 'message'])
    if (Object.hasOwn(facts, field)) fields.push(field);
  return exact(facts, fields) && calendarDate(facts.businessDay) && paidTimestamp(facts.arrival)
    && whole(facts.party, 1) && whole(facts.holdMinutes, 0)
    && typeof facts.guestName === 'string'
    && typeof facts.venueAddress === 'string' && typeof facts.venuePhone === 'string'
    && (!('area' in facts) || typeof facts.area === 'string')
    && (!('until' in facts) || (paidTimestamp(facts.until) && Date.parse(String(facts.until)) > Date.parse(String(facts.arrival))))
    && (!('changeUntil' in facts) || paidTimestamp(facts.changeUntil))
    && (!('bookingUrl' in facts) || !!bookingHost('bookingUrl', facts.bookingUrl))
    && (!('bookAgainUrl' in facts) || !!bookingHost('bookAgainUrl', facts.bookAgainUrl))
    && (!('message' in facts) || (kind === 'booking_declined' && typeof facts.message === 'string' && [...facts.message].length <= 200));
}

function validNotice(kind: unknown, facts: unknown): boolean {
  if (bookingClasses.has(kind)) return validBooking(kind, facts);
  switch (kind) {
    case 'collection_ready':
      return exact(facts, ['orderNumber']) && whole(facts.orderNumber, 1);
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
      if (object(facts) && facts.change === 'pin_changed_by_manager') {
        return exact(facts, ['change', 'editorName', 'at']) && noticeLabel(facts.editorName) && date(facts.at);
      }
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

function detachedField(value: unknown) {
  if (!object(value) || value.version !== 2) return;
  if (value.class === 'invoice') return 'attachment';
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
  // No link makes a receipt invalid; admission and the worker drop one they do not accept.
  if (Object.hasOwn(value, 'orderUrl')) fields.push('orderUrl');
  if (Object.hasOwn(value, 'cancellation')) {
    const refund = value.cancellation;
    if (value.invoiceType === 'F1' || value.invoiceType === 'F2'
      || !exact(refund, ['number', 'amount']) || !whole(refund.number, 1)
      || !decimal(refund.amount) || Number(refund.amount) <= 0) return false;
    fields.push('cancellation');
  }
  const privacy = value.privacy;
  const privacyFields = ['privacyNoticeUrl', 'privacyEmail', 'taxRecord'];
  if (object(privacy) && Object.hasOwn(privacy, 'issuerName')) {
    if (!validRelayDisplayName(privacy.issuerName) || !privacy.issuerName.trim()) return false;
    privacyFields.push('issuerName');
  }
  return exact(value, privacy === undefined ? fields : [...fields, 'privacy'])
    && typeof value.invoiceNumber === 'string' && value.invoiceNumber.trim().length > 0
    && !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value.invoiceNumber)
    && invoiceTypes.some(type => type === value.invoiceType) && decimal(value.total) && typeof value.duplicate === 'boolean'
    && (privacy === undefined || exact(privacy, privacyFields)
      && (privacy.privacyNoticeUrl === null || plainUrl(privacy.privacyNoticeUrl, 500))
      && (privacy.privacyEmail === null || typeof privacy.privacyEmail === 'string'
        && privacy.privacyEmail.trim() === privacy.privacyEmail && normaliseEmail(privacy.privacyEmail) !== undefined)
      && typeof privacy.taxRecord === 'boolean');
}
function reportFacts(value: unknown): boolean {
  const fields = ['businessDay', 'salesUrl', 'totals'];
  if (object(value) && Object.hasOwn(value, 'stuckOrders')) {
    const orders = value.stuckOrders;
    if (!exact(orders, ['numbers', 'more']) || !whole(orders.more, 0)) return false;
    const numbers = orders.numbers;
    if (!Array.isArray(numbers) || !whole(numbers.length, orders.more ? 4 : 1, 4)
      || !numbers.every((n, i) => whole(n, 1) && (i === 0 || n > numbers[i - 1]))) return false;
    fields.push('stuckOrders');
  }
  return exact(value, fields) && calendarDate(value.businessDay)
    && plainUrl(value.salesUrl, 283) && exact(value.totals, ['received', 'deferredPayments', 'billsClosed', 'tips', 'gross'])
    && decimal(value.totals.received) && decimal(value.totals.deferredPayments) && decimal(value.totals.tips)
    && decimal(value.totals.gross) && closedBills(value.totals.billsClosed);
}
function matchesProof(proof: ContentProof, content: Buffer): boolean {
  return Buffer.byteLength(content) === proof.length && createHash('sha256').update(content).digest('hex') === proof.sha256;
}

function verifiedBytes(encoded: unknown, proof: ContentProof) {
  if (typeof encoded !== 'string' || encoded.length !== Math.ceil(proof.length / 3) * 4) messageError('invalid_message');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded || !matchesProof(proof, bytes)) messageError('invalid_message');
  return bytes;
}

function invoiceLogo(encoded: unknown, proof: ContentProof) {
  const content = verifiedBytes(encoded, proof);
  if (content.length < 33 || content.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452') messageError('invalid_message');
  const width = content.readUInt32BE(16), height = content.readUInt32BE(20);
  if (!whole(width, 2, 448) || !whole(height, 2, 72)) messageError('invalid_message');
  return {
    size: {width: Math.floor(width / 2), height: Math.floor(height / 2)},
    inline: {filename: 'logo.png', contentType: 'image/png', cid: 'logo@waitron', content},
  };
}

export function relayDetachedContent(body: RelayBody, detached: unknown) {
  if (body.class === 'invoice') {
    if (!exact(detached, body.logo ? ['attachment', 'logo'] : ['attachment'])) messageError('invalid_message');
    const content = verifiedBytes(detached.attachment, body.attachment);
    return {
      attachment: {filename: body.attachment.filename, contentType: body.attachment.contentType, content},
      logo: body.logo && invoiceLogo(detached.logo, body.logo),
    };
  }
  if (detached !== undefined) messageError('invalid_message');
}
const submitFields = [
  'version', 'messageId', 'grantId', 'grantRevision', 'class', 'recipient',
  'displayName', 'locale', 'timeZone', 'expiresAt',
];

function greetingField(value: Record<string, unknown>): string[] {
  if (!Object.hasOwn(value, 'greetingName')) return [];
  if (!noticeLabel(value.greetingName) || !validRelayDisplayName(value.greetingName)) messageError('invalid_message');
  return ['greetingName'];
}

function dashboardField(value: Record<string, unknown>): string[] {
  if (!Object.hasOwn(value, 'dashboardOrigin')) return [];
  if (!canonicalOrigin(value.dashboardOrigin)) messageError('invalid_message');
  return ['dashboardOrigin'];
}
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
    || typeof value.locale !== 'string' || !(bookingClasses.has(value.class) || value.class === 'collection_ready'
      ? ['en', 'es', 'ca', 'gl', 'en-GB', 'es-ES', 'ca-ES', 'ca-ES-valencia', 'gl-ES']
      : value.class !== 'password_reset' || Object.hasOwn(value, 'token')
        || value.purpose === 'pin_recovery' || Object.hasOwn(value, 'dashboardOrigin')
        ? ['en', 'en-GB', 'en-US', 'es', 'es-ES', 'ca-ES', 'ca-ES-valencia', 'gl-ES']
      : ['en', 'en-GB', 'en-US', 'es', 'es-ES']).includes(value.locale)
    || typeof value.timeZone !== 'string' || value.timeZone.length > 100 || !date(value.expiresAt)) {
    messageError('invalid_message');
  }
  try {new Intl.DateTimeFormat('en', {timeZone: value.timeZone});}
  catch {return messageError('invalid_message');}
  if (value.version === 2) {
    const fields = Object.hasOwn(value, 'typedRetry') ? [...submitFields, 'typedRetry'] : submitFields;
    if (value.class === 'invoice') {
      const invoiceFields = [...fields, 'facts', 'attachment'];
      if (Object.hasOwn(value, 'logo')) {
        if (!exact(value.logo, ['length', 'sha256']) || !contentProof(value.logo, 98304)) messageError('invalid_message');
        invoiceFields.push('logo');
      }
      if (!exact(value, invoiceFields) || !invoiceFacts(value.facts)
        || !exact(value.attachment, ['filename', 'contentType', 'length', 'sha256'])
        || typeof value.attachment.filename !== 'string' || !/^[A-Za-z0-9_.-]+\.pdf$/.test(value.attachment.filename)
        || value.attachment.contentType !== 'application/pdf' || !contentProof(value.attachment, maxPdfBytes)) messageError('invalid_message');
    } else if (value.class === 'daily_report') {
      if (!exact(value, [...fields, 'facts']) || !reportFacts(value.facts)) messageError('invalid_message');
    } else if (!exact(value, [...fields, 'facts']) || !validNotice(value.class, value.facts)) {
      messageError('invalid_message');
    }
  } else if (value.class === 'email_change') {
    if (!exact(value, [...submitFields, 'code', 'codeExpiresAt', ...greetingField(value), ...dashboardField(value)])
      || !sixDigitCode(value.code) || !date(value.codeExpiresAt)) {
      messageError('invalid_message');
    }
  } else if (value.class !== 'invitation' && value.class !== 'password_reset') {
    messageError('invalid_message');
  } else if (Object.hasOwn(value, 'code')) {
    const fields = value.class === 'password_reset' && value.purpose === 'pin_recovery'
      ? [...submitFields, 'code', 'purpose']
      : [...submitFields, 'code', ...dashboardField(value)];
    if (value.class === 'password_reset' && value.purpose === 'sign_in') {
      if (!Object.hasOwn(value, 'dashboardOrigin')) messageError('invalid_message');
      fields.push('purpose');
    }
    if (value.class === 'invitation' || value.purpose === 'pin_recovery' || Object.hasOwn(value, 'dashboardOrigin')) {
      fields.push(...greetingField(value));
    }
    if (value.class === 'invitation') {
      if (Object.hasOwn(value, 'roles')) {
        if (!Array.isArray(value.roles) || new Set(value.roles).size !== value.roles.length
          || !value.roles.every(key => typeof key === 'string' && Object.hasOwn(builtInRoles, key))) messageError('invalid_message');
        fields.push('roles');
      }
    }
    const temporaryPassword = value.class === 'password_reset' && !Object.hasOwn(value, 'purpose')
      && typeof value.code === 'string' && /^(?:[2-9A-HJKMNP-Z]{4}-){2}[2-9A-HJKMNP-Z]{4}$/.test(value.code);
    if (!exact(value, fields) || !(sixDigitCode(value.code) || temporaryPassword)) {
      messageError('invalid_message');
    }
  } else if (!exact(value, [...submitFields, 'token']) || typeof value.token !== 'string'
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
