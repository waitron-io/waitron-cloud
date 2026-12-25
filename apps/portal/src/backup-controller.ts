import {bodyRefusal} from './body-refusal.ts';
import {accountRequest,enrollmentRequiredEvent} from './api.ts';
import {clearAbandonedDatabaseDownload,downloadDatabase,saveBackupBlob} from './backup-database-download.ts';
import type {Copy} from './locale.ts';
import type {BackupDownload,BackupExport,BackupPage} from './backup-types.ts';
export class BackupController {
 venueId:string|undefined;page:BackupPage|undefined;selected:string|undefined;selectedSource:'continuous'|'snapshot'|undefined;pending=false;
 exporting=false;downloadProof=false;downloadError:keyof Copy|undefined;
 #listError:keyof Copy|undefined;
 #exportManifest:BackupExport['manifest']|undefined;
 #download:AbortController|undefined;
 #finishProof:((proved:boolean)=>void)|undefined;
 // Relative retry waits use elapsed time; retryAt projects the remainder for the shared wall-clock countdown.
 #retryUntil=0;#account:string|undefined;#generation=0;#changed:()=>void;#request:typeof accountRequest;
 #restaurant:boolean;
 constructor(changed:()=>void,request:typeof accountRequest=accountRequest,mode:'recovery'|'restaurant'='recovery'){this.#restaurant=mode==='restaurant';this.#changed=changed;this.#request=request;}
 account(id:string|undefined){if(id!==this.#account){const previous=this.#account;this.#account=id;this.close();if(previous)void clearAbandonedDatabaseDownload();}}
 get retryAt(){const remaining=this.#retryUntil-performance.now();return remaining>0?Date.now()+remaining:0;}
 get waiting(){return Math.max(0,Math.ceil((this.#retryUntil-performance.now())/1000));}
 async open(venueId:string){if(!this.#account)return;this.close();this.venueId=venueId;await this.load();this.#changed();}
 close(){this.cancelDownload();this.#generation++;this.venueId=undefined;this.page=undefined;this.selected=undefined;this.selectedSource=undefined;this.pending=false;this.#listError=undefined;}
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
  return !!point&&(action==='download'?this.page?.exportAvailable===true:
   !point.practiceUntil&&this.page?.exitDownloadAvailable===true&&point.verification==='verified'&&
   (action!=='download-manifest'||this.page.exportAvailable===true));
 }
 selectContinuous(){if(this.page?.continuousRecovery){this.cancelDownload();this.selectedSource='continuous';this.#changed();}}
 // The catalogue default covers older pages without binding the recovery to a copy.
 get hasCheckedSnapshot(){return !!this.page?.defaultPointId;}
 selectSnapshot(){if(this.hasCheckedSnapshot){this.cancelDownload();this.selectedSource='snapshot';this.#changed();}}
 select(id:string){if(this.page?.points.some(p=>p.id===id)){
  if(this.selected!==id)this.cancelDownload();
  this.selected=id;this.selectedSource='snapshot';this.#changed();
 }}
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
 async load(next=false){
  if(!this.#account||!this.venueId||this.pending||this.waiting||(next&&!this.page?.nextCursor))return;
  this.cancelDownload();
  if(this.#restaurant&&!next){this.page=undefined;this.selected=undefined;this.selectedSource=undefined;}
  const generation=this.#generation,venueId=this.venueId;this.pending=true;this.#listError=undefined;this.#changed();
  const result=await this.#request<BackupPage>('/backups/list',{venueId,...(next?{cursor:this.page!.nextCursor!}:{})});
  if(generation!==this.#generation)return;this.pending=false;
  if(result.ok&&result.value.venueId===venueId){
   if(this.#restaurant){
    this.page=next&&this.page?{...result.value,points:[...this.page.points,...result.value.points]}:result.value;
    this.selected=undefined;this.selectedSource=undefined;
    this.#changed();return;
   }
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
