import {accountRequest, type ApiResult, type FeatureComment, type FeatureRequest, type FeatureVote} from './api.ts';
import type {Copy} from './locale.ts';

export class CountryFeatureRequestsController {
 venueId: string|undefined;
 requests: FeatureRequest[]|undefined;
 comments: {requestId: string; items?: FeatureComment[]}|undefined;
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
  this.comments = undefined;
  this.error = undefined;
 }

 async load() {
  const venueId = this.venueId;
  if (!this.#account || !venueId || this.pending || this.waiting) return;
  const request = new AbortController();
  this.#request = request;
  this.requests = undefined;
  this.comments = undefined;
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
   if (this.comments?.requestId === requestId) this.comments = undefined;
   this.error = 'featureRequestUnavailable';
  } else this.#failure(reply);
  this.#changed();
 }

 async openComments(requestId: string) {
  const venueId = this.venueId;
  if (!this.#account || !venueId || this.pending || this.waiting || !this.requests?.some(entry => entry.id === requestId)) return;
  this.error = undefined;
  if (this.comments?.requestId === requestId) {
   this.comments = undefined;
   this.#changed();
   return;
  }
  const panel = {requestId};
  this.comments = panel;
  const request = new AbortController();
  this.#request = request;
  this.#changed();
  const reply = await accountRequest<{comments: FeatureComment[]}>('/country-feature-requests/comments/list', {venueId, requestId}, request.signal);
  if (request.signal.aborted) return;
  this.#request = undefined;
  if (reply.ok) this.comments = {...panel, items: reply.value.comments};
  else this.#commentFailure(reply, requestId);
  this.#changed();
 }

 async postComment(requestId: string, text: string) {
  const venueId = this.venueId, comments = this.comments;
  if (!this.#account || !venueId || this.pending || this.waiting || comments?.requestId !== requestId || !comments.items) return false;
  const request = new AbortController();
  this.#request = request;
  this.error = undefined;
  this.#changed();
  const reply = await accountRequest<FeatureComment>('/country-feature-requests/comments/post', {venueId, requestId, text}, request.signal);
  if (request.signal.aborted) return false;
  this.#request = undefined;
  if (reply.ok) this.comments = {requestId, items: [reply.value, ...comments.items].slice(0, 50)};
  else this.#commentFailure(reply, requestId);
  this.#changed();
  return reply.ok;
 }

 #commentFailure(reply: Extract<ApiResult<unknown>, {ok: false}>, requestId: string) {
  if (reply.status === 404) {
   this.comments = undefined;
   this.requests = this.requests?.filter(entry => entry.id !== requestId);
   this.error = 'featureRequestUnavailable';
  } else this.#failure(reply);
 }

 #failure(reply: Extract<ApiResult<unknown>, {ok: false}>) {
  if (reply.status === 401 || reply.status === 403) {
   this.requests = undefined;
   this.comments = undefined;
  }
  this.#retryUntil = Math.max(this.#retryUntil, performance.now() + reply.retryAfterMs);
  this.error = reply.status === 429 ? 'limited' : reply.status === 401 ? 'pairSession'
   : reply.status === 403 ? (reply.code === 'permission_denied' ? 'permissionBusiness' : 'forbidden') : 'unavailable';
 }
}
