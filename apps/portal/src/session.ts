import {bodyRefusal} from './body-refusal.ts';
import { accountRequest, enrollmentRequiredEvent, type ApiResult } from './api.ts';
type Session = {accountId: string; expiresAt: string; email?: string; billingTrialAvailable?: true; enrollmentRequired?: true};
export type SessionState = {kind: 'checking' | 'unavailable'} | {kind: 'anonymous'; expired?: true} | ({kind: 'authenticated'} & Session);
const sessionCheckMs = 15_000;
export class PortalSession {
  state: SessionState = {kind: 'checking'};
  logoutCause: ReturnType<typeof bodyRefusal>;
  // Retry delays use elapsed time; the session expiry remains a server timestamp.
  #retryUntil = 0;
  get retryAt() { const remaining = this.#retryUntil - performance.now(); return remaining > 0 ? Date.now() + remaining : 0; }
  get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }
  #sequence = 0;
  #accepted = 0;
  #changed: (state: SessionState) => void;
  #generation = 0;
  #pending: Promise<void> | undefined;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #lastActivity = -Infinity;
  #disposed = false;
  #disposal = new AbortController();
  #enrollmentRequired = () => { void this.check({fresh: true}); };
  #visible = () => { if (document.visibilityState === 'visible') void this.check(); };
  constructor(changed: (state: SessionState) => void) {
    this.#changed = changed;
    document.addEventListener('visibilitychange', this.#visible);
    document.addEventListener(enrollmentRequiredEvent, this.#enrollmentRequired);
  }
  #set(state: SessionState) {
    if (this.#disposed) return;
    this.state = state; clearTimeout(this.#expiry);
    if (state.kind === 'authenticated') {
      const wait = Math.max(1000, Math.min(2_147_483_647, Date.parse(state.expiresAt) - Date.now()));
      this.#expiry = setTimeout(() => { void this.check(); }, wait);
    }
    this.#changed(state);
  }
  #accept(result: ApiResult<Session>, sequence: number) {
    if (sequence < this.#accepted) return;
    this.#accepted = sequence;
    this.#retryUntil = result.ok ? 0 : performance.now() + result.retryAfterMs;
    if (!result.ok && result.status === 401) this.#generation++;
    this.#set(result.ok ? {kind: 'authenticated', ...result.value}
      : result.status === 401 ? {kind: 'anonymous', ...(result.code === 'session_expired' ? {expired: true as const} : {})} : {kind: 'unavailable'});
  }
  async #readSession(generation: number): Promise<ApiResult<Session>> {
    if (typeof AbortSignal.any !== 'function') return accountRequest<Session>('/session');
    const deadline = performance.now() + sessionCheckMs;
    const timeout = AbortSignal.timeout(sessionCheckMs);
    const signal = AbortSignal.any([this.#disposal.signal, timeout]);
    // The generation check drops an old first reply. Disposal cancels the retry.
    let result = await accountRequest<Session>('/session', undefined, timeout);
    if (!result.ok && result.status === 503 && result.code === 'temporarily_unavailable'
      && result.retryAfterMs > 0 && performance.now() + result.retryAfterMs < deadline
      && !signal.aborted && generation === this.#generation) {
      const wait = Math.ceil(result.retryAfterMs);
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, wait);
        signal.addEventListener('abort', done, {once: true});
      });
      if (!signal.aborted && generation === this.#generation && performance.now() < deadline) {
        result = await accountRequest<Session>('/session', undefined, signal);
      }
    }
    return performance.now() < deadline && !signal.aborted ? result
      : {ok: false, status: 0, code: 'network_error', retryAfterMs: 0};
  }
  check({fresh = false}: {fresh?: boolean} = {}): Promise<void> {
    if (this.#disposed || this.waiting) return Promise.resolve();
    if (this.#pending && !fresh) return this.#pending;
    const generation = this.#generation; const sequence = ++this.#sequence;
    const pending = this.#readSession(generation).then(result => {
      if (generation === this.#generation) this.#accept(result, sequence);
    }).finally(() => { if (this.#pending === pending) this.#pending = undefined; });
    this.#pending = pending;
    return pending;
  }
  async activity(event: Event): Promise<void> {
    if (!event.isTrusted || !['keydown', 'pointerdown'].includes(event.type) || document.visibilityState !== 'visible'
      || this.waiting || this.state.kind !== 'authenticated' || performance.now() - this.#lastActivity < 60_000 || this.#disposed) return;
    this.#lastActivity = performance.now();
    const generation = this.#generation; const sequence = ++this.#sequence;
    const result = await accountRequest<Session>('/session/activity', {});
    if (generation === this.#generation) this.#accept(result, sequence);
  }
  async logout(): Promise<boolean> {
    this.logoutCause = undefined;
    if (this.#disposed || this.waiting) return false;
    await this.check();
    if (this.state.kind === 'unavailable') return false;
    // Fence all earlier passive/activity results before the cookie-changing request.
    this.#generation++; this.#pending = undefined;
    const result = await accountRequest<void>('/logout', {});
    if (!result.ok) { this.logoutCause = bodyRefusal(result); this.#retryUntil = performance.now() + result.retryAfterMs; return false; }
    this.#generation++; this.#pending = undefined;
    this.#set({kind: 'anonymous'});
    return true;
  }
  dispose() {
    this.#disposed = true; this.#generation++; clearTimeout(this.#expiry);
    this.#disposal.abort();
    document.removeEventListener('visibilitychange', this.#visible);
    document.removeEventListener(enrollmentRequiredEvent, this.#enrollmentRequired);
  }
}
