import {bodyRefusal} from './body-refusal.ts';
import {accountRequest,enrollmentRequiredEvent} from './api.ts';
import {clearAbandonedDatabaseDownload,downloadDatabase,saveBackupBlob} from './backup-database-download.ts';
import type {Copy} from './locale.ts';
import {canTick,type BackupDeletion} from './backup-delete.ts';
import type {BackupDownload,BackupExport,BackupPage} from './backup-types.ts';
export class BackupController {
 venueId:string|undefined;page:BackupPage|undefined;selected:string|undefined;selectedSource:'continuous'|'snapshot'|undefined;pending=false;
 exporting=false;downloadProof=false;showAll=false;downloadsEnded=false;downloadError:keyof Copy|undefined;
 selecting=false;ticked:ReadonlySet<string>=new Set();deletion:BackupDeletion|undefined;
 /** The screen's own way to end selecting, which also puts the page and the keyboard back. */
 leave:(()=>void)|undefined;
 /** Changes when the list is loaded afresh. A quiet re-read keeps it, so a download goes on. */
 listing=0;
 #turn=0;#watch:ReturnType<typeof setTimeout>|undefined;
 #listError:keyof Copy|undefined;
 #exportManifest:BackupExport['manifest']|undefined;
 #download:AbortController|undefined;
 #finishProof:((proved:boolean)=>void)|undefined;
 // Relative retry waits use elapsed time; retryAt projects the remainder for the shared wall-clock countdown.
 #retryUntil=0;#quietUntil=0;#account:string|undefined;#generation=0;#changed:()=>void;#request:typeof accountRequest;
 #restaurant:boolean;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest,mode:'recovery'|'restaurant'='recovery'){this.#restaurant=mode==='restaurant';this.#changed=changed;this.#request=request;}
 account(id:string|undefined){if(id!==this.#account){const previous=this.#account;this.#account=id;this.close();if(previous)void clearAbandonedDatabaseDownload();}}
 get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 async open(venueId:string){if(!this.#account)return;this.close();this.venueId=venueId;await this.load();this.#changed();}
 close(){this.cancelDownload();this.stopSelecting();clearTimeout(this.#watch);this.#watch=undefined;this.#quietUntil=0;this.#generation++;this.listing++;this.venueId=undefined;this.page=undefined;this.showAll=false;this.downloadsEnded=false;this.selected=undefined;this.selectedSource=undefined;this.pending=false;this.#listError=undefined;}
 pendingDownload:(()=>void)|undefined;
 cancelDownload(){
  this.pendingDownload=undefined;
  this.downloadError=undefined;
  this.#exportManifest=undefined;
  this.exporting=false;this.#download?.abort();this.#download=undefined;this.downloadProof=false;
 }
 get downloading(){return !!this.#download;}
 get exportManifest(){return this.#exportManifest;}
 get error(){return this.downloadError??this.#listError;}
 canDownload(action:BackupDownload,id=this.selected){
  const point=this.page?.points.find(p=>p.id===id);
  return !!point&&!point.deleting&&(action==='download'?this.page?.exportAvailable===true:
   !point.practiceUntil&&this.page?.exitDownloadAvailable===true&&point.verification==='verified'&&
   (action!=='download-manifest'||this.page.exportAvailable===true));
 }
 selectContinuous(){if(this.page?.continuousRecovery){this.cancelDownload();this.selectedSource='continuous';this.#changed();}}
 // The server's default can be a backup beyond the 400 sent, so this does not bind the recovery to a copy.
 get hasCheckedSnapshot(){return !!this.page?.defaultPointId;}
 selectSnapshot(){if(this.hasCheckedSnapshot){this.cancelDownload();this.selectedSource='snapshot';this.#changed();}}
 select(id:string){if(this.page?.points.some(p=>p.id===id)){
  if(this.selected!==id)this.cancelDownload();
  this.selected=id;this.selectedSource='snapshot';this.#changed();
 }}
 get tickable(){return this.page?.points.filter(canTick)??[];}
 /** Only with the whole list on the page can "all" be all, and "none will be left" be true. */
 get canSelect(){return this.#restaurant&&!this.pending&&!this.downloading&&!this.downloadProof&&
  this.page?.deletionAvailable===true&&this.page.nextCursor===null&&this.tickable.length>0;}
 startSelecting(){if(this.canSelect){this.selecting=true;this.#changed();}}
 stopSelecting(){this.selecting=false;this.ticked=new Set();this.deletion=this.leave=undefined;}
 #endSelecting(){if(this.leave)this.leave();else{this.stopSelecting();this.#changed();}}
 tick(id:string){
  if(!this.selecting||!this.tickable.some(p=>p.id===id))return;
  const ticked=new Set(this.ticked);
  if(!ticked.delete(id))ticked.add(id);
  this.ticked=ticked;this.#changed();
 }
 tickAll(){
  if(!this.selecting)return;
  const ids=this.tickable.map(p=>p.id);
  this.ticked=new Set(this.ticked.size===ids.length?[]:ids);this.#changed();
 }
 openDeletion(){
  if(!this.page||this.deletion||!this.ticked.size)return;
  const {points}=this.page;
  this.deletion={points,ids:points.filter(p=>this.ticked.has(p.id)).map(p=>p.id)};this.#changed();
 }
 closeDeletion(){if(this.page?.nextCursor===null){this.deletion=undefined;this.#changed();}else this.#endSelecting();}
 #dropTicks(){this.ticked=new Set(this.tickable.filter(p=>this.ticked.has(p.id)).map(p=>p.id));}
 /** 'proof' asks for the identity check again; undefined leaves the reason in the window. */
 async orderDeletion(asked=this.deletion):Promise<'deleted'|'proof'|undefined>{
  const venueId=this.venueId,generation=this.#generation;
  if(!asked||asked!==this.deletion||!venueId||asked.blocked)return;
  if(this.waiting){asked.error='limited';this.#changed();return;}
  asked.error=asked.held=undefined;
  const result=await this.#request<void>('/backups/delete',{venueId,pointIds:asked.ids});
  if(generation!==this.#generation)return;
  if(result.ok)return this.#deleted(asked);
  this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
  if(result.code==='proof_required')return 'proof';
  const inUse=result.code==='backup_in_use';
  const known=inUse?'snapshotRecoveryHold':result.status===401?'pairSession':result.status===429?'limited':result.code==='permission_denied'?'deleteNotOwner':
   result.code==='enrollment_required'?'pairEnrollment':result.code==='forbidden'?'forbidden':undefined;
  asked.error=known??(asked.blocked?'deleteNotOwner':'requestFailed');
  // Without a known answer the order may have gone through. A backup missing from part of a list proves nothing.
  if((inUse||!known)&&await this.reread()&&this.page){
   const {points,nextCursor}=this.page,whole=nextCursor===null;
   if(inUse){
    asked.held=points.filter(p=>asked.ids.includes(p.id)&&p.protection==='recovery');
    const left=whole?asked.ids.filter(id=>this.ticked.has(id)):[];
    if(left.length)Object.assign(asked,{ids:left,points});else asked.blocked=true;
   }else if(asked.ids.every(id=>{const p=points.find(p=>p.id===id);return p?p.deleting:whole;}))return this.#deleted(asked);
  }
  this.#changed();
 }
 #deleted(asked:BackupDeletion):'deleted'{
  this.#turn++;
  if(this.page)this.page={...this.page,points:this.page.points.map(p=>asked.ids.includes(p.id)?{...p,deleting:true}:p)};
  if(this.deletion===asked){this.stopSelecting();this.showAll=true;}else this.#dropTicks();
  this.#changed();
  void this.reread();this.#watchDeletion(4);
  return 'deleted';
 }
 #watchDeletion(reads:number){
  clearTimeout(this.#watch);
  if(!reads)return;
  const timer=this.#watch=setTimeout(async()=>{
   if(!this.page?.points.some(p=>p.deleting))return;
   if(!document.hidden)await this.reread();
   if(timer===this.#watch)this.#watchDeletion(reads-1);
  },30_000);
 }
 /**
  * Reads the list again without emptying the page or stopping a download, unless the session has ended or the person
  * is no longer the owner: then the page empties. Ticks of backups that can no longer be ticked go. Selecting
  * ends when deleting is no longer available, or with only part of the list and no window open. Answers whether the
  * list is new.
  */
 async reread():Promise<boolean>{
  const venueId=this.venueId;
  if(!this.#account||!venueId||!this.page||this.pending||this.waiting||performance.now()<this.#quietUntil)return false;
  const generation=this.#generation,turn=++this.#turn;
  const result=await this.#request<BackupPage>('/backups/list',{venueId});
  if(generation!==this.#generation||turn!==this.#turn)return false;
  if(result.ok){
   if(result.value.venueId!==venueId)return false;
   this.page=result.value;this.downloadsEnded=!!result.value.exitRecovery?.expired;
   if(this.page.deletionAvailable===true&&(this.page.nextCursor===null||this.deletion)){this.#dropTicks();this.#changed();}else this.#endSelecting();
   return true;
  }
  this.#quietUntil=performance.now()+result.retryAfterMs;
  const ended=result.status===401;
  if(ended||result.code==='permission_denied'){
   const asked=this.deletion;
   this.page=undefined;this.selected=undefined;this.selectedSource=undefined;
   this.#listError=ended?'pairSession':'permissionBusiness';
   if(asked){
    this.selecting=false;this.ticked=new Set();
    asked.error=ended?'pairSession':'deleteNotOwner';asked.blocked||=!ended;this.#changed();
   }else this.#endSelecting();
  }
  return false;
 }
 resumeDownloadProof(){
  const start=this.pendingDownload;
  this.pendingDownload=undefined;
  if(start)start();else this.#finishProof?.(true);
 }
 async download(action:BackupDownload,refreshProof?:()=>Promise<boolean>){
  const venueId=this.venueId,pointId=this.selected;
  if(!this.#account||!venueId||!pointId||!this.canDownload(action)||this.pending||this.#download||this.waiting)return;
  if(action==='download-manifest'){
   if(this.#exportManifest)saveBackupBlob(new Blob([JSON.stringify(this.#exportManifest)+'\n'],{type:'application/json'}),
    `waitron-backup-${pointId}.manifest.json`);
   return;
  }
  if(action==='download')this.#exportManifest=undefined;
  this.exporting=action==='download';
  const transfer=new AbortController();this.#download=transfer;this.downloadError=undefined;this.#listError=undefined;this.#changed();
  const renewProof=async()=>{
   if(!refreshProof||transfer.signal.aborted)return false;
   let finish!:(proved:boolean)=>void;
   const resumed=new Promise<boolean>(resolve=>{finish=resolve;});
   this.#finishProof=finish;
   const cancel=()=>finish(false);
   transfer.signal.addEventListener('abort',cancel,{once:true});
   this.downloadProof=true;this.#changed();
   try{return await refreshProof()||await resumed;}
   finally{
    transfer.signal.removeEventListener('abort',cancel);
    if(this.#finishProof===finish){this.#finishProof=undefined;this.downloadProof=false;this.#changed();}
   }
  };
  try{
   const result=await downloadDatabase(venueId,pointId,transfer.signal,{capturedAt:action==='download'?this.page!.points.find(p=>p.id===pointId)!.capturedAt:undefined,renewProof});
   if(transfer.signal.aborted)return;
   if(result.ok){
    if(result.value)this.#exportManifest=result.value.manifest;
   }else{
    this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
    if(result.status===401||result.code==='permission_denied'){this.page=undefined;this.selected=undefined;this.selectedSource=undefined;}
    this.downloadError=result.code==='proof_required'?'snapshotDownloadProof':result.code==='enrollment_required'?'pairEnrollment':
     result.status===429?'limited':result.status===401?'pairSession':result.status===403?(result.code==='permission_denied'?'permissionBusiness':'forbidden'):
     result.code==='download_too_large'?'snapshotDownloadTooLarge':
     result.code==='restore_key_unavailable'?'snapshotRestoreKeyUnavailable':
     result.code==='database_storage_unavailable'?(action==='download'?'snapshotBackupStorageUnavailable':'snapshotDatabaseStorageUnavailable'):
     result.code==='database_open_failed'?'snapshotDatabaseOpenFailed':result.status===410?'snapshotDownloadUnavailable':'requestFailed';
    this.downloadProof=result.code==='proof_required'||result.code==='enrollment_required';
    if(result.code==='enrollment_required')document.dispatchEvent(new Event(enrollmentRequiredEvent));
   }
  }finally{if(this.#download===transfer){this.exporting=false;this.#download=undefined;this.#changed();}}
 }
 async load(){
  if(!this.#account||!this.venueId||this.pending||this.waiting)return;
  this.cancelDownload();this.stopSelecting();this.#turn++;this.listing++;
  if(this.#restaurant){this.page=undefined;this.selected=undefined;this.selectedSource=undefined;}
  const generation=this.#generation,venueId=this.venueId;this.pending=true;this.#listError=undefined;this.#changed();
  const result=await this.#request<BackupPage>('/backups/list',{venueId});
  if(generation!==this.#generation)return;this.pending=false;
  if(result.ok&&result.value.venueId===venueId){
   this.downloadsEnded=!!result.value.exitRecovery?.expired;
   if(this.#restaurant){this.page=result.value;this.#changed();return;}
   const previousSource=this.selectedSource,previous=this.page?.points.find(p=>p.id===this.selected);
   this.page=result.value;
   const ordinary=this.page.points.filter(p=>!p.practiceUntil);
   this.selected=this.page.points.find(p=>p.id===previous?.id&&p.practiceUntil===previous.practiceUntil)?.id
    ??ordinary.find(p=>p.id===result.value.defaultPointId)?.id??ordinary[0]?.id;
   this.selectedSource=previousSource==='snapshot'&&this.selected?'snapshot':this.page.continuousRecovery?'continuous':this.selected?'snapshot':undefined;
  }else if(!result.ok){
   this.#retryUntil=Math.max(this.#retryUntil,performance.now()+result.retryAfterMs);
   const cause=bodyRefusal(result);
   this.#listError=cause?`snapshotsRequest${cause}`:result.status===429?'limited':result.status===401?'pairSession':result.status===403?(result.code==='permission_denied'?'permissionBusiness':'forbidden'):'unavailable';
   if(result.status===401||result.status===403){this.page=undefined;this.selected=undefined;this.selectedSource=undefined;}
  }else this.#listError='unavailable';
  this.#changed();
 }
}
