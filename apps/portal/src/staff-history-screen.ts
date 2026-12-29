import {html, nothing} from 'lit';
import type {SecurityAuditActorKind, SecurityAuditEventType} from '@waitron-cloud/registration';
import type {PortalApp} from './app.ts';
import {formatRecentMinute} from '@waitron-io/ui-core';
import {firstReadNotice, firstReadNoticeStyles, keptRead, listReadShapes} from '@waitron-io/ui-core/first-read-notice';
import {permissionActions} from './permission-actions.ts';
import {sentReportStatus, type Copy} from './locale.ts';
import type {StaffHistoryEvent} from './staff-history-types.ts';

type Label = {[K in keyof Copy]: Copy[K] extends string ? K : never}[keyof Copy];

const activity = {
 'pairing.cloud_approved': 'historyCloudPairing',
 'pairing.local_approved': 'historyLocalPairing',
 'installation.credentials_renewed': 'historyCredentialsRenewed',
 'installation.revoked': 'historyInstallationRevoked',
 'recovery.approved': 'historyRecoveryApproved',
 'backup.deleted': 'historyBackupDeleted',
 'backup.downloaded': 'historyBackupDownloaded',
 'replacement.approved': 'historyReplacementApproved',
 'support.granted': 'historySupportGranted',
 'support.revoked': 'historySupportRevoked',
 'support.accessed': 'historySupportAccessed',
 'venue.viewed': 'historyVenueViewed',
 'venue.view_refused': 'historyVenueViewRefused',
 'venue.address_lookup_stopped': 'historyLookupStopped',
 'venue.address_lookup_allowed': 'historyLookupAllowed',
 'venue.paid_mail_resumed': 'historyMailResumed',
 'feature_request.hidden': 'historyRequestHidden',
 'feature_request_comment.hidden': 'historyCommentHidden',
 'installation.staff_reports_read': 'historyReportsRead',
 'installation.staff_reports_listed': 'historyReportsListed',
 'installation.bug_status_changed': 'historyBugStatusChanged',
 'installation.bug_status_change_refused': 'historyBugStatusRefused',
 'account.email_displayed': 'historyEmailDisplayed',
 'venue.address_lookup_refused': 'historyLookupRefused',
 'venue.paid_mail_resume_refused': 'historyMailResumeRefused',
 'feature_request.hide_refused': 'historyRequestHideRefused',
 'feature_request_comment.hide_refused': 'historyCommentHideRefused',
} satisfies Record<SecurityAuditEventType, Label>;
const actors = {
 account: 'historyOtherOwner', installation: 'historyTheBox', local_authority: 'historyTheBox',
 platform_account: 'historyWaitron',
} satisfies Record<SecurityAuditActorKind, Label>;
document.adoptedStyleSheets.push(firstReadNoticeStyles.styleSheet!);

function label(labels: Record<string, Label>, key: string, c: Copy) {
 return Object.hasOwn(labels, key) ? c[labels[key]!] : undefined;
}

function historyRow(app: PortalApp, event: StaffHistoryEvent, organisationName: string) {
 const c = app.copy, action = label(activity, event.type, c);
 const actor = event.isYou ? c.historyYou : label(actors, event.actorKind, c);
 const report = event.bugStatusChange;
 const sentence = report ? c.historyStatus.replace('{status}', sentReportStatus(c, report.status, report.fixedVersion))
  : action ?? c.historyOther;
 const name = event.venueId === null ? organisationName : event.venueName === null ? c.historyUnknownVenue : event.venueName || c.historyUnnamed;
 const group = event.venueId === null && event.type !== 'pairing.cloud_approved';
 const [before, after] = (group ? sentence.replace('{name}', c.historyGroup) : sentence).split('{name}');
 return html`<li>
  <p>${before}<strong>${name}</strong>${after}</p>
  <p class="history-line"><time datetime=${event.occurredAt}>${formatRecentMinute(event.occurredAt, app.locale)}</time>${actor ? html` · <span>${actor}</span>` : nothing}</p>
 </li>`;
}

export function historyRefresh(app: PortalApp) {
 const history = app.staffHistory;
 return history.page ? html`<wt-button shape="round" icon="menu-retry" aria-label=${app.copy.refreshSentReports}
  .disabled=${history.pending || !!history.waiting || app.pending} .loading=${history.pending && !history.older}
  @click=${() => void history.load()}></wt-button>` : nothing;
}

export function staffHistoryScreen(app: PortalApp) {
 const c = app.copy, {businesses, staffHistory: history} = app;
 const organisations = businesses.data?.organisations;
 const names = organisations?.map(org => org.name ?? c.unnamedOrganisation) ?? [];
 const labels = names.map((name, i) => names.indexOf(name) === names.lastIndexOf(name)
  ? name : `${name} · ${names.slice(0, i + 1).filter(n => n === name).length}`);
 const organisationName = labels[organisations?.findIndex(org => org.id === history.organisationId) ?? -1] ?? c.unnamedOrganisation;
 const selectionPending = businesses.pending || app.routeEntrySessionPending;
 const events = history.page?.events ?? [];
 const failed = businesses.error || history.error;
 const stage = history.firstRead(!history.page && !failed && (selectionPending || history.pending));
 const more = async () => {
  const scope = history.organisationId;
  await history.load(true);
  if (scope !== history.organisationId || !history.page || history.page.events.length <= events.length) return;
  const line = app.root.querySelectorAll<HTMLElement>('.history-list li')[events.length];
  if (line) {line.tabIndex = -1; line.focus();}
 };
 function panel(older = false, floating = false) {
  const limited = businesses.error === 'limited' || history.error === 'staffHistoryLimited';
  const message = limited ? c.staffHistoryLimited : history.error === 'staffHistoryUnverified' ? c.staffHistoryUnverified
   : older ? c.historyMoreFailed : c.historyFailed;
  const retry = businesses.error ? () => businesses.request('/businesses') : older ? more : () => history.load();
  return firstReadNotice(history.unreachable ? 'unreachable' : {failed: message}, copy,
   (businesses.error ? businesses.waiting : history.waiting) || app.pending ? undefined : retry, !floating);
 }
 const copy = {waiting: c.historyWaiting, retry: c.historyRetry, unreachable: c.historyOffline};
 function content() {
  if (history.error === 'permissionBusiness') return html`<wt-card><p role="alert" class="history-denied">${c.historyOwnerOnly}</p>
   ${permissionActions(app, history.error)}</wt-card>`;
  if (!history.page) {
   if (failed) return panel();
   if (!selectionPending && organisations?.length === 0) return html`<wt-card><p class="history-empty">${c.historyNoOrganisations}</p></wt-card>`;
   return stage === 'quiet' ? nothing : html`<div class="first-content-read">${listReadShapes()}${stage === 'waiting' ? firstReadNotice(stage, copy) : nothing}</div>`;
  }
  return keptRead(failed && !history.older ? panel(false, true) : nothing, html`<wt-card>
   ${events.length ? html`<ol role="list" class="history-list">${events.map(event => historyRow(app, event, organisationName))}</ol>`
    : html`<p class="history-empty">${c.historyEmpty}</p>`}
   ${failed && history.older ? panel(true) : history.page.nextCursor ? html`<div class="history-more">
    <wt-button .loading=${history.pending && history.older} .disabled=${history.pending || !!failed || app.pending}
     @click=${more}>${c.showMore}</wt-button></div>` : nothing}
  </wt-card>`);
 }
 return html`
  ${organisations && organisations.length > 1 ? html`<div class="business-choice"><label for="staff-history-organisation">${c.chooseOrganisation}</label>
   <select id="staff-history-organisation" ?disabled=${selectionPending || app.pending}
    @change=${(event: Event) => history.select((event.target as HTMLSelectElement).value)}>
    ${organisations.map((org, index) => html`<option value=${org.id} .selected=${org.id === history.organisationId}>${labels[index]}</option>`)}
   </select>
  </div>` : nothing}
  ${content()}
 `;
}
