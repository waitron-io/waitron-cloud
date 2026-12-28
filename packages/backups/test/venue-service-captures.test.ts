import {admitPointFixture} from './fixtures/verification.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {LifecycleStore,createLeaseIssuer,encodeMachine,transaction,type SignedEnvelope} from '@waitron-cloud/registration';
import {venueServiceFixture,set,trial,event} from '../../registration/test/fixtures/venue-service.ts';
import {BackupCaptures,type CaptureAction,type CaptureOptions} from '../src/captures.ts';
import {BackupCatalogue,pointKeys} from '../src/catalogue.ts';
import {BackupKeyVault} from '../src/keys.ts';
import {receipt,type StorageLocation,type StorageScope} from '../src/storage.ts';

const origin='https://capture.example.test';
async function fixture(uploadOrigin?:string,signUpload?:CaptureOptions['signUpload'],planMode:CaptureOptions['planMode']='test-venue-levels',customerSnapshotsOnly=false){
 const f=await venueServiceFixture();
 try{
  const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
  const installation=(await f.pool.query('UPDATE installations SET public_key=$2 WHERE venue_id=$1 AND superseded_by IS NULL RETURNING id',[f.venues[0],publicKey])).rows[0].id as string;
  const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
  const vault=new BackupKeyVault(randomBytes(32)),objects=new Map<string,Buffer>(),grants:{location:StorageLocation;scope:StorageScope}[]=[];
  const location={endpoint:'https://storage.example.test',bucket:'venue-'+f.venues[0],region:'local'};
  const storage=()=>({async read(k:string){const bytes=objects.get(k);if(!bytes)throw Error('NoSuchKey');return Buffer.from(bytes);},async put(k:string,bytes:Uint8Array){objects.set(k,Buffer.from(bytes));return receipt(bytes);},async remove(k:string){objects.delete(k);}});
  let wait:undefined|(()=>Promise<void>);
  const captures=new BackupCaptures(f.pool,issuer,origin,{vault,objects:storage,planMode,customerSnapshotsOnly,uploadOrigin,signUpload,async grant(l,s){grants.push({location:l,scope:s});await wait?.();return {credentials:{accessKeyId:'synthetic-access',secretAccessKey:'synthetic-secret',sessionToken:'synthetic-token'},expiresAt:new Date(Date.now()+900000).toISOString()};}});
  const catalogue=new BackupCatalogue(f.pool,vault,storage,'test-venue-levels'),legacyCatalogue=new BackupCatalogue(f.pool,vault,storage);
  function lease(expiresAt=Date.now()+3600000,environment:'test'|'production'='test'){return issuer.issue({origin,leaseId:randomUUID(),installationId:installation,venueId:f.venues[0]!,environment,publicKey,issuedAt:Date.now(),expiresAt});}
  const currentLease=lease();
  function proof(action:CaptureAction,id=randomUUID(),body:unknown={},options:{lease?:SignedEnvelope;issuedAt?:number}={}){
   const payload=encodeMachine({origin,action,installationId:installation,operationId:id,issuedAt:options.issuedAt??Date.now(),lease:JSON.stringify(options.lease??currentLease),body:JSON.stringify(body)});
   return {payload:payload.toString('base64url'),signature:sign(null,payload,key.privateKey).toString('base64url')};
  }
  return {...f,key,publicKey,installation,issuer,vault,objects,grants,location,captures,catalogue,legacyCatalogue,lease,proof,blockGrant(hook:()=>Promise<void>){wait=hook;}};
 }catch(e){await f.close();throw e;}
}
type Fixture=Awaited<ReturnType<typeof fixture>>;
async function provision(f:Fixture){await set(f);await f.catalogue.provision(f.installation,f.location);}
async function state(f:Fixture){
 const result:Record<string,unknown>={};
 for(const name of ['backup_locations','backup_key_versions','backup_points','backup_captures'])result[name]=(await f.pool.query(`SELECT to_jsonb(t) AS row FROM ${name} t ORDER BY to_jsonb(t)::text`)).rows;
 return result;
}

for(const customerSnapshotsOnly of [false,true])test(`demo capture refuses with preparation-only admission ${customerSnapshotsOnly?'on':'off'}`,async()=>{
 const f=await fixture(undefined,undefined,'existing',customerSnapshotsOnly);
 try{
  await f.legacyCatalogue.provision(f.installation,f.location);
  const account=randomUUID();
  await f.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[account]);
  await f.pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=clock_timestamp()+interval '1 month'
   WHERE id=$1`,[f.venues[0],account]);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve')),{message:'backup.permission_denied'});
  assert.equal(f.grants.length,0);
 }finally{await f.close();}
});

test('preparation capture requires the venue label as well as a signed test lease and configured storage',async()=>{
 const f=await fixture(undefined,undefined,'existing',true);
 try{
  await f.legacyCatalogue.provision(f.installation,f.location);
  const capture=randomUUID(),reserve=f.proof('backup-reserve',capture);
  await assert.rejects(f.captures.execute('backup-reserve',reserve),{code:'permission_denied'});
  assert.equal(f.grants.length,0);
  assert.deepEqual((await f.pool.query('SELECT id FROM backup_captures')).rows,[]);
  await f.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.venues[0]]);
  const reservation=await f.captures.execute('backup-reserve',reserve);
  assert.ok('incomingKey' in reservation);
  const bytes=Buffer.from('synthetic encrypted preparation archive');
  f.objects.set(reservation.incomingKey,bytes);
  const sourceNodeId=randomUUID();
  const publish=f.proof('backup-publish',capture,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId,modules:{core:1}});
  const point=await f.captures.execute('backup-publish',publish);
  assert.equal(point.venueId,f.venues[0]);
  assert.equal(point.installationId,f.installation);
  assert.ok('sourceNodeId' in point);
  assert.equal(point.sourceNodeId,sourceNodeId);
  assert.equal(point.verification,'pending');
  assert.deepEqual(f.objects.get('snapshots/'+capture),bytes);
 }finally{await f.close();}
});

test('a real box provisions storage and publishes with its signed production lease',async()=>{
 const f=await fixture(undefined,undefined,'existing',true);
 try{
  await f.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[f.venues[0]]);
  await new BackupCatalogue(f.pool,f.vault,()=>assert.fail('provision does not contact storage'),'existing',undefined,true).provision(f.installation,f.location);
  const id=randomUUID(),lease=f.lease(Date.now()+3600000,'production');
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',id)),{code:'invalid_proof'});
  const reserve=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id,{}, {lease}));
  assert.ok('incomingKey' in reserve);
  const bytes=Buffer.from('synthetic encrypted real archive');
  f.objects.set(reserve.incomingKey,bytes);
  const point=await f.captures.execute('backup-publish',f.proof('backup-publish',id,{
   ...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1},
  },{lease}));
  assert.equal(point.id,id);
  assert.equal(point.installationId,f.installation);
  assert.deepEqual(f.objects.get('snapshots/'+id),bytes);
 }finally{await f.close();}
});

// Removing preliminary authentication would expose policy errors before the signed machine boundary.
for(const action of ['backup-reserve','backup-publish'] as const)test(`venue capture ${action} authenticates before unavailable authority`,async()=>{
 const f=await fixture();try{
  const forged={...f.proof(action),signature:Buffer.alloc(64).toString('base64url')};
  await f.pool.query('DROP TABLE billing_service_authority');
  await assert.rejects(f.captures.execute(action,forged),{code:'invalid_proof'});
  assert.equal(f.grants.length,0);assert.deepEqual(await state(f),{backup_locations:[],backup_key_versions:[],backup_points:[],backup_captures:[]});
 }finally{await f.close();}
});
for(const enrolled of [false,true])test(`venue capture ${enrolled?'registered':'unenrolled'} authority refuses before provider access`,async()=>{
 const f=await fixture();try{
  await f.legacyCatalogue.provision(f.installation,f.location);await set(f,'registered',f.venues[0],enrolled);const before=await state(f);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve')),{message:'backup.permission_denied'});
  assert.equal(f.grants.length,0);assert.deepEqual(await state(f),before);
 }finally{await f.close();}
});
test('weekly publication keeps the monthly mark and a retry keeps the original schedule',async()=>{
 const f=await fixture();
 try{
  await provision(f);
  const id=randomUUID(),bytes=Buffer.from('weekly fixture');
  const reservation=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  assert.ok('incomingKey' in reservation);
  f.objects.set(reservation.incomingKey,bytes);
  const publish=f.proof('backup-publish',id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'monthly',sourceNodeId:randomUUID(),modules:{core:1}});
  await f.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
    WHERE installation_id=$1 AND service='retained_snapshots'`,[f.installation]);
  await f.captures.execute('backup-publish',publish);
  await f.pool.query(`UPDATE installation_services SET configuration=configuration-'schedule'
    WHERE installation_id=$1 AND service='retained_snapshots'`,[f.installation]);
  await f.captures.execute('backup-publish',publish);
  assert.deepEqual((await f.pool.query('SELECT weekly,retention FROM backup_points WHERE id=$1',[id])).rows,
    [{weekly:true,retention:'monthly'}]);
 }finally{await f.close();}
});
test('a public capture address changes only the signed reservation reply',async()=>{
 const f=await fixture('https://cloud.example.test');try{
  await provision(f);
  const id=randomUUID(),reservation=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  assert.ok('location' in reservation);
  assert.deepEqual(reservation.location,{...f.location,endpoint:'https://cloud.example.test'});
  assert.deepEqual(f.grants,[{location:f.location,scope:{kind:'capture',bucket:f.location.bucket,scope:'incoming/'+id}}]);
  assert.equal((await f.pool.query('SELECT endpoint FROM backup_locations WHERE venue_id=$1',[f.venues[0]])).rows[0].endpoint,f.location.endpoint);
  const bytes=Buffer.from('synthetic encrypted archive');
  f.objects.set('incoming/'+id,bytes);
  const point=await f.captures.execute('backup-publish',f.proof('backup-publish',id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}}));
  assert.equal(point.id,id);
 }finally{await f.close();}
});

const directUpload={upload:'presigned-put-v1'};
function signedUpload(location:StorageLocation,key:string){
 return {uploadUrl:new URL(location.bucket+'/'+key,location.endpoint).href,expiresAt:new Date(Date.now()+60_000).toISOString()};
}
test('snapshot exit cutoff withholds the upload URL when service ends during signing',async()=>{
 const f=await fixture(undefined,async(location,key)=>{
  await new LifecycleStore(f.peer).request({venueId:f.venues[0]!,kind:'cancel',expectedRevision:0,operationId:randomUUID(),fingerprint:'a'.repeat(64)});
  return signedUpload(location,key);
 });
 try{
  await provision(f);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',randomUUID(),directUpload)),{message:'backup.permission_denied'});
 }finally{await f.close();}
});
for(const mode of ['existing','test-venue-levels'] as const)test(`direct reserve returns an upload URL without a session exchange in ${mode} mode`,async()=>{
 const f=await fixture(undefined,async(location,key)=>({
  ...signedUpload(location,key),credentials:{accessKeyId:'fixture-only',secretAccessKey:'fixture-only',sessionToken:'fixture-only'},
 }),mode);try{
  if(mode==='existing')await f.legacyCatalogue.provision(f.installation,f.location);else await provision(f);
  const id=randomUUID(),result=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id,directUpload));
  assert.ok('uploadUrl' in result);
  assert.equal(result.uploadUrl,f.location.endpoint+'/'+f.location.bucket+'/incoming/'+id);
  assert.ok('recoveryKey' in result&&result.recoveryKey);
  assert.equal('credentials' in result,false);
  assert.equal(f.grants.length,0);
  const legacy=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  assert.ok('credentials' in legacy);
  assert.equal('uploadUrl' in legacy,false);
  assert.equal(f.grants.length,1);
 }finally{await f.close();}
});
for(const [mode,change] of [['test-venue-levels','permission'],['test-venue-levels','location'],['existing','location']] as const)
test(`direct reserve withholds the URL when ${change} changes during signing in ${mode} mode`,async()=>{
 const f=await fixture(undefined,async(location,key)=>{
  if(change==='permission'){
   const peer={...f,store:new f.api.BillingStore(f.peer)};
   await set(peer,'registered');await set(peer);await provision(f);
  }else await f.peer.query('UPDATE backup_locations SET bucket=$2 WHERE venue_id=$1',[f.venues[0],'different-bucket']);
  return signedUpload(location,key);
 },mode);
 try{
  if(mode==='existing')await f.legacyCatalogue.provision(f.installation,f.location);else await provision(f);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',randomUUID(),directUpload)),{message:'backup.conflict'});
 }finally{await f.close();}
});
test('direct reserve refuses an empty upload address',async()=>{
 const f=await fixture(undefined,async(location,key)=>({...signedUpload(location,key),uploadUrl:''}));try{
  await provision(f);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',randomUUID(),directUpload)),{message:'backup.storage_grant'});
 }finally{await f.close();}
});
test('direct reserve refuses an upload address valid for more than 900 seconds',async(t)=>{
 const f=await fixture(undefined,async(location,key)=>({...signedUpload(location,key),expiresAt:new Date(Date.now()+901_000).toISOString()}));try{
  await provision(f);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',randomUUID(),directUpload)),{message:'backup.storage_grant'});
 }finally{await f.close();}
});
test('the HTTPS upload proxy refuses the opt-in before requesting a grant',async()=>{
 const f=await fixture('https://cloud.example.test',async()=>{assert.fail('proxy must not sign');});try{
  await provision(f);
  await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',randomUUID(),directUpload)),{message:'backup.invalid_metadata'});
  assert.equal(f.grants.length,0);
 }finally{await f.close();}
});

for(const level of ['connected','hosted'] as const)test(`venue ${level} capture grants keep their original keys and exact scope`,async()=>{
 const f=await fixture();try{
  await set(f,level);await f.catalogue.provision(f.installation,f.location);const id=randomUUID();
  const first=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));assert.ok('recoveryKey' in first);
  assert.equal(first.id,id);assert.equal(first.venueId,f.venues[0]);assert.equal(first.keyVersion,1);assert.equal(first.incomingKey,'incoming/'+id);
  assert.equal(first.recoveryKey,(await transaction(f.pool,c=>pointKeys(c,f.vault,f.venues[0]!,1))).recoveryKey);
  assert.deepEqual(f.grants,[{location:f.location,scope:{kind:'capture',bucket:f.location.bucket,scope:'incoming/'+id}}]);
  await f.catalogue.rotate(f.installation);const replay=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));assert.ok('recoveryKey' in replay);
  assert.equal(replay.recoveryKey,first.recoveryKey);assert.equal(replay.keyVersion,1);assert.equal((await f.pool.query('SELECT count(*) FROM backup_captures')).rows[0].count,'1');
  const bytes=Buffer.from('synthetic encrypted archive'),metadata={...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}};
  f.objects.set(first.incomingKey,bytes);const point=await f.captures.execute('backup-publish',f.proof('backup-publish',id,metadata));
  assert.equal(point.id,id);assert.equal('recoveryKey' in point,false);assert.equal('credentials' in point,false);assert.deepEqual(f.objects.get('snapshots/'+id),bytes);
  assert.equal((await f.pool.query('SELECT service_plan FROM organisations WHERE id=$1',[f.scope.organisationId])).rows[0].service_plan,'free');
 }finally{await f.close();}
});

// Rechecking only the current paid level misses a new generation or a changed storage destination.
for(const change of ['round-trip','trial-extension','location','revocation','key','capture-expiry','lease-expiry','proof-expiry'] as const)test(`venue capture grant wait rejects ${change} without returning credentials`,async(t)=>{
 const f=await fixture();try{
  if(change==='trial-extension')await trial(f);else await set(f);
  await f.catalogue.provision(f.installation,f.location);
  const id=randomUUID(),now=Date.now(),proof=f.proof('backup-reserve',id,{},change==='lease-expiry'?{lease:f.lease(now+30000)}:change==='proof-expiry'?{issuedAt:now-59000}:{});
  const before=await state(f);let clock:ReturnType<typeof t.mock.method>|undefined;
  f.blockGrant(async()=>{
   const peer={...f,store:new f.api.BillingStore(f.peer)};
   if(change==='round-trip'){await set(peer,'registered');await set(peer);await f.catalogue.provision(f.installation,f.location);}
   else if(change==='trial-extension'){
    const end=(await f.store.history(f.scope,f.venues[0])).trials[0]!.endsOn;
    await peer.store.execute(f.scope,event(),{type:'extend_trial',venueId:f.venues[0],level:'connected',expectedEnd:end});
   }else if(change==='location')await f.peer.query('UPDATE backup_locations SET bucket=$2 WHERE venue_id=$1',[f.venues[0],'different-bucket']);
   else if(change==='revocation')await f.peer.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[f.installation]);
   else if(change==='key')await f.peer.query('UPDATE installations SET public_key=$2 WHERE id=$1',[f.installation,generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url')]);
   else if(change==='capture-expiry')await f.peer.query('UPDATE backup_captures SET expired_at=clock_timestamp() WHERE id=$1',[id]);
   else clock=t.mock.method(Date,'now',()=>now+(change==='lease-expiry'?30001:2000));
  });
  const expected=change==='revocation'?'backup.revoked':change==='capture-expiry'?'backup.capture_expired':change==='key'||change==='lease-expiry'||change==='proof-expiry'?'invalid_proof':'backup.conflict';
  try{await assert.rejects(f.captures.execute('backup-reserve',proof),{message:expected});}finally{clock?.mock.restore();}
  assert.equal(f.grants.length,1);const after=await state(f);assert.deepEqual(after.backup_key_versions,before.backup_key_versions);assert.deepEqual(after.backup_points,[]);assert.equal(f.objects.size,0);
 }finally{await f.close();}
});
test('venue capture provider failure preserves one retryable reservation',async()=>{
 const f=await fixture();try{
  await provision(f);const id=randomUUID(),failure=Error('synthetic grant outage');
  f.blockGrant(async()=>{throw failure;});await assert.rejects(f.captures.execute('backup-reserve',f.proof('backup-reserve',id)),e=>e===failure);
  const before=await state(f);f.blockGrant(async()=>{});const result=await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  assert.equal(result.id,id);assert.deepEqual(await state(f),before);assert.equal(f.grants.length,2);
 }finally{await f.close();}
});

test('a signed publish cannot start a copy after its proof has only five seconds left',async()=>{
 const f=await fixture();try{
  await provision(f);const id=randomUUID();
  await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  const bytes=Buffer.from('staged encrypted backup'),metadata={...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}};
  f.objects.set('incoming/'+id,bytes);
  await assert.rejects(f.captures.execute('backup-publish',f.proof('backup-publish',id,metadata,{issuedAt:Date.now()-56000})),{message:'backup.unavailable'});
  assert.deepEqual([...f.objects.keys()],['incoming/'+id]);
  assert.deepEqual((await state(f)).backup_points,[]);
  const point=await f.captures.execute('backup-publish',f.proof('backup-publish',id,metadata));
  assert.equal(point.id,id);
  assert.deepEqual(f.objects.get('snapshots/'+id),bytes);
 }finally{await f.close();}
});

test('signed publication runs out of time while another connection holds the capture lock',async()=>{
 const f=await fixture(), locker=await f.peer.connect();
 let pending:Promise<unknown>|undefined;
 try{
  await provision(f);const id=randomUUID(), lock='snapshot-publication:'+id;
  await f.captures.execute('backup-reserve',f.proof('backup-reserve',id));
  const bytes=Buffer.from('staged encrypted backup'),metadata={...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}};
  f.objects.set('incoming/'+id,bytes);
  await locker.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[lock]);
  pending=f.captures.execute('backup-publish',f.proof('backup-publish',id,metadata,{issuedAt:Date.now()-53500}));
  const refused=assert.rejects(Promise.race([pending,delay(3000,undefined,{ref:false}).then(()=>{throw Error('capture lock still waiting');})]),{message:'backup.cancelled'});
  void refused.catch(()=>{});
  const isWaiting=async()=>!!(await f.admin.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[f.schema])).rowCount;
  let waiting=await isWaiting();
  for(let n=0;n<40&&!waiting;n++){await delay(25);waiting=await isWaiting();}
  assert.equal(waiting,true,'publication must reach the held lock before its budget expires');
  await refused;
  for(let n=0;n<40&&waiting;n++){waiting=await isWaiting();if(waiting)await delay(25);}
  assert.equal(waiting,false,'the expired server-side lock wait must end while the holder still owns the lock');
  assert.deepEqual((await state(f)).backup_points,[]);
  assert.deepEqual([...f.objects.keys()],['incoming/'+id]);
  await locker.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock]);
  assert.equal((await f.captures.execute('backup-publish',f.proof('backup-publish',id,metadata))).id,id);
 }finally{locker.release(true);await pending?.catch(()=>{});await f.close();}
});

test('only a weekly file of this box is checked, including while its verdict is pending',async()=>{
 const f=await fixture();
 try{
  await provision(f);
  const bytes=Buffer.from('weekly'),listed:string[]=[];
  const catalogue=new BackupCatalogue(f.pool,f.vault,()=>({
   async newestUpload(key:string){listed.push(key);return f.objects.has(key)?new Date():undefined;},
   async read(){throw Error();},async put(){throw Error();},async remove(){throw Error();},
  }),'test-venue-levels');
  const check=(id:string)=>catalogue.weeklyPresence(f.installation,id);
  const id=randomUUID(),capture=await f.catalogue.reserveCapture(f.installation,id);
  f.objects.set(capture.incomingKey,bytes);
  await f.catalogue.publish(f.installation,id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
  assert.equal(await check(randomUUID()),'unknown');
  assert.equal(await check(id),'unknown');
  assert.deepEqual(listed,[]);
  await f.pool.query('UPDATE backup_points SET weekly=true WHERE id=$1',[id]);
  assert.equal(await check(id),'unknown');
  assert.deepEqual(listed,['snapshots/'+id]);
  f.objects.clear();
  assert.equal(await check(id),'gone');
  await admitPointFixture(f.pool,id,'invalid','archive_invalid');
  assert.equal(await check(id),'failed');
  await f.pool.query('UPDATE backup_points SET deleting=true,ordered_at=now() WHERE id=$1',[id]);
  assert.equal(await check(id),'unknown');
  await f.pool.query('UPDATE backup_points SET deleted_at=now() WHERE id=$1',[id]);
  assert.equal(await check(id),'gone');
  assert.equal(listed.length,2);
 }finally{await f.close();}
});
