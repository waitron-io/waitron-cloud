import {bufferObject} from '../src/object-transfer.ts';
import {PublicationDeadline} from '../src/publication-deadline.ts';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {InstallationError,LifecycleStore,transaction} from '@waitron-cloud/registration';
import {venueServiceFixture,set} from '../../registration/test/fixtures/venue-service.ts';
import {BackupCatalogue,pointKeys,type PointMetadata} from '../src/catalogue.ts';
import {BackupKeyVault} from '../src/keys.ts';
import {receipt} from '../src/storage.ts';
import {verifyPointFixture,verificationOutput} from './fixtures/verification.ts';

const mode='test-venue-levels';
async function fixture(){
 const f=await venueServiceFixture();
 try{
  const installation=(await f.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND superseded_by IS NULL',[f.venues[0]])).rows[0].id as string;
  const vault=new BackupKeyVault(randomBytes(32)),objects=new Map<string,Buffer>(),removed:string[]=[];
  let readWait:undefined|(()=>Promise<void>),removeWait:undefined|(()=>Promise<void>),putWait:undefined|(()=>Promise<void>);
  const storage=()=>({async read(key:string){await readWait?.();const bytes=objects.get(key);if(!bytes)throw Error('NoSuchKey');return Buffer.from(bytes);},
   async put(key:string,bytes:Uint8Array){await putWait?.();objects.set(key,Buffer.from(bytes));return receipt(bytes);},
   async remove(key:string){await removeWait?.();removed.push(key);objects.delete(key);}});
  const catalogue=new BackupCatalogue(f.pool,vault,storage,mode),location={endpoint:'https://storage.example.test',bucket:'venue-'+f.venues[0],region:'local'};
  return {...f,installation,vault,objects,removed,catalogue,location,storage,
   blockRead(wait:()=>Promise<void>){readWait=wait;},blockRemove(wait:()=>Promise<void>){removeWait=wait;},blockPut(wait:()=>Promise<void>){putWait=wait;}};
 }catch(e){await f.close();throw e;}
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
async function revision(f:Fixture){return (await f.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.installation])).rows[0].configuration_revision as number;}
async function setup(f:Fixture){return (await f.pool.query("SELECT state,configuration FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'",[f.installation])).rows[0];}
async function state(f:Fixture){
 const result:Record<string,unknown>={};
 for(const table of ['backup_locations','backup_key_versions','backup_points','backup_captures'])result[table]=(await f.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
 return result;
}
async function provision(f:Fixture){await set(f);await f.catalogue.provision(f.installation,f.location);}
async function capture(f:Fixture,days=0){
 const reserved=await f.catalogue.reserveCapture(f.installation,randomUUID()),bytes=Buffer.from('synthetic encrypted archive '+reserved.id);
 f.objects.set(reserved.incomingKey,bytes);
 const metadata:PointMetadata={...receipt(bytes),capturedAt:new Date(Date.now()-days*86400000).toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}};
 return {reserved,metadata,bytes};
}
async function snapshot(f:Fixture,days=0){const c=await capture(f,days),point=await f.catalogue.publish(f.installation,c.reserved.id,c.metadata);
 if(days)await f.pool.query('UPDATE backup_captures SET created_at=$2,expired_at=$2,cleaned_at=$2 WHERE id=$1',[point.id,point.capturedAt]);return {...c,point};}
function latch(){let release!:()=>void;const promise=new Promise<void>(r=>release=r);return {promise,release};}

test('snapshot exit cutoff refuses venue-level publication when service ends during the copy',async()=>{
 const f=await fixture(),entered=latch(),blocked=latch();
 try{
  await provision(f);const {reserved,metadata}=await capture(f);
  f.blockPut(async()=>{entered.release();await blocked.promise;});
  const pending=f.catalogue.publish(f.installation,reserved.id,metadata).then(()=>null,error=>error);
  try{
   await Promise.race([entered.promise,pending.then(()=>assert.fail('publication returned before the copy'))]);
   await new LifecycleStore(f.peer).request({venueId:f.venues[0]!,kind:'cancel',expectedRevision:0,operationId:randomUUID(),fingerprint:'a'.repeat(64)});
  }finally{blocked.release();await pending;}
  assert.equal((await pending)?.message,'backup.permission_denied');
  assert.equal((await f.pool.query('SELECT id FROM backup_points WHERE id=$1',[reserved.id])).rowCount,0);
  f.blockPut(async()=>assert.fail('copy started after service ended'));
  await assert.rejects(f.catalogue.publish(f.installation,reserved.id,metadata),{message:'backup.permission_denied'});
 }finally{await f.close();}
});

// Losing the admission guard would create location/key rows for an unqualified venue.
test('venue snapshot admission refuses recorded levels without enrolment',async()=>{
 const f=await fixture();try{
  await set(f,'hosted',f.venues[0],false);
  await assert.rejects(f.catalogue.provision(f.installation,f.location),{message:'backup.permission_denied'});
  assert.deepEqual(await state(f),{backup_locations:[],backup_key_versions:[],backup_points:[],backup_captures:[]});
 }finally{await f.close();}
});
for(const level of ['connected','hosted'] as const)test(`venue ${level} snapshot admission is independent of its organisation plan`,async()=>{
 const f=await fixture();try{
  await set(f,level);await f.catalogue.provision(f.installation,f.location);
  const c=await capture(f),point=await f.catalogue.publish(f.installation,c.reserved.id,c.metadata);
  assert.equal(point.venueId,f.venues[0]);assert.deepEqual(f.objects.get(point.objectKey),c.bytes);
  assert.equal(await f.catalogue.rotate(f.installation),2);
  assert.equal((await f.pool.query('SELECT service_plan FROM organisations WHERE id=$1',[f.scope.organisationId])).rows[0].service_plan,'free');
  const sibling=(await f.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND superseded_by IS NULL',[f.venues[1]])).rows[0].id;
  await assert.rejects(f.catalogue.provision(sibling,{...f.location,bucket:'sibling'}),{message:'backup.permission_denied'});
 }finally{await f.close();}
});
test('venue snapshot downgrade refuses new keys and captures without deleting old data',async()=>{
 const f=await fixture();try{
  await provision(f);const c=await capture(f),before=await state(f),bytes=new Map(f.objects);
  await set(f,'registered');
  for(const run of [()=>f.catalogue.provision(f.installation,f.location),()=>f.catalogue.rotate(f.installation),()=>f.catalogue.reserveCapture(f.installation,randomUUID()),()=>f.catalogue.publish(f.installation,c.reserved.id,c.metadata)])
   await assert.rejects(run(),{message:'backup.permission_denied'});
  assert.deepEqual(await state(f),before);assert.deepEqual(f.objects,bytes);assert.deepEqual(f.removed,[]);
 }finally{await f.close();}
});
test('venue snapshot explicit same location reprovision keeps keys and advances setup once',async()=>{
 const f=await fixture();try{
  await provision(f);const old=await snapshot(f),keys=await transaction(f.pool,c=>pointKeys(c,f.vault,f.venues[0]!,1));
  const before=await state(f);await set(f,'registered');await set(f);
  assert.deepEqual(await setup(f),{state:'unconfigured',configuration:{}});
  const rev=await revision(f);await f.catalogue.provision(f.installation,f.location);
  assert.deepEqual(await setup(f),{state:'provisioning',configuration:{version:1,provider:'local-s3',bucket:f.location.bucket}});
  assert.equal(await revision(f),rev+1);await f.catalogue.provision(f.installation,f.location);assert.equal(await revision(f),rev+1);
  assert.deepEqual(await state(f),before);assert.deepEqual(await transaction(f.pool,c=>pointKeys(c,f.vault,f.venues[0]!,1)),keys);assert.deepEqual(f.objects.get(old.point.objectKey),old.bytes);
  await assert.rejects(f.catalogue.provision(f.installation,{...f.location,bucket:'other'}),{message:'backup.conflict'});
 }finally{await f.close();}
});
test('venue level one pauses retained expiry but cleans only abandoned staging',async()=>{
 const f=await fixture();try{
  await provision(f);const old=await snapshot(f,90),last=await snapshot(f,80);assert.equal(await verifyPointFixture(f.pool,f.catalogue,last.point.id),'verified');
  const abandoned=await capture(f);f.objects.set('snapshots/'+abandoned.reserved.id,abandoned.bytes);
  await f.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '2 days' WHERE id=$1",[abandoned.reserved.id]);
  const keys=(await f.pool.query('SELECT * FROM backup_key_versions ORDER BY venue_id,version')).rows;
  await set(f,'registered');assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),null);
  assert.equal(await f.catalogue.cleanupCapture(f.venues[0]!),abandoned.reserved.id);
  assert.equal(await f.catalogue.cleanupCapture(f.venues[0]!),null);
  assert.deepEqual(f.removed,['incoming/'+old.point.id,'incoming/'+last.point.id,'incoming/'+abandoned.reserved.id]);
  assert.deepEqual([...f.objects.keys()].sort(),[old.point.objectKey,last.point.objectKey,'snapshots/'+abandoned.reserved.id].sort());
  assert.deepEqual((await f.pool.query('SELECT * FROM backup_key_versions ORDER BY venue_id,version')).rows,keys);
  assert.equal((await f.pool.query('SELECT count(*) FROM backup_points WHERE NOT deleting AND deleted_at IS NULL')).rows[0].count,'2');
  await set(f);assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),old.point.id);assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),null);
  assert.deepEqual(f.objects.get(last.point.objectKey),last.bytes);
 }finally{await f.close();}
});
test('venue snapshot schema failure never creates keys or storage state',async()=>{
 const f=await fixture();try{
  await f.pool.query('DROP TABLE billing_service_authority');
  await assert.rejects(f.catalogue.provision(f.installation,f.location),{code:'42P01'});
  assert.deepEqual(await state(f),{backup_locations:[],backup_key_versions:[],backup_points:[],backup_captures:[]});assert.equal(f.objects.size,0);
 }finally{await f.close();}
});
test('venue snapshot retention preserves a recovery hold across a downgrade',async()=>{
 const f=await fixture();try{
  await provision(f);const old=await snapshot(f,90),last=await snapshot(f,80);assert.equal(await verifyPointFixture(f.pool,f.catalogue,last.point.id),'verified');
  const account=randomUUID(),id=randomUUID();await f.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[account]);
  await f.pool.query("INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode) VALUES($1,$2,$3,$4,$5,'failure')",[id,f.venues[0],old.point.id,account,randomUUID()]);
  const before=(await f.pool.query('SELECT * FROM backup_recoveries WHERE id=$1',[id])).rows;
  await set(f,'registered');assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),null);assert.deepEqual((await f.pool.query('SELECT * FROM backup_recoveries WHERE id=$1',[id])).rows,before);
  await set(f);assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),null);assert.deepEqual(f.objects.get(old.point.objectKey),old.bytes);
  await f.pool.query("UPDATE backup_recoveries SET status='closed' WHERE id=$1",[id]);assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),old.point.id);assert.deepEqual(f.objects.get(last.point.objectKey),last.bytes);
 }finally{await f.close();}
});
for (const [stage, fenceCheck, deleting] of [['selection',1,false],['removal',2,true]] as const)
test(`exit retention checks the scheduled end after waiting before ${stage}`,async()=>{
 const f=await fixture();try{
  await provision(f);
  const venueId=f.venues[0]!,expired=await snapshot(f,42),old=await snapshot(f,40),last=await snapshot(f,1);
  for (const {point} of [expired,old,last]) assert.equal(await verifyPointFixture(f.pool,f.catalogue,point.id),'verified');
  const {rows:[{end}]}=await f.pool.query("SELECT clock_timestamp()+interval '10 seconds' AS end");
  await new LifecycleStore(f.pool).request({venueId,kind:'cancel',expectedRevision:0,operationId:randomUUID(),
   fingerprint:'a'.repeat(64),effectiveEndAt:end.toISOString()});
  assert.equal(await f.catalogue.cleanupOne(venueId),expired.point.id);
  assert.equal(f.objects.has(expired.point.objectKey),false);

  let checks=0;
  const removed=await f.catalogue.cleanupOne(venueId,new Date(),async client=>{
   if (++checks===fenceCheck) {
    // Allow the deliberate clock wait to outlast this fixture's query timeout.
    await client.query("SET LOCAL statement_timeout='15s'");
    await client.query('SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp()))))',[end]);
   }
  });
  assert.equal(removed,null);
  assert.equal(await f.catalogue.cleanupOne(venueId),null);
  assert.deepEqual((await f.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1',[old.point.id])).rows,
   [{deleting,deleted_at:null}]);
  assert.deepEqual(f.objects.get(old.point.objectKey),old.bytes);
  assert.deepEqual(f.objects.get(last.point.objectKey),last.bytes);
 }finally{await f.close();}
});
test('venue snapshot policy wait leaves installation and location unlocked',async()=>{
 const f=await fixture(),holder=await f.pool.connect(),observer=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  await set(f);await holder.query('BEGIN');await holder.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[f.venues[0]]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let settled=false;
  pending=new BackupCatalogue(f.peer,f.vault,()=>{throw Error('no object work expected');},mode).provision(f.installation,f.location).finally(()=>{settled=true;});void pending.catch(()=>{});
  let waiting=false;for(let i=0;i<300&&!settled;i++){
   waiting=!!(await f.admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema+'_peer',pid])).rowCount;
   if(waiting)break;await delay(10);
  }
  assert.equal(waiting,true,'snapshot admission must wait on venue policy');await observer.query('BEGIN');
  await assert.doesNotReject(observer.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE NOWAIT',[f.installation]),'policy must precede installation locks');await observer.query('ROLLBACK');
  await holder.query('COMMIT');await pending;
 }finally{await observer.query('ROLLBACK');await holder.query('ROLLBACK');await pending?.catch(()=>{});observer.release();holder.release();await f.close();}
});
test('venue snapshot policy wait refuses a changed installation venue',async()=>{
 const f=await fixture(),holder=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  const changedVenue=randomUUID();await f.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[changedVenue,f.scope.organisationId,f.scope.legalBusinessId]);
  await set(f);await holder.query('BEGIN');await holder.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[f.venues[0]]);
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;let settled=false;
  pending=new BackupCatalogue(f.peer,f.vault,()=>{throw Error('no object work expected');},mode).provision(f.installation,f.location).finally(()=>{settled=true;});void pending.catch(()=>{});
  let waiting=false;for(let i=0;i<300&&!settled;i++){
   waiting=!!(await f.admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.schema+'_peer',pid])).rowCount;
   if(waiting)break;await delay(10);
  }
  assert.equal(waiting,true,'snapshot admission must reach its original venue wait');
  await holder.query('UPDATE installations SET venue_id=$2 WHERE id=$1',[f.installation,changedVenue]);await holder.query('COMMIT');
  await assert.rejects(pending,{message:'backup.permission_denied'});
  assert.deepEqual(await state(f),{backup_locations:[],backup_key_versions:[],backup_points:[],backup_captures:[]});
 }finally{await holder.query('ROLLBACK');await pending?.catch(()=>{});holder.release();await f.close();}
});
test('venue snapshot admitted verification completes after downgrade',async()=>{
 const f=await fixture(),entered=latch(),blocked=latch();let pending:Promise<unknown>|undefined;
 try{
  await provision(f);const c=await snapshot(f),keys=await transaction(f.pool,p=>pointKeys(p,f.vault,f.venues[0]!,1));
  pending=verifyPointFixture(f.pool,f.catalogue,c.point.id,async(_source,_keys,request)=>{entered.release();await blocked.promise;return verificationOutput(request);});void pending.catch(()=>{});
  await Promise.race([entered.promise,pending.then(()=>{throw Error('expected running verification');})]);
  await set(f,'registered');blocked.release();assert.equal(await pending,'verified');
  assert.deepEqual(await transaction(f.pool,p=>pointKeys(p,f.vault,f.venues[0]!,1)),keys);assert.deepEqual(f.objects.get(c.point.objectKey),c.bytes);
  await assert.rejects(f.catalogue.rotate(f.installation),{message:'backup.permission_denied'});
 }finally{blocked.release();await pending?.catch(()=>{});await f.close();}
});
for(const scenario of ['ordinary-key-change','ordinary-location-change','ordinary-revocation','round-trip','downgrade','revocation','key-change','supersession','location-change','capture-expiry'] as const)test(`venue snapshot object wait rejects ${scenario} without publishing`,async()=>{
 const changeKind=scenario.replace(/^ordinary-/,'');
 const f=await fixture(),entered=latch(),blocked=latch();let pending:Promise<unknown>|undefined,change:Promise<unknown>|undefined;
 try{
  await provision(f);const c=await capture(f);f.blockRead(async()=>{entered.release();await blocked.promise;});
  const publisher=scenario.startsWith('ordinary-')?new BackupCatalogue(f.pool,f.vault,f.storage):f.catalogue;
  pending=publisher.publish(f.installation,c.reserved.id,c.metadata);void pending.catch(()=>{});
  await Promise.race([entered.promise,pending.then(()=>{throw Error('expected blocked object work');})]);
  let settled=false;const peer={...f,store:new f.api.BillingStore(f.peer)};
  change=(async()=>{
   if(changeKind==='revocation')await f.peer.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installation]);
   else if(changeKind==='key-change')await f.peer.query('UPDATE installations SET public_key=$2 WHERE id=$1',[f.installation,randomUUID()]);
   else if(changeKind==='location-change')await f.peer.query('UPDATE backup_locations SET bucket=$2 WHERE venue_id=$1',[f.venues[0],'changed-location']);
   else if(changeKind==='capture-expiry')await f.peer.query('UPDATE backup_captures SET expired_at=clock_timestamp() WHERE id=$1',[c.reserved.id]);
   else if(changeKind==='supersession')await f.peer.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=(SELECT id FROM installations WHERE venue_id=$2 AND superseded_by IS NULL) WHERE id=$1',[f.installation,f.venues[1]]);
   else{await set(peer,'registered');if(changeKind==='round-trip')await set(peer);}
  })().finally(()=>{settled=true;});void change.catch(()=>{});
  let waiting=false;for(let i=0;i<300&&!settled;i++){
   waiting=!!(await f.admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND cardinality(pg_blocking_pids(pid))>0',[f.schema+'_peer'])).rowCount;
   if(waiting)break;await delay(10);
  }
  assert.equal(waiting,false,'object work must release venue authority and installation locks');assert.equal(settled,true,'the policy change must complete during object work');await change;
  blocked.release();await assert.rejects(pending,{message:changeKind==='round-trip'||changeKind==='key-change'||changeKind==='location-change'?'backup.conflict':changeKind==='capture-expiry'?'backup.capture_expired':changeKind==='downgrade'?'backup.permission_denied':'backup.revoked'});
  assert.equal((await f.pool.query('SELECT count(*) FROM backup_points')).rows[0].count,'0');
  assert.equal((await f.pool.query('SELECT count(*) FROM backup_key_versions')).rows[0].count,'1');assert.ok(f.objects.has(c.reserved.incomingKey));assert.deepEqual(f.removed,[]);
 }finally{blocked.release();await pending?.catch(()=>{});await change?.catch(()=>{});await f.close();}
});
test('venue snapshot admitted deletion finishes before downgrade commits',async()=>{
 const f=await fixture(),entered=latch(),blocked=latch();let pending:Promise<unknown>|undefined,change:Promise<unknown>|undefined;
 try{
  await provision(f);const old=await snapshot(f,90),last=await snapshot(f,80);assert.equal(await verifyPointFixture(f.pool,f.catalogue,last.point.id),'verified');
  f.blockRemove(async()=>{entered.release();await blocked.promise;});pending=f.catalogue.cleanupOne(f.venues[0]!);void pending.catch(()=>{});await Promise.race([entered.promise,pending.then(()=>{throw Error("expected blocked object work");})]);
  let settled=false;change=set({...f,store:new f.api.BillingStore(f.peer)},'registered').finally(()=>{settled=true;});void change.catch(()=>{});
  let waiting=false;for(let i=0;i<300&&!settled;i++){
   waiting=!!(await f.admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND cardinality(pg_blocking_pids(pid))>0',[f.schema+'_peer'])).rowCount;
   if(waiting)break;await delay(10);
  }
  assert.equal(waiting,true,'downgrade must wait for admitted deletion');assert.equal(settled,false);
  blocked.release();assert.equal(await pending,old.point.id);await change;
  assert.equal(f.objects.has(old.point.objectKey),false);assert.deepEqual(f.objects.get(last.point.objectKey),last.bytes);assert.equal(await f.catalogue.cleanupOne(f.venues[0]!),null);
 }finally{blocked.release();await pending?.catch(()=>{});await change?.catch(()=>{});await f.close();}
});
test('venue concurrent snapshot publications keep the winning object and metadata together',async()=>{
 const f=await fixture(),entered=latch(),blocked=latch();
 type Outcome={point:Awaited<ReturnType<BackupCatalogue['publish']>>}|{error:unknown};
 let first:Promise<Outcome>|undefined,second:Promise<Outcome>|undefined;
 try{
  await provision(f);const c=await capture(f);let calls=0;
  f.blockPut(async()=>{if(calls++===0){entered.release();await blocked.promise;}});
  const outcome=(p:ReturnType<BackupCatalogue['publish']>):Promise<Outcome>=>p.then(point=>({point}),error=>({error}));
  first=outcome(f.catalogue.publish(f.installation,c.reserved.id,c.metadata));
  await Promise.race([entered.promise,first.then(()=>{throw Error('expected blocked first copy');})]);
  const otherBytes=Buffer.from('different encrypted archive '+c.reserved.id),otherMetadata={...c.metadata,...receipt(otherBytes)};
  f.objects.set(c.reserved.incomingKey,otherBytes);
  let settled=false;second=outcome(new BackupCatalogue(f.peer,f.vault,f.storage,mode).publish(f.installation,c.reserved.id,otherMetadata)).finally(()=>{settled=true;});
  let waiting=false;for(let i=0;i<300&&!settled;i++){
   waiting=!!(await f.admin.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND cardinality(pg_blocking_pids(pid))>0',[f.schema+'_peer'])).rowCount;
   if(waiting)break;await delay(10);
  }
  assert.ok(waiting||settled,'the second publisher must reach either admission or a publication wait');
  blocked.release();const outcomes=await Promise.all([first,second]);
  assert.equal(outcomes.filter(o=>'point' in o).length,1);assert.equal(outcomes.filter(o=>'error' in o).length,1);
  const failure=outcomes.find(o=>'error' in o);assert.ok(failure&&'error' in failure);assert.equal((failure.error as Error).message,'backup.conflict');
  const winner=outcomes.findIndex(o=>'point' in o),bytes=winner===0?c.bytes:otherBytes,metadata=winner===0?c.metadata:otherMetadata;
  assert.deepEqual(f.objects.get('snapshots/'+c.reserved.id),bytes,'a refused copy must never overwrite the admitted archive');
  const stored=(await f.pool.query('SELECT digest,size::int FROM backup_points WHERE id=$1',[c.reserved.id])).rows;
  assert.deepEqual(stored,[{digest:metadata.digest,size:metadata.size}]);assert.equal(await f.catalogue.cleanupCapture(f.venues[0]!),null);
 }finally{blocked.release();await first;await second;await f.close();}
});
test('venue snapshot publication completes with a one connection pool',async()=>{
 const f=await fixture(),single=new Pool({...f.pool.options,max:1,connectionTimeoutMillis:1000,application_name:f.schema+'_single'});
 try{
  await provision(f);const c=await capture(f),catalogue=new BackupCatalogue(single,f.vault,f.storage,mode);
  const point=await catalogue.publish(f.installation,c.reserved.id,c.metadata);
  assert.deepEqual(f.objects.get(point.objectKey),c.bytes);assert.equal(point.digest,c.metadata.digest);
  assert.equal((await f.pool.query('SELECT count(*) FROM backup_points WHERE id=$1',[c.reserved.id])).rows[0].count,'1');
 }finally{await single.end();await f.close();}
});
test('venue failed snapshot publication releases its capture for another publisher',async()=>{
 const f=await fixture();try{
  await provision(f);const c=await capture(f),failure=Error('synthetic object read failure');let fail=true;
  f.blockRead(async()=>{if(fail){fail=false;throw failure;}});
  await assert.rejects(f.catalogue.publish(f.installation,c.reserved.id,c.metadata),error=>error===failure);
  const peer=new BackupCatalogue(f.peer,f.vault,f.storage,mode);
  await assert.doesNotReject(peer.publish(f.installation,c.reserved.id,c.metadata),'a failed publication must release its capture lease');
  assert.deepEqual(f.objects.get('snapshots/'+c.reserved.id),c.bytes);
  assert.equal((await f.pool.query('SELECT count(*) FROM backup_points WHERE id=$1',[c.reserved.id])).rows[0].count,'1');
 }finally{await f.close();}
});

for(const scenario of ['403','404','size','digest','interrupted','timeout','revoked'] as const){
 test('retained snapshot lookup: '+scenario,async()=>{
  const f=await fixture();
  try{
   await provision(f);
   const {reserved,metadata,bytes}=await capture(f),key='snapshots/'+reserved.id;
   const missing=scenario==='403'||scenario==='404';
   if(!missing)f.objects.set(key,scenario==='digest'?Buffer.alloc(bytes.length):bytes);
   if(scenario==='size')metadata.size++;
   const before=new Map(f.objects),reads:string[]=[],disposed:string[]=[],writes:string[]=[];
   const storage=f.storage();
   const deadline=new PublicationDeadline(Date.now()+10_000);
   const catalogue=new BackupCatalogue(f.pool,f.vault,()=>({
    async stage(name,_streamKey,options){
     reads.push(name);
     if(name===key){
      assert.equal(options?.signal,deadline.signal);
      if(missing)throw Object.assign(Error('missing'),{$metadata:{httpStatusCode:Number(scenario)}});
      if(scenario==='interrupted')throw Error('interrupted');
      if(scenario==='timeout')throw Error('backup.cancelled');
      if(scenario==='revoked')await set(f,'registered');
     }
     return {...bufferObject(await storage.read(name)),async dispose(){disposed.push(name);}};
    },
    async putStaged(name,source){
     writes.push(name);
     return storage.put(name,Buffer.concat(await source.open().toArray()));
    },
    remove:storage.remove,
   }),mode);
   const pending=catalogue.publish(f.installation,reserved.id,metadata,undefined,deadline);
   if(missing){
    assert.equal((await pending).id,reserved.id);
    assert.deepEqual(reads,[key,reserved.incomingKey]);
    assert.deepEqual(disposed,[reserved.incomingKey]);
    assert.deepEqual(writes,[key]);
    assert.deepEqual(f.objects.get(key),bytes);
    assert.deepEqual(f.removed,[reserved.incomingKey]);
   }else{
    const message={size:'backup.object_conflict',digest:'backup.object_conflict',interrupted:'interrupted',
     timeout:'backup.cancelled',revoked:'backup.permission_denied'}[scenario];
    await assert.rejects(pending,{message});
    assert.deepEqual(reads,[key]);
    assert.deepEqual(disposed,scenario==='interrupted'||scenario==='timeout'?[]:[key]);
    assert.deepEqual(writes,[]);
    assert.deepEqual(f.objects,before);
    assert.deepEqual(f.removed,[]);
    assert.deepEqual((await f.pool.query('SELECT id FROM backup_points')).rows,[]);
   }
  }finally{await f.close();}
 });
}

for(const plan of [mode,'existing'] as const) test(plan+': a lost storage reply keeps the schedule used to create the file across a switch to daily',async()=>{
 const f=await fixture();
 try{
  await provision(f);
  const {reserved,metadata,bytes}=await capture(f),storage=f.storage();
  const schedules:boolean[]=[];
  const catalogue=new BackupCatalogue(f.pool,f.vault,()=>({
   async stage(name){
    if(!f.objects.has(name))throw Object.assign(Error('missing'),{$metadata:{httpStatusCode:404}});
    return bufferObject(await storage.read(name));
   },
   async putStaged(name,source,_key,options){
    schedules.push(options?.weekly===true);
    await storage.put(name,Buffer.concat(await source.open().toArray()));
    if(schedules.length===1)throw Error('reply lost');
    return receipt(await storage.read(name));
   },
   remove:storage.remove,
  }),plan);
  await f.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
   WHERE installation_id=$1 AND service='retained_snapshots'`,[f.installation]);
  await assert.rejects(catalogue.publish(f.installation,reserved.id,metadata),{message:'reply lost'});
  assert.deepEqual(f.objects.get('snapshots/'+reserved.id),bytes);
  await f.pool.query(`UPDATE installation_services SET configuration=configuration-'schedule'
   WHERE installation_id=$1 AND service='retained_snapshots'`,[f.installation]);
  await catalogue.publish(f.installation,reserved.id,metadata);
  assert.deepEqual((await f.pool.query('SELECT weekly FROM backup_points WHERE id=$1',[reserved.id])).rows,[{weekly:true}]);
  assert.deepEqual(schedules,plan===mode?[true]:[true,true]);
 }finally{await f.close();}
});

for(const outcome of ['revoked','recorded','commit','reused','disabled','mark-failed'])test('ordinary upload cleanup after '+outcome,async t=>{
 const f=await fixture(),report=t.mock.method(console,'error',()=>{});
 try{
  await provision(f);
  const {reserved:{id},metadata,bytes}=await capture(f),key='snapshots/'+id;
  if(outcome==='commit')await f.pool.query(`
   CREATE FUNCTION stop_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'commit interrupted'; END $$;
   CREATE CONSTRAINT TRIGGER stop_commit AFTER INSERT ON backup_points DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stop_commit()`);
  if(outcome==='mark-failed')await f.pool.query('ALTER TABLE backup_captures ADD CHECK (NOT discard_snapshot)');
  const publisher=new BackupCatalogue(f.pool,f.vault,()=>({
   async stage(){return bufferObject(bytes);},remove:f.storage().remove,
   async putStaged(name,source,_key,options){
    await f.storage().put(name,bytes);if(outcome!=='reused')options?.created?.();
    if(outcome==='recorded')await f.peer.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules)
      SELECT id,venue_id,installation_id,key_version,'snapshot',$2,$3,$4,$5,'daily',$6,'{"core":1}' FROM backup_captures WHERE id=$1`,
      [id,key,metadata.digest,metadata.size,metadata.capturedAt,metadata.sourceNodeId]);
    if(outcome!=='commit'&&outcome!=='disabled')await f.peer.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installation]);
    return source.receipt;
   },
  }));
  const fence=async()=>{if(outcome==='disabled'&&f.objects.has(key))throw new InstallationError('permission_denied');};
  await assert.rejects(publisher.publish(f.installation,id,metadata,fence),outcome==='commit'?/commit interrupted/:outcome==='disabled'?/permission_denied/:/backup.revoked/);
  assert.deepEqual(report.mock.calls.map(c=>c.arguments),outcome==='mark-failed'?[['Could not mark a refused backup for removal',id]]:[]);
  if(outcome==='recorded')await f.pool.query('UPDATE backup_captures SET discard_snapshot=true WHERE id=$1',[id]);
  assert(f.objects.has(key));
  if(outcome==='revoked'){
   await f.peer.query('UPDATE installations SET revoked_at=NULL WHERE id=$1',[f.installation]);
   await assert.rejects(publisher.publish(f.installation,id,metadata),/backup.capture_expired/);
  }else await f.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '2 days' WHERE id=$1",[id]);
  assert.equal(await publisher.cleanupCapture(f.venues[0]!),id);
  assert.equal(f.objects.has(key),!['revoked','disabled'].includes(outcome));
 }finally{await f.close();}
});
