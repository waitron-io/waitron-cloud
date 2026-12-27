import {isAbsolute} from 'node:path';
import {readFile} from 'node:fs/promises';
import {Pool} from 'pg';
import {parsePlanMode,runWorkerLoop} from '@waitron-cloud/registration';
import {BackupCatalogue} from './catalogue.ts';
import {BackupKeyVault} from './keys.ts';
import {BackupWorker,allowCleanup,backupWorkerStatus,retryFailedBackupJobs} from './worker.ts';
import {cleanupObjects} from './worker-config.ts';
// @ts-expect-error deployment controller is JavaScript
import {openTestBackupVerifier,claimTestBackupWorker} from '../../../deploy/test-cloud/backup-verifier-runtime.mjs';
let pool:Pool|undefined,storage:ReturnType<typeof cleanupObjects>|undefined,ownership:{release():Promise<void>}|undefined;
const stop=new AbortController(),shutdown=()=>stop.abort();
process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
try{
 const args=process.argv.slice(2),mode=args[0],planMode=parsePlanMode(process.env.CLOUD_TEST_SERVICE_PLANS,process.env.CLOUD_VENUE_SERVICE_LEVELS);
 if(args.length>(mode==='--allow-cleanup'?3:1)||(mode&&!['--once','--status','--retry-failed','--allow-cleanup'].includes(mode))||!process.env.DATABASE_URL)throw Error();
 pool=new Pool({connectionString:process.env.DATABASE_URL,max:3,connectionTimeoutMillis:5000,statement_timeout:10000,query_timeout:11000});
 pool.on('error',()=>{console.error('Backup worker database connection failed');process.exitCode=1;stop.abort();});
 await pool.query('SELECT claim_id,lease_until FROM backup_jobs LIMIT 0');
 if(mode==='--status')console.log(JSON.stringify(await backupWorkerStatus(pool)));
 else if(mode==='--allow-cleanup')console.log(JSON.stringify({allowed:await allowCleanup(pool,args[1]??'',Number(args[2]))}));
 else if(mode==='--retry-failed'){
  console.log(JSON.stringify({retried:await retryFailedBackupJobs(pool)}));
 }else{
  const master=process.env.CLOUD_BACKUP_MASTER_KEY??'';if(!/^[a-fA-F0-9]{64}$/.test(master))throw Error();
  ownership=await claimTestBackupWorker(pool,shutdown);
  const scratchVolume=process.env.CLOUD_VERIFIER_SCRATCH_VOLUME;
  const customerSnapshotsOnly=process.env.NODE_ENV==='production';
  if(customerSnapshotsOnly&&!scratchVolume)throw Error('backup.private_volume_required');
  if(customerSnapshotsOnly&&!isAbsolute(process.env.CLOUD_BACKUP_STAGE_ROOT??''))throw Error('backup.stage_required');
  // Two encrypted-size files, two expanded copies and Waitron's free-space reserve.
  const minimumScratchMiB=2*512+2*4096+256;
  const {verify,controllerScope}=await openTestBackupVerifier({directory:process.env.LOCAL_STACK_CONFIG_DIR??'/run/local-stack',image:process.env.CLOUD_VERIFIER_IMAGE,owner:process.env.CLOUD_VERIFIER_OWNER??'',expectedRevision:process.env.CLOUD_VERIFIER_WAITRON_REVISION,memoryMiB:process.env.CLOUD_VERIFIER_MEMORY_MIB===undefined?undefined:Number(process.env.CLOUD_VERIFIER_MEMORY_MIB),scratchMiB:process.env.CLOUD_VERIFIER_SCRATCH_MIB===undefined?undefined:Number(process.env.CLOUD_VERIFIER_SCRATCH_MIB),scratchVolume,minimumScratchMiB:customerSnapshotsOnly?minimumScratchMiB:undefined});
  const ca=process.env.CLOUD_BACKUP_CA_FILE?await readFile(process.env.CLOUD_BACKUP_CA_FILE,'utf8'):undefined;
  storage=cleanupObjects(process.env,ca);
  const worker=new BackupWorker(pool,new BackupCatalogue(pool,new BackupKeyVault(Buffer.from(master,'hex')),storage.objects,planMode,undefined,customerSnapshotsOnly),verify,controllerScope,{
   diskBackedVerification:scratchVolume!==undefined,customerSnapshotsOnly:customerSnapshotsOnly,
  });
  if(mode==='--once'){
   await worker.schedule();try{await worker.runOnce(stop.signal);}finally{storage.close();}
   console.log(JSON.stringify(await worker.status()));
  }else await runWorkerLoop({signal:stop.signal,concurrency:1,scheduleIntervalMs:60000,pollIntervalMs:1000,
   schedule:()=>worker.schedule(),runOnce:async signal=>{try{return await worker.runOnce(signal);}finally{storage?.close();}}});
 }
}catch(error){
 // Provider and database errors can contain credentials; emit only a fixed diagnostic.
 const reason=error instanceof Error?error.message:'';
 if(reason==='backup.private_volume_required')console.error('Backup checks and deletions wait until CLOUD_VERIFIER_SCRATCH_VOLUME names an available private disk.');
 else if(reason==='backup.stage_required')console.error('Backup checks and deletions wait until CLOUD_BACKUP_STAGE_ROOT names an absolute download directory.');
 else if(reason==='backup.insufficient_scratch')console.error('Backup checks and deletions wait until the private verifier disk has 9472 MiB free.');
 else console.error('Backup worker failed; check database, storage, key and Waitron verifier configuration');
 process.exitCode=1;
}finally{
 storage?.close();try{try{await ownership?.release();}finally{await pool?.end();}}catch{process.exitCode=1;}
 process.removeListener('SIGINT',shutdown);process.removeListener('SIGTERM',shutdown);
}
