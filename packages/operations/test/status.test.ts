import {observeSetup} from '../../registration/test/fixtures/setup-waits.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import {database} from '../../account-http/test/fixtures.ts';
import {operationsStatus} from '../src/status.ts';

let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});
after(async()=>db?.close());
beforeEach(async context=>{
 await observeSetup(db.pool,async observation=>{
 observation.mark('reset-schema');
 await resetSchema(db.pool);
 observation.mark('reconciliation-update');
 await db.pool.query('UPDATE usage_reconciliation_sources SET last_attempted_at=clock_timestamp(),caught_up_at=clock_timestamp()');
 },{signal:context.signal});
});

async function healthServer(handler:(request:import('node:http').IncomingMessage,response:import('node:http').ServerResponse)=>void){
 const server=createServer(handler);await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
 const address=server.address();assert.ok(address&&typeof address!=='string');
 return {url:`http://127.0.0.1:${address.port}`,closeConnections:()=>server.closeAllConnections(),close:()=>new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}
const healthy=()=>healthServer((request,response)=>{
 response.setHeader('content-type','application/json');
 if(request.url==='/api/health/live')response.end('{"status":"live"}');
 else if(request.url==='/api/health/ready')response.end('{"status":"ready"}');
 else{response.statusCode=404;response.end();}
});

test('empty configured system is ready and reports each evidence class without tenant labels',async()=>{
 const server=await healthy();try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(snapshot.version,1);assert.equal(snapshot.state,'ready');assert.equal(snapshot.ready,true);
  assert.deepEqual(Object.fromEntries(Object.entries(snapshot.components).map(([name,value])=>[name,[value.state,value.code]])),{
   controlApi:['ready','ready'],monitoring:['ready','no_targets'],email:['ready','empty'],backups:['ready','no_jobs'],
   remoteConfiguration:['ready','no_targets'],gateways:['ready','no_targets'],storage:['ready','no_targets'],usage:['ready','current'],
  });
  assert.equal(JSON.stringify(snapshot).includes('DATABASE_URL'),false);
 }finally{await server.close();}
});

test('configured venues without a scheduled monitor are unknown instead of absent',async()=>{
 await configuredVenue();
 const server=await healthy();try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(snapshot.components.monitoring.venues,1);
  assert.equal(snapshot.components.monitoring.unknown,1);
  assert.equal(snapshot.components.monitoring.state,'degraded');
  assert.equal(snapshot.components.monitoring.code,'evidence_stale');
 }finally{await server.close();}
});

test('historical terminal email failures remain counted without degrading current delivery',async()=>{
 await db.pool.query(`INSERT INTO email_outbox(id,kind,status,expires_at,attempts,failures,last_error,finished_at)
  VALUES($1,'password_changed','failed',clock_timestamp()+interval '1 hour',8,8,'attempts_exhausted',clock_timestamp())`,[randomUUID()]);
 const server=await healthy();try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(snapshot.components.email.counts.failed,1);
  assert.equal(snapshot.components.email.backlogged,0);
  assert.equal(snapshot.components.email.state,'ready');
  assert.equal(snapshot.components.email.code,'current');
 }finally{await server.close();}
});

test('open incidents remain degraded when their configured targets disappear',async()=>{
 const target=await configuredVenue();
 await db.pool.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,'disconnected','open',1)",[target.venue]);
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[target.installation]);
 const server=await healthy();try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(snapshot.components.monitoring.venues,0);
  assert.equal(snapshot.components.monitoring.incidents,1);
  assert.equal(snapshot.components.monitoring.state,'degraded');
  assert.equal(snapshot.components.monitoring.code,'incidents_open');
 }finally{await server.close();}
});

async function configuredVenue(){
 const organisation=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID(),cell=randomUUID();
 await db.pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[organisation,'Private operator fixture']);
 await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Private business','ES')",[business,organisation]);
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,organisation,business]);
 await db.pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'private-installation-key')",[installation,venue]);
 await db.pool.query("INSERT INTO installation_services(installation_id,service,state) VALUES($1,'remote_access','ready'),($1,'continuous_backup','ready'),($1,'retained_snapshots','ready')",[installation]);
 await db.pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','private.example.test',81,'private-cell-key','private.gateway.test:51820')",[cell]);
 await db.pool.query("INSERT INTO remote_country_zones(country,environment,suffix) SELECT country,environment,min(suffix) FROM remote_cells GROUP BY country,environment ON CONFLICT(country,environment) DO NOTHING");
 await db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.60.81.2','private-peer-key',51820)",[venue,installation,cell]);
 await db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES('private-staff.example.test',$1,'staff','private-staff.example.test'),('private-public.example.test',$1,'public','private-public.example.test')",[venue]);
 await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://private-storage.test','private-bucket','local')",[venue,installation]);
 return {organisation,business,venue,installation,cell};
}

test('due work, parked jobs, stale gateway/storage evidence and stale reconciliation are actionable',async()=>{
 const target=await configuredVenue(),monitor=randomUUID(),email=randomUUID();
 await db.pool.query("INSERT INTO venue_monitors(venue_id,next_check_at,checked_at) VALUES($1,clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '10 minutes')",[target.venue]);
 await db.pool.query("INSERT INTO venue_incidents(id,venue_id,kind,status,revision) VALUES($1,$2,'disconnected','open',1)",[monitor,target.venue]);
 await db.pool.query("INSERT INTO email_outbox(id,kind,key_id,payload,created_at,expires_at,available_at) VALUES($1,'password_changed','test',$2,clock_timestamp()-interval '10 minutes',clock_timestamp()+interval '1 hour',clock_timestamp()-interval '10 minutes')",[email,Buffer.from('private-email-payload')]);
 await db.pool.query("INSERT INTO backup_jobs(kind,venue_id,target_id,status,attempts,last_error) VALUES('retention',$1,$1,'failed',8,'attempts_exhausted')",[target.venue]);
 await db.pool.query("INSERT INTO remote_configuration_jobs(kind,target_id,desired_digest,status,attempts,last_error) VALUES('route',$1,$2,'failed',8,'private-internal-error')",[target.cell,'0'.repeat(64)]);
 await db.pool.query("UPDATE usage_reconciliation_sources SET caught_up_at=clock_timestamp()-interval '10 minutes'");
 const server=await healthy();try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(snapshot.state,'unready');assert.equal(snapshot.ready,false);
  assert.deepEqual([snapshot.components.monitoring.state,snapshot.components.email.state,snapshot.components.backups.state,
   snapshot.components.remoteConfiguration.state,snapshot.components.gateways.state,snapshot.components.storage.state,snapshot.components.usage.state],
  ['degraded','degraded','unready','unready','degraded','degraded','degraded']);
  assert.equal(snapshot.components.gateways.missing,2);assert.equal(snapshot.components.storage.missing,1);
  const encoded=JSON.stringify(snapshot);
  for(const secret of ['Private operator fixture','Private business','private-installation-key','private.example.test','private-cell-key','private.gateway.test','private-peer-key','private-staff.example.test','private-public.example.test','private-storage.test','private-bucket','private-email-payload','private-internal-error'])assert.equal(encoded.includes(secret),false,secret);
 }finally{await server.close();}
});

test('control API redirects, oversized replies and timeouts fail closed with stable diagnostics',async()=>{
 const cases:Array<{handler:Parameters<typeof healthServer>[0];timeout?:number}>=[
  {handler:(_request,response)=>{response.statusCode=302;response.setHeader('location','https://private.example/redirect');response.end();}},
  {handler:(_request,response)=>{response.end('x'.repeat(1025));}},
  {handler:()=>{},timeout:25},
 ];
 for(const fixture of cases){const server=await healthServer(fixture.handler);try{
  const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url,probeTimeoutMs:fixture.timeout??200});
  assert.equal(snapshot.components.controlApi.state,'unready');assert.equal(snapshot.components.controlApi.code,'unavailable');
  assert.equal(snapshot.ready,false);assert.equal(JSON.stringify(snapshot).includes('private.example'),false);
 }finally{await server.close();}}
});

test('rejected health responses close unfinished response streams',async()=>{
 for(const fixture of [{status:503},{status:200,length:'1025'}]){
  let closed!:()=>void;
  const responseClosed=new Promise<void>(resolve=>{closed=resolve;});
  const server=await healthServer((_request,response)=>{
   response.on('close',closed);response.statusCode=fixture.status;
   response.setHeader('content-type','application/json');
   if(fixture.length)response.setHeader('content-length',fixture.length);
   response.write('{');
  });
  try{
   const snapshot=await operationsStatus(db.pool,{controlApiUrl:server.url,probeTimeoutMs:20});
   assert.equal(snapshot.components.controlApi.state,'unready');
   await Promise.race([responseClosed,new Promise<never>((_resolve,reject)=>setTimeout(()=>reject(new Error('rejected response stream remained open')),100))]);
  }finally{server.closeConnections();await server.close();}
 }
});

async function storedSnapshot(){
 const target=await configuredVenue(),point=randomUUID();
 await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')",[target.venue]);
 await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[point,target.venue,target.installation]);
 await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,10,clock_timestamp(),'daily',$5,'{\"core\":1}','verified')",[point,target.venue,target.installation,'a'.repeat(64),randomUUID()]);
 return point;
}

test('storage follows each installation’s schedule unless explicitly overridden',async()=>{
 const point=await storedSnapshot(),{admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 const server=await healthy();try{
  const counts=async(snapshotStaleSeconds?:number)=>{
   const {healthy,stale}=(await operationsStatus(db.pool,{controlApiUrl:server.url,snapshotStaleSeconds})).components.storage;
   return [healthy,stale];
  };
  const age=async(hours:number)=>{
   await db.pool.query("UPDATE backup_points SET captured_at=clock_timestamp()-$2*interval '1 hour' WHERE id=$1",[point,hours]);
   await admitPointFixture(db.pool,point);
  };
  await db.pool.query(`UPDATE installation_services SET configuration='{"schedule":"weekly"}' WHERE service='retained_snapshots'`);
  await age(144);
  assert.deepEqual(await counts(),[1,0]);
  assert.deepEqual(await counts(172800),[0,1]);
  await age(191);
  assert.deepEqual(await counts(),[1,0]);
  await age(193);
  assert.deepEqual(await counts(),[0,1]);
  assert.deepEqual(await counts(864000),[1,0]);
  await age(144);
  await db.pool.query("UPDATE installation_services SET configuration='{}' WHERE service='retained_snapshots'");
  assert.deepEqual(await counts(),[0,1]);
 }finally{await server.close();}
});

test('legacy_rows_never_drive_default_or_healthy: operations storage requires current evidence',async()=>{
 const point=await storedSnapshot();
 const server=await healthy();try{
  let storage=(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.storage;
  assert.equal(storage.healthy,0);assert.equal(storage.pending,1);assert.equal(storage.code,'verification_pending');
  const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');await admitPointFixture(db.pool,point);
  storage=(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.storage;
  assert.equal(storage.healthy,1);assert.equal(storage.code,'current');
  await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
  storage=(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.storage;
  assert.equal(storage.healthy,0);assert.equal(storage.pending,1);
 }finally{await server.close();}
});

test('scheduled operator mail becomes backlogged only after its scheduled time and warning period',async()=>{
 const id=randomUUID(),server=await healthy();
 try{
  await db.pool.query(`INSERT INTO email_outbox(id,kind,key_id,payload,created_at,expires_at,available_at,operator_alert_at)
   VALUES($1,'operator_notice','test',$2,now()-interval '1 hour',now()+interval '1 day',now()+interval '10 minutes',now()+interval '10 minutes')`,
   [id,Buffer.from('synthetic')]);
  const backlog=async()=>(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.email.backlogged;
  const waiting=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(waiting.components.email.backlogged,0);
  const age=Date.parse(waiting.checkedAt)-Date.parse(waiting.components.email.oldestPendingAt!);
  assert.ok(age>=0&&age<300000,`waiting mail age ${age}`);
  await db.pool.query("UPDATE email_outbox SET available_at=now()-interval '1 minute',operator_alert_at=now()-interval '1 minute' WHERE id=$1",[id]);
  assert.equal(await backlog(),0);
  await db.pool.query("UPDATE email_outbox SET available_at=now()-interval '6 minutes',operator_alert_at=now()-interval '6 minutes' WHERE id=$1",[id]);
  assert.equal(await backlog(),1);
 }finally{await server.close();}
});

test('a copy its owner deleted counts for storage only if it had passed its check',async()=>{
 const target=await configuredVenue(),{admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')",[target.venue]);
 const copy=async(minutes:number,outcome:'passed'|'invalid')=>{
  const id=randomUUID();await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[id,target.venue,target.installation]);
  await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,10,clock_timestamp()-$6*interval '1 minute','daily',$5,'{\"core\":1}')",[id,target.venue,target.installation,'a'.repeat(64),randomUUID(),minutes]);
  await admitPointFixture(db.pool,id,outcome,outcome==='passed'?'none':'archive_invalid');return id;
 };
 const remove=(id:string,ordered:boolean)=>db.pool.query('UPDATE backup_points SET deleting=true,deleted_at=clock_timestamp(),ordered_at=CASE WHEN $2 THEN clock_timestamp() END WHERE id=$1',[id,ordered]);
 const server=await healthy();try{
  const code=async()=>(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.storage.code;
  const only=await copy(3,'passed');assert.equal(await code(),'current');
  await remove(only,false);assert.equal(await code(),'snapshot_missing');await remove(only,true);assert.equal(await code(),'current');
  await remove(await copy(2.5,'invalid'),true);assert.equal(await code(),'current','the owner deleted the failed one');
  const older=await copy(2,'invalid'),bad=await copy(1,'invalid');assert.equal(await code(),'verification_failed');
  await remove(bad,true);assert.equal(await code(),'verification_failed','the one left failed too');
  await remove(await copy(0,'passed'),true);assert.equal(await code(),'current');await remove(older,true);assert.equal(await code(),'current');
  await db.pool.query("UPDATE backup_points SET captured_at=captured_at-interval '10 days'");assert.equal(await code(),'snapshot_stale');
 }finally{await server.close();}
});

test('an ordered copy marked verified never makes storage current once its check no longer counts',async()=>{
 const target=await configuredVenue(),{admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')",[target.venue]);
 const copy=async(minutes:number,verification='pending')=>{
  const id=randomUUID();await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[id,target.venue,target.installation]);
  await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,10,clock_timestamp()-$6*interval '1 minute','daily',$5,'{\"core\":1}',$7)",[id,target.venue,target.installation,'a'.repeat(64),randomUUID(),minutes,verification]);return id;
 };
 const order=(id:string)=>db.pool.query('UPDATE backup_points SET deleting=true,ordered_at=clock_timestamp() WHERE id=$1',[id]);
 const server=await healthy();try{
  const storage=async()=>{const {state,code,healthy}=(await operationsStatus(db.pool,{controlApiUrl:server.url})).components.storage;return [state,code,healthy];};
  const legacy=await copy(4,'verified');assert.deepEqual(await storage(),['degraded','verification_pending',0]);
  await order(legacy);assert.deepEqual(await storage(),['degraded','snapshot_missing',0],'no evidence');
  const checked=[await copy(3),await copy(2),await copy(1)];for(const id of checked)await admitPointFixture(db.pool,id);
  await order(checked[2]!);assert.deepEqual(await storage(),['ready','current',1]);
  await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');assert.deepEqual(await storage(),['degraded','verification_pending',0]);
  await order(checked[1]!);assert.deepEqual(await storage(),['degraded','verification_pending',0]);
  await order(checked[0]!);assert.deepEqual(await storage(),['degraded','snapshot_missing',0]);
  await db.pool.query('UPDATE backup_verification_policy SET revision=revision-1,release_ready=false');assert.deepEqual(await storage(),['degraded','snapshot_missing',0]);
 }finally{await server.close();}
});

for(const kind of ['disconnected','snapshot_stale','verification_failed'])test('Cloud monitoring stays ready for a production restaurant with '+kind,async()=>{
 const target=await configuredVenue();
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[target.venue]);
 await db.pool.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,$2,'open',1)",[target.venue,kind]);
 const server=await healthy();try{
  const {components}=await operationsStatus(db.pool,{controlApiUrl:server.url});
  assert.equal(components.monitoring.incidents,0);
  assert.equal(components.monitoring.state,'ready');
 }finally{await server.close();}
});
