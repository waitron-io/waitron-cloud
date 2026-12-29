import {accountRequest,type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
export type ActionProofStatus={methods:('email'|'app'|'passkey'|'recovery')[];freshUntil:string|null};
type Request=<T>(path:string,body?:Record<string,unknown>)=>Promise<ApiResult<T>>;
export class AccountActionProofController{
  status:ActionProofStatus|undefined;challengeToken:string|undefined;code='';pending=false;loaded=false;error:keyof Copy|undefined;
  /** What a passkey prompt came to when nothing went wrong, such as being cancelled. */
  notice:keyof Copy|undefined;
  /** Cloud's last refusal was of the proof itself, so the emailed code may be dead. */
  refused=false;
  #reading:Promise<void>|undefined;#account:string|undefined;#generation=0;#changed:()=>void;#request:Request;#checkSession:()=>void;#retryUntil=0;
  constructor(changed:()=>void,request:Request=accountRequest,checkSession:()=>void=()=>{}){this.#changed=changed;this.#request=request;this.#checkSession=checkSession;}
  get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
  fence(){this.#generation++;this.#reading=undefined;this.status=undefined;this.challengeToken=undefined;this.code='';this.pending=false;this.loaded=false;this.error=this.notice=undefined;this.refused=false;}
  account(account:string|undefined){if(account===this.#account)return;this.#account=account;this.fence();}
  #failure(r:Extract<ApiResult<unknown>,{ok:false}>){this.#retryUntil=Math.max(this.#retryUntil,performance.now()+r.retryAfterMs);this.refused=r.code==='proof_required';this.error=r.status===429?'limited':r.status===401?'pairSession':this.refused?'actionProofUnavailable':'requestFailed';if(r.status===401)this.#checkSession();}
  async load(){
    if(!this.#account||this.pending||this.waiting)return;
    const generation=this.#generation;this.pending=true;this.error=this.notice=undefined;this.#changed();
    const reading=this.#request<ActionProofStatus>('/action-proof').then(result=>{
      if(generation!==this.#generation)return;this.pending=false;this.loaded=true;
      if(result.ok)this.status=result.value;else{this.status=undefined;this.#failure(result);}this.#changed();
    }).finally(()=>{if(this.#reading===reading)this.#reading=undefined;});
    this.#reading=reading;return reading;
  }
  async ensure(){const generation=this.#generation;await(this.#reading??this.load());return generation===this.#generation&&!!this.status?.freshUntil&&!this.pending&&!this.waiting;}
  async email(locale?:'en'|'es'){
    if(!this.#account||this.pending||this.waiting)return;
    if(this.refused){this.challengeToken=undefined;this.code='';}
    const generation=this.#generation;this.pending=true;this.error=this.notice=undefined;this.refused=false;this.#changed();
    const result=await this.#request<{challengeToken:string;email:string}>('/action-proof/email',locale?{locale}:{});
    if(generation!==this.#generation)return;this.pending=false;
    if(result.ok){this.code='';this.challengeToken=result.value.challengeToken;}
    else{this.#failure(result);if(this.refused){this.code='';this.challengeToken=undefined;}}
    this.#changed();
    if(result.ok&&typeof result.value.email==='string')return result.value.email;
  }
  async verify(method: 'email' | 'app' | 'recovery'): Promise<boolean> {
    if (!this.#account || this.pending || this.waiting || !this.code) return false;
    const code = this.code.replace(/\s/g, '');
    if (!(method === 'recovery' ? /^(?:[A-Fa-f0-9]{32}|[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{8}){3})$/ : /^\d{6}$/).test(code)) {
      this.error = 'factorCodeInvalid'; this.notice = undefined; this.#changed(); return false;
    }
    const generation = this.#generation;
    this.code = ''; this.pending = true; this.error = this.notice = undefined; this.#changed();
    const result = await this.#request<void>(method === 'email' ? '/action-proof/email/verify' : '/action-proof/factor',
      method === 'email' ? {challengeToken: this.challengeToken, code} : {kind: method === 'app' ? 'totp' : 'recovery', code});
    if (generation !== this.#generation) return false;
    this.pending = false;
    if (!result.ok && result.status !== 0 && result.status < 500) {
      this.#failure(result); this.#changed(); return false;
    }
    this.challengeToken = undefined; this.refused = false;
    await this.load();
    if (generation !== this.#generation) return false;
    if (!this.status?.freshUntil) this.error ??= 'requestFailed';
    this.#changed();
    return !!this.status?.freshUntil;
  }
}
