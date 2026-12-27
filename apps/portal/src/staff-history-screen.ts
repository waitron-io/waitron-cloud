import {html, nothing} from 'lit';
import type {SecurityAuditActorKind, SecurityAuditEventType, SecurityAuditSubjectKind} from '@waitron-cloud/registration';
import type {PortalApp} from './app.ts';
import {formatDateTime} from './dates.ts';
import {permissionActions} from './permission-actions.ts';
import {venueChoiceLabels} from './venue-choice-labels.ts';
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
 account: 'historyAccount', installation: 'historyBox', local_authority: 'historyApprovalReceipt',
 platform_account: 'historyStaffAccount',
} satisfies Record<SecurityAuditActorKind, Label>;
const subjects = {
 pairing_request: 'historyPairing', installation: 'historyBox', recovery: 'historyRecovery',
 replacement: 'historyReplacement', support_grant: 'historySupportGrant',
 feature_request: 'historyFeatureRequest', feature_request_comment: 'historyFeatureComment',
 account: 'historyAccount', backup: 'historyBackup',
} satisfies Record<Exclude<SecurityAuditSubjectKind, 'venue'>, Label>;

function label(labels: Record<string, Label>, key: string, c: Copy) {
 return Object.hasOwn(labels, key) ? c[labels[key]!] : undefined;
}

function historyRow(app: PortalApp, event: StaffHistoryEvent, organisationName: string) {
 const c = app.copy, action = label(activity, event.type, c);
 const actor = label(actors, event.actorKind, c), subject = label(subjects, event.subjectKind, c);
 const report = event.bugStatusChange;
 const reference = (title: string, id: string) => html`<span><span class="security-label">${title}</span> <code class="venue-id">${id.slice(0, 8)}</code></span>`;
 return html`<li><div class="security-details">
  <strong>${action ?? c.historyOther}</strong>
  <time datetime=${event.occurredAt}>${formatDateTime(event.occurredAt, app.locale)}</time>
  ${event.venueId
   ? html`<span>${venueChoiceLabels([{venueId: event.venueId}], c.historyUnknownVenue)[0]}</span>`
   : html`<span><span class="security-label">${c.chooseOrganisation}</span> ${organisationName}</span>`}
  ${action && actor ? reference(actor, event.actorId) : nothing}
  ${action && subject && (subject !== actor || event.subjectId !== event.actorId)
   ? reference(subject, event.subjectId) : nothing}
  ${report ? html`<span><span class="security-label">${c.sentReportBody}</span>&nbsp;${report.reportVersion} · ${sentReportStatus(c, report.status, report.fixedVersion)}</span>` : nothing}
 </div></li>`;
}

export function staffHistoryScreen(app: PortalApp) {
 const c = app.copy, {businesses, staffHistory: history} = app;
 const organisations = businesses.data?.organisations;
 const names = organisations?.map(org => org.name ?? c.unnamedOrganisation) ?? [];
 const organisationName = organisations?.find(org => org.id === history.organisationId)?.name ?? c.unnamedOrganisation;
 const selectionPending = businesses.pending || app.routeEntrySessionPending;
 const busy = history.pending || !!history.waiting || app.pending;
 const denied = history.error === 'permissionBusiness';
 const events = history.page?.events ?? [];
 return html`
  <p class="help">${c.historyCoverage}</p>
  ${organisations && organisations.length > 1 ? html`<div class="business-choice"><label for="staff-history-organisation">${c.chooseOrganisation}</label>
   <select id="staff-history-organisation" ?disabled=${selectionPending || app.pending}
    @change=${(event: Event) => history.select((event.target as HTMLSelectElement).value)}>
    ${organisations.map((org, index) => {
     const name = names[index]!;
     return html`<option value=${org.id} .selected=${org.id === history.organisationId}>
      ${names.indexOf(name) !== names.lastIndexOf(name) ? `${name} · ${org.id.slice(0, 8)}` : name}
     </option>`;
    })}
   </select>
  </div>` : organisations?.length ? html`<p>${names[0]}</p>` : nothing}
  ${selectionPending || history.pending ? html`<p role="status">${c.historyLoading}</p>` : nothing}
  ${businesses.error ? html`<p role="alert">${businesses.error === 'limited' ? c.staffHistoryLimited : c.staffHistoryFailed}</p>
   <wt-button .disabled=${selectionPending || !!businesses.waiting || app.pending}
    @click=${() => {void businesses.request('/businesses');}}>${c.retry}</wt-button>` : nothing}
  ${!selectionPending && organisations?.length === 0 ? html`<p>${c.historyNoOrganisations}</p>` : nothing}
  ${history.error ? html`<p role="alert">${denied ? c.historyOwnerOnly : c[history.error]}</p>
   ${permissionActions(app, history.error)}` : nothing}
  ${history.organisationId && !denied ? html`<wt-form-actions>
   <wt-button .disabled=${busy} @click=${() => {void history.load();}}>${c.refreshSentReports}</wt-button>
  </wt-form-actions>` : nothing}
  ${history.page && !events.length && !history.page.nextCursor ? html`<p>${c.historyEmpty}</p>` : nothing}
  ${events.length ? html`<ol role="list" class="staff-history-list">${events.map(event => historyRow(app, event, organisationName))}</ol>` : nothing}
  ${history.page?.nextCursor ? html`<wt-form-actions><wt-button .disabled=${busy} @click=${async () => {
   const scope = history.organisationId;
   await history.load(true);
   if (history.organisationId === scope && history.page && !history.page.nextCursor) app.focusHeading();
  }}>${c.historyOlder}</wt-button></wt-form-actions>` : nothing}
 `;
}
