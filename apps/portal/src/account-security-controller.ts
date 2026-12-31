import {validEmail} from './email.ts';
import {bodyRefusal} from './body-refusal.ts';
import {accountRequest, type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
import type {AccountSessionSummary} from './account-security-types.ts';

type Request = <T>(path: string, body?: Record<string, unknown>) => Promise<ApiResult<T>>;

export class AccountSecurityController {
  editing = {email: false, password: false, authenticator: false};
  newPassword='';newEmail='';
  credentialFeedback:'password'|'email'|'verify'|undefined;
  fieldError: {password?:keyof Copy;email?:keyof Copy}={};
  sessions: AccountSessionSummary[] = [];
  loaded = false;
  loadAttempted = false;
  pending = false;
  // Server delays measure elapsed time, including across account and wall-clock changes.
  #retryUntil = 0;
  get retryAt() { const remaining = this.#retryUntil - performance.now(); return remaining > 0 ? Date.now() + remaining : 0; }
  sessionErrorId: string | undefined;
  error: keyof Copy | undefined;
  notice: keyof Copy | undefined;
  #account: string | undefined;
  #generation = 0;
  readonly #changed: () => void;
  readonly #sessionEnded: (reason?: 'signedOut') => void;
  readonly #request: Request;

  constructor(changed: () => void, sessionEnded: (reason?: 'signedOut') => void, request: Request = accountRequest) {
    this.#changed = changed;
    this.#sessionEnded = sessionEnded;
    this.#request = request;
  }

  get waiting() { return Math.max(0, Math.ceil((this.#retryUntil - performance.now()) / 1000)); }

  fence() { this.editing = {email: false, password: false, authenticator: false}; this.#generation++; this.fieldError={}; this.sessionErrorId=undefined; this.credentialFeedback=undefined; this.newPassword='';this.newEmail='';this.pending = false; this.loaded = false; this.loadAttempted = false; this.error = undefined; this.notice = undefined; }

  account(id: string | undefined) {
    if (id === this.#account) return;
    this.#account = id;
    this.fence();
    this.sessions = [];
    this.loaded = false;
  }

  async #list(generation: number): Promise<ApiResult<{sessions: AccountSessionSummary[]}>> {
    const result = await this.#request<{sessions: AccountSessionSummary[]}>('/sessions');
    if (generation === this.#generation) {
      if (!result.ok) this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
      this.loaded = result.ok;
      this.sessions = result.ok ? result.value.sessions : [];
    }
    return result;
  }

  async load() {
    if (!this.#account || this.pending || this.waiting) return;
    const generation = this.#generation;
    this.loadAttempted = true;
    this.sessionErrorId=undefined; this.credentialFeedback=undefined; this.pending = true; this.error = undefined; this.notice = undefined; this.#changed();
    const result = await this.#list(generation);
    if (generation !== this.#generation) return;
    this.pending = false;
    if (!result.ok) {
      if (result.status === 401) this.#sessionEnded();
      else this.#failure(result, false);
    }
    this.#changed();
  }

  async revoke(id: string) {
    const target = this.sessions.find(session => session.id === id);
    if (!this.#account || this.pending || this.waiting || !target) return;
    const generation = this.#generation;
    this.sessionErrorId=undefined; this.credentialFeedback=undefined; this.pending = true; this.error = undefined; this.notice = undefined; this.#changed();
    const result = await this.#request<void>('/sessions/revoke', {id});
    if (generation !== this.#generation) return;
    if (!result.ok) this.#retryUntil = Math.max(this.#retryUntil, performance.now() + result.retryAfterMs);
    if (!result.ok && result.status === 401) {
      this.pending = false; this.#sessionEnded(); this.#changed(); return;
    }
    const listed = await this.#list(generation);
    if (generation !== this.#generation) return;
    this.pending = false;
    if (!listed.ok && listed.status === 401) {
      this.error = undefined; this.#sessionEnded(target.current && (result.ok || result.status === 0) ? 'signedOut' : undefined); this.#changed(); return;
    }
    if (listed.ok && !this.sessions.some(session => session.id === id)) this.notice = 'sessionRevoked';
    else if (!result.ok) this.#failure(result, true, target.current);
    else this.error = 'sessionRevokeUncertain';
    if (listed.ok && this.error) this.sessionErrorId = id;
    this.#changed();
  }

  check(kind:'password'|'email'){
    delete this.fieldError[kind];
    if(kind==='email'){
      if(!validEmail(this.newEmail))this.fieldError.email='emailError';
    }else if([...this.newPassword].length<15)this.fieldError.password='passwordHelp';
    else if(new TextEncoder().encode(this.newPassword).length>1024)this.fieldError.password='passwordLong';
    return !this.fieldError[kind];
  }

  async change(kind:'password'|'email'|'verify',locale:'en'|'es',token?:string){
    if(!this.#account||this.pending||this.waiting)return;
    if(kind!=='verify'&&!this.check(kind)){this.#changed();return;}
    const generation=this.#generation,body=kind==='verify'?{token}:kind==='password'?{password:this.newPassword,locale}:{email:this.newEmail,locale};
    this.credentialFeedback=kind;this.pending=true;this.error=undefined;this.notice=undefined;this.#changed();
    const result=await this.#request<void>(`/security/${kind==='verify'?'email/verify':kind}`,body);
    if(generation!==this.#generation)return;
    // A retry can get 401 because the first password change or email confirmation ended the session.
    if(!result.ok&&kind!=='email'&&(
      result.status===401&&result.code==='unauthenticated'||
      result.status===0||result.status>=500&&result.code==='unexpected_response'
    )){
      const session=await this.#request<{accountId:string}>('/session');
      if(generation!==this.#generation)return;
      this.pending=false;
      if(session.ok&&session.value.accountId===this.#account)this.error='requestFailed';
      else{
        if(kind==='password')this.newPassword='';
        if(!session.ok&&session.status===401){this.notice='credentialChangeUncertain';this.#sessionEnded('signedOut');}
        else this.error='credentialChangeUncertain';
      }
      this.#changed();return;
    }
    this.pending=false;
    if(result.ok){
      if(kind==='email')this.notice='emailChangeSent';
      else {this.notice=kind==='password'?'passwordChanged':'emailChanged';this.#sessionEnded('signedOut');}
    }else{
      this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
      if(result.status===401)this.#sessionEnded();
      else if(result.code==='password_compromised')this.fieldError.password='passwordCompromised';
      else this.error=result.code==='proof_required'?(kind==='verify'?'emailChangeInvalid':'actionProofUnavailable'):result.code==='password_screening_unavailable'||result.code==='temporarily_unavailable'?'unavailable':result.code==='link_unavailable'?'emailChangeInvalid':result.status===429?'limited':result.status===400?(kind==='password'?'requestFailed':'emailError'):result.status===403?'staffHistoryUnverified':'credentialChangeUncertain';
    }
    if(result.ok||this.error==='credentialChangeUncertain'){
      if(kind==='password')this.newPassword='';
      if(kind==='email')this.newEmail='';
    }
    this.#changed();
  }

  #failure(result: Extract<ApiResult<unknown>, {ok: false}>, write: boolean, current=false) {
    const cause = write && bodyRefusal(result);
    this.error = cause ? `${current?'sessionSignOut':'sessionRevoke'}Request${cause}` : result.status === 429 ? 'limited'
      : result.status === 403 ? 'forbidden'
      : write ? 'sessionRevokeUncertain' : 'unavailable';
  }
}
