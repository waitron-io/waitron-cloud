import {accountRequest} from './api.ts';
import {validEmail} from './email.ts';
import type {Copy,Locale} from './locale.ts';
import type {OwnerTransferList} from './owner-transfer-types.ts';
export class OwnerTransferController {
 emailError:keyof Copy|undefined;
  unreachable = false;
 data:OwnerTransferList={organisations:[],offers:[]};organisationId='';email='';loadAttempted=false;error:keyof Copy|undefined;
 #account:string|undefined;#generation=0;#retryUntil=0;#operation:'load'|'transfer'|undefined;
 #refreshAfterTransfer=false;#reads=0;#lastRefresh=0;
 readonly changed:()=>void;readonly request:typeof accountRequest;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest){this.changed=changed;this.request=request;}
 get pending(){return this.#operation!==undefined;}
 get transferring(){return this.#operation==='transfer';}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 /** Sent or received: Cloud cancels both when this account's sign-in changes. */
 get offerPending(){return this.data.offers.some(({state,expiresAt})=>state==='pending'&&Date.parse(expiresAt)>Date.now());}
 account(id:string|undefined){if(id===this.#account)return;this.#account=id;this.#generation++;this.data={organisations:[],offers:[]};this.emailError=undefined;this.email='';this.organisationId='';this.#operation=undefined;this.loadAttempted=false;this.error=undefined;}
 async #read(generation:number,reportError=true){
  const read=++this.#reads,result=await this.request<OwnerTransferList>('/owner-transfers');if(generation!==this.#generation||read<this.#lastRefresh)return false;
  this.unreachable = !result.ok && result.status === 0;
  if(result.ok){this.data=result.value;if(!this.data.organisations.some(o=>o.id===this.organisationId))this.organisationId=this.data.organisations[0]?.id??'';return true;}
  this.#failure(result,reportError);if(result.status===401||result.status===403)this.data={organisations:[],offers:[]};return false;
 }
 #failure(result:Extract<Awaited<ReturnType<typeof accountRequest>>,{ok:false}>,reportError=true){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(!reportError)return;
  this.error=result.code==='proof_required'?'actionProofUnavailable':result.code==='enrollment_required'?'pairEnrollment':result.code==='recovery_in_progress'?'transferRecovery':result.code==='transfer_businesses_changed'?'transferBusinessesChanged':result.code==='transfer_pending'?'transferPendingHelp':result.status===429?'limited':result.status===403?'forbidden':result.status===404?'transferUnavailable':'unavailable';
 }
 /** Reads the list again without holding up the page. False if that failed, which leaves the page as it was. */
 async reread():Promise<boolean>{
  if(!this.#account||this.waiting||this.transferring)return false;
  const generation=this.#generation,read=++this.#reads,result=await this.request<OwnerTransferList>('/owner-transfers');
  // A transfer that began meanwhile reads the list itself.
  if(generation!==this.#generation||read!==this.#reads||this.transferring)return false;
  if(!result.ok)this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  else{this.#lastRefresh=read;this.data=result.value;if(!this.data.organisations.some(o=>o.id===this.organisationId))this.organisationId=this.data.organisations[0]?.id??'';}
  this.changed();return result.ok;
 }
 async load(){
  if(!this.#account||this.waiting)return;
  if(this.#operation==='transfer'){
   this.#refreshAfterTransfer=true;
   return;
  }
  const generation=++this.#generation;this.loadAttempted=true;this.#operation='load';this.error=undefined;this.changed();
  await this.#read(generation);if(generation!==this.#generation)return;this.#operation=undefined;this.changed();
 }
 async act(action:'create'|'accept'|'cancel',locale:Locale,target:string|{organisationId:string;email:string}){
  if(!this.#account||this.pending||this.waiting)return false;
  const id=typeof target==='string'?target:undefined;
  const {organisationId,email}=typeof target==='string'?{organisationId:'',email:''}:target;
  if(action==='create'&&(!organisationId||!validEmail(email))){this.error='emailError';this.changed();return false;}
  const generation=this.#generation;this.#operation='transfer';this.error=undefined;this.changed();
  const result=await this.request<{state?:string}>(`/owner-transfers/${action}`,action==='create'?{organisationId,email,locale}:{id});
  if(generation!==this.#generation)return false;
  if(!result.ok)this.#failure(result);
  this.#refreshAfterTransfer=false;
  const listed=await this.#read(generation,result.ok);if(generation!==this.#generation)return false;
  const saved=listed?this.data.offers.find(offer=>action==='create'
    ?offer.organisationId===organisationId&&offer.recipientEmail===email&&offer.state==='pending'
    :offer.id===id):undefined;
  const lost=!result.ok&&(result.status===0||result.status===503&&result.code==='unexpected_response');
  const settled=!!saved&&(action==='create'||saved.state!=='pending');
  const state=result.ok?result.value.state:saved?.state;
  if(action==='cancel'&&state==='accepted')this.error='transferAlreadyAccepted';
  else if(action==='accept'&&state==='cancelled')this.error='transferAlreadyCancelled';
  else if(lost)this.error=settled?undefined:listed?'requestFailed':'transferUncertain';
  if(action==='create'&&(result.ok||lost&&settled))this.email='';
  // The result check settles the transfer. A later refresh can only update the list.
  while(this.#refreshAfterTransfer&&!this.waiting){
   this.#refreshAfterTransfer=false;
   await this.#read(generation,false);
   if(generation!==this.#generation)return false;
  }
  this.#operation=undefined;this.changed();return result.ok||settled&&(lost||action!=='create');
 }
}
