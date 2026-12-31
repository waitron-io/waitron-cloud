import {bodyRefusal} from './body-refusal.ts';
import {validEmail} from './email.ts';
import {accountRequest,type ApiResult} from './api.ts';
import type {Copy} from './locale.ts';
import {remoteHostname,validRemoteView,validRemoteDns,validGuestMenuView,validVenueEmail,sameVenueDnsRecords,type GuestMenuView,type RemoteView,type RemoteDns,type RemoteKind,type VenueEmailSettings} from './remote-types.ts';
export class RemoteController {
 installationId:string|undefined;view:RemoteView|undefined;kind:RemoteKind='staff';hostname='';confirmation:{kind:RemoteKind;hostname:string;revision:number;records:[]|RemoteDns['records']}|undefined;
 venueEmailDraft='';venueDomainDraft='';
 venueEmailField:'replyTo'|'address'='replyTo';
 venueEmailResult:'saved'|'cleared'|'invalid'|'failed'|undefined;
 #error:keyof Copy|undefined;
 failedAction:'preview'|'domain'|'address'|'check'|'email'|'menu'|RemoteKind|undefined;
 get previewFailed(){return this.failedAction==='preview';}
 get error(){return this.#error;}
 set error(value:keyof Copy|undefined){this.#error=value;this.failedAction=undefined;}
 notice:keyof Copy|undefined;pending=false;reading=false;
 #account:string|undefined;#generation=0;#changed:()=>void;#request:typeof accountRequest;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest){this.#changed=changed;this.#request=request;}
 account(id:string|undefined){if(id!==this.#account){this.#account=id;this.close();}}
 async shareGuestMenuAgain(){
  const menu=this.view?.guestMenu;if(!this.#account||menu?.state!=='blocked'||menu.waitronBlock||this.pending||this.waiting)return;
  const generation=this.#generation;this.pending=true;this.error=undefined;this.notice=undefined;this.#changed();
  const result=await this.#request<GuestMenuView>('/guest-menu/enable',{venueId:menu.venueId});
  if(generation!==this.#generation)return;this.pending=false;
  if(result.ok&&validGuestMenuView(result.value)&&result.value.venueId===menu.venueId&&this.view){this.view={...this.view,guestMenu:result.value};}
  else if(!result.ok){
   this.#failure(result);
   if(result.status===0||result.status>=500){
    const current=(await this.#load(true))?.guestMenu;
    if(generation!==this.#generation)return;
    if(!this.error&&current&&!current.waitronBlock&&current.state===menu.state)this.error='requestFailed';
   }
   if(this.error&&this.view?.guestMenu&&!this.view.guestMenu.waitronBlock)this.failedAction='menu';
  }
  else{this.view=undefined;this.error='unavailable';}
  this.#changed();
 }
 async saveVenueEmail(value:string,field:'replyTo'|'address'|'reset'='replyTo'){
  const id=this.installationId;
  if(!this.#account||!id||!this.view?.venueEmail||this.pending||this.waiting)return;
  this.venueEmailField=field==='reset'?'replyTo':field;
  if((value!==''||field==='address')&&!validEmail(value)){this.venueEmailResult='invalid';this.#changed();return;}
  const generation=this.#generation;
  this.pending=true;this.error=undefined;this.venueEmailResult=undefined;this.#changed();
  const useDomainReply=field==='replyTo'&&value===''&&!!this.view.venueEmail.domain?.address;
  const action=field==='address'?'save-domain':useDomainReply?'clear-reply':'save';
  const body=field==='address'?{installationId:id,address:value}
   :action==='clear-reply'?{installationId:id}:{installationId:id,replyTo:value};
  const result=await this.#request<VenueEmailSettings>(`/venue-email/${action}`,body);
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&this.view){
   this.view={...this.view,venueEmail:result.value};
   this.venueEmailDraft=result.value.replyTo??'';
   this.venueDomainDraft=result.value.domain?.address??'';
   this.venueEmailResult=action==='save'&&value===''?'cleared':'saved';
  }else if(!result.ok){
   if(result.status===401||result.status===403||result.status===429)this.#failure(result);
   else{
    this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
    this.venueEmailResult=result.status===400?'invalid':'failed';
   }
   if(this.view&&this.error==='limited')this.failedAction='email';
  }
  this.#changed();
  if(result.ok)await this.#checkVenueDns();
 }
 editVenueEmail(value:string,field:'replyTo'|'address'='replyTo'){
  if(field==='replyTo')this.venueEmailDraft=value;else this.venueDomainDraft=value;this.venueEmailResult=undefined;this.error=undefined;this.#changed();
 }
 get hostnameChanged(){
  const name=this.view?.names?.[this.kind],input=this.hostname.trim().toLowerCase().replace(/\.$/,'');
  return !!name&&!!input&&input!==name.current&&!(this.kind==='public'&&name.current===name.assigned&&input===this.openChoice);
 }
 // Relative server waits keep their deadline across wall-clock corrections and account changes.
 #retryUntil=0;
 get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 addressLabel='';
 addressError:'addressTaken'|'requestFailed'|undefined;
 verificationError:{kind:'address'|'domain';error:keyof Copy}|undefined;
 checkedAddress:string|undefined;
 addressTried=false;
 checkingAddress=false;
 addressUnknown=false;
 #unconfirmed:'addressTaken'|'requestFailed'|undefined;
 async claimAddress(hostname:string|undefined){
  const installationId=this.installationId;
  if(!hostname||hostname!==this.checkedAddress||hostname!==this.addressPreview||
    !installationId||!this.view?.venueName?.eligible||this.view.venueName.hostname||this.pending||this.waiting)return;
  const generation=this.#generation;
  this.pending=true;this.error=undefined;this.#changed();
  const result=await this.#request<RemoteView>('/remote-access/claim-name',{installationId,label:this.addressLabel});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&validRemoteView(result.value)&&result.value.installationId===installationId&&result.value.venueName?.hostname){
   this.#accept({...result.value,publicForward:this.view.publicForward??null});
  }else if(!result.ok&&[400,401,403,429].includes(result.status)){
   this.#failure(result);
   if(this.view&&this.error==='limited')this.failedAction='address';
  }else{
   this.#unconfirmed=!result.ok&&result.code==='hostname_conflict'?'addressTaken':'requestFailed';
   await this.#load(true);
   return;
  }
  this.#changed();
 }
 get addressPreview(){
  const assigned=this.view?.names?.public.assigned;
  return assigned&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(this.addressLabel)
   ?this.addressLabel+assigned.slice(assigned.indexOf('.')):undefined;
 }
 editAddress(value:string){
  if(this.failedAction==='address'||this.failedAction==='check')this.error=undefined;
  this.verificationError=undefined;this.addressLabel=value.toLowerCase();this.addressError=undefined;this.checkedAddress=undefined;this.#changed();
 }
 async checkAddress(){
  const installationId=this.installationId,preview=this.addressPreview,choice=this.view?.venueName;
  this.addressTried=true;
  if(!preview){this.#changed();return;}
  if(!installationId||!choice?.eligible||choice.hostname||this.pending||this.waiting)return;
  const generation=this.#generation;
  this.checkingAddress=true;this.pending=true;this.error=undefined;this.addressError=undefined;this.#changed();
  const result=await this.#request<{hostname:string;available:boolean}>('/remote-access/check-name',{installationId,label:this.addressLabel});
  if(generation!==this.#generation)return;
  this.pending=false;
  if(result.ok&&result.value.hostname===preview){
   if(result.value.available)this.checkedAddress=preview;
   else {
    // A co-owner may have chosen while this page was open.
    this.pending=true;
    const statusReply=await this.#request<RemoteView>('/remote-access/status',{installationId});
    if(generation!==this.#generation)return;
    this.pending=false;
    if(!statusReply.ok)this.#failure(statusReply);
    else if(!validRemoteView(statusReply.value)||statusReply.value.installationId!==installationId)this.addressError='requestFailed';
    else if(statusReply.value.venueName?.hostname)this.#accept(statusReply.value);
    else this.addressError='addressTaken';
   }
  }else if(!result.ok&&[401,403,429].includes(result.status))this.#failure(result);
  else this.addressError='requestFailed';
  if(this.view&&this.error)this.failedAction='check';
  this.checkingAddress=false;this.#changed();
  return this.checkedAddress;
 }
 /** Something other than reading the settings waits for its reply. */
 get changing(){return this.pending&&!this.reading;}
 close(){
  this.verificationError=undefined;this.addressUnknown=false;this.#unconfirmed=undefined;
  this.addressTried=false;this.checkingAddress=false;this.addressLabel='';this.addressError=undefined;this.checkedAddress=undefined;
  this.#generation++;this.installationId=undefined;this.view=undefined;this.hostname='';this.confirmation=undefined;this.pending=this.reading=false;this.error=undefined;this.notice=undefined;this.venueEmailDraft='';this.venueDomainDraft='';this.venueEmailResult=undefined;}
 #emailPage=false;
 async open(id:string,venueName='',real=false,emailPage=false){
  if(!this.#account)return;
  this.close();
  this.#emailPage=emailPage;
  this.addressLabel=venueName.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-/,'').slice(0,63).replace(/-$/,'');
  this.installationId=id;this.kind=real?'public':'staff';
  if(emailPage&&this.waiting)this.error='limited';else await this.load();
  this.#changed();
 }
 choose(kind:RemoteKind){if(this.pending)return;this.kind=kind;this.edit(this.ownDomain(kind)??'');}
 edit(value:string){this.verificationError=undefined;this.hostname=value;this.confirmation=undefined;this.error=undefined;this.notice=undefined;this.#changed();}
 #failure(result:Extract<ApiResult<unknown>,{ok:false}>){
  this.#clearForward();
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.code==='enrollment_required'||result.code==='proof_required'){
   this.error=result.code==='enrollment_required'?'pairEnrollment':'actionProofUnavailable';return;
  }
  const cause=bodyRefusal(result);
  this.error=cause?`remoteRequest${cause}`:result.code==='remote_not_placed'?'remoteNotPlaced':result.status===429?'limited':result.status===401?'pairSession':result.status===403?(result.code==='permission_denied'?'permissionBusiness':result.code==='venue_email_connected_required'?'venueEmailConnectedRequired':result.code==='remote_plan_required'?'remotePlanRequired':result.code==='remote_setup_required'?'remoteSetupRequired':result.code==='remote_test_only'?'remoteTestOnly':result.code==='revoked'?'remoteRevoked':'forbidden'):result.code==='dns_not_verified'?'remoteDnsWait':result.code==='hostname_conflict'?'remoteNameTaken':result.status===409?'remoteConflict':result.status===400?'remoteInvalid':'unavailable';
  if(result.status===401||result.status===403){this.view=undefined;this.confirmation=undefined;this.hostname='';this.venueEmailDraft='';this.venueDomainDraft='';}
 }
 expireForward(now=Date.now()){if(this.view?.publicForward&&Date.parse(this.view.publicForward.expiresAt)<=now)this.view={...this.view,publicForward:null};}
 #clearForward(){if(this.view?.publicForward)this.view={...this.view,publicForward:null};}
 #accept(value:RemoteView){
  this.verificationError=undefined;this.addressUnknown=false;
  this.checkedAddress=undefined;this.addressError=value.venueName?.hostname?undefined:this.#unconfirmed;
  this.#unconfirmed=undefined;
  if(value.changeable&&!value.changeable.includes(this.kind))this.kind=value.changeable[0]!;this.view={...value,publicForward:value.publicForward??null};this.expireForward();}
 async load(){return this.#load(false);}
 async #load(reconcile:boolean){
  if(!this.#account||!this.installationId||this.pending||(!reconcile&&this.waiting))return;
  this.#clearForward();const generation=this.#generation,id=this.installationId;this.pending=this.reading=true;this.error=undefined;this.confirmation=undefined;this.venueEmailResult=undefined;this.#changed();
  const result=await this.#request<RemoteView>('/remote-access/status',{installationId:id});if(generation!==this.#generation)return;
  this.pending=this.reading=false;
  if(result.ok&&validRemoteView(result.value)&&result.value.installationId===id){this.#accept(result.value);this.hostname=this.ownDomain(this.kind)??'';this.venueEmailDraft=result.value.venueEmail?.replyTo??'';this.venueDomainDraft=result.value.venueEmail?.domain?.address??'';}
  else if(!result.ok)this.#failure(result);else {this.#clearForward();this.error='unavailable';}
  if(this.#unconfirmed&&this.view){
   this.addressUnknown=true;
   if(this.error==='unavailable')this.error=undefined;
  }
  this.#changed();
  if(result.ok&&this.#emailPage)await this.#checkVenueDns();
  return this.view;
 }
 async #checkVenueDns(){
  const id=this.installationId,email=this.view?.venueEmail,domain=email?.domain;
  if(!id||!email||!domain?.records.length)return;
  const result=await this.#request<VenueEmailSettings>('/venue-email/check-dns',{installationId:id});
  if(!this.view||this.view.venueEmail!==email)return;
  const latest=result.ok&&validVenueEmail(result.value)?result.value:undefined,checked=latest?.domain;
  const matches=checked&&checked.address===domain.address&&sameVenueDnsRecords(domain.records,checked.records);
  const records=matches?checked.records:domain.records.map(record=>({...record,status:'unknown' as const}));
  this.view={...this.view,venueEmail:{...email,sender:matches?latest?.sender:email.sender,domain:{...domain,records}}};
  this.#changed();
 }
 async recheck(kind:RemoteKind){
  const id=this.installationId;
  if(!this.#account||!id||this.view?.revoked||!this.view?.names?.[kind].recordMoved||this.pending||this.waiting)return false;
  this.#clearForward();const generation=this.#generation;
  this.pending=true;this.error=undefined;this.notice=undefined;this.#changed();
  const result=await this.#request<RemoteView>('/remote-access/recheck',{installationId:id,kind});
  if(generation!==this.#generation)return false;
  this.pending=false;
  if(result.ok&&validRemoteView(result.value)&&result.value.installationId===id){
   this.confirmation=undefined;
   this.#accept(result.value);this.hostname=this.ownDomain(this.kind)??'';
   this.#changed();
   return result.value.names?.[kind].recordMoved===false;
  }
  if(!result.ok)this.#failure(result);else this.error='unavailable';
  if(this.view)this.failedAction=kind;
  this.#changed();
  return false;
 }
 get openChoice(){
  const choice=this.view?.venueName;
  return choice?.state==='open'&&choice.hostname&&this.view?.openedAddresses?.includes(choice.hostname)?choice.hostname:undefined;
 }
 ownDomain(kind:RemoteKind){
  const name=this.view?.names?.[kind];
  return name&&name.current!==name.assigned&&!(kind==='public'&&name.current===this.openChoice)?name.current:undefined;
 }
 useAssigned(kind:RemoteKind){
  if(!this.view?.names||this.view.revoked||this.pending||this.waiting)return;
  this.verificationError=undefined;this.error=undefined;this.notice=undefined;this.confirmation={kind,hostname:(kind==='public'?this.openChoice:undefined)??this.view.names[kind].assigned,revision:this.view.revision,records:[]};this.#changed();
 }
 #saved(kind:RemoteKind){this.notice=this.view?.changeable?.includes(kind)===false?'remoteNameSaved':'remoteSaved';}
 async preview(){
  if(!this.#account||!this.view?.names||this.view.revoked||!this.installationId||this.pending||this.waiting||!this.hostnameChanged)return;
  const hostname=this.hostname.trim().toLowerCase().replace(/\.$/,''),kind=this.kind,revision=this.view.revision,id=this.installationId,generation=this.#generation;
  this.confirmation=undefined;this.verificationError=undefined;this.error=undefined;this.notice=undefined;
  if(!remoteHostname(hostname)){this.error='remoteInvalid';this.failedAction='preview';this.#changed();return;}
  this.hostname=hostname;
  if(hostname===this.view.names[kind].assigned||kind==='public'&&hostname===this.openChoice){this.useAssigned(kind);return;}
  this.pending=true;this.#changed();const result=await this.#request<RemoteDns>('/remote-access/dns',{installationId:id,kind,hostname});if(generation!==this.#generation)return;this.pending=false;
  if(result.ok&&validRemoteDns(result.value)&&result.value.installationId===id&&result.value.kind===kind&&result.value.hostname===hostname&&result.value.records[0]?.value===this.view?.names?.[kind].assigned)this.confirmation={kind,hostname,revision,records:result.value.records};
  else if(!result.ok)this.#failure(result);else {this.#clearForward();this.error='unavailable';}
  if(this.view&&this.error)this.failedAction='preview';this.#changed();
 }
 async apply(){
  const change=this.confirmation,id=this.installationId;
  if(!this.#account||!change||!id||this.pending||this.waiting||this.view?.revoked)return;
  this.#clearForward();const generation=this.#generation;this.pending=true;this.error=undefined;this.notice=undefined;this.#changed();
  const result=await this.#request<RemoteView>('/remote-access/apply',{installationId:id,kind:change.kind,hostname:change.hostname,expectedRevision:String(change.revision)});if(generation!==this.#generation)return;
  this.pending=false;this.confirmation=undefined;
  // Removing a domain restores the generated route even when new links use the chosen name.
  const expected=change.kind==='public'&&change.hostname===this.openChoice?this.view?.names?.public.assigned:change.hostname;
  if(result.ok&&validRemoteView(result.value)&&result.value.installationId===id&&expected&&result.value.names?.[change.kind].current===expected){
   this.#accept(result.value);this.hostname=this.ownDomain(this.kind)??'';this.#saved(change.kind);
  }
  else if(!result.ok){
   this.#failure(result);
   if(result.code==='proof_required'||result.code==='enrollment_required')this.confirmation=change;
   if(result.status===0||result.status>=500||result.status===409){
    this.view=undefined;const refreshed=await this.#load(true);if(generation!==this.#generation)return;
    if(expected&&refreshed?.names?.[change.kind].current===expected)this.#saved(change.kind);
    else if(!this.error){
     this.error=result.status===409?'remoteConflict':'remoteUncertain';
     if(refreshed?.names&&!refreshed.revoked&&!refreshed.connectedRequired)this.failedAction='preview';
    }
   }else if(this.view&&result.code!=='proof_required'&&result.code!=='enrollment_required'){
    this.confirmation=change;this.failedAction='domain';
   }
  }else{this.view=undefined;this.error='remoteUncertain';}
  this.#changed();
 }
}
