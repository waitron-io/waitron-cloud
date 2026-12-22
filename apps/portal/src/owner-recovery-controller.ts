import {accountRequest,type ApiResult} from './api.ts';
import type {Copy,Locale} from './locale.ts';
type State='choose'|'pending'|'approved'|'refused';
type EmailRecovery={state:'available'|'box_required'|'waiting'|'ready'|'failed';readyAt?:string};
type Action='begin'|'select'|'status'|'complete'|'email-start'|'email-complete'|'email-cancel';
export interface OwnerRecoveryView {requestId:string;state:State;venues?:{installationId:string;venueId:string;organisationName:string;businessName:string}[];request?:{accountId:string};emailRecovery?:EmailRecovery}
function validEmailRecovery(value:unknown):boolean{
 if(!value||typeof value!=='object')return false;
 const {state,readyAt}=value as Record<string,unknown>;
 if(!['available','box_required','waiting','ready','failed'].includes(String(state)))return false;
 return readyAt===undefined?state!=='ready':typeof readyAt==='string'&&Number.isFinite(Date.parse(readyAt));
}
export function validOwnerRecoveryResult(path:string,value:unknown):boolean {
 if(!value||typeof value!=='object')return false;const v=value as Record<string,unknown>;
 if(path.endsWith('/complete')||path.endsWith('/email-complete'))return typeof v.accountId==='string'&&v.enrollmentRequired===true;
 if(path.endsWith('/email-start'))return validEmailRecovery(v);
 if(path.endsWith('/email-cancel'))return v.state==='cancelled';
 if(path.endsWith('/select'))return ['requestId','accountId','email','organisationId','legalBusinessId','venueId','installationId','publicKey','environment','countryCode','expiresAt'].every(k=>typeof v[k]==='string'&&v[k]!=='' )&&Number.isFinite(Date.parse(String(v.expiresAt)));
 if(typeof v.requestId!=='string'||!['choose','pending','approved','refused'].includes(String(v.state)))return false;
 return path.endsWith('/status')||(v.emailRecovery===undefined||validEmailRecovery(v.emailRecovery))&&Array.isArray(v.venues)&&v.venues.every((venue:unknown)=>!!venue&&typeof venue==='object'&&['installationId','venueId','organisationName','businessName'].every(k=>typeof (venue as Record<string,unknown>)[k]==='string'));
}
export class OwnerRecoveryController {
 stage:'idle'|State|'cancel'|'cancelled'|'email-waiting'|'email-ready'='idle';venues:NonNullable<OwnerRecoveryView['venues']>=[];installationId='';password='';pending=false;error:keyof Copy|undefined;
 emailRecovery?:EmailRecovery;
 /** The last step sent, so its refusal shows beside the button that sent it. */
 action?:Action;
 #token='';#accountId='';#generation=0;#retryUntil=0;
 readonly changed:()=>void;readonly completed:(accountId:string)=>Promise<boolean>;readonly request:typeof accountRequest;
 constructor(changed:()=>void,completed:(accountId:string)=>Promise<boolean>,request:typeof accountRequest=accountRequest){this.changed=changed;this.completed=completed;this.request=request;}
 /** What is wrong with the new password itself, shown under its field. */
 get passwordError(){return this.error==='passwordHelp'||this.error==='passwordLong'||this.error==='passwordCompromised'?this.error:undefined;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 open(token?:string,cancel?:string){this.#generation++;this.#token=cancel??token??'';this.#accountId='';this.stage=cancel?'cancel':'idle';this.venues=[];this.installationId='';this.password='';this.pending=false;this.error=undefined;this.emailRecovery=undefined;}
 async act(action:Action,locale:Locale='en'){
  if(!this.#token||this.pending||this.waiting)return;
  if(action==='select'&&!this.installationId)return;
  const completing=action==='complete'||action==='email-complete';
  if(completing&&([...this.password].length<15||new TextEncoder().encode(this.password).length>1024)){this.error=new TextEncoder().encode(this.password).length>1024?'passwordLong':'passwordHelp';this.changed();return;}
  const generation=this.#generation,body:Record<string,unknown>={token:this.#token};
  if(action==='select')body.installationId=this.installationId;
  if(completing)body.password=this.password;
  if(completing||action==='email-start')body.locale=locale;
  if(action==='begin')this.stage='choose';
  this.action=action;this.pending=true;this.error=undefined;this.changed();
  const result=await this.request<OwnerRecoveryView&{accountId?:string;readyAt?:string}>(`/owner-recovery/${action}`,body);
  if(generation!==this.#generation)return;
  if(completing){
   this.password='';if((result.ok||result.status===0)&&await this.completed(result.ok?result.value.accountId!:this.#accountId))return;
  }
  if(result.ok){
   if(action==='select'){this.stage='pending';this.#accountId=result.value.accountId!;}
   else if(action==='email-cancel'){this.stage='cancelled';this.#token='';}
   else if(action==='email-start'){
    this.emailRecovery={state:result.value.state as EmailRecovery['state'],readyAt:result.value.readyAt};
    this.stage=this.emailRecovery.state==='ready'?'email-ready':'email-waiting';
   }
   else if(!completing){
    this.stage=result.value.state;
    if(result.value.emailRecovery){
     this.emailRecovery=result.value.emailRecovery;
     if(this.stage==='choose'&&this.emailRecovery.state==='ready')this.stage='email-ready';
    }
    if(result.value.venues)this.venues=result.value.venues;
    if(result.value.request)this.#accountId=result.value.request.accountId;
    this.installationId=this.installationId||this.venues[0]?.installationId||'';
   }
   else this.error='ownerRecoveryUncertain';
  }else this.#failure(result,action);
  this.pending=false;this.changed();
 }
 #failure(result:Extract<ApiResult<unknown>,{ok:false}>,action:Action){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===429){this.error='limited';return;}
  if(action==='email-cancel'){
   if(result.status===404){this.#token='';this.error='emailRecoveryCancelUnavailable';}
   else this.error='emailRecoveryCancelRetry';
   return;
  }
  this.error=result.code==='recovery_scope_limited'?'ownerRecoveryScope':result.code==='password_compromised'?'passwordCompromised':result.status===0?'ownerRecoveryUncertain':'ownerRecoveryUnavailable';
 }
 submit(locale:Locale){
  if(this.stage==='cancel')return this.act('email-cancel',locale);
  if(this.stage==='email-ready')return this.act('email-complete',locale);
  if(this.stage==='choose')return this.act('select',locale);
  if(this.stage==='approved')return this.act('complete',locale);
  if(this.stage==='pending')return this.act('status',locale);
 }
}
