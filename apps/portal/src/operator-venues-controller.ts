import {accountRequest,type ApiResult,type FeatureComment,type FeatureRequestText,type OperatorVenue,type OperatorVenueSearch} from './api.ts';
import type {Copy} from './locale.ts';

export class OperatorVenuesController {
 venue:OperatorVenue|undefined;
 results:OperatorVenueSearch|undefined;
 featureRequests:FeatureRequestText[]|undefined;
 confirmFeatureId:string|undefined;
 comments:{requestId:string;items?:FeatureComment[]}|undefined;
 confirmCommentId:string|undefined;
 error:keyof Copy|undefined;
 resumedPaidMail=false;
 pending=false;
 #account:string|undefined;
 #generation=0;
 #retryUntil=0;
 readonly #changed:()=>void;
 constructor(changed:()=>void){this.#changed=changed;}

 account(id:string|undefined){
  if(id===this.#account)return;
  this.#account=id;this.#generation++;this.venue=undefined;this.results=undefined;this.error=undefined;this.resumedPaidMail=false;this.pending=false;
  this.featureRequests=undefined;this.confirmFeatureId=undefined;this.#clearComments();
 }
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 select(venue:OperatorVenue){this.venue=venue;this.results=undefined;this.error=undefined;this.resumedPaidMail=false;this.confirmFeatureId=undefined;this.#clearComments();this.#changed();}

 async #run(work:(current:()=>boolean)=>Promise<void>){
  if(!this.#account||this.pending||this.waiting)return;
  const generation=this.#generation,current=()=>generation===this.#generation;
  this.pending=true;this.error=undefined;this.#changed();
  try{await work(current);}
  finally{if(current()){this.pending=false;this.#changed();}}
 }
 #failure(reply:Extract<ApiResult<unknown>,{ok:false}>){
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+reply.retryAfterMs);
  this.error=reply.code==='proof_required'?'cloudActionsProofRequired':reply.status===403?'cloudActionsDenied':
   reply.status===401?'pairSession':reply.status===404?'linkUnavailable':reply.status===429?'limited':
   reply.status===400?'operatorVenueSearchHint':'unavailable';
  if(reply.status===401||reply.status===403&&reply.code!=='proof_required'){this.venue=undefined;this.results=undefined;this.featureRequests=undefined;this.confirmFeatureId=undefined;this.#clearComments();}
 }
 async loadFeatures(){
  await this.#run(async current=>{
   const reply=await accountRequest<{requests:FeatureRequestText[]}>('/operator/venues/feature-requests/list',{});
   if(!current())return;
   if(reply.ok)this.featureRequests=reply.value.requests;else this.#failure(reply);
  });
 }
 confirmFeature(requestId?:string){
  if(this.pending||requestId&&!this.featureRequests?.some(entry=>entry.id===requestId))return;
  this.confirmFeatureId=requestId;
  this.confirmCommentId=undefined;
  this.#changed();
 }
 async hideFeature(requestId:string){
  if(this.confirmFeatureId!==requestId)return;
  await this.#run(async current=>{
   const reply=await accountRequest('/operator/venues/feature-requests/hide',{requestId});
   if(!current())return;
   if(!reply.ok&&reply.status!==404){this.#failure(reply);return;}
   this.featureRequests=this.featureRequests?.filter(entry=>entry.id!==requestId);
   if(this.comments?.requestId===requestId)this.#clearComments();
   this.confirmFeatureId=undefined;
   if(!reply.ok)this.error='featureRequestUnavailable';
  });
 }
 #clearComments(){this.comments=undefined;this.confirmCommentId=undefined;}
 async openComments(requestId:string){
  if(this.pending||this.waiting||!this.featureRequests?.some(entry=>entry.id===requestId))return;
  this.confirmFeatureId=undefined;
  if(this.comments?.requestId===requestId){this.#clearComments();this.#changed();return;}
  await this.#run(async current=>{
   const panel={requestId};
   this.comments=panel;this.confirmCommentId=undefined;this.#changed();
   const reply=await accountRequest<{comments:FeatureComment[]}>('/operator/venues/feature-requests/comments/list',{requestId});
   if(!current()||this.comments!==panel)return;
   if(reply.ok)this.comments={...panel,items:reply.value.comments};
   else this.#commentFailure(reply,requestId);
  });
 }
 confirmComment(commentId?:string){
  if(this.pending||commentId&&!this.comments?.items?.some(comment=>comment.id===commentId))return;
  this.confirmFeatureId=undefined;this.confirmCommentId=commentId;this.#changed();
 }
 async hideComment(requestId:string,commentId:string){
  const panel=this.comments;
  if(panel?.requestId!==requestId||this.confirmCommentId!==commentId)return;
  await this.#run(async current=>{
   const reply=await accountRequest('/operator/venues/feature-requests/comments/hide',{requestId,commentId});
   if(!current()||this.comments!==panel)return;
   if(!reply.ok){this.#commentFailure(reply,requestId);return;}
   this.comments={...panel,items:panel.items?.filter(comment=>comment.id!==commentId)};
   this.confirmCommentId=undefined;
  });
 }
 #commentFailure(reply:Extract<ApiResult<unknown>,{ok:false}>,requestId:string){
  if(reply.status===404){
   this.featureRequests=this.featureRequests?.filter(entry=>entry.id!==requestId);
   this.#clearComments();this.error='featureRequestUnavailable';
  }else this.#failure(reply);
 }
 async search(query:string){
  await this.#run(async current=>{
   this.results=undefined;
   const reply=await accountRequest<OperatorVenueSearch>('/operator/venues/read',{query});
   if(!current())return;
   if(reply.ok)this.results=reply.value;else this.#failure(reply);
  });
 }
 async #read(venueId:string,current:()=>boolean){
  const reply=await accountRequest<OperatorVenueSearch>('/operator/venues/read',{venueId});
  if(!current())return;
  this.venue=undefined;
  if(!reply.ok){this.#failure(reply);return;}
  const [venue]=reply.value.venues;
  if(venue?.id===venueId&&reply.value.venues.length===1)this.venue=venue;
  else this.error='unavailable';
 }
 async read(venueId:string){await this.#run(current=>this.#read(venueId,current));}
 async resumePaidMail(venue:OperatorVenue){
  if(this.venue!==venue||!venue.paidPause)return;
  const pauseId=venue.paidPause.pauseId;
  await this.#run(async current=>{
   this.resumedPaidMail=false;
   const reply=await accountRequest<OperatorVenue>('/operator/venues/paid-mail-resume',{venueId:venue.id,pauseId});
   if(!current())return;
   if(reply.ok&&reply.value.id===venue.id&&!reply.value.paidPause){
    this.venue=reply.value;this.resumedPaidMail=true;return;
   }
   if(!reply.ok&&reply.status>0&&reply.status<500&&reply.status!==409){this.#failure(reply);return;}
   // A concurrent resume or a lost response can change the stored pause.
   await this.#read(venue.id,current);
   if(!current()||this.error)return;
   if(!reply.ok&&reply.status===409)this.error='operatorPaidPauseChanged';
   else if(this.venue&&!this.venue.paidPause)this.resumedPaidMail=true;
   else this.error='unavailable';
  });
 }
 async set(venue:OperatorVenue){
  if(this.venue!==venue)return;
  const stopped=!venue.stopped;
  await this.#run(async current=>{
   const reply=await accountRequest<OperatorVenue>('/operator/venues/address-lookup',{venueId:venue.id,stopped});
   if(!current())return;
   if(reply.ok&&reply.value.id===venue.id&&reply.value.stopped===stopped){this.venue=reply.value;return;}
   if(!reply.ok&&reply.status>0&&reply.status<500){this.#failure(reply);return;}
   // A missing reply can follow a committed switch. Read the stored state before offering another action.
   await this.#read(venue.id,current);
   if(current()&&this.venue?.stopped!==stopped)this.error??='unavailable';
  });
 }
}
