import {switchPreparationVenue} from '../../registration/src/pairing.ts';
import {transaction} from '@waitron-cloud/registration';
import {copy} from '../../backups/test/fixtures/backup-copy.ts';
import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {Pool} from 'pg';
import {BackupCatalogue,type StageMonth} from '../../backups/src/catalogue.ts';
import {bufferObject,receipt,stageReadable,type StageOptions} from '../../backups/src/object-transfer.ts';
import {anotherCopy,recoveryFixture} from '../../backups/test/fixtures/recovery-v2.ts';
import {verifyPointFixture} from '../../backups/test/fixtures/verification.ts';
import {BackupKeyVault} from '../../backups/src/keys.ts';
import {serve,type HttpBindings} from '@hono/node-server';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {request as httpRequest,type IncomingMessage} from 'node:http';
import {buffer} from 'node:stream/consumers';
import type {AddressInfo} from 'node:net';
import {join} from 'node:path';
import {PassThrough,Readable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {after,before,beforeEach,test,type TestContext} from 'node:test';
import {createLeaseIssuer,LifecycleStore,SignupStore,RegistrationStore,type PlanMode} from '@waitron-cloud/registration';
import {createAccountApp} from '../src/app.ts';
import {database,completeEmailProof,emailLoginPolicy} from './fixtures.ts';
const bindings={incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings;
const origin='https://cloud.example.test',password='A sufficiently long test password';
let db:Awaited<ReturnType<typeof database>>,app:ReturnType<typeof createAccountApp>,cookie:string,csrf:string;
let venues:{venueId:string;installationId:string}[];
function request(body:unknown,headers:Record<string,string>={},path='/api/account/backups/list',method='POST'){
 return app.request(origin+path,{method,headers:{'content-type':'application/json',origin,cookie,'x-csrf-token':csrf,...headers},...(method==='POST'?{body:JSON.stringify(body)}:{})},bindings);
}
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]}});
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
 const owner=await signup.complete(mail.token,{password,organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'}),registration=new RegistrationStore(db.pool);venues=[];
 for(let i=0;i<2;i++){
  const binding={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  await registration.start(binding);await registration.approveCloud(binding,owner.accountId);await registration.approveLocal(binding,randomUUID());const v=await registration.complete(binding);venues.push(v);
  await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://secret-store.test',$3,'local')",[v.venueId,v.installationId,'private-'+i]);
  await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'private-sealed-key')",[v.venueId]);
 }
 const login=await completeEmailProof(db,await app.request(origin+'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:'owner@example.test',password})},bindings),body=>app.request(origin+'/api/account/login/email',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)},bindings));assert.equal(login.status,200);cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');csrf=/__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!;
});
async function point(venue=venues[0]!,capturedAt='2026-01-31T12:00:00.000Z',verification='pending',retention='daily'){
 const id=randomUUID();await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at) VALUES($1,$2,$3,1,$4)',[id,venue.venueId,venue.installationId,capturedAt]);
 await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$4,$5,100,$6,$7,$8,'{}',$9)",[id,venue.venueId,venue.installationId,'snapshots/'+id,'a'.repeat(64),capturedAt,retention,randomUUID(),verification]);return id;
}
test('catalogue uses live owner authority and exact browser proof without renewing the session',async()=>{
 const body={venueId:venues[0]!.venueId};
 for(const headers of [{cookie:''},{origin:'https://wrong.test'},{'x-csrf-token':'wrong'}] as Record<string,string>[])assert.ok([401,403].includes((await request(body,headers)).status));
 assert.equal((await request(body,{},undefined,'GET')).status,405);
 assert.equal((await request({...body,extra:'x'})).status,400);assert.equal((await request({venueId:'bad'})).status,400);
 assert.equal((await request({venueId:randomUUID()})).status,403);
 const before=(await db.pool.query('SELECT last_seen_at FROM cloud_sessions')).rows;
 const response=await request(body);assert.equal(response.status,200);assert.deepEqual((await response.json()).points,[]);
 assert.deepEqual((await db.pool.query('SELECT last_seen_at FROM cloud_sessions')).rows,before);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');assert.equal((await request(body)).status,403);
 await db.pool.query('DELETE FROM organisation_memberships');assert.equal((await request(body)).status,403);
});
test('one answer brings up to 400 backups; pages after it preserve equal timestamp ordering and never return another venue',async()=>{
 const ids:string[]=[];
 for(const count of [51,400]){
  while(ids.length<count)ids.push(await point());
  const whole=await (await request({venueId:venues[0]!.venueId})).json();assert.equal(whole.points.length,count);assert.equal(whole.nextCursor,null);
 }
 while(ids.length<402)ids.push(await point());const foreign=await point(venues[1]!);
 const response=await request({venueId:venues[0]!.venueId});assert.equal(response.status,200);const page=await response.json();assert.equal(page.points.length,400);assert.ok(page.nextCursor);
 await db.pool.query('UPDATE backup_points SET deleting=true,deleted_at=clock_timestamp() WHERE id=$1',[page.points.at(-1).id]);
 const second=await (await request({venueId:venues[0]!.venueId,cursor:page.nextCursor})).json();assert.equal(second.points.length,2);assert.equal(second.nextCursor,null);
 assert.deepEqual([...page.points,...second.points].map(p=>p.id),ids.sort().reverse());assert(!JSON.stringify(page).includes(foreign));
 const forged=Buffer.from(JSON.stringify([venues[0]!.venueId,foreign])).toString('base64url');assert.equal((await request({venueId:venues[0]!.venueId,cursor:forged})).status,400);
 assert.equal((await request({venueId:venues[1]!.venueId,cursor:page.nextCursor})).status,400);
 assert.equal((await request({venueId:venues[0]!.venueId,cursor:'broken'})).status,400);
 assert.deepEqual(Object.keys(page.points[0]).sort(),['id','capturedAt','verification','retention','expiresAt','protection'].sort());
 assert(!JSON.stringify(page).includes('snapshots/'));assert(!JSON.stringify(page).includes('private-'));
});
test('retention protection follows the latest check, apart from active recovery',async()=>{
 const old=await point(undefined,'2025-01-01T12:00:00.000Z','failed'),latest=await point(undefined,'2026-01-31T12:00:00.000Z','verified','monthly'),recovering=await point(undefined,'2026-01-01T12:00:00.000Z');
 await db.pool.query("INSERT INTO backup_verifications(id,point_id,digest,verifier,outcome) VALUES($1,$2,$3,'fixture','verified')",[randomUUID(),old,'a'.repeat(64)]);
 await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[old]);
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');await admitPointFixture(db.pool,old,'invalid','archive_invalid');
 const account=(await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id;
 await db.pool.query("INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode) VALUES($1,$2,$3,$4,'fixture-key','failure')",[randomUUID(),venues[0]!.venueId,recovering,account]);
 for(const state of ['deleting','deleted_at']){const id=await point();await db.pool.query(`UPDATE backup_points SET ${state}=${state==='deleting'?'true':'clock_timestamp()'} WHERE id=$1`,[id]);}
 const continuous=await point();await db.pool.query("UPDATE backup_points SET kind='continuous' WHERE id=$1",[continuous]);
 const r=await request({venueId:venues[0]!.venueId});assert.equal(r.status,200);const page=await r.json();assert.equal(page.points.length,3);assert.equal(page.defaultPointId,null);assert.equal(page.continuousRecovery,null);
 assert.equal(page.points.find((p:{id:string})=>p.id===old).protection,null);assert.equal(page.points.find((p:{id:string})=>p.id===latest).protection,'fallback');assert.equal(page.points.find((p:{id:string})=>p.id===old).verification,'failed');assert.equal(page.points.find((p:{id:string})=>p.id===recovering).protection,'recovery');assert.equal(page.points.find((p:{id:string})=>p.id===latest).expiresAt,'2027-01-31T12:00:00.000Z');
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second'");
 assert.equal((await (await request({venueId:venues[0]!.venueId})).json()).points.find((p:{id:string})=>p.id===recovering).protection,null);
});

test('another organisation is refused even with a valid session and a known venue identifier',async()=>{
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('other@example.test');const row=(await db.pool.query("SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1")).rows[0],mail=db.outbox.open(row);assert('token' in mail);
 const other=await signup.complete(mail.token,{password,organisationName:'Luna',legalBusinessName:'Luna SL',countryCode:'ES'});
 const r=new RegistrationStore(db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:other.organisationId,legalBusinessId:other.legalBusinessId};await r.start(b);await r.approveCloud(b,other.accountId);await r.approveLocal(b,randomUUID());const foreign=await r.complete(b);
 assert.equal((await request({venueId:foreign.venueId})).status,403);
});
test('catalogue limits persist across API processes',async()=>{
 for(let n=0;n<30;n++){
  assert.equal((await request({venueId:venues[0]!.venueId})).status,200);
  app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.secondPool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]}});
 }
 const limited=await request({venueId:venues[0]!.venueId});assert.equal(limited.status,429);assert(Number(limited.headers.get('retry-after'))>0);
});

test('published retention dates match cleanup across database time zones and daylight-saving changes',async()=>{
 const anchor=await point(undefined,'2020-01-01T12:00:00.000Z','verified');
 await db.pool.query("INSERT INTO backup_verifications(id,point_id,digest,verifier,outcome) VALUES($1,$2,$3,'fixture','verified')",[randomUUID(),anchor,'a'.repeat(64)]);
 const madrid=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema} -c timezone=Europe/Madrid`});
 const cleanup=new BackupCatalogue(madrid,new BackupKeyVault(Buffer.alloc(32)),()=>({async read(){throw Error('not used');},async put(){throw Error('not used');},async remove(){}}));
 try{
  for(const [retention,date] of [['daily','2026-03-01T12:00:00.000Z'],['monthly','2026-03-29T00:30:00.000Z']]){
   const id=await point(undefined,date,'pending',retention),response=await request({venueId:venues[0]!.venueId});assert.equal(response.status,200);
   const shown=(await response.json()).points.find((p:{id:string})=>p.id===id).expiresAt;
   assert.equal(await cleanup.cleanupOne(venues[0]!.venueId,new Date(Date.parse(shown)-1)),null,retention+' must not delete before the displayed expiry');
   assert.equal(await cleanup.cleanupOne(venues[0]!.venueId,new Date(shown)),id);
  }
  const late=await point(undefined,'2026-03-01T12:00:00.000Z');await db.pool.query("UPDATE backup_captures SET created_at='2026-03-05T12:00:00.000Z' WHERE id=$1",[late]);
  assert.equal((await (await request({venueId:venues[0]!.venueId})).json()).points.find((p:{id:string})=>p.id===late).expiresAt,'2026-04-04T12:00:00.000Z','the end follows the day Cloud received the copy');
 }finally{await madrid.end();}
});

test('default snapshot selection requires current target evidence rather than the retained legacy flag',async()=>{
 const id=await point(undefined,'2026-01-31T12:00:00.000Z','verified');
 const response=await request({venueId:venues[0]!.venueId});assert.equal(response.status,200);
 const body=await response.json();assert(body.points.some((p:{id:string})=>p.id===id));assert.equal(body.defaultPointId,null);
});
test('default snapshot selection loses eligibility immediately when release readiness is withdrawn',async()=>{
 const f=await recoveryFixture(db);
 const headers={cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken};
 assert.equal((await (await request({venueId:f.installed.venueId},headers)).json()).defaultPointId,f.point.id);
 await db.pool.query('UPDATE backup_verification_policy SET release_ready=false');
 assert.equal((await (await request({venueId:f.installed.venueId},headers)).json()).defaultPointId,null);
});

test('legacy_rows_never_drive_default_or_healthy: bounded public pages use current qualification',async()=>{
 const id=await point(undefined,undefined,'verified');
 const page=await (await request({venueId:venues[0]!.venueId})).json();
 assert.equal(page.points.find((p:{id:string})=>p.id===id).verification,'pending');
 await db.pool.query("UPDATE backup_points SET modules='{\"core\":1}' WHERE id=$1",[id]);
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await admitPointFixture(db.pool,id);
 assert.equal((await (await request({venueId:venues[0]!.venueId})).json()).points[0].verification,'verified');
 await db.pool.query('UPDATE backup_verification_policy SET release_ready=false');
 const stale=await (await request({venueId:venues[0]!.venueId})).json();
 assert.equal(stale.points[0].verification,'pending');assert.equal(stale.defaultPointId,null);
});

test('recovered scope: backup HTTP metadata refuses a retained outside membership',async()=>{
 const a=(await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id,org=(await db.pool.query('SELECT organisation_id FROM venues WHERE id=$1',[venues[0]!.venueId])).rows[0].organisation_id;
 await setRecoveryScope(db.pool,a);assert.equal((await request({venueId:venues[0]!.venueId})).status,403);
 await setRecoveryScope(db.pool,a,org);assert.equal((await request({venueId:venues[0]!.venueId})).status,200);
});

type ExitFixture=Awaited<ReturnType<typeof recoveryFixture>>;
function exitClockPool(t:TestContext){
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema},pg_catalog`});
 t.after(()=>pool.end());return pool;
}
function exitDownload(f:ExitFixture,planMode:PlanMode,stage:(key:string,options:StageOptions|undefined)=>Promise<ReturnType<typeof bufferObject>>,pool=db.pool,exitRanges?:{stageRoot:string;enabled:boolean},stageMonth?:StageMonth){
 const server=createAccountApp({pool,outbox:db.outbox,planMode,exitRanges,
  config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
  captures:{vault:f.vault,stageMonth,objects:()=>({stage:(key,_streamKey,options)=>stage(key,options),
  async putStaged(){throw Error('unexpected write');},async remove(){throw Error('unexpected delete');}}),
  async grant(){throw Error('unexpected grant');}}});
 const headers={origin,'content-type':'application/json',cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken};
 const send=(path:string,pointId=f.point.id,fields:Record<string,string>={})=>server.request(origin+'/api/account/backups/'+path,{method:'POST',headers,
  body:JSON.stringify({venueId:f.installed.venueId,...(path==='list'?{}:{pointId}),...fields})},bindings);
 return Object.assign(send,{fetch:server.fetch,headers,
  endSession:()=>server.request(origin+'/api/account/logout',{method:'POST',headers,body:'{}'},bindings),
  boxRequest:()=>server.request(origin+'/api/installations/billing-display',{method:'POST',headers:{'content-type':'application/json'},body:'{}'},bindings)
 });
}

test('the enabled exit route serves repeatable pieces from one qualified archive and shares its slot with full downloads',async t=>{
 const f=await recoveryFixture(db),size=4*1024*1024;
 const bytes=Buffer.concat([Buffer.alloc(size,0x61),Buffer.from('tail')]);
 const capture=await f.catalogue.reserveCapture(f.installed.installationId,randomUUID());
 f.objects.set(capture.incomingKey,bytes);
 const point=await f.catalogue.publish(f.installed.installationId,capture.id,{...receipt(bytes),capturedAt:new Date().toISOString(),
  retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 await verifyPointFixture(db.pool,f.catalogue,point.id);
 let reads=0,disposals=0;
 const stage=async(key:string,options?:StageOptions)=>{
  reads++;
  const archive=f.objects.get(key)!;
  const staged=await stageReadable(Readable.from([archive]),archive.length,options);
  return {...staged,async dispose(){await staged.dispose();disposals++;}};
 };
 const stageRoot=await mkdtemp(join(tmpdir(),'cloud-exit-test-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const off=exitDownload(f,'test-venue-levels',stage,db.pool,{stageRoot,enabled:false});
 assert.equal((await off('download-range/start',point.id)).status,404);
 const send=exitDownload(f,'test-venue-levels',stage,db.pool,{stageRoot,enabled:true});
 const start=await send('download-range/start',point.id);
 assert.equal(start.status,200);
 const {attemptId,size:archiveSize}=await start.json();
 assert.equal(archiveSize,4194308);
 const busy=await send('download');
 assert.equal(busy.status,503);
 assert.ok(busy.headers.get('retry-after'));
 assert.equal((await send('download-range/start',point.id)).status,503);
 assert.equal((await send('download-range/read',f.point.id,{attemptId,offset:'0'})).status,410);
 assert.equal((await send('download-range/read',point.id,{attemptId,offset:'1'})).status,400);
 const first=await send('download-range/read',point.id,{attemptId,offset:'0'});
 assert.equal(first.status,206);
 assert.equal(first.headers.get('content-range'),'bytes 0-4194303/4194308');
 await delay(100);
 const overlap=await send('download-range/read',point.id,{attemptId,offset:'4194304'});
 assert.equal(overlap.status,503);
 assert.deepEqual(Buffer.from(await first.arrayBuffer()),bytes.subarray(0,size));
 for(let repeat=0;repeat<127;repeat++){
  const last=await send('download-range/read',point.id,{attemptId,offset:'4194304'});
  assert.equal(last.status,206);
  assert.equal(last.headers.get('content-range'),'bytes 4194304-4194307/4194308');
  assert.equal(await last.text(),'tail');
 }
 // This Cloud does not offer the billing display. This is its normal answer to a box request from the same address.
 const box=await send.boxRequest();
 assert.equal(box.status,404);
 assert.deepEqual(await box.json(),{error:'not_found'});
 assert.equal(reads,1);
 assert.equal((await send('download-range/release',point.id,{attemptId})).status,204);
 assert.equal(disposals,1);
 assert.deepEqual(await readdir(stageRoot),[]);
 const small=await send('download');
 assert.equal(small.status,200);
 assert.deepEqual(Buffer.from(await small.arrayBuffer()),f.objects.get(f.point.objectKey));
 const next=await send('download-range/start',point.id);
 assert.equal(next.status,200);
 const outstanding=await send('download-range/read',point.id,{attemptId:(await next.json()).attemptId,offset:'0'});
 assert.equal(outstanding.status,206);
 await outstanding.body!.cancel();
 await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});

 t.mock.timers.enable({apis:['setTimeout']});
 try{
  const stalled=await send('download',point.id);
  assert.equal(stalled.status,200);
  assert.equal((await send('download-range/start',point.id)).status,503);
  const reader=stalled.body!.getReader();
  t.mock.timers.tick(599_000);
  for(let chunk=0;chunk<4;chunk++)assert.equal((await reader.read()).done,false);
  t.mock.timers.tick(1_000);
  assert.equal((await send('download-range/start',point.id)).status,503);
  t.mock.timers.tick(600_000);
 }finally{t.mock.timers.reset();}
 await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});
});

test('a ranged download keeps its copy through a proof refresh and clears it when the owner signs out',async t=>{
 const f=await recoveryFixture(db),bytes=f.objects.get(f.point.objectKey)!;
 const stageRoot=await mkdtemp(join(tmpdir(),'cloud-exit-test-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const send=exitDownload(f,'test-venue-levels',async()=>bufferObject(bytes),db.pool,{stageRoot,enabled:true});
 const start=await send('download-range/start');
 assert.equal(start.status,200);
 const {attemptId}=await start.json();
 await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes' WHERE account_id=$1",[f.owner.accountId]);
 const read=()=>send('download-range/read',f.point.id,{attemptId,offset:'0'});
 assert.deepEqual(await (await read()).json(),{error:'proof_required'});
 await db.pool.query('UPDATE cloud_sessions SET action_proved_at=clock_timestamp() WHERE account_id=$1',[f.owner.accountId]);
 const refreshed=await read();
 assert.equal(refreshed.status,206);
 assert.deepEqual(Buffer.from(await refreshed.arrayBuffer()),bytes);
 assert.equal((await send.endSession()).status,204);
 assert.deepEqual(await readdir(stageRoot),[]);
 assert.equal((await read()).status,401);
});

test('failed deletion blocks more reads while keeping the slot occupied',async t=>{
 const f=await recoveryFixture(db),stageRoot=await mkdtemp(join(tmpdir(),'cloud-exit-test-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 let refuseCleanup=true;
 const send=exitDownload(f,'test-venue-levels',async()=>({
  ...bufferObject(f.objects.get(f.point.objectKey)!),
  async dispose(){if(refuseCleanup)throw Error('controlled stage cleanup failure');}
 }),db.pool,{stageRoot,enabled:true});
 const start=await send('download-range/start');
 assert.equal(start.status,200);
 const {attemptId}=await start.json();
 const release=()=>send('download-range/release',f.point.id,{attemptId});
 try{
  assert.equal((await release()).status,503);
  assert.equal((await send('download-range/start')).status,503);
  assert.equal((await send('download-range/read',f.point.id,{attemptId,offset:'0'})).status,410);
 }finally{refuseCleanup=false;await release();}
 assert.deepEqual(await readdir(stageRoot),[]);
});

test('keys and manifests follow the larger cap only when the range route is enabled',async t=>{
 const f=await recoveryFixture(db),root=await mkdtemp(join(tmpdir(),'cloud-exit-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 const id=await point(f.installed,new Date().toISOString());
 await db.pool.query("UPDATE backup_points SET size=$2,modules='{\"core\":1}' WHERE id=$1",[id,536870912]);
 await admitPointFixture(db.pool,id);
 const stage=async()=>assert.fail('key and manifest must not read archive bytes');
 const off=exitDownload(f,'test-free-paid',stage,db.pool,{stageRoot:root,enabled:false});
 const on=exitDownload(f,'test-free-paid',stage,db.pool,{stageRoot:root,enabled:true});
 for(const file of ['download-manifest','download-key']){
  assert.equal((await off(file,id)).status,413);
  assert.equal((await on(file,id)).status,200);
 }
 assert.equal((await on('download',id)).status,413);
});
test('exit download returns the verified archive and its matching key while the installation stays active',async()=>{
 const f=await recoveryFixture(db),bytes=f.objects.get(f.point.objectKey)!;
 let disposals=0;
 const send=exitDownload(f,'test-free-paid',async(key,options)=>{
  assert.equal(key,f.point.objectKey);
  assert.equal(options?.maxBytes,16*1024*1024);
  return {...bufferObject(bytes),async dispose(){disposals++;}};
 });
 const archive=await send('download');
 assert.equal(archive.status,200);
 assert.match(archive.headers.get('cache-control')??'',/\bno-store\b/);
 assert.equal(archive.headers.get('content-type'),'application/octet-stream');
 assert.deepEqual(Buffer.from(await archive.arrayBuffer()),bytes);
 assert.equal(disposals,1);
 assert.equal(await f.catalogue.rotate(f.installed.installationId),2);
 const key=await send('download-key');
 assert.equal(key.status,200);
 assert.match(key.headers.get('cache-control')??'',/\bno-store\b/);
 assert.equal((await key.text()).trim(),f.capture.keys.recoveryKey);
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
});

test('exit manifest describes the qualified encrypted archive without opening storage',async()=>{
 const f=await recoveryFixture(db),bytes=f.objects.get(f.point.objectKey)!;
 const send=exitDownload(f,'test-free-paid',async()=>assert.fail('manifest must not stage the archive'));
 const response=await send('download-manifest');
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.equal(response.headers.get('content-type'),'application/json');
 assert.equal(response.headers.get('content-disposition'),`attachment; filename="waitron-backup-${f.point.id}.manifest.json"`);
 assert.deepEqual(await response.json(),{archiveManifestVersion:1,capturedAt:f.point.capturedAt,
  archiveSha256:createHash('sha256').update(bytes).digest('hex'),laterChanges:'unknown'});
});

test('exit download refuses unavailable copies and stale or non-owner authority before reading storage',async()=>{
 const f=await recoveryFixture(db);
 let reads=0;
 const stage=async()=>{reads++;throw Error('unexpected read');};
 assert.equal((await exitDownload(f,'existing',stage)('download')).status,404);
 assert.equal((await exitDownload(f,'existing',stage)('download-manifest')).status,404);
 const send=exitDownload(f,'test-venue-levels',stage);
 const foreign=await point(),unchecked=await point(f.installed);
 assert.equal((await send('download',foreign)).status,410);
 assert.equal((await send('download-key',foreign)).status,410);
 assert.equal((await send('download-manifest',foreign)).status,410);
 assert.equal((await send('download',unchecked)).status,400);
 assert.equal((await send('download-key',unchecked)).status,400);
 assert.equal((await send('download-manifest',unchecked)).status,400);
 const large=Buffer.alloc(16*1024*1024+1),capture=await f.catalogue.reserveCapture(f.installed.installationId,randomUUID());
 f.objects.set(capture.incomingKey,large);
 const oversized=await f.catalogue.publish(f.installed.installationId,capture.id,{...receipt(large),capturedAt:new Date().toISOString(),
  retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 await verifyPointFixture(db.pool,f.catalogue,oversized.id);
 assert.equal((await send('download',oversized.id)).status,413);
 assert.equal((await send('download-manifest',oversized.id)).status,413);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
 assert.equal((await send('download')).status,403);
 assert.equal((await send('download-key')).status,403);
 assert.equal((await send('download-manifest')).status,403);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.owner.accountId]);
 await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes' WHERE account_id=$1",[f.owner.accountId]);
 assert.deepEqual(await (await send('download')).json(),{error:'proof_required'});
 assert.deepEqual(await (await send('download-key')).json(),{error:'proof_required'});
 assert.deepEqual(await (await send('download-manifest')).json(),{error:'proof_required'});
 assert.equal(reads,0);
});

test('exit download disposes the staged archive if ownership is lost during the read',async()=>{
 const f=await recoveryFixture(db);
 let disposals=0;
 const send=exitDownload(f,'test-free-paid',async()=>{
  await db.secondPool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
  return {...bufferObject(f.objects.get(f.point.objectKey)!),async dispose(){disposals++;}};
 });
 const response=await send('download');
 assert.equal(response.status,403);
 assert.deepEqual(await response.json(),{error:'permission_denied'});
 assert.equal(disposals,1);
});

test('exit download rejects different stored bytes and disposes the staged copy',async()=>{
 const f=await recoveryFixture(db),bytes=Buffer.from(f.objects.get(f.point.objectKey)!);
 bytes[0]=bytes[0]!^1;
 let disposals=0;
 const send=exitDownload(f,'test-free-paid',async()=>({...bufferObject(bytes),async dispose(){disposals++;}}));
 const response=await send('download');
 assert.equal(response.status,410);
 assert.equal(disposals,1);
});

test('exit download lists the fixed dates and refuses all files once the window has ended',async()=>{
 const f=await recoveryFixture(db),venueId=f.installed.venueId;
 const send=exitDownload(f,'test-free-paid',async()=>bufferObject(f.objects.get(f.point.objectKey)!));
 const disabled=exitDownload(f,'existing',async()=>{throw Error('unexpected read');});
 const effectiveEndAt='2026-01-01T12:00:00.000Z',deadlineAt='2026-04-01T12:00:00.000Z';
 await new LifecycleStore(db.pool).request({venueId,operationId:randomUUID(),kind:'cancel',expectedRevision:0,
  fingerprint:'a'.repeat(64),effectiveEndAt});
 const closed=await (await send('list')).json();
 assert.deepEqual(closed.exitRecovery,{effectiveEndAt,deadlineAt,expired:true});
 assert.equal(closed.exitDownloadAvailable,undefined);
 assert.equal((await (await disabled('list')).json()).exitRecovery,undefined);
 for(const path of ['download','download-key','download-manifest']){
  const response=await send(path);
  assert.equal(response.status,410,path);
  assert.deepEqual(await response.json(),{error:'unavailable'});
 }
});

test('exit download disposes the staged archive if the deadline passes during staging',async t=>{
 const f=await recoveryFixture(db),venueId=f.installed.venueId;
 const pool=exitClockPool(t);
 const {rows:[{effective_end_at}]}=await db.pool.query("SELECT clock_timestamp()-interval '2160 hours'+interval '2 minutes' AS effective_end_at");
 await new LifecycleStore(db.pool).request({venueId,operationId:randomUUID(),kind:'cancel',expectedRevision:0,
  fingerprint:'a'.repeat(64),effectiveEndAt:effective_end_at.toISOString()});
 const open=await (await exitDownload(f,'test-free-paid',async()=>{throw Error('unexpected read');})('list')).json();
 assert.equal(open.exitDownloadAvailable,true);
 assert.equal(open.exitRecovery?.expired,false);
 let disposals=0;
 const send=exitDownload(f,'test-free-paid',async()=>{
  await db.pool.query("CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT pg_catalog.clock_timestamp()+interval '3 minutes'$$");
  return {...bufferObject(f.objects.get(f.point.objectKey)!),async dispose(){disposals++;}};
 },pool);
 const key=await send('download-key');assert.equal(key.status,200);
 assert.ok((await key.text()).trim()===f.capture.keys.recoveryKey,'the key is still available before the deadline');
 const response=await send('download');
 if(response.ok)await response.arrayBuffer();
 assert.equal(response.status,410);
 assert.equal(disposals,1);
});

test('backups list refuses a session that expires while waiting for the exit window',async t=>{
 const f=await recoveryFixture(db),pool=exitClockPool(t),held=await db.secondPool.connect();
 const send=exitDownload(f,'test-free-paid',async()=>{throw Error('unexpected read');},pool);
 let response:Promise<Response>|undefined;
 try{
  await held.query('BEGIN');
  const {rows:[{pid}]}=await held.query('SELECT pg_backend_pid() AS pid');
  await held.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[f.installed.venueId]);
  response=Promise.resolve(send('list'));
  await t.waitFor(async()=>{
   const {rows:[{waiting}]}=await db.pool.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',[pid]);
   assert.equal(waiting,true);
  },{timeout:3000});
  await held.query("CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT pg_catalog.clock_timestamp()+interval '2 days'$$");
  await held.query('COMMIT');
  const refusal=await response;
  assert.equal(refusal.status,401);
  assert.deepEqual(await refusal.json(),{error:'session_expired'});
 }finally{await held.query('ROLLBACK');held.release();await response?.catch(()=>{});}
});

test('exit download releases database locks when its request deadline expires',async()=>{
 const f=await recoveryFixture(db),client=await db.secondPool.connect(),probe=await db.pool.connect();
 const send=exitDownload(f,'test-free-paid',async()=>{throw Error('unexpected read');});
 try{
  await client.query('BEGIN');
  await client.query('SELECT 1 FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);
  const response=await send('download-key');
  assert.equal(response.status,503);
  await probe.query('BEGIN');
  await probe.query("SET LOCAL lock_timeout='2s'");
  await probe.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE',[f.owner.accountId]);
 }finally{await probe.query('ROLLBACK');probe.release();await client.query('ROLLBACK');client.release();}
});

test('exit download rechecks key authority if proof expires while waiting on the venue',async()=>{
 const f=await recoveryFixture(db),client=await db.secondPool.connect();
 const send=exitDownload(f,'test-free-paid',async()=>{throw Error('unexpected read');});
 let response:Promise<Response>|undefined;
 try{
  await client.query('BEGIN');
  const {rows:[backend]}=await client.query('SELECT pg_backend_pid() AS pid');
  await client.query('SELECT 1 FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);
  await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '9 minutes 56 seconds' WHERE account_id=$1",[f.owner.accountId]);
  response=Promise.resolve(send('download-key'));
  await client.query('SELECT pg_sleep(4)');
  const {rows:[blocked]}=await client.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',[backend.pid]);
  assert.equal(blocked.waiting,true,'proof was fresh when the request reached the venue lock');
 }finally{await client.query('ROLLBACK');client.release();}
 const refusal=await response!;
 assert.equal(refusal.status,403);
 assert.deepEqual(await refusal.json(),{error:'proof_required'});
});

test('owner export releases only encrypted files and commits history and mail together in every plan mode',async t=>{
 const f=await recoveryFixture(db),{venueId,installationId}=f.installed;
 const stageRoot=await mkdtemp(join(tmpdir(),'cloud-export-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const capture=await f.catalogue.reserveCapture(installationId,randomUUID());
 const {source}=copy(undefined,true,capture.keys.recoveryKey);
 f.objects.set(capture.incomingKey,source);
 const sourceNodeId=randomUUID(),capturedAt='2026-01-02T03:04:05.321Z';
 const point=await f.catalogue.publish(installationId,capture.id,{...receipt(source),capturedAt,retention:'daily',sourceNodeId,modules:{core:1}});
 const counts=async()=>assert.deepEqual((await db.pool.query(`SELECT
  (SELECT count(*)::int FROM security_audit_events WHERE venue_id=$1 AND event_type='backup.downloaded') AS events,
  (SELECT count(*)::int FROM email_outbox WHERE kind='backup_downloaded') AS mail`,[venueId])).rows[0],{events:released,mail:released});
 let released=0;
 for(const mode of ['existing','test-free-paid','test-venue-levels'] as const){
  let reads=0;
  const send=exitDownload(f,mode,async(key,options)=>{
   reads++;const data=f.objects.get(key)!;
   return stageReadable(Readable.from([data]),data.length,options);
  },db.pool,{stageRoot,enabled:true});
  if(mode==='existing'){
   assert.deepEqual(await (await send('export')).json(),{error:'restore_key_unavailable'});
   const limited=await send('export',point.id,{maxBytes:String(source.length+21)});
   assert.equal(limited.status,413);assert.equal(reads,1);
   assert.deepEqual(await limited.json(),{error:'download_too_large'});
   await counts();
   assert.deepEqual(await readdir(stageRoot),[]);
  }
  if(mode==='test-free-paid')await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[venueId]);
  const result=await send('export',point.id);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('content-disposition'),`attachment; filename="waitron-20260102T030405Z-${sourceNodeId}-${point.id}.backup.enc"`);
  assert.match(result.headers.get('cache-control')!,/no-store/);
  released++;
  await counts();
  const bytes=Buffer.from(await result.arrayBuffer());
  // The one download slot is freed after the last byte, and until then the next download is refused.
  await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});
  assert.equal(bytes.length,Number(result.headers.get('content-length')));
  assert.equal(bytes.subarray(0,5).toString(),'WBK1\x02');
  assert.equal((await (await send('list')).json()).exportAvailable,true);
  for(const action of ['download','download-key','download-manifest','download-range/start','download-range/read','download-range/release']){
   const fields:Record<string,string>=action.endsWith('/read')?{attemptId:randomUUID(),offset:'0'}:action.endsWith('/release')?{attemptId:randomUUID()}:{};
   assert.equal((await send(action,point.id,fields)).status,mode==='existing'?404:403,action);
  }
  await counts();
  if(mode==='test-venue-levels'){
   const interrupted=await send('export',point.id);
   assert.equal(interrupted.status,200);
   released++;
   const reader=interrupted.body!.getReader();
   const first=await reader.read();
   assert.ok(first.value && first.value.length>0 && first.value.length<bytes.length);
   await reader.cancel();
   await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});
   await counts();
   await db.pool.query("ALTER TABLE email_outbox ADD CONSTRAINT refuse_download CHECK(kind <> 'backup_downloaded') NOT VALID");
   try {assert.equal((await send('export',point.id)).status,503);await counts()}
   finally {await db.pool.query('ALTER TABLE email_outbox DROP CONSTRAINT refuse_download')}
   await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
   assert.equal((await send('export',point.id)).status,403);
   await db.pool.query('UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1',[f.owner.accountId]);
   await db.pool.query("UPDATE cloud_sessions SET action_proved_at=NULL WHERE account_id=$1",[f.owner.accountId]);
   assert.deepEqual(await (await send('export',point.id)).json(),{error:'proof_required'});
   await counts();
  }
 }
});

test('only an unexpired practice archive can be exported after retirement',async t=>{
 const f=await recoveryFixture(db),{venueId,installationId}=f.installed;
 const stageRoot=await mkdtemp(join(tmpdir(),'practice-export-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const capture=await f.catalogue.reserveCapture(installationId,randomUUID());
 const {source}=copy(undefined,true,capture.keys.recoveryKey);
 f.objects.set(capture.incomingKey,source);
 const point=await f.catalogue.publish(installationId,capture.id,{...receipt(source),
  capturedAt:'2026-01-02T03:04:05.321Z',retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 const send=exitDownload(f,'existing',async(key,options)=>{
  const data=f.objects.get(key)!;
  return stageReadable(Readable.from([data]),data.length,options);
 },db.pool,{stageRoot,enabled:true});
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[venueId]);
 await db.pool.query("UPDATE backup_points SET deleting=true WHERE id=$1",[f.point.id]);
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await admitPointFixture(db.pool,point.id,'invalid','archive_invalid');
 const live=new BackupCatalogue(db.pool,f.vault,()=>{throw Error('unexpected storage access')},'existing',undefined,true);
 await transaction(db.pool,client=>switchPreparationVenue(client,{
  accountId:f.owner.accountId,venueId,sourceInstallationId:installationId,
  publicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),
 },(tx,id,location)=>live.provision(id,location,tx)));
 assert.equal((await send('export',f.point.id)).status,410);
 const deadline=async(days:number)=>(await db.pool.query(
  "UPDATE backup_points SET keep_until=clock_timestamp()+$2*interval '1 day' WHERE id=$1 RETURNING keep_until",
  [point.id,days])).rows[0].keep_until.toISOString();
 await db.pool.query("UPDATE venues SET environment='test',venue_kind='preparation' WHERE id=$1",[venueId]);
 await deadline(1);
 assert.deepEqual((await (await send('list')).json()).points,[]);
 assert.equal((await send('export',point.id)).status,410);
 await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[venueId]);
 const until=await deadline(1);
 const list=async()=>await (await send('list')).json();
 const page=await list();
 assert.equal(page.defaultPointId,null);
 assert.deepEqual(page.points.map((p:{id:string,practiceUntil:string})=>[p.id,p.practiceUntil]),[[point.id,until]]);
 assert.equal(page.points[0].verification,'failed');
 const other=await recoveryFixture(db);
 const foreign=exitDownload({...f,session:other.session},'existing',async()=>assert.fail('unexpected storage access'),db.pool,{stageRoot,enabled:true});
 for(const action of ['list','export'])assert.equal((await foreign(action,point.id)).status,403);
 const result=await send('export',point.id);
 assert.equal(result.status,200);
 assert.equal(Buffer.from(await result.arrayBuffer()).subarray(0,5).toString(),'WBK1\x02');
 const damaged=Buffer.from(source);
 damaged[0]=damaged[0]!^1;
 f.objects.set(point.objectKey,damaged);
 assert.equal((await send('export',point.id)).status,410);
 f.objects.set(point.objectKey,source);
 await db.pool.query("UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1",[f.owner.accountId]);
 for(const action of ['list','export'])assert.equal((await send(action,point.id)).status,403);
 await db.pool.query("UPDATE organisation_memberships SET is_owner=true WHERE account_id=$1",[f.owner.accountId]);
 await db.pool.query("UPDATE cloud_sessions SET action_proved_at=NULL WHERE account_id=$1",[f.owner.accountId]);
 assert.deepEqual(await list(),page);
 assert.deepEqual(await (await send('export',point.id)).json(),{error:'proof_required'});
 await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp() WHERE account_id=$1",[f.owner.accountId]);
 await deadline(-1);
 assert.deepEqual((await list()).points,[]);
 assert.equal((await send('export',point.id)).status,410);
 assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE venue_id=$1 AND event_type='backup.downloaded'",[venueId])).rows[0].count,'1');
 await deadline(1);
 assert.equal((await send.endSession()).status,204);
 for(const action of ['list','export'])assert.equal((await send(action,point.id)).status,401);
});

test('a download being prepared sends an interim answer every ten seconds, then the file or the usual refusal',async t=>{
 const f=await recoveryFixture(db),{venueId,installationId}=f.installed;
 const stageRoot=await mkdtemp(join(tmpdir(),'cloud-interim-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const capture=await f.catalogue.reserveCapture(installationId,randomUUID());
 const {source}=copy(undefined,true,capture.keys.recoveryKey);
 f.objects.set(capture.incomingKey,source);
 const point=await f.catalogue.publish(installationId,capture.id,{...receipt(source),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 await verifyPointFixture(db.pool,f.catalogue,point.id);
 let fetching:PassThrough|undefined;
 const send=exitDownload(f,'test-free-paid',(_key,options)=>{
  fetching=new PassThrough();
  return stageReadable(fetching,source.length,options);
 },db.pool,{stageRoot,enabled:true});
 const {fetch,headers}=send;
 const web=serve({fetch,port:0,hostname:'127.0.0.1'});
 t.after(()=>{web.close();if('closeAllConnections' in web)web.closeAllConnections();});
 if(!web.listening)await once(web,'listening');
 // The installed Node types do not list AbortSignal.timeout yet.
 t.mock.timers.enable({apis:['setInterval','AbortSignal.timeout'] as 'setInterval'[]});
 const start=async(action:string)=>{
  fetching=undefined;
  const interim:number[]=[];
  const call=httpRequest({port:(web.address() as AddressInfo).port,host:'127.0.0.1',method:'POST',path:'/api/account/backups/'+action,headers:{...headers,host:new URL(origin).host}});
  call.on('information',info=>interim.push(info.statusCode));
  const answer=once(call,'response') as Promise<[IncomingMessage]>;
  answer.catch(()=>{});
  call.end(JSON.stringify({venueId,pointId:point.id}));
  await t.waitFor(()=>assert.ok(fetching),{timeout:5000});
  return {interim,answer,async wait(){
   const before=interim.length;
   t.mock.timers.tick(10_000);
   await t.waitFor(()=>assert.equal(interim.length,before+1),{timeout:2000});
  }};
 };
 const saved=await start('export');
 for(let n=0;n<4;n++)await saved.wait();
 fetching!.end(source);
 const [file]=await saved.answer;
 assert.equal(file.statusCode,200);
 t.mock.timers.tick(30_000);
 const bytes=await buffer(file);
 assert.equal(bytes.length,Number(file.headers['content-length']));
 assert.equal(bytes.subarray(0,5).toString(),'WBK1\x02');
 assert.deepEqual(saved.interim,[102,102,102,102],'nothing follows the headers');
 await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});
 const refused=await start('export');
 await refused.wait();
 fetching!.destroy(Error('backup.object_invalid'));
 const [refusal]=await refused.answer;
 assert.equal(refusal.statusCode,503);assert.equal(refusal.headers['retry-after'],'1');
 assert.deepEqual(JSON.parse((await buffer(refusal)).toString()),{error:'temporarily_unavailable'});
 fetching=undefined;
 const inProcess=send('export',point.id);
 await t.waitFor(()=>assert.ok(fetching),{timeout:5000});
 t.mock.timers.tick(10_000);
 fetching!.end(source);
 const direct=await inProcess;
 assert.equal(direct.status,200,'a caller with no Node response gets the file without interim answers');
 await direct.arrayBuffer();
 await t.waitFor(async()=>assert.deepEqual(await readdir(stageRoot),[]),{timeout:2000});
 const other=await start('download');
 t.mock.timers.tick(10_000);
 const [ended]=await other.answer;
 ended.resume();
 assert.deepEqual([ended.statusCode,other.interim],[503,[]],'the test download keeps its ten seconds and its single answer');
});

test('owner export stages a Paris-only file through the regional reader',async t=>{
 const f=await recoveryFixture(db),{venueId,installationId}=f.installed;
 const stageRoot=await mkdtemp(join(tmpdir(),'month-export-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const capture=await f.catalogue.reserveCapture(installationId,randomUUID());
 const {source}=copy(undefined,true,capture.keys.recoveryKey);
 f.objects.set(capture.incomingKey,source);
 const point=await f.catalogue.publish(installationId,capture.id,{...receipt(source),
  capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 await db.pool.query("UPDATE backup_locations SET endpoint='https://s3.eu-south-2.amazonaws.com',region='eu-south-2',bucket='waitron-es-snapshot-333333333333-eu-south-2' WHERE venue_id=$1",[venueId]);
 await db.pool.query('UPDATE backup_points SET weekly=true,paris_only=true,paris_month=current_date WHERE id=$1',[point.id]);
 const send=exitDownload(f,'existing',async()=>assert.fail('read from Spain'),db.pool,{stageRoot,enabled:true},async(place,key,options)=>{
  assert.equal(place.region,'eu-west-3');
  assert.equal(key,point.objectKey);
  return stageReadable(Readable.from([source]),source.length,options);
 });
 const response=await send('export',point.id);
 assert.equal(response.status,200);
 assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),'WBK1\x02');
});

test('a slow ordinary 512 MiB write leaves reservations, owner downloads and deletion available',async t=>{
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${db.schema},pg_catalog`,statement_timeout:10000,query_timeout:11000});
 t.after(()=>pool.end());
 const f=await recoveryFixture(db),other=await anotherCopy(db.pool,f),{installationId,venueId}=f.installed;
 const stageRoot=await mkdtemp(join(tmpdir(),'slow-export-'));
 t.after(()=>rm(stageRoot,{recursive:true,force:true}));
 const {source}=copy(undefined,true,f.capture.keys.recoveryKey);
 const archive=await anotherCopy(db.pool,f,{bytes:source,checked:false});
 await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[venueId]);
 const send=exitDownload(f,'existing',async key=>bufferObject(f.objects.get(key)!),pool,{stageRoot,enabled:true});
 let enter!:()=>void,resume!:()=>void;
 const started=new Promise<void>(resolve=>{enter=resolve;}),release=new Promise<void>(resolve=>{resume=resolve;});
 const chunk=Buffer.alloc(1024*1024,23),hash=createHash('sha256');
 function* parts(){for(let i=0;i<512;i++)yield chunk;}
 for(const part of parts())hash.update(part);
 const expected={digest:hash.digest('hex'),size:512*chunk.length};
 const catalogue=new BackupCatalogue(pool,f.vault,()=>({
  async stage(){return {receipt:expected,open:()=>Readable.from(parts()),async dispose(){}};},
  async putStaged(_key,source){
   enter();await release;
   const check=createHash('sha256');for await(const part of source.open())check.update(part);
   assert.equal(check.digest('hex'),expected.digest);return expected;
  },remove:f.store.remove
 }),'existing',undefined,true);
 const id=randomUUID();await catalogue.reserveCapture(installationId,id);
 const writing=catalogue.publish(installationId,id,{...expected,capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 try{
  await Promise.race([started,writing.then(()=>assert.fail('write skipped'))]);
  const next=randomUUID();
  const [reservation,download,deletion]=await Promise.all([
   catalogue.reserveCapture(installationId,next).then(v=>v.id,e=>e.message),
   send('export',archive.id),
   send.fetch(new Request(origin+'/api/account/backups/delete',{method:'POST',headers:send.headers,body:JSON.stringify({venueId,pointIds:[other.id]})}),bindings)
  ]);
  assert.deepEqual([reservation,download.status,deletion.status],[next,200,204]);
  const bytes=Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.length,Number(download.headers.get('content-length')));
  assert.equal(bytes.subarray(0,5).toString(),'WBK1\x02');
 }finally{resume();assert.equal((await writing).size,expected.size);}
 assert.equal(await catalogue.destroyOrdered(venueId),other.id);
 assert.equal(f.objects.has(other.objectKey),false);
 assert.equal(f.objects.has('incoming/'+other.id),false);
});
