import {watchFirstRead, type FirstReadView} from '@waitron-io/ui-core/first-read';
import {accountRequest} from './api.ts';
import type {Copy} from './locale.ts';
import type {SentReportDetail, SentReportsPage, SentReportSummary} from './sent-reports-types.ts';

export class SentReportsController {
 venueId: string|undefined;
 page: SentReportsPage|undefined;
 detail: SentReportDetail|undefined;
 error: keyof Copy|undefined;
 pending = false;
 target: 'newest'|'older'|SentReportSummary = 'newest';
 unreachable = false;
 stage: FirstReadView = 'quiet';
 #stopRead?: () => void;

 #stopLoading() {
  this.#stopRead?.();
  this.#stopRead = undefined;
  this.stage = 'quiet';
  this.pending = false;
 }
 #account: string|undefined;
 #generation = 0;
 #retryUntil = 0;

 readonly #changed: () => void;
 readonly #request: typeof accountRequest;

 constructor(changed: () => void, request = accountRequest) {
  this.#changed = changed;
  this.#request = request;
 }

 get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }

 account(id: string|undefined) {
  if (id === this.#account) return;
  this.#account = id;
  this.close();
 }

 async open(venueId: string) {
  if (!this.#account) return;
  this.close();
  this.venueId = venueId;
  this.#changed();
  await this.load();
 }

 close() {
  this.#generation++;
  this.venueId = undefined;
  this.target = 'newest';
  this.page = undefined;
  this.detail = undefined;
  if (!this.waiting) this.error = undefined;
  this.#stopLoading();
 }

 async load(older = false) {
  const venueId = this.venueId;
  const cursor = older ? this.page?.nextCursor : null;
  if (!venueId || (older && !cursor)) return;
  await this.#load<SentReportsPage>(older ? 'older' : 'newest', '/sent-reports/list', {venueId, ...(cursor ? {cursor} : {})}, page => {
   if (page.venueId !== venueId) return false;
   this.page = page;
   return true;
  });
 }

 async read(report: SentReportSummary) {
  const {installationId, reportId} = report;
  const venueId = this.venueId;
  if (!venueId || !this.page?.reports.some(r => r.installationId === installationId && r.reportId === reportId)) return;
  await this.#load<SentReportDetail>(report, '/sent-reports/read', {venueId, installationId, reportId}, detail => {
   if (detail.venueId !== venueId || detail.installationId !== installationId || detail.reportId !== reportId) return false;
   this.detail = detail;
   return true;
  });
 }

 async #load<T>(target: SentReportsController['target'], path: string, body: Record<string, string>, apply: (value: T) => boolean) {
  if (!this.#account || this.pending || this.waiting) return;
  const generation = this.#generation;
  this.target = target;
  this.unreachable = false;
  this.pending = true;
  if (!this.page) this.#stopRead = watchFirstRead(stage => {this.stage = stage; this.#changed();});
  this.detail = undefined;
  this.error = undefined;
  this.#changed();
  const reply = await this.#request<T>(path, body);
  if (generation !== this.#generation) return;
  this.#stopLoading();
  if (reply.ok) {
   if (!apply(reply.value)) this.error = 'unavailable';
  } else {
   this.unreachable = reply.status === 0;
   this.#retryUntil = Math.max(this.#retryUntil, performance.now() + reply.retryAfterMs);
   if (reply.status === 401 || reply.status === 403) this.page = undefined;
   this.error = reply.status === 429 ? 'limited' : reply.status === 401 ? 'pairSession'
    : reply.status === 403 ? (reply.code === 'permission_denied' ? 'permissionBusiness' : 'forbidden') : 'unavailable';
  }
  this.#changed();
 }
}
