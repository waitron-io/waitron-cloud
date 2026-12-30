import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {transaction} from '@waitron-cloud/registration';
import {snapshotVenueSql,startRetention,type BackupCatalogue} from './catalogue.ts';
import {isBackupCancellation} from './cancellation.ts';
import type {DataRestoreVerifier} from './container-verifier.ts';
import {lockVerificationPolicy} from './verification-admission.ts';
interface Job {id:string;kind:'verify'|'retention'|'incoming';venue_id:string;target_id:string;claim_id:string;attempts:number;}
export class BackupWorker {
 static readonly retentionTiming:Readonly<{leaseSeconds:number;renewMs:number}>=Object.freeze({leaseSeconds:120,renewMs:40000});
 readonly #retentionTiming:typeof BackupWorker.retentionTiming;
 readonly #pool:Pool;readonly #catalogue:BackupCatalogue;readonly #restore:DataRestoreVerifier;readonly #scope:string;
 readonly #diskBackedVerification:boolean;
 readonly #customerSnapshotsOnly:boolean;
 constructor(pool:Pool,catalogue:BackupCatalogue,restore:DataRestoreVerifier,controllerScope:string,{diskBackedVerification=false,customerSnapshotsOnly=false,retentionTiming=BackupWorker.retentionTiming}={}){
  if(typeof controllerScope!=='string'||!controllerScope||controllerScope.length>128)throw Error('backup.verifier_configuration');
  this.#pool=pool;this.#catalogue=catalogue;this.#restore=restore;this.#scope=controllerScope;
  this.#diskBackedVerification=diskBackedVerification;
  this.#customerSnapshotsOnly=customerSnapshotsOnly;
  this.#retentionTiming=retentionTiming;
 }
 async schedule(){
  let count=0;
  // Clean-up never gives up; an older worker did.
  await this.#pool.query("UPDATE backup_jobs SET status='pending',attempts=0,available_at=clock_timestamp() WHERE kind<>'verify' AND status='failed'");
  const points=await this.#pool.query(`INSERT INTO backup_jobs(kind,venue_id,target_id)
   SELECT 'verify',p.venue_id,p.id FROM backup_points p JOIN venues v ON v.id=p.venue_id
   WHERE ${snapshotVenueSql('$1')} AND p.kind='snapshot' AND NOT p.paris_only AND NOT p.deleting AND p.deleted_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM backup_jobs j WHERE j.kind='verify' AND j.target_id=p.id)
   ORDER BY p.captured_at,p.id LIMIT 100 ON CONFLICT(kind,target_id) DO NOTHING`,[this.#customerSnapshotsOnly]);count+=points.rowCount??0;
  for(const kind of ['retention','incoming']){
   const result=await this.#pool.query(`INSERT INTO backup_jobs(kind,venue_id,target_id)
    SELECT $1,l.venue_id,l.venue_id FROM backup_locations l JOIN venues v ON v.id=l.venue_id WHERE ${snapshotVenueSql('$2')}
    AND NOT EXISTS(SELECT 1 FROM backup_jobs j WHERE j.kind=$1 AND j.target_id=l.venue_id)
    ORDER BY l.venue_id LIMIT 100 ON CONFLICT(kind,target_id) DO NOTHING`,[kind,this.#customerSnapshotsOnly]);count+=result.rowCount??0;
  }
  return count;
 }
 async runOnce(signal:AbortSignal=new AbortController().signal){
  if(signal.aborted)return false;
  const job=await transaction(this.#pool,async client=>{
   const policy=await lockVerificationPolicy(client);
   const row=(await client.query(`SELECT j.* FROM backup_jobs j JOIN venues v ON v.id=j.venue_id
    WHERE ${snapshotVenueSql('$2')} AND (j.kind<>'verify' OR $1::boolean) AND ((j.status='pending' AND j.available_at<=clock_timestamp()) OR(j.status='running' AND j.lease_until<=clock_timestamp()))
    ORDER BY (j.kind='verify' AND EXISTS(SELECT 1 FROM backup_points p WHERE p.id=j.target_id AND p.paris_only)) DESC,
     j.available_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`,[!!policy?.target,this.#customerSnapshotsOnly])).rows[0] as Job|undefined;
   if(!row)return undefined;
   if(row.kind==='verify'&&row.attempts>=8){await client.query("UPDATE backup_jobs SET status='failed',claim_id=NULL,lease_until=NULL,last_error='attempts_exhausted' WHERE id=$1",[row.id]);return null;}
   const leaseSeconds=row.kind==='retention'?this.#retentionTiming.leaseSeconds:row.kind==='verify'&&this.#diskBackedVerification?360:120;
   return (await client.query("UPDATE backup_jobs SET status='running',claim_id=$2,lease_until=clock_timestamp()+$3*interval '1 second',attempts=LEAST(8,attempts+1),runs=runs+1 WHERE id=$1 RETURNING *",[row.id,randomUUID(),leaseSeconds])).rows[0] as Job;
  });
  if(job===undefined)return false;if(job===null)return true;
  if(job.kind==='verify'){
   const available=await this.#pool.query("SELECT 1 FROM backup_points WHERE id=$1 AND venue_id=$2 AND kind='snapshot' AND NOT deleting AND deleted_at IS NULL",[job.target_id,job.venue_id]);
   if(!available.rowCount){try{await this.#finish(job,true);}catch(error){if(!(error instanceof Error&&error.message==='backup.claim_expired'))throw error;}return true;}
   // Admission owns the entire verification transition; stale work has no worker fallback.
   await this.#catalogue.verifyClaim({id:job.id,venueId:job.venue_id,pointId:job.target_id,claimId:job.claim_id,number:job.attempts,controllerScope:this.#scope,diskBackedVerification:this.#diskBackedVerification,customerSnapshotsOnly:this.#customerSnapshotsOnly},this.#restore,signal);
   return true;
  }
  try{
   if(signal.aborted)throw Error('backup.cancelled');
   await this.#cleanUp(job,signal);
   await this.#finish(job);
  }catch(error){
   try{await transaction(this.#pool,async client=>{
    await this.#fence(client,job);
    if(isBackupCancellation(error,signal)){
     // Shutdown hands back retry budget only while this worker still owns the lease.
     await client.query(`UPDATE backup_jobs SET status='pending',attempts=GREATEST(0,attempts-1),available_at=clock_timestamp(),claim_id=NULL,lease_until=NULL WHERE id=$1`,[job.id]);
    }else await client.query(`UPDATE backup_jobs SET failures=failures+1,last_error=$2,status='pending',
     available_at=clock_timestamp()+LEAST(900,30*power(2,attempts-1))*interval '1 second',claim_id=NULL,lease_until=NULL WHERE id=$1`,[job.id,cleanupReason(error)]);
   });}catch(failure){if(!(failure instanceof Error&&failure.message==='backup.claim_expired'))throw failure;}
  }
  return true;
 }
 /** Orders go first. One stuck copy never holds up the others. A wrong clock or an unknown second place ends the pass; a place
     that refuses or does not answer ends routine clean-up only. */
 async #cleanUp(job:Job,signal:AbortSignal){
  const skip:string[]=[],transfers:string[]=[],end=Date.now()+60000;let failed:unknown,orders=job.kind==='retention';
  const fence=(client:PoolClient)=>this.#fence(client,job);
  const renew=()=>transaction(this.#pool,async client=>{
   await fence(client);
   await client.query("UPDATE backup_jobs SET lease_until=clock_timestamp()+$2*interval '1 second' WHERE id=$1",[job.id,this.#retentionTiming.leaseSeconds]);
  });
  while(!signal.aborted&&Date.now()<end){
   try{
    if(orders){if(!await this.#catalogue.destroyOrdered(job.venue_id,fence,skip))orders=false;continue;}
    if(!await(job.kind==='retention'?this.#catalogue.cleanupOne(job.venue_id,new Date(),fence,skip,transfers,{renew,signal,renewMs:this.#retentionTiming.renewMs}):this.#catalogue.cleanupCapture(job.venue_id,fence,skip)))break;
   }
   catch(error){
    failed??=error;
    const {copyId}=error as {copyId?:string},reason=cleanupReason(error);
    // Storage may refuse or fail one ordered copy alone; routine clean-up takes either to mean the whole place.
    if(!copyId)break;
    if(error instanceof Error&&error.message==='backup.copy_transfer_failed'&&reason==='operation_failed')transfers.push(copyId);
    else if(!reason.startsWith('copy_')&&!(orders&&['storage_refused','operation_failed'].includes(reason)))break;
    skip.push(copyId);
   }
  }
  if(failed)throw failed;
 }
 async #fence(client:PoolClient,job:Job){
  // Lock before reading the clock: a wait for another transaction can outlast the lease.
  await client.query('SELECT id FROM backup_jobs WHERE id=$1 FOR UPDATE',[job.id]);
  const live=await client.query("SELECT 1 FROM backup_jobs WHERE id=$1 AND claim_id=$2 AND status='running' AND lease_until>clock_timestamp()",[job.id,job.claim_id]);
  if(!live.rowCount)throw Error('backup.claim_expired');
 }
 async #finish(job:Job,retired=false){
  await transaction(this.#pool,async client=>{
   await this.#fence(client,job);
   await client.query(`UPDATE backup_jobs SET status=$3,attempts=0,last_error=NULL,claim_id=NULL,lease_until=NULL,last_success_at=clock_timestamp(),
    available_at=clock_timestamp()+$4*interval '1 second' WHERE id=$1 AND claim_id=$2`,[job.id,job.claim_id,retired?'completed':'pending',job.kind==='verify'?604800:60]);
  });
 }
 async retryFailed(){return retryFailedBackupJobs(this.#pool);}
 async status(){return backupWorkerStatus(this.#pool);}
}
const cleanupReasons=['no_checked_copy','too_many_due','clock_wrong','second_place_unknown','copy_on_its_way','copy_state_unknown','copy_still_stored'];
function cleanupReason(error:unknown):string{
 if(error instanceof Error&&error.message==='backup.copy_transfer_failed'&&error.cause)return cleanupReason(error.cause);
 const {name='',message='',$metadata}=error as Error&{$metadata?:{httpStatusCode?:number}},reason=message.replace('backup.','');
 if(cleanupReasons.includes(reason))return reason;
 return name==='RequestTimeTooSkewed'?'clock_wrong':name==='ReplicationConfigurationNotFoundError'?'second_place_unknown':$metadata?.httpStatusCode===403?'storage_refused':'operation_failed';
}
/** Lets one venue's clean-up pass the ceiling once, for exactly the number it was refused at. */
export async function allowCleanup(pool:Pool,venueId:string,days:number){
 return transaction(pool,async client=>{
  const allowed=await client.query('UPDATE backup_locations SET cleanup_allowed=$2,cleanup_due=NULL WHERE venue_id=$1 AND cleanup_due=$2',[venueId,days]);
  if(allowed.rowCount)await startRetention(client,venueId);
  return !!allowed.rowCount;
 });
}
export async function backupWorkerStatus(pool:Pool){
 const counts={pending:0,running:0,failed:0,completed:0};
 const rows=await pool.query('SELECT status,count(*)::integer AS count FROM backup_jobs GROUP BY status');for(const row of rows.rows)counts[row.status as keyof typeof counts]=row.count;
 const metrics=(await pool.query(`SELECT count(*) FILTER(WHERE(status='pending' AND available_at<=clock_timestamp()) OR(status='running' AND lease_until<=clock_timestamp()))::integer AS due,
  COALESCE(sum(runs),0)::float8 AS runs,COALESCE(sum(failures),0)::float8 AS failures,
  min(CASE WHEN status='running' THEN lease_until ELSE available_at END) FILTER(WHERE(status='pending' AND available_at<=clock_timestamp()) OR(status='running' AND lease_until<=clock_timestamp())) AS oldest_due_at FROM backup_jobs`)).rows[0];
 return {counts,due:metrics.due,runs:metrics.runs,failures:metrics.failures,oldestDueAt:metrics.oldest_due_at?.toISOString()??null};
}

export async function retryFailedBackupJobs(pool:Pool){
 const result=await pool.query(`WITH selected AS(SELECT id FROM backup_jobs WHERE status='failed' AND NOT EXISTS(SELECT 1 FROM backup_points p WHERE p.id=target_id AND p.paris_only)
  -- Checks of files that are gone come last: a restart only closes them.
  ORDER BY kind='verify' AND NOT EXISTS(SELECT 1 FROM backup_points p WHERE p.id=target_id AND p.deleted_at IS NULL),available_at,id LIMIT 100 FOR UPDATE SKIP LOCKED)
  UPDATE backup_jobs SET status='pending',attempts=0,last_error=NULL,available_at=clock_timestamp() WHERE id IN(SELECT id FROM selected)`);return result.rowCount??0;
}
