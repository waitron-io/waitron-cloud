import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {execFile} from 'node:child_process';
import {Readable} from 'node:stream';
import {promisify} from 'node:util';
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {SignupStore,RegistrationStore,transaction} from '@waitron-cloud/registration';
import {database} from '../../account-http/test/fixtures.ts';
import {BackupCatalogue,venuePoints} from '../src/catalogue.ts';
import {BackupKeyVault} from '../src/keys.ts';
import {receipt} from '../src/storage.ts';
import {BackupWorker,retryFailedBackupJobs} from '../src/worker.ts';
import {bufferObject} from '../src/object-transfer.ts';
import {configureRecoveryVerification,configureVerification,verificationOutput,verifyPointFixture} from './fixtures/verification.ts';
let db:Awaited<ReturnType<typeof database>>,catalogue:BackupCatalogue,worker:BackupWorker;
let venue:{installationId:string;venueId:string};
const vault=new BackupKeyVault(randomBytes(32)),objects=new Map<string,Buffer>();
let failDelete=false,restores=0,restore:()=>Promise<void>;
const storage=()=>({async read(key:string){const bytes=objects.get(key);if(!bytes)throw Error('missing');return bytes;},async put(key:string,bytes:Uint8Array){objects.set(key,Buffer.from(bytes));return receipt(bytes);},async remove(key:string){if(failDelete)throw Error('unavailable');objects.delete(key);}});
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);await configureVerification(db.pool);objects.clear();failDelete=false;restores=0;restore=async()=>{restores++;};
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('worker@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
 const owner=await signup.complete(mail.token,{password:'A sufficiently long password',organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'}),r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());venue=await r.complete(binding);
 catalogue=new BackupCatalogue(db.pool,vault,storage);await catalogue.provision(venue.installationId,{endpoint:'https://storage.test',bucket:'worker-fixture',region:'local'});
 worker=new BackupWorker(db.pool,catalogue,async(_s,_k,r)=>{await restore();return verificationOutput(r);},'worker-fixture');
});
async function snapshot(days=0){const capture=await catalogue.reserveCapture(venue.installationId,randomUUID()),bytes=Buffer.from('encrypted fixture '+capture.id);objects.set(capture.incomingKey,bytes);const point=await catalogue.publish(venue.installationId,capture.id,{...receipt(bytes),capturedAt:new Date(Date.now()-days*86400000).toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 if(days)await db.pool.query('UPDATE backup_captures SET created_at=$2,expired_at=$2,cleaned_at=$2 WHERE id=$1',[point.id,point.capturedAt]);return point;}
async function only(kind:string){await worker.schedule();await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind<>$1",[kind]);}
test('a passed weekly file is not checked again when the next daily recheck runs',async()=>{
 const daily=await snapshot(9);
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 const weekly=await snapshot(8);
 await only('verify');
 assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),true);
 assert.equal(restores,2);
 await worker.schedule();
 await db.pool.query("UPDATE backup_jobs SET available_at=available_at-interval '8 days' WHERE kind='verify'");
 assert.equal(await worker.runOnce(),true);
 assert.equal(await worker.runOnce(),false);
 const checks=await db.pool.query("SELECT point_id FROM backup_verifications");
 assert.equal(checks.rows.filter(r=>r.point_id===weekly.id).length,1);
 assert.equal(checks.rows.filter(r=>r.point_id===daily.id).length,2);
});
test('scheduling is idempotent and concurrent workers claim verification once',async()=>{
 const point=await snapshot();await Promise.all([worker.schedule(),worker.schedule()]);await only('verify');
 const other=new BackupWorker(db.secondPool,new BackupCatalogue(db.secondPool,vault,storage),async(_s,_k,r)=>{await restore();return verificationOutput(r);},'worker-fixture');
 const results=await Promise.all([worker.runOnce(),other.runOnce()]);assert.equal(results.filter(Boolean).length,1);assert.equal(restores,1);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'verified');
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_jobs')).rows[0].count,'3');assert.equal(await other.runOnce(),false);
});
test('lease takeover fences a late failed verification after a new worker succeeds',async()=>{
 const point=await snapshot();await only('verify');let entered!:()=>void,release!:()=>void;
 const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});restore=async()=>{entered();await gate;throw Error('old result');};
 const old=worker.runOnce();await started;
 try{
  await db.pool.query("UPDATE backup_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE kind='verify'");
  assert.equal((await worker.status()).due,1);
  const fresh=new BackupWorker(db.secondPool,new BackupCatalogue(db.secondPool,vault,storage),async(_s,_k,r)=>verificationOutput(r),'worker-fixture');assert.equal(await fresh.runOnce(),true);
 }finally{release();await old;}
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'verified');
 assert.deepEqual((await db.pool.query('SELECT outcome FROM backup_verifications')).rows.map(r=>r.outcome),['verified']);
});
test('failed verification backs off, survives worker restart and succeeds on retry',async()=>{
 const point=await snapshot();await only('verify');restore=async()=>{throw Error('temporary failure with private details');};
 assert.equal(await worker.runOnce(),true);assert.equal(await worker.runOnce(),false);
 let job=(await db.pool.query("SELECT * FROM backup_jobs WHERE kind='verify'")).rows[0];assert.equal(job.attempts,1);assert.equal(Number(job.failures),1);assert(!JSON.stringify(job).includes('private details'));
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='verify'");restore=async()=>{restores++;};
 worker=new BackupWorker(db.secondPool,new BackupCatalogue(db.secondPool,vault,storage),async(_s,_k,r)=>{await restore();return verificationOutput(r);},'worker-fixture');assert.equal(await worker.runOnce(),true);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'verified');
 job=(await db.pool.query("SELECT * FROM backup_jobs WHERE kind='verify'")).rows[0];assert.equal(job.attempts,0);assert.equal(Number(job.failures),1);
});
test('shutdown cancels a snapshot download without recording a failure or consuming a retry',async()=>{
 const point=await snapshot();await only('verify');
 let entered!:()=>void,stageSignal:AbortSignal|undefined;
 const started=new Promise<void>(resolve=>{entered=resolve;});
 const cancellingCatalogue=new BackupCatalogue(db.pool,vault,()=>({
  async stage(_key:string,_streamKey?:string,options?:{signal?:AbortSignal}){
   stageSignal=options?.signal;entered();
   if(!stageSignal)throw Error('missing shutdown signal');
   await new Promise<never>((_resolve,reject)=>stageSignal!.addEventListener('abort',()=>reject(Error('backup.cancelled')),{once:true}));
   throw Error('unreachable');
  },
  async putStaged(){throw Error('unused');},
  async remove(){throw Error('unused');},
 }));
 const cancellingWorker=new BackupWorker(db.pool,cancellingCatalogue,async()=>assert.fail('restore must not start'),'worker-fixture'),
  controller=new AbortController(),running=cancellingWorker.runOnce(controller.signal);
 await started;controller.abort();await running;
 assert.equal(stageSignal?.aborted,true);
 const job=(await db.pool.query("SELECT status,attempts,runs,failures,last_error,claim_id,lease_until FROM backup_jobs WHERE kind='verify' AND target_id=$1",[point.id])).rows[0];
 assert.deepEqual(job,{status:'pending',attempts:0,runs:'1',failures:'0',last_error:null,claim_id:null,lease_until:null});
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications WHERE point_id=$1',[point.id])).rows[0].count,'0');
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
});
test('shutdown does not turn an unexpected exception into a corruption verdict',async()=>{
 const point=await snapshot();await only('verify');const controller=new AbortController();
 const failingWorker=new BackupWorker(db.pool,catalogue,async()=>{controller.abort();throw Error('corrupt archive');},'worker-fixture');
 assert.equal(await failingWorker.runOnce(controller.signal),true);
 const job=(await db.pool.query("SELECT status,attempts,failures,last_error FROM backup_jobs WHERE kind='verify' AND target_id=$1",[point.id])).rows[0];
 assert.equal(job.status,'pending');assert.equal(job.attempts,1);assert.equal(job.failures,'1');assert.equal(job.last_error,'verification_unavailable');
 assert.deepEqual((await db.pool.query('SELECT outcome FROM backup_verifications WHERE point_id=$1',[point.id])).rows.map(row=>row.outcome),[]);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
});
test('abandoned captures expire, cannot be reused and lose only their upload after restart',async()=>{
 const capture=await catalogue.reserveCapture(venue.installationId,randomUUID());objects.set(capture.incomingKey,Buffer.from('abandoned'));objects.set('snapshots/'+capture.id,Buffer.from('uncommitted'));
 await db.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '25 hours' WHERE id=$1",[capture.id]);
 await assert.rejects(catalogue.reserveCapture(venue.installationId,capture.id),/expired/);await only('incoming');failDelete=true;assert.equal(await worker.runOnce(),true);assert(objects.has(capture.incomingKey));
 failDelete=false;await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='incoming'");assert.equal(await worker.runOnce(),true);assert.deepEqual([...objects.keys()],['snapshots/'+capture.id]);
 const row=(await db.pool.query('SELECT expired_at,cleaned_at FROM backup_captures WHERE id=$1',[capture.id])).rows[0];assert(row.expired_at);assert(row.cleaned_at);await assert.rejects(catalogue.reserveCapture(venue.installationId,capture.id),/expired/);
});
test('upload grace refuses late publication but preserves committed snapshots and exact retries',async()=>{
 const published=await snapshot(),pending=await catalogue.reserveCapture(venue.installationId,randomUUID()),bytes=Buffer.from('late upload');objects.set(pending.incomingKey,bytes);
 const metadata={...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily' as const,sourceNodeId:randomUUID(),modules:{core:1}};
 await db.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '24 hours 15 minutes'");
 await assert.rejects(catalogue.publish(venue.installationId,pending.id,metadata),/capture_expired/);assert.equal(await catalogue.cleanupCapture(venue.venueId),null);assert(objects.has(pending.incomingKey));
 await db.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '25 hours'");
 const cleaned=[await catalogue.cleanupCapture(venue.venueId),await catalogue.cleanupCapture(venue.venueId)];assert(cleaned.includes(pending.id));assert(cleaned.includes(published.id));assert(objects.has(published.objectKey));assert(!objects.has(pending.incomingKey));
 const {digest,size,capturedAt,retention,sourceNodeId,modules}=published;
 assert.equal((await catalogue.publish(venue.installationId,published.id,{digest,size,capturedAt,retention,sourceNodeId,modules})).id,published.id);
 await assert.rejects(catalogue.publish(venue.installationId,pending.id,metadata),/capture_expired/);
});
test('retry exhaustion is visible and explicit retry resumes the same durable job',async()=>{
 await snapshot();await only('verify');restore=async()=>{throw Error('private adapter detail');};
 for(let n=0;n<8;n++){await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='verify'");assert.equal(await worker.runOnce(),true);}
 assert.equal(await worker.runOnce(),false);let status=await worker.status();assert.equal(status.counts.failed,1);assert.equal(status.failures,8);assert.equal(status.runs,8);
 assert.equal(await worker.retryFailed(),1);restore=async()=>{};assert.equal(await worker.runOnce(),true);status=await worker.status();assert.equal(status.counts.failed,0);assert.equal(status.runs,9);
});
test('each schedule is bounded and later sweeps pick up the remaining snapshots',async()=>{
 for(let n=0;n<103;n++)await snapshot();assert.equal(await worker.schedule(),102);assert.equal(await worker.schedule(),3);assert.equal(await worker.schedule(),0);
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[venue.venueId]);assert.equal(await worker.runOnce(),false);
});
test('worker keeps preparation backups until the deadline and then removes them',async()=>{
 const point=await snapshot(70);
 await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[venue.venueId]);
 const live=new BackupCatalogue(db.pool,vault,storage,'existing',undefined,true);
 worker=new BackupWorker(db.pool,live,async()=>assert.fail('unexpected verification'),'worker-fixture',{customerSnapshotsOnly:true});
 await db.pool.query("UPDATE backup_points SET deleting=true,practice=true,keep_until=clock_timestamp()+interval '1 day' WHERE id=$1",[point.id]);
 await only('retention');
 assert.equal(await worker.runOnce(),true);
 assert(objects.has(point.objectKey));
 await db.pool.query("UPDATE backup_points SET keep_until=clock_timestamp()-interval '1 day' WHERE id=$1",[point.id]);
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");
 assert.equal(await worker.runOnce(),true);
 assert(!objects.has(point.objectKey));
});

test('retention resumes after delete failure and preserves the verified fallback',async()=>{
 const old=await snapshot(70),fallback=await snapshot(60);await verifyPointFixture(db.pool,catalogue,fallback.id);await only('retention');
 failDelete=true;assert.equal(await worker.runOnce(),true);assert.equal((await db.pool.query('SELECT deleting FROM backup_points WHERE id=$1',[old.id])).rows[0].deleting,true);
 failDelete=false;await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");assert.equal(await worker.runOnce(),true);assert(!objects.has(old.objectKey));assert(objects.has(fallback.objectKey));
});

test('the CLI reports and retries durable failures without storage or verifier credentials',async()=>{
 await snapshot();await only('verify');await db.pool.query("UPDATE backup_jobs SET status='failed',attempts=8 WHERE kind='verify'");
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const run=async(mode:string)=>JSON.parse((await promisify(execFile)(process.execPath,['packages/backups/src/worker-cli.ts',mode],{cwd:new URL('../../../',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:url.href}})).stdout);
 assert.equal((await run('--status')).counts.failed,1);
 assert.equal((await run('--retry-failed')).retried,1);
 assert.equal((await run('--status')).counts.failed,0);
});
test('an expired verification leaves its claim and counters for takeover',async()=>{
 const point=await snapshot();await only('verify');restore=async()=>{await db.secondPool.query("UPDATE backup_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE kind='verify'");};
 assert.equal(await worker.runOnce(),true);
 const job=(await db.pool.query("SELECT *,available_at>clock_timestamp() AS delayed FROM backup_jobs WHERE kind='verify'")).rows[0];
 assert.equal(job.status,'running');assert.equal(Number(job.failures),0);assert.equal(job.last_error,null);assert.equal(job.delayed,false);
 assert.equal(job.attempts,1);assert.equal(Number(job.runs),1);assert.equal((await worker.status()).due,1);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
});

for(const code of ['backup.verifier_container','backup.verifier_cleanup','backup.verifier_configuration','backup.verifier_input','backup.verifier_output','backup.verifier_future_host_failure']){
 test('infrastructure refusal '+code+' preserves the verified fallback and bounded retries',async()=>{
  const point=await snapshot(60);await verifyPointFixture(db.pool,catalogue,point.id);await only('verify');
  restore=async()=>{throw Error(code);};
  for(let n=0;n<8;n++){await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='verify'");assert.equal(await worker.runOnce(),true);}
  const job=(await db.pool.query("SELECT status,attempts,failures,last_error,claim_id,lease_until FROM backup_jobs WHERE kind='verify'")).rows[0];
  assert.deepEqual(job,{status:'failed',attempts:8,failures:'8',last_error:'verification_unavailable',claim_id:null,lease_until:null});
  assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
  assert.deepEqual((await db.pool.query('SELECT outcome FROM backup_verifications WHERE point_id=$1',[point.id])).rows.map(r=>r.outcome),['verified']);
  assert.equal(await catalogue.cleanupOne(venue.venueId),null);
  assert.equal(await worker.retryFailed(),1);restore=async()=>{};assert.equal(await worker.runOnce(),true);
  assert.equal((await worker.status()).counts.failed,0);
 });
}
test('storage download outage creates no archive verdict and retries the same point',async()=>{
 const point=await snapshot();await only('verify');
 const offline=new BackupCatalogue(db.pool,vault,()=>({...storage(),async read(){throw Error('private storage host unavailable');}}));
 assert.equal(await new BackupWorker(db.pool,offline,async()=>assert.fail('no download'),'worker-fixture').runOnce(),true);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications')).rows[0].count,'0');
 assert.equal((await db.pool.query("SELECT last_error FROM backup_jobs WHERE kind='verify'")).rows[0].last_error,'verification_unavailable');
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='verify'");assert.equal(await worker.runOnce(),true);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'verified');
});

test('a storage adapter that cannot start records no archive verdict',async()=>{
 const point=await snapshot();await only('verify');
 const unavailable=new BackupCatalogue(db.pool,vault,()=>{throw Error('private provider startup failure');});
 assert.equal(await new BackupWorker(db.pool,unavailable,async()=>assert.fail('no storage'),'worker-fixture').runOnce(),true);
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications')).rows[0].count,'0');
 assert.equal((await db.pool.query("SELECT last_error FROM backup_jobs WHERE kind='verify'")).rows[0].last_error,'verification_unavailable');
});

for(const result of ['cancelled','invalid','success'] as const){
 const cancelled=result==='cancelled';
 test('stage cleanup failure after '+result+' keeps the correct retry and archive state',async()=>{
  const point=await snapshot();await only('verify');const controller=new AbortController();let disposed=0;
  const failingCleanup=new BackupCatalogue(db.pool,vault,()=>({
   async stage(key:string){const body=objects.get(key)!;return {receipt:receipt(body),open:()=>Readable.from([body]),async dispose(){disposed++;throw Error('private scratch cleanup failure');}};},
   async putStaged(){throw Error('unused');},async remove(){throw Error('unused');},
  }));
  const attempt=new BackupWorker(db.pool,failingCleanup,async(_s,_k,r)=>{if(result==='success')return verificationOutput(r);if(cancelled){controller.abort();throw Error('backup.verifier_cancelled');}return verificationOutput(r,'invalid','archive_invalid');},'worker-fixture');
  assert.equal(await attempt.runOnce(controller.signal),true);assert.equal(disposed,1);
  const job=(await db.pool.query("SELECT attempts,last_error,claim_id,lease_until FROM backup_jobs WHERE kind='verify'")).rows[0];
  assert.deepEqual(job,{attempts:1,last_error:'verification_unavailable',claim_id:null,lease_until:null});
  assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[point.id])).rows[0].verification,'pending');
  assert.deepEqual((await db.pool.query('SELECT outcome FROM backup_verifications')).rows.map(row=>row.outcome),[]);
 });
}

test('deployment wrapper serves ordinary-mode status without a module-loading cycle',async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const result=await promisify(execFile)(process.execPath,['deploy/test-cloud/backup-worker.mjs','--status'],{cwd:new URL('../../../',import.meta.url),timeout:10000,env:{PATH:process.env.PATH,DATABASE_URL:url.href,CLOUD_TEST_SERVICE_PLANS:'0'}});
 assert.deepEqual(JSON.parse(result.stdout).counts,{pending:0,running:0,failed:0,completed:0});
});

test('production requires a private verifier volume and an absolute download directory before taking jobs',async()=>{
 const url=new URL(process.env.TEST_DATABASE_URL!);url.searchParams.set('options','-c search_path='+db.schema);
 const env={PATH:process.env.PATH,DATABASE_URL:url.href,NODE_ENV:'production',CLOUD_BACKUP_MASTER_KEY:'a'.repeat(64),
  CLOUD_BACKUP_REGION:'local',CLOUD_BACKUP_ENDPOINT:'https://storage:8333',CLOUD_BACKUP_ACCESS_KEY:'test',CLOUD_BACKUP_SECRET_KEY:'test',
  CLOUD_VERIFIER_IMAGE:'sha256:'+'b'.repeat(64),CLOUD_VERIFIER_OWNER:'worker-test'};
 for(const [volume,stage,reason] of [[undefined,'/stage',/CLOUD_VERIFIER_SCRATCH_VOLUME/],['','/stage',/CLOUD_VERIFIER_SCRATCH_VOLUME/],
  ['private',undefined,/CLOUD_BACKUP_STAGE_ROOT/],['private','relative',/CLOUD_BACKUP_STAGE_ROOT/]] as const){
  await assert.rejects(promisify(execFile)(process.execPath,['src/worker-cli.ts','--once'],{
   env:{...env,CLOUD_VERIFIER_SCRATCH_VOLUME:volume,CLOUD_BACKUP_STAGE_ROOT:stage}}), (error:Error & {code:number;stderr:string})=>{
    assert.equal(error.code,1);
    assert.match(error.stderr,reason);
    assert.match(error.stderr,/backup checks and deletions wait/i);
    return true;
   });
 }
});

test('a failed Paris transfer leaves the first checked weekly file available for retry',async()=>{
 const expired=await snapshot(45);
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 const paris=new Map<string,Buffer>();
 let offline=true;
 const regional=()=>({...storage(),async look(key:string){
  const found=(bytes?:Buffer)=>bytes?[{id:'1',marker:false,latest:true,size:bytes.length}]:[];
  return {main:found(objects.get(key)),second:found(paris.get(key))};
 },async copyMonthly(key:string){
  if(offline)throw Error('unavailable');
  const bytes=await storage().read(key);
  paris.set(key,bytes);
  return receipt(bytes);
 }});
 const service=new BackupCatalogue(db.pool,vault,regional);
 const monthly=new BackupWorker(db.pool,service,async()=>assert.fail('unexpected verification'),'worker-fixture');
 const first=await snapshot(),next=await snapshot();
 for(const file of [first,next])await verifyPointFixture(db.pool,catalogue,file.id);
 const bytes=objects.get(first.objectKey);
 assert.ok(bytes);
 await only('retention');
 assert.equal(await monthly.runOnce(),true);
 assert.ok(objects.has(first.objectKey),'the first checked file must survive a failed transfer');
 assert(!objects.has(expired.objectKey),'unrelated expired daily file');
 assert.equal(paris.size,0);
 offline=false;
 await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[first.id]);
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");
 assert.equal(await monthly.runOnce(),true);
 assert.deepEqual(paris,new Map([[first.objectKey,bytes]]));
 assert(!objects.has(first.objectKey));
 assert(objects.has(next.objectKey));
});

test('only a matching fourth Paris receipt retires the oldest confirmed month',async()=>{
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 const paris=new Map<string,Buffer>();
 let mismatch=false;
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),
  async copyMonthly(key:string){
   const bytes=await storage().read(key);
   if(mismatch)return receipt(Buffer.alloc(bytes.length));
   paris.set(key,bytes);
   return receipt(bytes);
  },
  async remove(key:string,options?:{removeMonthly?:boolean}){
   if(options?.removeMonthly)paris.delete(key);
   objects.delete(key);
  },
 }));
 const monthly=new BackupWorker(db.pool,service,async()=>assert.fail('unexpected verification'),'worker-fixture');
 const run=async()=>{
  await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");
  assert.equal(await monthly.runOnce(),true);
 };
 const keys:string[]=[];
 await only('retention');
 for(const days of [105,70,35,0]){
  const file=await snapshot(days);
  await verifyPointFixture(db.pool,catalogue,file.id);
  mismatch=days===0;
  await run();
  if(!mismatch)keys.push(file.objectKey);
  assert.deepEqual([...paris.keys()],keys);
  if(mismatch)keys.push(file.objectKey);
 }
 mismatch=false;
 await run();
 assert.deepEqual([...paris.keys()],keys.slice(1));
 assert.deepEqual([...objects.keys()],[keys[3]]);
 const active=await db.pool.query('SELECT object_key FROM backup_points WHERE deleted_at IS NULL AND NOT deleting ORDER BY captured_at');
 assert.deepEqual(active.rows.map(row=>row.object_key),keys.slice(1));
 await configureVerification(db.pool,'local.waitron-verifier@sha256:'+'5'.repeat(64));
 const pending=await db.pool.query(`SELECT p.object_key FROM backup_jobs j JOIN backup_points p ON p.id=j.target_id
  WHERE j.kind='verify' AND j.status='pending'`);
 assert.deepEqual(pending.rows,[{object_key:keys[3]}]);
});

test('cleanup refuses to retire a checked week without a monthly transfer adapter',async()=>{
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 const old=await snapshot(7),next=await snapshot();
 for(const file of [old,next])await verifyPointFixture(db.pool,catalogue,file.id);
 await assert.rejects(catalogue.cleanupOne(venue.venueId),/second_place_unknown/);
 assert(objects.has(old.objectKey));
});

async function weeklyStore(refuseRemoval?:Set<string>){
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 const paris=new Set<string>();
 const weeklyStorage=()=>({...storage(),
  async copyMonthly(key:string){
   const bytes=objects.get(key);
   if(!bytes)throw Object.assign(Error('missing'),{name:'NoSuchKey'});
   paris.add(key);
   return receipt(bytes);
  },
  async remove(key:string,options?:{removeMonthly?:boolean}){
   if(refuseRemoval?.has(key))throw Error('refused');
   if(options?.removeMonthly)paris.delete(key);
   objects.delete(key);
  },
 });
 const service=new BackupCatalogue(db.pool,vault,weeklyStorage);
 const monthly=new BackupWorker(db.pool,service,async()=>assert.fail('unexpected verification'),'worker-fixture');
 await only('retention');
 const run=async()=>{
  await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");
  assert.equal(await monthly.runOnce(),true);
 };
 const checked=async()=>{
  const file=await snapshot();
  await verifyPointFixture(db.pool,catalogue,file.id);
  return file;
 };
 const look=(size:number)=>async(key:string)=>{
  const found=(stored:boolean)=>stored?[{id:'1',latest:true,marker:false,size}]:[];
  return {main:found(objects.has(key)),second:found(paris.has(key))};
 };
 return {paris,run,checked,weeklyStorage,look};
}
test('a practice month expires in both places and never takes the live month',async()=>{
 const {paris,run,checked}=await weeklyStore();
 const practice=await checked();
 await run();
 assert(paris.has(practice.objectKey));
 await db.pool.query("UPDATE backup_points SET practice=true,deleting=true,keep_until=clock_timestamp()-interval '1 day' WHERE id=$1",[practice.id]);
 const live=await checked();
 await run();
 assert.deepEqual([...paris],[live.objectKey]);
 assert.equal((await db.pool.query('SELECT id FROM backup_points WHERE id=$1 AND deleted_at IS NULL',[practice.id])).rowCount,0);
});
test('a missing Spanish source leaves the next checked week eligible for Paris',async()=>{
 const {paris,run,checked}=await weeklyStore();
 const missing=await checked(),next=await checked();
 objects.delete(missing.objectKey);
 await run();
 assert.deepEqual([...paris],[next.objectKey]);
});
test('a check queued before the Spanish file retires skips the Paris-only month',async()=>{
 const {run,checked}=await weeklyStore();
 const month=await checked();
 await run();
 await configureVerification(db.pool,'local.waitron-verifier@sha256:'+'5'.repeat(64));
 await checked();
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE kind='verify'");
 await db.pool.query("UPDATE backup_jobs SET last_error='verification_unavailable' WHERE kind='verify' AND target_id=$1",[month.id]);
 await run();
 assert(!objects.has(month.objectKey));
 assert.equal((await db.pool.query("SELECT last_error FROM backup_jobs WHERE kind='verify' AND target_id=$1",[month.id])).rows[0].last_error,null);
 assert.equal((await db.pool.query("SELECT status FROM backup_jobs WHERE kind='verify' AND target_id=$1",[month.id])).rows[0].status,'completed');
 await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='verify'");
 assert.equal(await worker.runOnce(),false);
 assert.equal((await db.pool.query("SELECT status FROM backup_jobs WHERE kind='verify' AND target_id=$1",[month.id])).rows[0].status,'completed');
});
test('daily service expires old Paris months but keeps the newest good file and an eleven-month copy',async()=>{
 const {paris,run}=await weeklyStore();
 const files=[];
 for(const days of [480,420,330,0]){
  const file=await snapshot(days);
  await verifyPointFixture(db.pool,catalogue,file.id);
  await run();
  files.push(file);
 }
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1 AND service='retained_snapshots'",[venue.installationId]);
 await run();
 assert.deepEqual([...paris],files.slice(2).map(p=>p.objectKey));
 assert.deepEqual([...objects.keys()],[files[3]!.objectKey]);
});
test('a month chosen under weekly rules survives a switch to daily before its removal',async()=>{
 const {paris,run,weeklyStorage,look}=await weeklyStore(),files=[];
 for(const days of [105,70,35,0]){
  files.push(await snapshot(days));
  await verifyPointFixture(db.pool,catalogue,files.at(-1)!.id);
  if(days)await run();
 }
 const oldest=files[0]!,service=new BackupCatalogue(db.pool,vault,()=>({...weeklyStorage(),look:look(Number(oldest.size))}));
 const mark=async()=>(await db.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[oldest.id])).rows[0];
 let switched=false;
 const pass=async()=>{while(await service.cleanupOne(venue.venueId,new Date(),async()=>{
  // The mark is committed before the removal's own transaction starts.
  if(switched||!(await mark()).deleting)return;
  switched=true;
  await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1 AND service='retained_snapshots'",[venue.installationId]);
 }));};
 await pass();
 assert(switched);
 assert(paris.has(oldest.objectKey));
 assert.deepEqual(await mark(),{deleting:true,deleted_at:null});
 await pass();
 assert(paris.has(oldest.objectKey));
 assert.deepEqual(await mark(),{deleting:false,deleted_at:null});
});
test('a month left only in Paris by a lost record is kept after a switch to daily',async()=>{
 const {paris,run,checked,weeklyStorage,look}=await weeklyStore();
 const month=await snapshot(35);
 await verifyPointFixture(db.pool,catalogue,month.id);
 await run();
 assert(objects.has(month.objectKey)&&paris.has(month.objectKey));
 await checked();
 let lost=false;
 const service=new BackupCatalogue(db.pool,vault,()=>{
  const store=weeklyStorage();
  return {...store,look:look(Number(month.size)),async remove(key:string,options?:{removeMonthly?:boolean}){
   await store.remove(key,options);
   if(key===month.objectKey&&!lost){lost=true;throw Error('connection lost');}
  }};
 });
 const mark=async()=>(await db.pool.query('SELECT paris_only,deleting,deleted_at FROM backup_points WHERE id=$1',[month.id])).rows[0];
 const pass=async()=>{while(await service.cleanupOne(venue.venueId));};
 await assert.rejects(pass(),/connection lost/);
 assert(!objects.has(month.objectKey)&&paris.has(month.objectKey));
 assert.deepEqual(await mark(),{paris_only:false,deleting:true,deleted_at:null});
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1 AND service='retained_snapshots'",[venue.installationId]);
 for(let i=0;i<2;i++){
  await pass();
  assert(paris.has(month.objectKey));
  assert.deepEqual(await mark(),{paris_only:true,deleting:false,deleted_at:null});
  assert.equal((await db.pool.query("SELECT status FROM backup_jobs WHERE kind='verify' AND target_id=$1",[month.id])).rows[0].status,'completed');
 }
});
test('a later failed check lets the next good file replace the month in Paris',async()=>{
 const {paris,run,checked}=await weeklyStore();
 const rejected=await checked();
 await run();
 assert(paris.has(rejected.objectKey));
 await verifyPointFixture(db.pool,catalogue,rejected.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'));
 const good=await checked();
 await run();
 assert.deepEqual([...paris],[good.objectKey]);
});
/** A weekly file from an earlier month that no check has judged. */
async function uncheckedWeek(){
 const {paris,checked,weeklyStorage,look}=await weeklyStore(),old=await snapshot(35),service=new BackupCatalogue(db.pool,vault,weeklyStorage);
 const check=async()=>{
  await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp()+CASE WHEN target_id=$1 THEN interval '0' ELSE interval '1 day' END",[old.id]);
  assert.equal(await worker.runOnce(),true);
 };
 return {paris,checked,old,check,weeklyStorage,look,
  clean:async(now?:Date)=>{while(await service.cleanupOne(venue.venueId,now));},
  async giveUp(){
   await worker.schedule();
   restore=async()=>{throw Error('checker unavailable');};
   for(let attempt=0;attempt<8;attempt++)await check();
   restore=async()=>{};
   assert.deepEqual((await db.pool.query('SELECT j.status,p.verification FROM backup_jobs j JOIN backup_points p ON p.id=j.target_id WHERE p.id=$1',[old.id])).rows,[{status:'failed',verification:'pending'}]);
  }};
}
test('a weekly file whose check was interrupted stays when a newer one passes, and both months reach Paris',async()=>{
 const {paris,checked,old,check,clean}=await uncheckedWeek();
 assert.equal(await verifyPointFixture(db.pool,catalogue,old.id,async(_s,_k,r)=>{
  await db.pool.query('UPDATE backup_jobs SET lease_until=clock_timestamp() WHERE target_id=$1',[old.id]);
  return verificationOutput(r);
 }),'stale');
 const next=await checked();
 await clean();
 assert(objects.has(old.objectKey),'the unchecked file must stay');
 await check();
 await clean();
 assert.deepEqual([...paris].sort(),[old.objectKey,next.objectKey].sort());
 assert.deepEqual([...objects.keys()],[next.objectKey]);
});
test('a weekly file whose check gave up stays when a newer one passes, and a retry sends its month to Paris',async()=>{
 const {paris,checked,old,check,clean,giveUp}=await uncheckedWeek();
 await giveUp();
 await checked();
 await clean();
 assert(objects.has(old.objectKey),'the unchecked file must stay');
 assert.equal(await worker.retryFailed(),1);
 await check();
 await clean();
 assert(paris.has(old.objectKey));
 assert(!objects.has(old.objectKey));
});
test('an unchecked weekly file from the previous box stays past the usual 30 days',async()=>{
 const {checked,old,clean}=await uncheckedWeek(),previous=randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key,revoked_at,superseded_by) VALUES($1,$2,$3,clock_timestamp(),$4)',[previous,venue.venueId,randomUUID(),venue.installationId]);
 await db.pool.query('UPDATE backup_points SET installation_id=$2 WHERE id=$1',[old.id,previous]);
 await checked();
 await clean();
 assert(objects.has(old.objectKey));
});
for(const later of ['the box’s date','the day Cloud received it'])test(`an unchecked weekly file goes twelve months after ${later}`,async()=>{
 const {checked,old,clean}=await uncheckedWeek(),day=86400000,end=new Date(old.capturedAt);
 await db.pool.query(later==='the box’s date'?"UPDATE backup_captures SET created_at=created_at-interval '20 days' WHERE id=$1"
  :"UPDATE backup_points SET captured_at=captured_at-interval '20 days' WHERE id=$1",[old.id]);
 end.setUTCFullYear(end.getUTCFullYear()+1);
 await checked();
 await clean(new Date(end.getTime()-2*day));
 assert(objects.has(old.objectKey),'the file must stay until its twelve months end');
 await clean(new Date(end.getTime()+2*day));
 assert(!objects.has(old.objectKey));
});
test('an unchecked weekly file goes once another file of its month is in Paris',async()=>{
 const {paris,checked,old,clean}=await uncheckedWeek(),next=await checked();
 await db.pool.query(`UPDATE backup_captures SET created_at=date_trunc('month',clock_timestamp()-interval '40 days')+CASE WHEN id=$1 THEN interval '2 days' ELSE interval '3 days' END`,[old.id]);
 await clean();
 assert.deepEqual([...paris],[next.objectKey]);
 assert(!objects.has(old.objectKey));
});
test('a weekly file that failed its check goes when a newer one passes',async()=>{
 const {checked,old,clean}=await uncheckedWeek();
 await verifyPointFixture(db.pool,catalogue,old.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'));
 await checked();
 await clean();
 assert(!objects.has(old.objectKey));
});
test('an unchecked weekly practice file goes on its own date',async()=>{
 const {checked,old,clean}=await uncheckedWeek();
 await db.pool.query("UPDATE backup_points SET practice=true,deleting=true,keep_until=clock_timestamp()-interval '1 minute' WHERE id=$1",[old.id]);
 await checked();
 await clean();
 assert(!objects.has(old.objectKey));
});
test('an unchecked weekly file stays when its month fails a new check in Paris between the mark and the removal',async()=>{
 const {paris,weeklyStorage,look}=await weeklyStore(),old=await snapshot(36),month=await snapshot(35),next=await snapshot();
 await db.pool.query(`UPDATE backup_captures SET created_at=(date_trunc('month',now() AT TIME ZONE 'UTC')-interval '2 months'
  +CASE WHEN id=$1 THEN interval '1 day' ELSE interval '2 days' END) AT TIME ZONE 'UTC' WHERE id IN ($1,$2)`,[old.id,month.id]);
 for(const file of [month,next]){
  await verifyPointFixture(db.pool,catalogue,file.id);
  await weeklyStorage().copyMonthly(file.objectKey);
  await db.pool.query("UPDATE backup_points SET paris_month=(SELECT date_trunc('month',created_at AT TIME ZONE 'UTC')::date FROM backup_captures WHERE id=$1) WHERE id=$1",[file.id]);
 }
 const mark=async()=>(await db.secondPool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[old.id])).rows[0];
 let transactions=0;
 const pool={async connect(){
  // The first transaction marks the file; the second removes it.
  if(++transactions===2){
   assert.deepEqual(await mark(),{deleting:true,deleted_at:null});
   assert(objects.has(old.objectKey)&&paris.has(month.objectKey));
   await configureVerification(db.secondPool,'local.waitron-verifier@sha256:'+'5'.repeat(64));
   await verifyPointFixture(db.secondPool,catalogue,next.id);
   assert.equal(await verifyPointFixture(db.secondPool,catalogue,month.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid')),'failed');
  }
  return db.pool.connect();
 }} as typeof db.pool;
 const service=new BackupCatalogue(pool,vault,()=>({...weeklyStorage(),look:look(old.size)}));
 const removed=await service.cleanupOne(venue.venueId);
 assert(transactions>=2);
 assert(objects.has(old.objectKey),'the unchecked file must stay');
 assert.equal(removed,null);
 assert.deepEqual(await mark(),{deleting:true,deleted_at:null});
 await service.cleanupOne(venue.venueId);
 assert(objects.has(old.objectKey));
 assert.deepEqual(await mark(),{deleting:false,deleted_at:null});
});
for(const removed of [false,true])test(`an unchecked weekly file marked on daily service ${removed?'is recorded as deleted when its file has already gone':'stays'} after a switch to weekly`,async()=>{
 const {old,checked,weeklyStorage,look}=await uncheckedWeek();
 let interrupted=true;
 const service=new BackupCatalogue(db.pool,vault,()=>({...weeklyStorage(),look:look(old.size),async remove(key:string){
  if(removed||!interrupted)objects.delete(key);
  if(interrupted)throw Error('interrupted');
 }}));
 const mark=async()=>{
  const {deleting,deleted_at}=(await db.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[old.id])).rows[0];
  return {deleting,deleted:deleted_at!==null};
 };
 await checked();
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1 AND service='retained_snapshots'",[venue.installationId]);
 await assert.rejects(service.cleanupOne(venue.venueId),/interrupted/);
 assert.deepEqual(await mark(),{deleting:true,deleted:false});
 assert.equal(objects.has(old.objectKey),!removed);
 interrupted=false;
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}' WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId]);
 while(await service.cleanupOne(venue.venueId));
 assert.equal(objects.has(old.objectKey),!removed);
 assert.deepEqual(await mark(),{deleting:removed,deleted:removed});
});
test('a retry reaches a stopped check behind a hundred whose files are deleted or missing',async()=>{
 const {old,giveUp}=await uncheckedWeek();
 await giveUp();
 const gone=await snapshot(1);
 await catalogue.order(venue.venueId,[gone.id],async()=>{},async()=>{});
 assert.equal(await catalogue.destroyOrdered(venue.venueId),gone.id);
 await db.pool.query(`INSERT INTO backup_jobs(kind,venue_id,target_id,status,available_at,attempts,last_error)
  SELECT 'verify',$1,CASE WHEN n=1 THEN $2::uuid ELSE gen_random_uuid() END,'failed',clock_timestamp()-interval '10 days',8,'attempts_exhausted'
  FROM generate_series(1,100) n`,[venue.venueId,gone.id]);
 const failed=async()=>(await db.pool.query("SELECT kind FROM backup_jobs WHERE status='failed' AND target_id=ANY($1::uuid[]) ORDER BY kind",[[old.id,venue.venueId]])).rows.map(row=>row.kind);
 assert.deepEqual(await failed(),['verify']);
 assert.equal(await retryFailedBackupJobs(db.pool),100);
 assert.deepEqual(await failed(),[]);
 // The last of the hundred, clean-up and the check of a file marked for removal restart next.
 await db.pool.query("UPDATE backup_jobs SET status='failed' WHERE kind='retention' OR target_id=$1",[old.id]);
 await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1',[old.id]);
 assert.deepEqual(await failed(),['retention','verify']);
 assert.equal(await retryFailedBackupJobs(db.pool),3);
 assert.deepEqual(await failed(),[]);
});
test('a retry closes the stopped check of a file that has been deleted',async()=>{
 const {old,giveUp,check}=await uncheckedWeek();
 await giveUp();
 await catalogue.order(venue.venueId,[old.id],async()=>{},async()=>{});
 assert.equal(await catalogue.destroyOrdered(venue.venueId),old.id);
 const status=async()=>(await db.pool.query("SELECT status FROM backup_jobs WHERE kind='verify' AND target_id=$1",[old.id])).rows[0].status;
 assert.equal(await status(),'failed');
 assert.equal(await retryFailedBackupJobs(db.pool),1);
 await check();
 assert.equal(await status(),'completed');
});
test('a month ordered for deletion cannot displace the oldest good month',async()=>{
 const refused=new Set<string>();
 const {paris,run}=await weeklyStore(refused);
 const keys:string[]=[];
 for(const days of [105,70,35,0]){
  const file=await snapshot(days);
  await verifyPointFixture(db.pool,catalogue,file.id);
  if(!days){
   await db.pool.query("UPDATE backup_points SET deleting=true,ordered_at=clock_timestamp() WHERE object_key=$1",[keys[1]]);
   refused.add(keys[1]!);
  }
  keys.push(file.objectKey);
  await run();
 }
 assert(paris.has(keys[0]!));
});
for(const when of ['before','after','lost'])test('reservation succeeds during a Paris copy and deletion wins '+when+' reply',async()=>{
 const deletedFirst=when!=='after';
 const {checked}=await weeklyStore();
 const file=await checked(),paris=new Set<string>();
 let entered!:()=>void,resume!:()=>void;
 const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{resume=r;});
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),
  async copyMonthly(key:string){
   const bytes=await storage().read(key);
   entered();
   await gate;
   paris.add(key);
   if(when==='lost')throw Error('lost reply');
   return receipt(bytes);
  },
  async look(key:string){return {main:[],second:paris.has(key)?[{id:'1',marker:false,latest:true,size:1}]:[]};},
  async remove(key:string,options?:{removeMonthly?:boolean}){
   objects.delete(key);
   if(options?.removeMonthly)paris.delete(key);
  },
 }));
 const running=service.cleanupOne(venue.venueId);
 await started;
 const reservation=catalogue.reserveCapture(venue.installationId,randomUUID());
 const timeout=AbortSignal.timeout(3000);
 try{
  await Promise.race([reservation,new Promise((_,reject)=>timeout.addEventListener('abort',()=>reject(Error('reservation blocked'))))]);
  await catalogue.order(venue.venueId,[file.id],async()=>{},async()=>{});
  if(deletedFirst){
   await assert.rejects(service.destroyOrdered(venue.venueId),{message:'backup.copy_on_its_way',copyId:file.id});
   assert(objects.has(file.objectKey));
  }
 }finally{resume();if(when==='lost')await assert.rejects(running,/copy_transfer_failed/);else await running;await reservation;}
 assert.equal(await service.destroyOrdered(venue.venueId),file.id);
 assert(!objects.has(file.objectKey));
 assert(!paris.has(file.objectKey));
});

test('a stuck owner order does not reserve the month for a daily file',async()=>{
 const daily=await snapshot();
 const {checked,run,paris}=await weeklyStore(new Set([daily.objectKey]));
 const file=await checked();
 await db.pool.query("UPDATE backup_points SET deleting=true,ordered_at=clock_timestamp() WHERE id=$1",[daily.id]);
 await run();
 assert(paris.has(file.objectKey));
});
test('a refused Paris grant stops routine cleanup and reports the storage refusal',async()=>{
 const expired=await snapshot(45);
 const {checked}=await weeklyStore();
 await checked();
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),async copyMonthly(){
  throw Object.assign(Error('denied'),{$metadata:{httpStatusCode:403}});
 }}));
 await new BackupWorker(db.pool,service,async()=>assert.fail(),'worker-fixture').runOnce();
 assert.equal((await db.pool.query("SELECT last_error FROM backup_jobs WHERE kind='retention'")).rows[0].last_error,'storage_refused');
 assert(objects.has(expired.objectKey));
});
test('the only good monthly file survives its own expiry on daily service',async()=>{
 const {paris,run}=await weeklyStore(),file=await snapshot(480);
 await verifyPointFixture(db.pool,catalogue,file.id);
 await run();
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1 AND service='retained_snapshots'",[venue.installationId]);
 await run();
 assert(paris.has(file.objectKey)&&objects.has(file.objectKey));
});

test('retention claim defaults give the worker three renewal intervals',()=>
 assert.deepEqual(BackupWorker.retentionTiming,{leaseSeconds:120,renewMs:40000}));
for(const stop of [true,false])test(stop?'shutdown aborts the monthly transfer without a failed attempt':'a monthly transfer beyond its first lease keeps the claim against a second worker',async()=>{
 const controller=new AbortController();
 const {checked}=await weeklyStore();
 await checked();
 let entered!:()=>void,resume!:()=>void,copies=0;
 const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{resume=r;});
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),async copyMonthly(key:string,signal?:AbortSignal){
  if(++copies===1){entered();await gate;signal?.throwIfAborted();}
  return receipt(objects.get(key)!);
 }}));
 const pass=()=>new BackupWorker(db.pool,service,async()=>assert.fail(),'worker-fixture',{retentionTiming:{leaseSeconds:2,renewMs:500}}).runOnce(controller.signal);
 const first=pass();
 await started;
 try{
  if(stop)controller.abort();
  else{
   const lease=await db.pool.query("SELECT lease_until<=clock_timestamp()+interval '2 seconds' AS short FROM backup_jobs WHERE kind='retention'");
   assert.equal(lease.rows[0].short,true);
   await new Promise(resolve=>setTimeout(resolve,2500));
   assert.equal(await pass(),false);
  }
 }finally{resume();await first;}
 assert.equal(copies,1);
 if(stop)assert.deepEqual((await db.pool.query("SELECT attempts,failures,status,last_success_at FROM backup_jobs WHERE kind='retention'")).rows[0],{attempts:0,failures:'0',status:'pending',last_success_at:null});
});

function retentionPass(service:()=>BackupCatalogue){
 return async()=>{
  await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp() WHERE kind='retention'");
  assert(await new BackupWorker(db.pool,service(),async()=>assert.fail(),'worker-fixture').runOnce());
  return (await db.pool.query("SELECT last_error FROM backup_jobs WHERE kind='retention'")).rows[0].last_error;
 };
}
for(const late of [false,true])test('an uncertain copy survives restart and '+(late?'gets a final check seven days after deletion':'is removed before deletion completes'),async t=>{
 const {checked}=await weeklyStore(),file=await checked();
 const other=await snapshot(),key=file.objectKey;
 let sends=0,versions=0,looks=0,fail=false;
 const service=()=>new BackupCatalogue(db.pool,vault,()=>({...storage(),
  async copyMonthly(){sends++;throw Error('connection lost');},
  async look(name:string){
   assert.equal(name,key);looks++;
   return {main:[],second:Array.from({length:versions},(_,i)=>({id:String(i),latest:i===0,marker:false,size:7}))};
  },
  async remove(name:string,options?:{removeMonthly?:boolean}){
   if(name===key){
    assert(options?.removeMonthly);versions=0;
    if(fail)throw Error('lost removal reply');
   }
   objects.delete(name);
  },
 }));
 const run=retentionPass(service);
 const deleted=async()=>!!(await db.pool.query('SELECT deleted_at FROM backup_points WHERE id=$1',[file.id])).rows[0].deleted_at;
 await only('retention');
 await run();
 assert.equal(await run(),'copy_on_its_way');
 assert.equal(sends,1);
 await catalogue.order(venue.venueId,[file.id,other.id],async()=>{},async()=>{});
 objects.set('incoming/'+file.id,Buffer.from('unfinished'));
 await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '23 hours' WHERE id=$1",[file.id]);
 assert.equal(await run(),'copy_on_its_way');
 assert(!await deleted());assert(!objects.has(other.objectKey));
 if(late){
  await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[file.id]);
  await run();assert(await deleted());
  versions=2;
  const before=looks;
  await run();assert.equal(looks,before);assert.equal(versions,2);
  await db.pool.query("UPDATE backup_points SET deleted_at=clock_timestamp()-interval '7 days' WHERE id=$1",[file.id]);
  fail=true;
  await run();assert.equal(versions,0);
  fail=false;
  const report=t.mock.method(console,'warn',()=>{});
  await run();
  assert.deepEqual(report.mock.calls.map(c=>c.arguments),[['Removed a late monthly backup',file.id]]);
  assert(looks>before);
 }else{
  versions=2;fail=true;
  await run();assert.equal(versions,0);assert(!await deleted());
  fail=false;await run();assert(await deleted());
 }
 assert.equal(versions,0);assert(!objects.has(key));assert(!objects.has('incoming/'+file.id));
 assert.equal((await db.pool.query('SELECT paris_transfer FROM backup_points WHERE id=$1',[file.id])).rows[0].paris_transfer,null);
});

/** A checked month that stands in both places, a newer checked week, and storage that answers truthfully. */
async function monthInBothPlaces(age=35){
 await configureRecoveryVerification(db.pool);
 const {paris,run,checked,weeklyStorage,look}=await weeklyStore(),month=await snapshot(age),bytes=objects.get(month.objectKey)!;
 await verifyPointFixture(db.pool,catalogue,month.id);
 await run();
 await checked();
 const fault={spain:false,paris:false,looks:Infinity,copy:undefined as 'refused'|'lost'|'lost on arrival'|'no source'|undefined};let sends=0;let fetched='';
 await db.pool.query("UPDATE backup_locations SET endpoint='https://s3.eu-south-2.amazonaws.com',region='eu-south-2',bucket='waitron-es-snapshot-333333333333-eu-south-2' WHERE venue_id=$1",[venue.venueId]);
 const truthful=(place:{region:string})=>({...weeklyStorage(),
  async look(key:string){
   if(key===month.objectKey&&(fault.paris||fault.looks--<=0))throw Error('Paris does not answer');
   return look(Number(month.size))(key);
  },
  async copyMonthly(key:string){
   if(key!==month.objectKey)return weeklyStorage().copyMonthly(key);
   sends++;
   if(fault.copy==='refused')throw Object.assign(Error('refused'),{copyRefused:true});
   if(fault.copy==='lost')throw Error('lost reply');
   if(fault.copy==='no source')objects.delete(key);
   const copied=await weeklyStorage().copyMonthly(key);
   if(fault.copy==='lost on arrival')throw Error('lost reply');
   return copied;
  },
  // Paris goes first, as it does in CleanupObjects.
  async remove(key:string,options?:{removeMonthly?:boolean}){
   if(options?.removeMonthly)paris.delete(key);
   if(fault.spain&&key===month.objectKey)throw Error('Spain refused');
   objects.delete(key);
  },
  async stage(key:string){fetched=place.region;return bufferObject(objects.get(key)!);},
  async putStaged(){throw Error('unused');},
 });
 const service=new BackupCatalogue(db.pool,vault,truthful);
 const downloads=new BackupCatalogue(db.pool,vault,truthful,'test-free-paid',undefined,false,async(place,key)=>{assert(paris.has(key));fetched=place.region;return bufferObject(bytes);});
 return {month,fault,sends:()=>sends,lose:()=>paris.delete(month.objectKey),clean:retentionPass(()=>service),
  schedule:(weekly:boolean)=>db.pool.query(`UPDATE installation_services SET configuration=configuration-'schedule'||$2::jsonb
   WHERE installation_id=$1 AND service='retained_snapshots'`,[venue.installationId,weekly?{schedule:'weekly'}:{}]),
  point:async()=>(await db.pool.query('SELECT paris_month IS NOT NULL AS month,paris_only,paris_transfer,paris_seen,deleting,deleted_at IS NOT NULL AS deleted FROM backup_points WHERE id=$1',[month.id])).rows[0],
  async uncheck(){
   await verifyPointFixture(db.pool,catalogue,month.id,async()=>{throw Error('checker unavailable');});
   assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[month.id])).rows[0].verification,'pending');
   await db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp()+interval '1 day' WHERE target_id=$1",[month.id]);
  },
  async expired(){const file=await snapshot(20);await verifyPointFixture(db.pool,catalogue,file.id);return ()=>!objects.has(file.objectKey);},
  stored:()=>(objects.has(month.objectKey)?'Spain ':'')+(paris.has(month.objectKey)?'Paris':''),
  listed:async()=>transaction(db.pool,async client=>(await venuePoints(client,venue.venueId)).some(p=>p.id===month.id)),
  async fetchedFrom(){
   const file=await downloads.exitArchive(venue.venueId,month.id,async()=>{},new AbortController().signal);
   try{const parts=[];for await(const part of file.open())parts.push(part);assert.deepEqual(Buffer.concat(parts),bytes);}finally{await file.dispose();}
   return fetched;
  }};
}
type MonthInBothPlaces=Awaited<ReturnType<typeof monthInBothPlaces>>;
/** A removal from both places stops after Paris. A switch to daily lists the file again and its check starts over. */
async function monthLostInParis({month,fault,clean,schedule,stored}:MonthInBothPlaces){
 await verifyPointFixture(db.pool,catalogue,month.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'));
 fault.spain=true;
 assert.equal(await clean(),'operation_failed');
 fault.spain=false;
 assert.equal(stored(),'Spain ');
 await schedule(false);
 await clean();
 await verifyPointFixture(db.pool,catalogue,month.id);
 await schedule(true);
}
test('weekly clean-up keeps the Spanish file of a month that is no longer in Paris, then copies it there again',async()=>{
 const f=await monthInBothPlaces();
 await monthLostInParis(f);
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Spain Paris');
 assert(await f.listed());
 assert.equal(await f.fetchedFrom(),'eu-south-2');
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Paris');
 assert(await f.listed());
 assert.equal(await f.fetchedFrom(),'eu-west-3');
});
test('a month missing in Paris waits in Spain while its new check has no result, and other files still go',async()=>{
 const f=await monthInBothPlaces();
 await monthLostInParis(f);
 await f.uncheck();
 const gone=await f.expired();
 for(let i=0;i<2;i++){
  assert.equal(await f.clean(),null);
  assert.equal(f.stored(),'Spain ');
  assert(await f.listed());
 }
 assert(gone());
 await verifyPointFixture(db.pool,catalogue,f.month.id);
 await f.clean();await f.clean();
 assert.equal(f.stored(),'Paris');
 assert.equal(await f.fetchedFrom(),'eu-west-3');
});
for(const weekly of [true,false])test('a month that could not go to Paris again stays in Spain once its check is out of date on '+(weekly?'weekly':'daily')+' service',async()=>{
 const f=await monthInBothPlaces();
 f.lose();
 f.fault.copy='refused';
 for(let i=0;i<2;i++)await f.clean();
 assert(f.sends()>0);
 await f.uncheck();
 await f.schedule(weekly);
 for(let i=0;i<2;i++){
  await f.clean();
  assert.equal(f.stored(),'Spain ');
  assert(await f.listed());
 }
});
test('a failed second copy to Paris leaves the month in Spain while other files go, and a later pass finishes',async()=>{
 const f=await monthInBothPlaces(),gone=await f.expired();
 f.lose();
 f.fault.copy='refused';
 assert.equal(await f.clean(),'operation_failed');
 assert.equal(f.sends(),1);
 assert.equal(f.stored(),'Spain ');
 assert(await f.listed());
 assert(gone());
 assert.equal((await f.point()).paris_transfer,null);
 f.fault.copy=undefined;
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Spain Paris');
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Paris');
});
for(const arrived of [true,false])test('a lost reply to the second copy '+(arrived?'is settled by the next look in Paris':'leaves the month listed for a day, then sends it again'),async()=>{
 const f=await monthInBothPlaces();
 f.lose();
 f.fault.copy=arrived?'lost on arrival':'lost';
 assert.equal(await f.clean(),'operation_failed');
 f.fault.copy=undefined;
 if(!arrived){
  for(let i=0;i<2;i++){
   assert.equal(await f.clean(),'copy_on_its_way');
   assert.equal(f.stored(),'Spain ');
   assert(await f.listed());
  }
  assert.equal(f.sends(),1);
  await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[f.month.id]);
  assert.equal(await f.clean(),null);
 }
 assert.equal(await f.clean(),null);
 assert.equal(f.sends(),arrived?1:2);
 assert.equal(f.stored(),'Paris');
 assert.deepEqual(await f.point(),{month:true,paris_only:true,paris_transfer:null,paris_seen:false,deleting:false,deleted:false});
});
test('a month whose Spanish file goes just before the second copy is recorded as deleted',async()=>{
 const f=await monthInBothPlaces(),gone=await f.expired();
 f.lose();
 f.fault.copy='no source';
 assert.equal(await f.clean(),null);
 assert.equal(f.sends(),1);
 assert(gone());
 assert.equal(await f.clean(),null);
 assert.equal(f.sends(),1);
 assert(!await f.listed());
 assert.equal((await f.point()).deleted,true);
});
test('a month found in neither place is recorded as deleted',async()=>{
 const f=await monthInBothPlaces();
 f.lose();
 objects.delete(f.month.objectKey);
 assert.equal(await f.clean(),null);
 assert(!await f.listed());
 assert.equal((await f.point()).deleted,true);
 assert.equal(f.sends(),0);
});
test('one look is enough to list an unchecked month whose Spanish file stands',async()=>{
 const f=await monthInBothPlaces();
 f.lose();
 await f.uncheck();
 f.fault.looks=1;
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Spain ');
 assert(await f.listed());
});
test('an unchecked month missing in Paris is not sent there, and its stopped check starts again',async()=>{
 const f=await monthInBothPlaces(),job=()=>db.pool.query("SELECT status FROM backup_jobs WHERE kind='verify' AND target_id=$1",[f.month.id]);
 f.lose();
 await f.uncheck();
 await db.pool.query("UPDATE backup_jobs SET status='completed' WHERE kind='verify' AND target_id=$1",[f.month.id]);
 assert.equal(await f.clean(),null);
 assert.equal(f.sends(),0);
 assert.equal((await job()).rows[0].status,'pending');
});
test('a month past its 12 months on daily service goes even when Paris has lost it',async()=>{
 const f=await monthInBothPlaces(480);
 f.lose();
 await f.schedule(false);
 assert.equal(await f.clean(),null);
 assert.equal(f.sends(),0);
 assert.equal(f.stored(),'');
 assert.equal((await f.point()).deleted,true);
});
test('a month keeps its Spanish file and its record while Paris cannot be asked about it',async()=>{
 const f=await monthInBothPlaces();
 const record=async()=>(await db.pool.query('SELECT paris_month IS NOT NULL AS copied,paris_only,deleted_at FROM backup_points WHERE id=$1',[f.month.id])).rows[0];
 f.fault.paris=true;
 for(let i=0;i<2;i++){
  const reason=await f.clean();
  assert.equal(f.stored(),'Spain Paris');
  assert.equal(reason,'operation_failed');
  assert.deepEqual(await record(),{copied:true,paris_only:false,deleted_at:null});
 }
 f.fault.paris=false;
 assert.equal(await f.clean(),null);
 assert.equal(f.stored(),'Paris');
 assert.deepEqual(await record(),{copied:true,paris_only:true,deleted_at:null});
 assert(await f.listed());
 assert.equal(await f.fetchedFrom(),'eu-west-3');
});

test('a lost monthly receipt reserves that month until the same file is checked without resending',async()=>{
 const {checked}=await weeklyStore();
 const file=await checked(),next=await checked(),sent:string[]=[];
 let arrived=false;
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),
  async copyMonthly(key:string){sent.push(key);throw Error('lost reply');},
  async look(key:string){
   const version={id:'1',latest:true,marker:false,size:objects.get(key)!.length};
   return {main:[version],second:arrived&&key===file.objectKey?[version]:[]};
  },
  async monthlyReceipt(key:string){return receipt(objects.get(key)!);},
 }));
 const run=retentionPass(()=>service);
 await run();await run();
 assert.deepEqual(sent,[file.objectKey]);
 arrived=true;await run();
 assert.deepEqual(sent,[file.objectKey]);
 assert.deepEqual((await db.pool.query('SELECT id FROM backup_points WHERE paris_month IS NOT NULL')).rows,[{id:file.id}]);
 assert(objects.has(next.objectKey));
});

test('a failed look at a pending copy leaves the next order free',async()=>{
 const {checked}=await weeklyStore(),first=await checked(),second=await checked();
 await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp() WHERE id=$1",[first.id]);
 await catalogue.order(venue.venueId,[first.id],async()=>{},async()=>{});
 await catalogue.order(venue.venueId,[second.id],async()=>{},async()=>{});
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),async look(){throw Error('timeout');}}));
 assert(await new BackupWorker(db.pool,service,async()=>assert.fail(),'worker-fixture').runOnce());
 assert(objects.has(first.objectKey));
 assert(!objects.has(second.objectKey));
});

test('returning to daily leaves a missing week marked while its transfer is unresolved and skips it for the rest of the pass',async()=>{
 const {checked}=await weeklyStore(),file=await checked();
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1",[venue.installationId]);
 await db.pool.query('UPDATE backup_points SET deleting=true,paris_transfer=clock_timestamp() WHERE id=$1',[file.id]);
 objects.delete(file.objectKey);
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),async look(){return {main:[],second:[]};}}));
 await assert.rejects(service.cleanupOne(venue.venueId),{message:'backup.copy_on_its_way',copyId:file.id});
 assert.equal(await service.cleanupOne(venue.venueId,new Date(),undefined,[file.id]),null);
 assert.deepEqual((await db.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[file.id])).rows,[{deleting:true,deleted_at:null}]);
});

test('after a successful retry only deletion starts the final check for the original transfer',async()=>{
 const {checked}=await weeklyStore(),file=await checked();
 let sends=0,stored=false,seenOnRetry:boolean|undefined;
 const service=new BackupCatalogue(db.pool,vault,()=>({...storage(),
  async copyMonthly(key:string){
   if(++sends===1)throw Error('lost');
   seenOnRetry=(await db.pool.query('SELECT paris_seen FROM backup_points WHERE id=$1',[file.id])).rows[0].paris_seen;
   stored=true;return receipt(objects.get(key)!);
  },
  async look(){return {main:[],second:stored?[{id:'original',marker:false,latest:true,size:10}]:[]};},
  async remove(key:string){objects.delete(key);stored=false;},
 }));
 const run=retentionPass(()=>service);
 await run();
 await db.pool.query("UPDATE backup_points SET paris_transfer=clock_timestamp()-interval '23 hours' WHERE id=$1",[file.id]);
 await run();assert.equal(sends,1);
 await db.pool.query("UPDATE backup_points SET paris_seen=true,paris_transfer=clock_timestamp()-interval '24 hours' WHERE id=$1",[file.id]);
 await run();assert.equal(sends,2);assert.equal(seenOnRetry,false);assert(stored);
 assert.equal((await db.pool.query('SELECT id FROM backup_points WHERE paris_month IS NOT NULL')).rows[0].id,file.id);
 await run();assert(stored);
 await catalogue.order(venue.venueId,[file.id],async()=>{},async()=>{});
 await run();assert(!stored);
 stored=true;
 await run();assert(stored);
 await db.pool.query("UPDATE backup_points SET deleted_at=clock_timestamp()-interval '7 days' WHERE id=$1",[file.id]);
 await run();assert(!stored);assert.equal(sends,2);
});
