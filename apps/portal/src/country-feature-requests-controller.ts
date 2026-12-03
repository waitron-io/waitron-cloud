import {accountRequest, type ApiResult, type FeatureRequest, type FeatureVote} from './api.ts';
import type {Copy} from './locale.ts';

export class CountryFeatureRequestsController {
 venueId: string|undefined;
 requests: FeatureRequest[]|undefined;
 error: keyof Copy|undefined;
 #account: string|undefined;
 #request: AbortController|undefined;
 // The shared IP limit can also refuse a read, so changing accounts keeps the wait.
 #retryUntil = 0;
 readonly #changed: () => void;

 constructor(changed: () => void) { this.#changed = changed; }

 get pending() { return this.#request !== undefined; }
 get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }

 account(id: string|undefined) {
  if (id === this.#account) return;
  this.#account = id;
  this.close();
 }

 open(venueId: string) {
  if (!this.#account || this.waiting) return;
  this.close();
  this.venueId = venueId;
  void this.load();
 }

 close() {
  this.#request?.abort();
  this.#request = undefined;
  this.venueId = undefined;
  this.requests = undefined;
  this.error = undefined;
 }

 async load() {
  const venueId = this.venueId;
  if (!this.#account || !venueId || this.pending || this.waiting) return;
  const request = new AbortController();
  this.#request = request;
  this.requests = undefined;
  this.error = undefined;
  this.#changed();
  const reply = await accountRequest<{requests: FeatureRequest[]}>('/country-feature-requests/list', {venueId}, request.signal);
  if (request.signal.aborted) return;
  this.#request = undefined;
  if (reply.ok) this.requests = reply.value.requests;
  else this.#failure(reply);
  this.#changed();
 }

 async vote(requestId: string) {
  const venueId = this.venueId;
  if (!this.#account || !venueId || this.pending || this.waiting ||
    !this.requests?.some(entry => entry.id === requestId && !entry.voted)) return;
  const request = new AbortController();
  this.#request = request;
  this.error = undefined;
  this.#changed();
  const reply = await accountRequest<FeatureVote>('/country-feature-requests/vote', {venueId, requestId}, request.signal);
  if (request.signal.aborted) return;
  this.#request = undefined;
  if (reply.ok) {
   if (reply.value.id === requestId) this.requests = this.requests?.map(entry => entry.id === requestId ? {...entry, ...reply.value} : entry);
   else this.error = 'unavailable';
  } else if (reply.status === 404) {
   this.requests = this.requests?.filter(entry => entry.id !== requestId);
   this.error = 'featureRequestUnavailable';
  } else this.#failure(reply);
  this.#changed();
 }

 #failure(reply: Extract<ApiResult<unknown>, {ok: false}>) {
  if (reply.status === 401 || reply.status === 403) this.requests = undefined;
  this.#retryUntil = Math.max(this.#retryUntil, performance.now() + reply.retryAfterMs);
  this.error = reply.status === 429 ? 'limited' : reply.status === 401 ? 'pairSession'
   : reply.status === 403 ? (reply.code === 'permission_denied' ? 'permissionBusiness' : 'forbidden') : 'unavailable';
 }
}
