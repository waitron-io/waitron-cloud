import {bodyRefusal} from './body-refusal.ts';
import {accountRequest,type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
import type {RecoveryView,SnapshotCheck} from './recovery-types.ts';
type RecoveryExchange='inspect'|'approve'|'close'|'replace';
export class RecoveryController {
 requestId:string|undefined;code='';view:RecoveryView|undefined;venueId:string|undefined;source:'continuous'|'snapshot'|undefined;
 stopped=false;acceptLoss=false;uncertain=false;pending=false;error:keyof Copy|undefined;
 recoveryExpiresAt:string|undefined;
 /** What the owner last asked for, so its refusal shows beside the button that sent it. */
 action:RecoveryExchange|undefined;
 snapshotCheck:SnapshotCheck|{venueId:string;status:'pending'}|undefined;
 #confirmedReplacement:string|undefined;
 #account:string|undefined;#generation=0;#changed:()=>void;#request:typeof accountRequest;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest){this.#changed=changed;this.#request=request;}
 #clear(){this.#generation++;this.code='';this.view=undefined;this.venueId=undefined;this.source=undefined;this.stopped=false;this.acceptLoss=false;this.#confirmedReplacement=undefined;this.uncertain=false;this.pending=false;this.error=undefined;this.recoveryExpiresAt=undefined;this.snapshotCheck=undefined;}
 open(id:string|undefined){if(id!==this.requestId){this.#clear();this.requestId=id;}}
 account(id:string|undefined){if(id!==this.#account){this.#clear();this.#account=id;}}
 choose(venueId:string|undefined){this.#choose(venueId,venueId?'snapshot':undefined);}
 chooseContinuous(venueId:string|undefined){this.#choose(venueId,venueId?'continuous':undefined);}
 #choose(venueId:string|undefined,source:'continuous'|'snapshot'|undefined){if(venueId!==this.venueId||source!==this.source){this.venueId=venueId;this.source=source;this.stopped=false;this.acceptLoss=false;}}
 // Relative server waits keep their deadline across wall-clock corrections and account changes.
 #retryUntil=0;
 get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 inspect(){return this.#exchange('inspect');}
 #inspectRequest(body:Record<string,string>){
  return this.#request<RecoveryView>('/recovery/inspect',body,undefined,undefined,{recoverySources:true});
 }
 async checkSnapshots(venueId:string|undefined,refresh=false){
  const requestId=this.requestId;
  if(!venueId||!requestId||this.view?.acceptedSource!=='snapshot'){
   this.snapshotCheck=undefined;
   return;
  }
  if(this.waiting||(!refresh&&this.snapshotCheck?.venueId===venueId))return;
  const pending={venueId,status:'pending' as const};
  this.snapshotCheck=pending;this.#changed();
  const result=await this.#inspectRequest({requestId,code:this.code,venueId});
  if(this.snapshotCheck!==pending)return;
  if(!result.ok){
   if([401,403,410].includes(result.status)){
    this.#refuse('snapshot',result);this.#changed();
    return;
   }
   this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
   if(result.status===409&&!this.pending&&!this.waiting){
    this.snapshotCheck=undefined;
    await this.inspect();
    return;
   }
  }
  const check=result.ok&&result.value.requestId===requestId?result.value.snapshotCheck:undefined;
  this.snapshotCheck=check?.venueId===venueId?check:{venueId,status:'unavailable'};
  if(this.snapshotCheck.status==='live'||this.snapshotCheck.status==='months')this.choose(venueId);
  this.#changed();
 }
 approve(){return this.#exchange('approve');}
 close(){return this.#exchange('close');}
 get confirmReplacement(){return !!this.#confirmedReplacement&&this.#confirmedReplacement===this.#proposal();}
 set confirmReplacement(value:boolean){this.#confirmedReplacement=value?this.#proposal():undefined;}
 #proposal(){const r=this.view?.replacement;return r?.state==='awaiting_owner'?JSON.stringify(r):undefined;}
 replace(){return this.#exchange('replace');}
 async #exchange(action:RecoveryExchange,asked=action){
  if(!this.#account||!this.requestId||this.pending||this.waiting)return;
  this.code=this.code.trim();
  if(!/^\d{8}$/.test(this.code)){this.error='pairCodeError';this.#changed();return;}
  const operation=this.view?.operation,approvalVenue=operation?.venueId??this.venueId,approvalSource=operation?.source.kind??this.source,approvalPoint=operation?.pointId??null;
  if(action==='approve'&&(this.uncertain||!this.view||(operation?operation.status!=='pending':this.view.state!=='awaiting_owner')||!approvalVenue||!approvalSource||(!operation&&this.view.acceptedSource!==undefined&&this.view.acceptedSource!==approvalSource)||!this.stopped||!this.acceptLoss||Date.parse(operation?.expiresAt??this.view.expiresAt)<=Date.now()))return;
  if(action==='close'&&!this.view?.operation)return;
  const replacement=this.view?.replacement;
  if(action==='replace'&&(this.uncertain||!this.confirmReplacement||!replacement||replacement.state!=='awaiting_owner'||this.view?.operation?.status!=='restored'||Date.parse(replacement.expiresAt)<=Date.now()||Date.parse(this.view.operation.expiresAt)<=Date.now()))return;
  const body:Record<string,string>={requestId:this.requestId,code:this.code};if(action==='approve')Object.assign(body,approvalPoint?{source:'snapshot',pointId:approvalPoint}:{source:approvalSource,venueId:approvalVenue},{oldServerUnavailable:'true',acceptDataLoss:'true'});
  if(action==='replace')Object.assign(body,{oldInstallationId:replacement!.oldInstallationId,oldServerUnavailable:'true',confirmReplacement:'true'});
  const generation=this.#generation,point=approvalPoint,venue=approvalVenue,source=approvalSource,proposal=this.#proposal();this.action=asked;this.pending=true;this.error=undefined;this.#changed();
  const result=action==='inspect'?await this.#inspectRequest(body):await this.#request<RecoveryView>('/recovery/'+action,body);
  if(generation!==this.#generation)return;this.pending=false;
  this.recoveryExpiresAt=result.ok?undefined:result.recoveryExpiresAt;
  // A confirmed or uncertain approval consumes its confirmations before another authorisation.
  // The box can select a copy after the last inspection of a venue-only approval.
  const returned=result.ok?result.value.operation:null;
  if(result.ok&&result.value.requestId===this.requestId&&(action!=='approve'||(!!returned&&returned.venueId===venue&&((returned.source.kind===source&&(returned.pointId===point||source==='snapshot'&&point===null))||(returned.liveApproved&&source==='snapshot'&&point===null&&returned.source.kind==='continuous'))))&&(action!=='replace'||(result.value.replacement?.state==='complete'&&replacement&&result.value.replacement.oldInstallationId===replacement.oldInstallationId&&result.value.replacement.publicKey===replacement.publicKey&&result.value.replacement.peerPublicKey===replacement.peerPublicKey&&result.value.replacement.nodeId===replacement.nodeId))){if(action==='approve'||returned?.id!==operation?.id){this.stopped=false;this.acceptLoss=false;}this.view=result.value;if(this.view.acceptedSource!=='snapshot')this.snapshotCheck=undefined;if(this.#proposal()!==proposal)this.#confirmedReplacement=undefined;this.uncertain=false;}
  else{
   if(!result.ok)this.#refuse(action,result);
   else this.error='unavailable';
   if(action!=='inspect'&&(result.ok||result.status===0||result.status>=500||result.code==='unexpected_response')){if(action==='approve'){this.stopped=false;this.acceptLoss=false;}this.#confirmedReplacement=undefined;this.uncertain=true;this.error='recoveryUncertain';this.#changed();await this.#exchange('inspect',action);}
  }
  if(action==='inspect'&&asked==='approve'&&(this.snapshotCheck?.status==='live'||this.snapshotCheck?.status==='months')&&result.ok&&!this.uncertain&&this.view?.state==='awaiting_owner')this.error='recoveryNotAuthorised';
  this.#changed();
 }
 #refuse(action:RecoveryExchange|'snapshot',result:Extract<ApiResult<unknown>,{ok:false}>){
  const refusals:Record<number,Record<string,keyof Copy>>={
   400:{confirmation_required:action==='replace'?'recoveryReplacementConfirmation':'recoveryConfirmation',unverified:'recoveryUnverified',invalid_input:'recoveryInput'},
   409:{approval_required:'recoveryApprovalRequired',conflict:action==='replace'?'recoveryReplacementConflict':'recoveryConflict',target_not_fresh:'recoveryFreshTarget',recovery_active:'recoveryActive'},
  };
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  const cause=bodyRefusal(result);
  const proofRefusal=result.status===403&&(result.code==='proof_required'||result.code==='enrollment_required');
  const permission=result.code==='local_integration_only'?'recoveryTestOnly':action==='snapshot'&&result.code==='permission_denied'?'permissionBusiness':'forbidden';
  this.error=proofRefusal?(result.code==='enrollment_required'?'pairEnrollment':'recoveryProofRequired'):cause?`${this.view?'recovery':'recoveryInspect'}Request${cause}`:result.status===429?'limited':result.status===401?'pairSession':result.status===403?permission:result.status===410?'recoveryExpired':refusals[result.status]?.[result.code]??'unavailable';
  if(result.status===401||(result.status===403&&!proofRefusal)||(action==='snapshot'&&result.status===410)){
   this.view=undefined;this.snapshotCheck=undefined;this.#confirmedReplacement=undefined;this.choose(undefined);
  }
 }
}
