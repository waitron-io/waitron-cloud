import {watchFirstRead,type FirstReadView} from '@waitron-io/ui-core/first-read';
import {accountRequest,type ApiResult} from './api.ts';
import {bodyRefusal} from './body-refusal.ts';
import type {Copy} from './locale.ts';
import {validMethodPresentation,validMethodResult,type TaxProfile,type BillingVenue,type BillingView,type MethodPresentation,type MethodState} from './billing-types.ts';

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
 errorAction:'stop'|'keep'|'plan'|'trial'|'tax'|'start'|'verify'|undefined;
 get error(){return this.#error;}
 set error(value:keyof Copy|undefined){this.readFailure=undefined;this.#error=value;this.errorAction=undefined;}
 checkingMethod=false;
 get busy(){return this.pending||this.checkingMethod;}
 get failedMethod(){
  const methods=this.venue?.paymentMethods;
  return !this.checkedCard&&methods?.setup?.kind==='direct_debit'?'billingFailedDebit':methods?.selected==='card'?'billingFailedNewCard':'billingFailedCard';
 }
 get pendingDebit(){return this.methodState==='pending'&&!this.methodCheckout&&this.venue?.paymentMethods?.setup?.kind==='direct_debit';}
 planSaved:false|'saved'|'payment'=false;
 get offersPlan(){
  const v=this.venue;
  return !!(v?.connectedPrice&&v.paymentMethods&&v.taxProfile&&v.dueNowCents!==undefined&&
   (v.lastTrialWeek&&!v.stoppingOn&&(!v.planChosen||v.dueNowCents>0&&(!v.firstPayment||v.firstPayment.state==='failed')&&!v.paymentPending)||v.level==='registered'&&v.endedTrialLastDay&&
    v.firstPayment?.state!=='pending'&&(!v.planChosen||!v.paymentPending)));
 }
 planStep:'method'|'tax'|undefined;
 cardReady=false;checkedCard=false;
 methodCheckout:string|undefined;methodState:MethodState|undefined;
 #account:string|undefined;#generation=0;#retryUntil=0;readonly #changed:()=>void;readonly #request:typeof accountRequest;
 readonly #redirect:(url:string)=>void;
 onBilling=()=>false;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest,redirect:(url:string)=>void=url=>location.assign(url)){this.#changed=changed;this.#request=request;this.#redirect=redirect;}
 account(id:string|undefined,leavingPage=false){if(id!==this.#account){
  if(this.#account&&!leavingPage)try{sessionStorage.removeItem('billing-debit');}catch{ /* Storage is optional. */ }
  this.#endRead();this.#account=id;this.#generation++;this.bankPayment=undefined;this.#taxDrafts.clear();this.planStep=undefined;this.planSaved=false;this.venues=[];this.selected=undefined;this.loaded=false;this.loadAttempted=false;this.pending=false;this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();}}
 select(id:string){if(id!==this.selected&&this.venues.some(venue=>venue.venueId===id)){this.selected=id;this.planStep=undefined;this.planSaved=false;this.#generation++;this.bankPayment=undefined;this.pending=false;if(!this.readFailure)this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();this.#changed();if(!this.readFailure)void this.#checkPending(false);}}
 get venue(){return this.venues.find(venue=>venue.venueId===this.selected);}
 hideRemovedVenues(removed:ReadonlySet<string>){
  const venues=this.venues.filter(venue=>!removed.has(venue.venueId));
  if(venues.length!==this.venues.length)this.#apply({venues});
 }
 fence(){this.#endRead();this.loadAttempted=false;this.#generation++;this.bankPayment=undefined;this.#taxDrafts.clear();this.planStep=undefined;this.planSaved=false;this.pending=false;this.error=undefined;this.taxInvalid=undefined;this.taxSaved=false;this.#clearMethod();}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 async #checkPending(watched:boolean){
  if(this.onBilling()&&this.venue?.connectedPrice&&this.venue.paymentMethods?.setup?.state==='pending')await this.verifyMethod(true,watched);
 }
 #returned(){
  try{
   const note=JSON.parse(sessionStorage.getItem('billing-debit')??'null');
   sessionStorage.removeItem('billing-debit');
   if(note?.account===this.#account&&note.kind==='card'&&this.venues.some(v=>v.venueId===note.venue)){
    this.selected=note.venue;
    if(this.venue?.firstPayment?.state==='succeeded')this.planSaved='payment';
    return false;
   }
   if(note?.account===this.#account&&note.kind==='direct_debit'&&this.venues.some(v=>v.venueId===note.venue)){
    this.selected=note.venue;
    const venue=this.venue;
    if(venue?.paymentMethods?.setup?.kind!=='direct_debit')return false;
    if(note.step==='method'&&this.offersPlan){
     this.planStep=venue.paymentMethods.setup.state==='verified'&&venue.paymentMethods.selected==='direct_debit'?'tax':'method';
     const draft=note.draft;
     if(typeof draft?.legalName==='string'&&typeof draft.address==='string'&&typeof draft.taxNumber==='string'){
      this.#taxDrafts.set(venue.venueId,{legalName:draft.legalName,address:draft.address,taxNumber:draft.taxNumber});
     }
    }
    return true;
   }
  }catch{ /* Storage is optional. */ }
  return false;
 }
 async load(check=true){
  const previous=this.venue;
  const watched=this.pendingDebit||!!this.methodCheckout;
  if(!this.#account||this.busy||this.waiting)return;
  const generation=this.#generation;this.planSaved=false;this.#clearMethod();this.pending=true;this.loadAttempted=true;this.error=undefined;this.#changed();
  const result=await this.#request<BillingView>('/billing/read',{});
  if(generation!==this.#generation)return;
  this.#endRead();
  this.pending=false;
  if(result.ok){
   this.#apply(result.value);
   if(previous?.firstPayment?.state==='pending'&&!previous.debitSentOn&&this.venue?.venueId===previous.venueId&&this.venue.firstPayment?.state==='succeeded')
    this.planSaved='payment';
   if(check&&this.onBilling())await this.#checkPending(this.#returned()||watched);
  }
  else{
   this.#failure(result,!this.loaded);
   if(result.status===0)this.readFailure='offline';
   else if(result.status===403&&result.code==='permission_denied')this.readFailure='denied';
   else this.readFailure='failed';
  }
  this.#changed();
 }
 async start(){
  if(!this.#account||!this.venue?.canStartTrial||this.busy||this.waiting)return;
  await this.#changePlan(this.venue.venueId,'trial');
 }
 bankPayment:BillingVenue['firstPayment'];
 rememberCardReturn(){
  try{sessionStorage.setItem('billing-debit',JSON.stringify({account:this.#account,venue:this.selected,kind:'card'}));}catch{ /* Storage is optional. */ }
 }
 openBank(){
  this.bankPayment=this.venue?.firstPayment;this.#changed();
 }
 closeBank(){
  this.bankPayment=undefined;this.#changed();
  return this.load();
 }
 async startPlan(){
  const venue=this.venue,generation=this.#generation;
  if(!this.#account||!venue?.connectedPrice||venue.dueNowCents===undefined||!venue.paymentMethods?.selected||this.busy||this.waiting||this.readFailure)return;
  await this.saveTax();
  if(generation!==this.#generation||!this.taxSaved||this.selected!==venue.venueId)return;
  await this.#changePlan(venue.venueId,'plan',venue.dueNowCents);
 }
 async changeChoice(action:'stop'|'keep'){
  const venue=this.venue;
  if(!this.#account||!venue||this.busy||this.waiting||this.readFailure)return;
  this.planSaved=false;
  await this.#changePlan(venue.venueId,action);
 }
 async #changePlan(venueId:string,action:'trial'|'plan'|'stop'|'keep',dueNowCents?:number){
  const generation=this.#generation;this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<BillingView>(action==='trial'?'/billing/start-trial':action==='plan'?'/billing/start':'/billing/'+action,
   action==='plan'?{venueId,dueNowCents:String(dueNowCents)}:{venueId});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(!result.ok)this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.ok)this.#apply(result.value);
  else if(result.code==='conflict'||result.status===0||result.status>=500){
   // A lost write reply may have committed. Read the current choice before offering another action.
   if(this.waiting){
    this.pending=true;this.#changed();
    await new Promise(resolve=>setTimeout(resolve,Math.ceil(result.retryAfterMs)));
    if(generation!==this.#generation)return;
    this.pending=false;
   }
   await this.load();
   if(generation!==this.#generation)return;
   const unchanged=action==='trial'?this.venue?.canStartTrial:
    action==='stop'?this.venue?.planChosen:action==='keep'?!this.venue?.planChosen:this.offersPlan||!this.venue?.planChosen;
   if(!this.readFailure&&!this.error&&this.selected===venueId&&unchanged)this.error=action==='trial'&&result.code==='conflict'?'billingChanged':'billingUncertain';
  }else this.#failure(result);
  if(action==='plan'&&this.selected===venueId&&this.venue?.planChosen&&!this.offersPlan&&!this.readFailure){
   if(this.venue.firstPayment?.bankStep)this.bankPayment=this.venue.firstPayment;
   this.planSaved=dueNowCents?'payment':'saved';this.taxSaved=false;this.planStep=undefined;
  }
  if(action==='plan'&&(result.ok||this.error==='billingUncertain')&&this.selected===venueId&&!this.planSaved)
   this.error=this.venue?.firstPayment?.state==='failed'?'billingNotPaid':'requestFailed';
  if(action==='plan'&&!result.ok&&result.code==='conflict'&&this.selected===venueId&&!this.readFailure&&
   this.offersPlan&&this.venue?.dueNowCents!==dueNowCents)this.error='billingAmountChanged';
  if(this.error&&this.selected===venueId)this.errorAction=action;
  this.#changed();
 }
 get taxDraft():TaxDraft|undefined{
  const venue=this.venue,profile=venue?.taxProfile;if(!venue||!profile)return;
  return this.#taxDrafts.get(venue.venueId)??{legalName:profile.legalName??'',address:profile.address??'',taxNumber:profile.taxNumber??''};
 }
 editTax(field:keyof TaxDraft,value:string){
  const venue=this.venue,draft=this.taxDraft;if(!venue||!draft||this.pending)return;draft[field]=value;this.#taxDrafts.set(venue.venueId,draft);
  if(this.taxInvalid===field)this.taxInvalid=(Object.keys(draft) as (keyof TaxDraft)[]).find(key=>!draft[key].trim());
  this.taxSaved=false;
  if(this.error==='billingTaxUncertain'||((this.error==='billingDuplicateTax'||this.error==='billingTaxInvalid')&&this.taxInvalid!=='taxNumber'))this.error=undefined;
  this.#changed();
 }
 async saveTax(){
  const draft=this.taxDraft,venueId=this.venue?.venueId;
  if(!this.#account||!draft||!venueId||this.busy||this.waiting)return;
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
   if(result.code==='duplicate_tax_number'){this.taxInvalid='taxNumber';this.error='billingDuplicateTax';}
   else if(result.status===0||result.status>=500||result.status===409){
    await this.load();if(generation!==this.#generation)return;if(!this.error)this.error='billingTaxUncertain';
   }else if(result.status===400&&result.code==='invalid_input'){
    this.taxInvalid='taxNumber';this.error='billingTaxInvalid';
   }else if(result.status===400&&result.code!=='malformed_json')this.error='billingTaxInvalid';
   else this.#failure(result);
   if(this.error&&this.selected===venueId)this.errorAction='tax';
  }
  this.#changed();
 }
 async startMethod(kind:'card'|'direct_debit'){
  if(!this.#account||!this.venue?.paymentMethods||this.busy||this.waiting)return;
  const generation=this.#generation,venueId=this.venue.venueId;
  this.#clearMethod();this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<MethodPresentation>('/billing/method/start',{venueId,kind});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&validMethodPresentation(result.value)&&(kind==='card'?'checkoutId' in result.value:'url' in result.value)){
   this.methodState='pending';
   if('checkoutId' in result.value)this.methodCheckout=result.value.checkoutId;
   else{
    try{sessionStorage.setItem('billing-debit',JSON.stringify({account:this.#account,venue:venueId,kind,step:this.planStep,
     draft:this.planStep?this.#taxDrafts.get(venueId):undefined}));}catch{ /* Storage is optional. */ }
    this.#redirect(result.value.url);
   }
  }else if(!result.ok)this.#methodFailure(result,true);
  else this.error='billingMethodUncertain';
  if(this.error&&this.venue?.paymentMethods)this.errorAction='start';
  this.#changed();
 }
 async verifyMethod(automatic=false,watched=true){
  if(!this.#account||!this.venue?.paymentMethods||this.busy||this.waiting)return;
  const generation=this.#generation,venueId=this.venue.venueId;
  this.checkingMethod=automatic;this.pending=!automatic;this.error=undefined;this.#changed();
  const result=await this.#request<{state:MethodState}>('/billing/method/verify',{venueId});
  if(generation!==this.#generation)return;
  this.pending=false;
  this.checkingMethod=false;this.checkedCard=!!this.methodCheckout;
  if(result.ok&&validMethodResult(result.value)){
   this.methodState=!watched&&result.value.state==='failed'?undefined:result.value.state;
   if(result.value.state!=='pending')this.methodCheckout=undefined;
   if(result.value.state==='verified'){
    await this.load(false);
    if(generation===this.#generation&&this.planStep==='method'&&!this.readFailure&&this.venue?.venueId===venueId&&this.venue.paymentMethods?.selected)this.planStep='tax';
   }
  }else if(!result.ok){
   this.#methodFailure(result,false,watched);
  }
  else this.error='billingMethodUncertain';
  if(generation!==this.#generation)return;
  if(this.error&&this.venue?.paymentMethods)this.errorAction='verify';
  this.#changed();
 }
 closeMethod(){this.#clearMethod();this.error=undefined;this.#changed();}
 #clearMethod(){this.checkingMethod=false;this.cardReady=false;this.checkedCard=false;this.methodCheckout=undefined;this.methodState=undefined;}
 #methodFailure(result:Extract<ApiResult<unknown>,{ok:false}>,starting=false,watched=true){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===403&&(result.code==='enrollment_required'||result.code==='proof_required')){
   this.error=starting?(result.code==='enrollment_required'?'pairEnrollment':'billingProofRequired'):watched?this.failedMethod:undefined;
   this.#clearMethod();
  }else if(result.status===401||result.status===403){this.#clearMethod();this.#failure(result);}
  else this.error=billingBodyError(result)??(result.status===429?'limited':result.status===409?'billingMethodChanged':'billingMethodUncertain');
 }
 #apply(view:BillingView){
  const venues=view.venues.map(venue=>{
   const profile=venue.taxProfile;
   return profile?.taxNumber&&/^ES[a-z0-9]{9}$/i.test(profile.taxNumber)
    ?{...venue,taxProfile:{...profile,taxNumber:profile.taxNumber.slice(2)}}:venue;
  });
  // Retain unsaved field differences while refreshing values shared by the business's venues.
  for(const [id,draft] of this.#taxDrafts){
   const before=this.venues.find(venue=>venue.venueId===id)?.taxProfile,after=venues.find(venue=>venue.venueId===id)?.taxProfile;
   if(before&&after)for(const field of ['legalName','address','taxNumber'] as const)if(draft[field]===(before[field]??''))draft[field]=after[field]??'';
  }
  this.venues=venues;this.loaded=true;if(!this.venues.some(venue=>venue.venueId===this.selected))this.selected=this.venues[0]?.venueId;
 }
 #failure(result:Extract<ApiResult<unknown>,{ok:false}>,initialRead=false){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.status===401||result.status===403){this.#taxDrafts.clear();this.planStep=undefined;this.planSaved=false;this.taxInvalid=undefined;this.taxSaved=false;this.venues=[];this.selected=undefined;this.loaded=false;}
  // Discovery grants no authority; a first policy refusal keeps the optional panel absent.
  if(initialRead&&result.status===403&&result.code==='permission_denied')return;
  if(result.status===503&&!this.loaded&&result.code==='temporarily_unavailable')return;
  this.error=billingBodyError(result)??(result.status===429?'limited':result.status===401?'pairSession':result.status===403?(result.code==='permission_denied'?'permissionBusiness':'forbidden'):'unavailable');
 }
}
