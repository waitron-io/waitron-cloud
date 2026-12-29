import {accountRequest} from './api.ts';
import {staffHistoryLimit, type StaffHistoryPage} from './staff-history-types.ts';

type HistoryError = 'permissionBusiness' | 'staffHistoryFailed' | 'staffHistoryLimited' | 'staffHistoryUnverified';

export class StaffHistoryController {
 organisationId: string | undefined;
 page: StaffHistoryPage | undefined;
 error: HistoryError | undefined;
 pending = false;
 #accountId: string | undefined;
 #generation = 0;
 #retry: {until: number; error: 'staffHistoryLimited' | 'staffHistoryFailed'} | undefined;

 readonly #changed: () => void;
 readonly #checkSession: () => void;

 constructor(changed: () => void, checkSession: () => void) {
  this.#changed = changed;
  this.#checkSession = checkSession;
 }

 get waiting() {
  return Math.max(0, Math.ceil(((this.#retry?.until ?? 0) - performance.now()) / 1000));
 }

 account(id: string | undefined) {
  if (id === this.#accountId) return;
  this.#accountId = id;
  this.clear();
  this.organisationId = undefined;
 }

 select(organisationId: string) {
  if (!this.#accountId || organisationId === this.organisationId) return;
  this.clear();
  this.organisationId = organisationId;
  this.#changed();
  void this.load();
 }

 clear() {
  this.#generation++;
  this.page = undefined;
  this.error = undefined;
  this.pending = false;
 }

 async load(older = false) {
  const organisationId = this.organisationId, cursor = older ? this.page?.nextCursor : null;
  if (!this.#accountId || !organisationId || this.pending || (older && !cursor)) return;
  if (this.#retry && this.waiting) {
   this.error = this.#retry.error;
   this.#changed();
   return;
  }
  const generation = this.#generation;
  this.pending = true;
  this.error = undefined;
  this.#changed();
  const reply = await accountRequest<StaffHistoryPage>('/security-audit/read', {
   organisationId, limit: staffHistoryLimit, omitRenewals: true, ...(cursor ? {cursor} : {}),
  });
  // Replies only belong to the account, organisation and visit that started the read.
  if (generation !== this.#generation) return;
  this.pending = false;
  if (reply.ok) {
   this.page = older && this.page
    ? {...reply.value, events: [...this.page.events, ...reply.value.events]}
    : reply.value;
  } else {
   if (reply.retryAfterMs > 0) {
    this.#retry = {
     until: performance.now() + reply.retryAfterMs,
     error: reply.status === 429 ? 'staffHistoryLimited' : 'staffHistoryFailed',
    };
   }
   if (reply.status === 401 || reply.status === 403) this.page = undefined;
   this.error = reply.status === 403 ? reply.code === 'permission_denied' ? 'permissionBusiness' : 'staffHistoryUnverified'
    : reply.status === 429 ? 'staffHistoryLimited' : 'staffHistoryFailed';
   if (reply.status === 401) this.#checkSession();
  }
  this.#changed();
 }
}
