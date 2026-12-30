import {watchFirstRead,type FirstReadView} from '@waitron-io/ui-core/first-read';
import {accountRequest,type ApiResult} from './api.ts';
import {bodyRefusal} from './body-refusal.ts';
import type {Copy} from './locale.ts';
import {validMethodPresentation,validMethodResult,type BackupEndResult,type TaxProfile,type BillingVenue,type BillingView,type MethodPresentation,type MethodState} from './billing-types.ts';

type TaxDraft={[K in keyof TaxProfile]:string};
function billingBodyError(result:Extract<ApiResult<unknown>,{ok:false}>):keyof Copy|undefined{
 const cause=bodyRefusal(result);
 if(cause)return `billingRequest${cause}`;
 if(result.status===400&&result.code==='malformed_json')return 'billingRequestMalformed';
}

export class BillingController{
 taxInvalid:keyof TaxDraft|undefined;taxSaved=false;readonly #taxDrafts=new Map<string,TaxDraft>();
 venues:BillingVenue[]=[];selected:string|undefined;pending=false;loaded=false;loadAttempted=false;
 readFailure:'offline'|'denied'|'failed'|undefined;
 #stage:FirstReadView='quiet';
 #stopRead:(()=>void)|undefined;
 get firstRead(){
  this.#stopRead??=watchFirstRead(stage=>{this.#stage=stage;this.#changed();});
  return this.#stage;
 }
 #endRead(){
  this.#stopRead?.();
  this.#stopRead=undefined;
  this.#stage='quiet';
 }
 #error:keyof Copy|undefined;
 errorAction:'trial'|'backup'|'tax'|'start'|'verify'|undefined;
 get error(){return this.#error;}
 set error(value:keyof Copy|undefined){this.readFailure=undefined;this.#error=value;this.errorAction=undefined;}
 methodCheckout:string|undefined;methodState:MethodState|undefined;
 #account:string|undefined;#generation=0;#retryUntil=0;readonly #changed:()=>void;readonly #request:typeof accountRequest;
 readonly #redirect:(url:string)=>void;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest,redirect:(url:string)=>void=url=>location.assign(url)){this.#changed=changed;this.#request=request;this.#redirect=redirect;}
 account(id:string|undefined){if(id!==this.#account){this.#endRead();this.#account=id;this.#generation++;this.#taxDrafts.clear();this.venues=[];this.selected=undefined;this.loaded=false;this.loadAttempted=false;this.pending=false;this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();}}
 select(id:string){if(id!==this.selected&&this.venues.some(venue=>venue.venueId===id)){this.selected=id;this.#generation++;this.pending=false;this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();this.#changed();}}
 get venue(){return this.venues.find(venue=>venue.venueId===this.selected);}
 hideRemovedVenues(removed:ReadonlySet<string>){
  const venues=this.venues.filter(venue=>!removed.has(venue.venueId));
  if(venues.length!==this.venues.length)this.#apply({venues});
 }
 fence(){this.#endRead();this.loadAttempted=false;this.#generation++;this.#taxDrafts.clear();this.pending=false;this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 async load(){
  if(!this.#account||this.pending||this.waiting)return;
  const generation=this.#generation;this.#clearMethod();this.pending=true;this.loadAttempted=true;this.error=undefined;this.#changed();
  const result=await this.#request<BillingView>('/billing/read',{});
  if(generation!==this.#generation)return;
  this.#endRead();
  this.pending=false;
  if(result.ok)this.#apply(result.value);
  else{
   this.#failure(result,!this.loaded);
   if(result.status===0)this.readFailure='offline';
   else if(result.status===403&&result.code==='permission_denied')this.readFailure='denied';
   else this.readFailure='failed';
  }
  this.#changed();
 }
 async start(){
  if(!this.#account||!this.venue?.canStartTrial||this.pending||this.waiting)return;
  const generation=this.#generation,venueId=this.venue.venueId;this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<BillingView>('/billing/start-trial',{venueId});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(!result.ok)this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.ok)this.#apply(result.value);
  else if(result.code==='conflict'||result.status===0||result.status>=500){
   // A lost write reply may have committed. Read the current choice before offering another action.
   if(this.waiting){this.venues=[];this.loaded=false;}
   await this.load();
   if(generation!==this.#generation)return;
   if(!this.readFailure&&!this.error&&this.selected===venueId&&this.venue?.canStartTrial)this.error=result.code==='conflict'?'billingChanged':'billingUncertain';
  }else this.#failure(result);
  if(this.error&&this.selected===venueId)this.errorAction='trial';
  this.#changed();
 }
 backupChoice(venue:BillingVenue){
  const generation=this.#generation;
  return ()=>generation===this.#generation&&this.venue===venue&&venue.backupEnd?.scheduled===false&&!this.pending&&!this.waiting;
 }
 async confirmBackupEnd(venue:BillingVenue){
  const backupEnd=venue.backupEnd,generation=this.#generation,venueId=venue.venueId;
  if(this.venue!==venue||!backupEnd||backupEnd.scheduled||this.pending||this.waiting)return;
  this.pending=true;this.loadAttempted=false;this.error=undefined;this.#changed();
  const result=await this.#request<BackupEndResult>('/billing/schedule-test-backup-end',{venueId,trialEndsOn:backupEnd.effectiveEndAt.slice(0,10)});
  if(generation!==this.#generation)return;
  this.pending=false;this.loadAttempted=true;
  if(result.ok&&result.value.venueId===venueId&&result.value.effectiveEndAt===backupEnd.effectiveEndAt&&result.value.deadlineAt===backupEnd.deadlineAt){
   this.venues=this.venues.map(item=>item===venue?{...venue,backupEnd:{...backupEnd,scheduled:true}}:item);
  }else if(!result.ok&&(result.code==='proof_required'||result.code==='enrollment_required')){
   this.error=result.code==='proof_required'?'billingBackupProof':'billingBackupEnrollment';
  }else if(result.ok||result.status===0||result.status===409||result.status>=500){
   if(!result.ok)this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
   this.venues=this.venues.map(item=>item===venue?{...venue,backupEnd:undefined}:item);
   await this.load();
   if(generation!==this.#generation)return;
   if(!this.error&&!this.venue?.backupEnd?.scheduled)this.error=!result.ok&&result.status===409?'billingBackupChanged':'billingBackupUncertain';
  }else this.#failure(result);
  if(this.error&&this.selected===venueId)this.errorAction='backup';
  this.#changed();
 }
 get taxDraft():TaxDraft|undefined{
  const venue=this.venue,profile=venue?.taxProfile;if(!venue||!profile)return;
  return this.#taxDrafts.get(venue.venueId)??{legalName:profile.legalName??'',address:profile.address??'',taxNumber:profile.taxNumber??''};
 }
 editTax(field:keyof TaxDraft,value:string){
  const venue=this.venue,draft=this.taxDraft;if(!venue||!draft||this.pending)return;draft[field]=value;this.#taxDrafts.set(venue.venueId,draft);
  if(this.taxInvalid===field)this.taxInvalid=undefined;this.taxSaved=false;
  if(this.error==='billingTaxInvalid'||this.error==='billingTaxUncertain')this.error=undefined;
  this.#changed();
 }
 async saveTax(){
  const draft=this.taxDraft,venueId=this.venue?.venueId;
  if(!this.#account||!draft||!venueId||this.pending||this.waiting)return;
  this.taxSaved=false;this.taxInvalid=undefined;this.error=undefined;
  for(const [field,limit] of Object.entries({legalName:200,address:600,taxNumber:32}) as [keyof TaxDraft,number][]){
   if(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(draft[field])||!draft[field].trim()||draft[field].trim().length>limit){this.taxInvalid=field;this.#changed();return;}
  }
  const generation=this.#generation;this.pending=true;this.#changed();
  const result=await this.#request<BillingView>('/billing/tax/save',{venueId,...draft});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok){
   this.#apply(result.value);this.#taxDrafts.delete(venueId);this.taxSaved=true;
  }else{
   this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
   if(result.status===0||result.status>=500||result.status===409){
    await this.load();if(generation!==this.#generation)return;if(!this.error)this.error='billingTaxUncertain';
   }else if(result.status===400&&result.code!=='malformed_json')this.error='billingTaxInvalid';
   else this.#failure(result);
   if(this.error&&this.selected===venueId)this.errorAction='tax';
  }
  this.#changed();
 }
 async startMethod(kind:'card'|'direct_debit'){
  if(!this.#account||!this.venue?.paymentMethods||this.pending||this.waiting)return;
  const generation=this.#generation,venueId=this.venue.venueId;
  this.#clearMethod();this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<MethodPresentation>('/billing/method/start',{venueId,kind});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&validMethodPresentation(result.value)&&(kind==='card'?'checkoutId' in result.value:'url' in result.value)){
   this.methodState='pending';
   if('checkoutId' in result.value)this.methodCheckout=result.value.checkoutId;
   else this.#redirect(result.value.url);
  }else if(!result.ok)this.#methodFailure(result,true);
  else this.error='billingMethodUncertain';
  if(this.error&&this.venue?.paymentMethods)this.errorAction='start';
  this.#changed();
 }
 async verifyMethod(){
  if(!this.#account||!this.venue?.paymentMethods||this.pending||this.waiting)return;
  const generation=this.#generation,venueId=this.venue.venueId;
  this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<{state:MethodState}>('/billing/method/verify',{venueId});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&validMethodResult(result.value)){
   this.methodState=result.value.state;
   if(result.value.state!=='pending')this.methodCheckout=undefined;
   if(result.value.state==='verified')await this.load();
  }else if(!result.ok)this.#methodFailure(result);
  else this.error='billingMethodUncertain';
  if(generation!==this.#generation)return;
  if(this.error&&this.venue?.paymentMethods)this.errorAction='verify';
  this.#changed();
 }
 #clearMethod(){this.methodCheckout=undefined;this.methodState=undefined;}
 #methodFailure(result:Extract<ApiResult<unknown>,{ok:false}>,starting=false){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===403&&(result.code==='enrollment_required'||result.code==='proof_required')){
   this.#clearMethod();this.error=starting?(result.code==='enrollment_required'?'pairEnrollment':'billingProofRequired'):'billingMethodRestart';
  }else if(result.status===401||result.status===403){this.#clearMethod();this.#failure(result);}
  else this.error=billingBodyError(result)??(result.status===429?'limited':result.status===409?'billingMethodChanged':'billingMethodUncertain');
 }
 #apply(view:BillingView){
  // Retain unsaved field differences while refreshing values shared by the business's venues.
  for(const [id,draft] of this.#taxDrafts){
   const before=this.venues.find(venue=>venue.venueId===id)?.taxProfile,after=view.venues.find(venue=>venue.venueId===id)?.taxProfile;
   if(before&&after)for(const field of ['legalName','address','taxNumber'] as const)if(draft[field]===(before[field]??''))draft[field]=after[field]??'';
  }
  this.venues=view.venues;this.loaded=true;if(!this.venues.some(venue=>venue.venueId===this.selected))this.selected=this.venues[0]?.venueId;
 }
 #failure(result:Extract<ApiResult<unknown>,{ok:false}>,initialRead=false){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===401||result.status===403){this.#taxDrafts.clear();this.taxInvalid=undefined;this.taxSaved=false;this.venues=[];this.selected=undefined;this.loaded=false;}
  // Discovery grants no authority; a first policy refusal keeps the optional panel absent.
  if(initialRead&&result.status===403&&result.code==='permission_denied')return;
  if(result.status===503&&!this.loaded&&result.code==='temporarily_unavailable')return;
  this.error=billingBodyError(result)??(result.status===429?'limited':result.status===401?'pairSession':result.status===403?(result.code==='permission_denied'?'permissionBusiness':'forbidden'):'unavailable');
 }
}
