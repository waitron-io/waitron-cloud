import {bodyRefusal} from './body-refusal.ts';
import {accountRequest,type ApiResult} from './api.ts';
import type {Copy,Locale} from './locale.ts';
export interface AlertPreferences {enabled:boolean;locale:Locale;}
export class AlertController {
 retrying=false;enabled=false;locale:Locale='en';loaded=false;loadAttempted=false;pending=false;saved=false;error:keyof Copy|undefined;
 // Relative retry waits use elapsed time; retryAt projects the remainder for the shared wall-clock countdown.
 #retryUntil=0;
 #confirmed:AlertPreferences|undefined;#account:string|undefined;#generation=0;readonly #changed:()=>void;readonly #request:typeof accountRequest;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest){this.#changed=changed;this.#request=request;}
 account(id:string|undefined){if(this.#account!==id){this.#account=id;this.#generation++;this.#clear();this.loadAttempted=false;this.pending=false;this.error=undefined;}}
 #clear(){this.retrying=false;this.#confirmed=undefined;this.enabled=false;this.locale='en';this.loaded=false;this.saved=false;}
 get dirty(){return this.loaded&&(!this.#confirmed||this.enabled!==this.#confirmed.enabled||this.locale!==this.#confirmed.locale);}
 get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 choose(enabled:boolean,locale:Locale){if(this.pending||!this.loaded)return;this.enabled=enabled;this.locale=locale;this.saved=false;this.error=undefined;this.#changed();}
 discard(){
  if(this.#confirmed)this.choose(this.#confirmed.enabled,this.#confirmed.locale);
  else {this.#clear();this.loadAttempted=false;this.error=undefined;}
 }
 async load(){await this.#perform(false);}
 async save(){if(this.dirty)await this.#perform(true);}
 async #perform(write:boolean){
  if(!this.#account||this.pending||this.waiting)return;
  this.retrying=!write&&!!this.error; if(!write)this.loadAttempted=true;
  const generation=this.#generation;this.pending=true;this.error=undefined;this.saved=false;this.#changed();
  const result=await this.#request<AlertPreferences>('/alerts',write?{enabled:this.enabled?'on':'off',locale:this.locale}:undefined);
  if(generation!==this.#generation)return;this.pending=false;this.retrying=false;
  if(result.ok){this.#confirmed={...result.value};this.enabled=result.value.enabled;this.locale=result.value.locale;this.loaded=true;this.saved=write;}
  else this.#failure(result,write);
  this.#changed();
 }
 #failure(result:Extract<ApiResult<unknown>,{ok:false}>,write:boolean){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===401||result.status===403)this.#clear();
  const cause=write&&bodyRefusal(result);
  this.error=cause?`alertsRequest${cause}`:result.status===429?'limited':result.status===401?'pairSession':result.status===403?'forbidden':write?'alertsUncertain':'unavailable';
  // An unconfirmed write may have changed the server, even if the draft is later reverted.
  if(write&&![401,403,429].includes(result.status))this.#confirmed=undefined;
 }
}
