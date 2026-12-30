import {firstReadNotice, keptRead, listReadShapes} from '@waitron-io/ui-core/first-read-notice';
import {html, nothing} from 'lit';
import type {PortalApp} from './app.ts';
import {formatDateTime} from './dates.ts';
import {sentReportStatus} from './locale.ts';
import {permissionActions} from './permission-actions.ts';
import {sentFeatureText} from './sent-reports-types.ts';

export function sentReportsScreen(app: PortalApp, venueId: string) {
 const c = app.copy, reports = app.sentReports;
 const detailId = `report-${venueId}`;
 const busy = reports.pending || !!reports.waiting || app.installations.pending;
 const focus = (id: string) => app.root.querySelector<HTMLElement>('#' + id)?.focus();

 if (reports.venueId !== venueId) return nothing;

 const detail = reports.detail;
 const copy = {waiting: c.historyWaiting, retry: c.historyRetry, unreachable: c.historyOffline};
 const target = reports.target;
 const read = async (report: Parameters<typeof reports.read>[0]) => {
  await reports.read(report);
  if (reports.detail?.reportId === report.reportId && reports.detail.installationId === report.installationId) focus(detailId);
  else if (reports.target === report && reports.error === 'unavailable')
   app.root.querySelector<HTMLElement>('.sent-reports [data-first-read-retry]')?.focus();
 };
 const older = async () => {
  await reports.load(true);
  if (!reports.page?.nextCursor) app.focusHeading();
 };
 const retry = () => {
  if (app.installations.error === 'unavailable') void app.installations.load();
  return typeof target !== 'string' ? read(target) : target === 'older' ? older() : reports.load();
 };
 const failed = reports.error === 'unavailable';
 const olderFailed = failed && target === 'older';
 const message = olderFailed ? c.olderSentReportsFailed : typeof target === 'string' ? c.sentReportsFailed : c.sentReportFailed;
 const panel = failed ? firstReadNotice(reports.unreachable ? 'unreachable' :
  {failed: message}, copy, busy ? undefined : retry, olderFailed || !reports.page) : nothing;
 const card = html`<wt-card>
  ${reports.error && !failed ? html`<p role="alert">${c[reports.error]}</p>${permissionActions(app, reports.error)}` : nothing}
  ${reports.page && !reports.page.reports.length ? html`<p class="history-empty">${c.noSentReports}</p>` : nothing}
  ${reports.page?.reports.length ? html`<ul role="list">${reports.page.reports.map(report => {
   const label = report.kind === 'feature-request' ? c.sentFeatureSuggestion
    : report.kind === 'automatic' ? `${c.sentAutomaticReport} · ${report.version}` : report.version;
   const status = report.kind === undefined ? sentReportStatus(c, report.bugStatus, report.fixedVersion) : '';
   return html`<li>
   <wt-button .disabled=${busy} .loading=${reports.pending && report === target} @click=${() => read(report)}><span><time datetime=${report.reportedAt}>${formatDateTime(report.reportedAt, app.locale)}</time> · ${label}${status ? html` · ${status}` : nothing}</span></wt-button>
  </li>`; })}</ul>` : nothing}
  ${olderFailed ? panel : reports.page?.nextCursor ? html`<div class="sent-reports-actions"><wt-button .disabled=${busy}
    .loading=${reports.pending && target === 'older'} @click=${older}>${c.olderSentReports}</wt-button></div>` : nothing}
  ${detail?.kind === 'feature-request' ? featureDetail(detail.reportBody, detailId, c) :
   detail ? html`<h3 id=${detailId} tabindex="-1">${c.sentReportBody}</h3><pre>${detail.reportBody}</pre>
    ${detail.kind === undefined && detail.descriptionBody !== null
     ? html`<h3>${c.sentReportDescription}</h3><pre>${detail.descriptionBody}</pre>` : nothing}` : nothing}
 </wt-card>`;
 return html`<section class="sent-reports" aria-label=${c.sentReports}>
  ${reports.page ? keptRead(olderFailed ? nothing : panel, card) : failed ? panel : reports.error ? card :
   reports.stage === 'quiet' ? nothing : html`<div class="first-content-read">${listReadShapes()}
    ${reports.stage === 'waiting' ? firstReadNotice(reports.stage, copy) : nothing}</div>`}
 </section>`;
}

function featureDetail(body: string, id: string, copy: PortalApp['copy']) {
 const feature = sentFeatureText(body);
 return feature ? html`<h3 id=${id} tabindex="-1">${copy.sentFeatureTitle}</h3><pre dir="auto">${feature.title}</pre>
  <h3>${copy.sentReportDescription}</h3><pre dir="auto">${feature.description}</pre>` : nothing;
}
