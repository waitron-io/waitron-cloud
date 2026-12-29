import {admitPointFixture} from './fixtures/verification.ts';
import {anotherCopy,machineTarget,otherTarget,recoveryFixture} from './fixtures/recovery-v2.ts';
import {requestPayloadV2} from '../src/recovery-v2.ts';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from "node:assert/strict";
import {generateKeyPairSync,randomBytes,randomUUID,sign} from "node:crypto";
import {after,before,test} from "node:test";
import {login} from "@waitron-cloud/identity";
import {createAccountApp} from "../../account-http/src/app.ts";
import {createLeaseIssuer,RegistrationStore,SignupStore,transaction} from "@waitron-cloud/registration";
import {database} from "../../account-http/test/fixtures.ts";
import {BackupCatalogue} from "../src/catalogue.ts";
import {BackupKeyVault} from "../src/keys.ts";
import {ManagedStreams,type ManagedStreamAuthority} from "../src/managed-streams.ts";
import {BackupRecovery,recoveryPayload} from "../src/recovery.ts";
import {RecoveryRequests,requestPayload} from "../src/recovery-request.ts";
import {BillingStore} from '@waitron-cloud/registration';
import {event} from '../../registration/test/fixtures/venue-service.ts';
import {ReplacementStore,replacementPayload} from '../src/replacement.ts';


let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});after(async()=>db?.close());
const origin="https://cloud.test";
function target(){const key=generateKeyPairSync("ed25519"),id=randomUUID(),code="12345678";return {id,code,publicKey:key.publicKey.export({type:"spki",format:"der"}).toString("base64url"),request(action:"start"|"status"){const bytes=requestPayload(origin,id,action,this.publicKey,code,Date.now());return {payload:bytes.toString("base64url"),signature:sign(null,bytes,key.privateKey).toString("base64url")};},proof(action:"info"|"read"|"restored",digest=""){const bytes=recoveryPayload(origin,id,action,digest,Date.now());return {payload:bytes.toString("base64url"),signature:sign(null,bytes,key.privateKey).toString("base64url")};}};}
function pointer(streamId:string,nodeId:string,key:ReturnType<typeof generateKeyPairSync>["privateKey"],generation:string,writtenAt:string){const body={streamId,term:2,nodeId,generation,writtenAt},message=`{"pointer":{"generation":"${generation}","nodeId":"${nodeId}","streamId":"${streamId}","term":2,"writtenAt":"${writtenAt}"},"purpose":"waitron.stream.pointer.v1"}`;return Buffer.from(JSON.stringify({body,signature:sign(null,Buffer.from(message),key).toString("base64")}));}
test("continuous approval freezes fresh verified evidence and target metadata contains no authority",async()=>{
 await resetSchema(db.pool);
 const email=`continuous-${randomUUID()}@example.test`,password="A long enough continuous password",signup=new SignupStore(db.pool,db.outbox);await signup.request(email);const mail=db.outbox.open((await db.pool.query("SELECT * FROM email_outbox")).rows[0]);assert("token" in mail);
 const owner=await signup.complete(mail.token,{password,organisationName:"Continuous",legalBusinessName:"Continuous SL",countryCode:"ES"}),session=await transaction(db.pool,client=>login(client,{email,password})),registration=new RegistrationStore(db.pool),installationKey=generateKeyPairSync("ed25519");
 await prepareConnectionProof(db.pool,owner.accountId,session.token);
 const binding={operationId:randomUUID(),installationKey:installationKey.publicKey.export({type:"spki",format:"der"}).toString("base64url"),venueId:'',environment:"test",organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId} as const;await registration.start(binding);await registration.approveCloud(binding,owner.accountId);await registration.approveLocal(binding,randomUUID());const installed=await registration.complete(binding),streamId=installed.venueId;
 const vault=new BackupKeyVault(randomBytes(32)),catalogue=new BackupCatalogue(db.pool,vault,()=>({async read(){throw Error("unused");},async put(){throw Error("unused");},async remove(){}}));await catalogue.provision(installed.installationId,{endpoint:"https://store.test",bucket:"continuous-test",region:"local"});
 const signer=generateKeyPairSync("ed25519"),nodeId=randomUUID(),stored=new Map<string,Buffer>(),authority:ManagedStreamAuthority={async provision(){return {writerReference:"writer",readerReference:"reader",writerCredentials:{accessKeyId:"write",secretAccessKey:"secret"}};},async read(_reference,_location,key){const value=stored.get(key);if(!value)throw Error("missing");return value;}};
 const streams=new ManagedStreams(db.pool,vault,authority),revision=Number((await db.pool.query("SELECT configuration_revision FROM installations WHERE id=$1",[installed.installationId])).rows[0].configuration_revision),configured=await streams.configure(installed.installationId,revision,{sourceNodeId:nodeId,pointerSignerPublicKey:signer.publicKey.export({type:"spki",format:"der"}).toString("base64")});
 const writtenAt=new Date().toISOString(),generation=`gen-2-${nodeId}-${writtenAt.replace(/[-:.]/g,"").replace(/\d{3}Z$/,"Z")}`;stored.set(`${configured.bucket.prefix}current.json`,pointer(streamId,nodeId,signer.privateKey,generation,writtenAt));await streams.observe(installed.installationId,configured.configurationRevision);
 const recovery=new BackupRecovery(db.pool,vault,origin),requests=new RecoveryRequests(db.pool,vault,origin),stale=target();await db.pool.query("UPDATE backup_managed_streams SET observed_at=clock_timestamp()-interval '6 minutes' WHERE venue_id=$1",[installed.venueId]);assert.equal((await recovery.catalogue(session.token,installed.venueId)).continuousRecovery,null);await requests.machine("start",stale.request("start"));await assert.rejects(requests.approve(stale.id,stale.code,session.token,session.csrfToken,{source:"continuous",venueId:installed.venueId,oldServerUnavailable:true,acceptDataLoss:true}),/backup.unavailable/);await db.pool.query("UPDATE backup_managed_streams SET observed_at=clock_timestamp() WHERE venue_id=$1",[installed.venueId]);
 const t=target();await requests.machine("start",t.request("start"));
 const approved=await requests.approve(t.id,t.code,session.token,session.csrfToken,{source:"continuous",venueId:installed.venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal(approved.operation?.source.kind,"continuous");assert.equal(approved.operation?.source.recoverableAt,writtenAt);assert.equal(approved.operation?.pointId,null);assert(!JSON.stringify(approved).includes(generation));assert(!JSON.stringify(approved).includes("reader"));
 const info=await recovery.target(t.id,"info",t.proof("info"));assert.equal(info.source.kind,"continuous");assert(info.source.kind==="continuous");assert.equal(info.source.recoverableAt,writtenAt);assert.match(info.source.sourceDigest,/^[0-9a-f]{64}$/);assert(!JSON.stringify(info).includes(generation));assert(!JSON.stringify(info).includes("secret"));
 const access=await recovery.target(t.id,"read",t.proof("read",info.source.sourceDigest));assert('stream' in access);assert.equal(access.stream.streamId,streamId);assert.equal(access.stream.generation,generation);
 await db.pool.query("UPDATE backup_managed_streams SET observed_at=clock_timestamp()-interval '6 minutes' WHERE venue_id=$1",[installed.venueId]);
 const afterSourceStopped=await recovery.target(t.id,"read",t.proof("read",info.source.sourceDigest));assert('stream' in afterSourceStopped);assert.equal(afterSourceStopped.stream.generation,generation);
 await recovery.target(t.id,"restored",t.proof("restored",info.source.sourceDigest));assert.equal((await recovery.status(session.token,t.id)).status,"restored");
 const frozen=await recovery.status(session.token,t.id);await db.pool.query("UPDATE backup_managed_streams SET generation=$2,recoverable_at=clock_timestamp(),observed_at=clock_timestamp() WHERE venue_id=$1",[installed.venueId,`gen-2-${nodeId}-20260925T235959Z`]);
 assert.deepEqual(await recovery.status(session.token,t.id),frozen);await assert.rejects(recovery.target(t.id,"read",t.proof("read",info.source.sourceDigest)),/backup.unavailable/);
});

async function liveFixture(box=machineTarget(),customer=false){
 const {installed,vault,session,store:objects,owner}=await recoveryFixture(db,true,customer);
 const {venueId,installationId}=installed;
 const signer=generateKeyPairSync('ed25519'),nodeId=randomUUID();
 const signerPublicKey=signer.publicKey.export({type:'spki',format:'der'}).toString('base64');
 const body={
  generation:`gen-2-${nodeId}-20260925T175500Z`,nodeId,
  recovery:{keyNumber:1,masterKeyId:'0123456789abcdef',signerPublicKey},
  streamId:venueId,term:2,writtenAt:'2026-09-25T18:00:00.000Z'
 };
 const signature=sign(null,Buffer.from(JSON.stringify({pointer:body,purpose:'waitron.stream.pointer.v1'})),signer.privateKey).toString('base64');
 let bytes:Buffer=Buffer.from(JSON.stringify({body,signature}));
 let latest=body.writtenAt;
 const authority:ManagedStreamAuthority={
  async newestUpload(reference,_location,prefix){
   assert.equal(reference,'reader');
   assert.equal(prefix,`streams/${venueId}/${body.generation}/`);
   return new Date(latest);
  },
  async provision(){return {writerReference:'writer',readerReference:'reader',writerCredentials:{accessKeyId:'write',secretAccessKey:'secret'}};},
  async read(reference,_location,key){
   assert.equal(reference,'reader');
   assert.equal(key,`streams/${venueId}/current.json`);
   return bytes;
  }
 };
 if(customer){
  const scope={organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  const billing=new BillingStore(db.pool);
  await billing.execute(scope,event(),{type:'ensure_business'});
  await billing.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:0,value:{level:'connected',connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
 }
 const revision=(await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[installationId])).rows[0].configuration_revision;
 await new ManagedStreams(db.pool,vault,authority,'existing',customer).configure(installationId,revision,{sourceNodeId:nodeId,pointerSignerPublicKey:signerPublicKey});
 await db.pool.query('UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1',[installationId]);
 const requests=new RecoveryRequests(db.pool,vault,origin,undefined,'existing',customer,authority);

 const payload=requestPayloadV2(origin,box.id,'start',box.publicKey,box.code,box.target.digest,Date.now(),true);
 await requests.machine('start',{...box.envelope('start'),payload:payload.toString('base64url'),signature:box.sign(payload)});
 const recovery=new BackupRecovery(db.pool,vault,origin,undefined,'existing',customer,authority);
 return {authority,vault,objects,requests,box,session,recovery,installationId,venueId,body,signature,
  upload(time:string){latest=time;},
  store(value:Buffer){bytes=value;},
  advance(writtenAt='2026-09-25T19:00:00.000Z',withRecovery=true){
   const next={...body,writtenAt,recovery:withRecovery?body.recovery:undefined};
   const message=JSON.stringify({pointer:next,purpose:'waitron.stream.pointer.v1'});
   bytes=Buffer.from(JSON.stringify({body:next,signature:sign(null,Buffer.from(message),signer.privateKey).toString('base64')}));
  }};
}

test('live inspection reads the signed copy after a settings change and ignores a disabled stream',async()=>{
 const {requests,box,session,installationId,venueId,body,signature,store}=await liveFixture();
 const old=machineTarget();
 await requests.machine('start',old.envelope('start'));
 const inspect=async(t:typeof box)=>(await requests.inspect(t.id,t.code,session.token,session.csrfToken,{venueId})).snapshotCheck;
 assert.deepEqual(await inspect(old),{venueId,status:'checked'});
 assert.deepEqual(await inspect(box),{venueId,status:'live'});
 store(Buffer.from(JSON.stringify({body:{...body,writtenAt:'2026-09-25T19:00:00.000Z'},signature})));
 assert.deepEqual(await inspect(box),{venueId,status:'checked'});
 store(Buffer.from(JSON.stringify({body,signature})));
 await db.pool.query("UPDATE backup_managed_streams SET generation=$2,recoverable_at='2026-09-26',observed_at=now() WHERE venue_id=$1",[venueId,body.generation]);
 assert.deepEqual(await inspect(box),{venueId,status:'checked'});
 await db.pool.query('UPDATE backup_managed_streams SET generation=NULL,recoverable_at=NULL,observed_at=NULL WHERE venue_id=$1',[venueId]);
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"testCloudEnabled":false}' WHERE installation_id=$1 AND service='continuous_backup'`,[installationId]);
 assert.deepEqual(await inspect(box),{venueId,status:'checked'});
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'testCloudEnabled' WHERE installation_id=$1 AND service='continuous_backup'",[installationId]);
 assert.deepEqual(await inspect(box),{venueId,status:'live'});
 await db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1 AND service='continuous_backup'",[installationId]);
 assert.deepEqual(await inspect(box),{venueId,status:'checked'});
});

test('one approval lists only the authorised live copy when no scheduled copy fits',async()=>{
 const {requests,box,session,venueId,body,recovery,advance}=await liveFixture(machineTarget(otherTarget()));
 const approve=()=>requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const approved=await approve();
 assert.equal(approved.operation?.liveApproved,true);
 const list=()=>recovery.points(box.id,box.envelope('points'));
 const first=await list();
 assert.deepEqual(first.points,[]);
 assert.equal(first.live?.recoverableAt,body.writtenAt);
 assert.equal(first.live?.sourceNodeId,body.nodeId);
 assert.match(first.live!.sourceDigest,/^[a-f0-9]{64}$/);
 assert.equal(first.operationExpiresAt,approved.operation?.expiresAt);
 const {rows:[duration]}=await db.pool.query('SELECT expires_at-created_at AS lifetime FROM backup_recoveries WHERE id=$1',[box.id]);
 assert.equal(duration.lifetime.hours*60+duration.lifetime.minutes,150);
 advance();
 assert.equal((await approve()).operation?.expiresAt,first.operationExpiresAt);
 assert.equal((await list()).live,undefined);
});

test('the replacement can read only the approved live copy and can switch back to a checked snapshot',async()=>{
 const {requests,box,session,venueId,body,recovery,advance,authority}=await liveFixture();
 const approve=()=>requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 await approve();
 const list=()=>recovery.points(box.id,box.envelope('points'));
 const {live,points,operationExpiresAt}=await list();
 assert(live);
 const select=()=>recovery.select(box.id,box.envelope('select',live.sourceDigest));
 assert.deepEqual(await select(),{version:2,source:live,operationExpiresAt});
 assert.equal((await approve()).operation?.expiresAt,operationExpiresAt);
 const renewed=await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'continuous',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal(renewed.operation?.source.kind,'continuous');
 assert.equal(renewed.operation?.expiresAt,operationExpiresAt);
 assert.deepEqual((await list()).live,live);
 const read=()=>recovery.target(box.id,'read',box.envelope('read',live.sourceDigest));
 await recovery.authenticate(box.id,'read',box.envelope('read',live.sourceDigest));
 const access=await read();
 assert('stream' in access);
 assert.equal(access.stream.generation,body.generation);
 assert.equal(access.stream.pointerSignerPublicKey,body.recovery.signerPublicKey);
 assert.equal('keys' in access,false);
 assert.deepEqual(await read(),access);
 advance();
 await assert.rejects(read(),/backup.unavailable/);
 await assert.rejects(select(),/backup.invalid_input/);
 const point=points[0]!;
 let liveReads=0;
 const readLive=authority.read.bind(authority);
 authority.read=async(...args)=>{liveReads++;return readLive(...args);};
 await recovery.select(box.id,box.envelope('select',point.id));
 assert.equal(liveReads,0);
 const snapshot=await recovery.target(box.id,'read',box.envelope('read',point.digest));
 assert('keys' in snapshot);
 assert.equal(snapshot.point.id,point.id);
 assert.equal(snapshot.operationExpiresAt,operationExpiresAt);
});

test('a later upload in the same generation changes the offered time and invalidates earlier access',async()=>{
 const {requests,box,session,venueId,recovery,upload}=await liveFixture();
 upload('2026-09-26T13:30:00.000Z');
 await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {live}=await recovery.points(box.id,box.envelope('points'));
 assert.equal(live?.recoverableAt,'2026-09-26T13:30:00.000Z');
 await recovery.select(box.id,box.envelope('select',live.sourceDigest));
 upload('2026-09-26T13:31:00.000Z');
 assert.equal((await recovery.points(box.id,box.envelope('points'))).live,undefined);
 await assert.rejects(recovery.target(box.id,'read',box.envelope('read',live.sourceDigest)),/unavailable/);
});

test('live kits require temporary read access within approval and recheck after renewal',async t=>{
 const {requests,box,session,venueId,recovery,authority,vault,objects,upload,advance,store,body,signature}=await liveFixture();
 await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {live}=await recovery.points(box.id,box.envelope('points'));
 assert(live);
 await recovery.select(box.id,box.envelope('select',live.sourceDigest));
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,
  config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
  captures:{vault,objects:()=>objects,managedStreams:authority,async grant(){throw Error('unexpected snapshot');}}});
 const read=()=>app.request(origin+'/api/recovery/read',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(box.envelope('read',live.sourceDigest))},{incoming:{socket:{remoteAddress:'192.0.2.77'}}});
 const key={accessKeyId:'temporary',secretAccessKey:'test'};
 authority.reader=async()=>key;
 assert.equal((await read()).status,503);
 const fetchPointer=authority.read;
 authority.reader=async()=>({...key,sessionToken:'temporary',expiresAt:new Date(Date.now()+890000).toISOString()});
 authority.read=async()=>{throw Error('offline');};
 assert.equal((await read()).status,503);
 authority.read=fetchPointer;
 const now=Date.now();
 t.mock.method(Date,'now',()=>now);
 let lifetime=961000,serial=0;
 authority.reader=async()=>({...key,sessionToken:String(++serial),expiresAt:new Date(Date.now()+lifetime).toISOString()});
 assert.equal((await read()).status,503);
 for(const [token,seconds] of [['2',901],['3',960],['4',890]] as const){
  lifetime=seconds*1000;
  const response=await read();
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.version,2);
  assert.deepEqual(result.source,live);
  const kit=JSON.parse(Buffer.from(result.recoveryKit.split(':')[1],'base64url').toString());
  assert.equal(kit.bucket.sessionToken,token);
  assert.equal(kit.bucket.prefix,'streams/'+venueId+'/');
  assert.equal('recoveryKey' in kit,false);
 }
 advance(new Date(now+120_000).toISOString());
 assert.equal((await read()).status,503);
 const restored=await app.request(origin+'/api/recovery/restored',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(box.envelope('restored',live.sourceDigest))},{incoming:{socket:{remoteAddress:'192.0.2.77'}}});
 assert.equal(restored.status,503);
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[box.id]);
 assert.equal((await read()).status,410);
 store(Buffer.from(JSON.stringify({body,signature})));
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1",[box.id]);
 assert.equal((await read()).status,503);
 authority.reader=async()=>{
  upload('2026-09-26T14:00:00.000Z');
  return {...key,sessionToken:'late',expiresAt:new Date(Date.now()+30000).toISOString()};
 };
 assert.equal((await read()).status,410);
});

test('closing a recovery takes precedence over a live copy dated ahead',async()=>{
 const {requests,box,session,venueId,recovery,advance}=await liveFixture();
 await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {live}=await recovery.points(box.id,box.envelope('points'));
 assert(live);
 await recovery.select(box.id,box.envelope('select',live.sourceDigest));
 const read=()=>recovery.target(box.id,'read',box.envelope('read',live.sourceDigest));
 advance(new Date(Date.now()+120_000).toISOString());
 await assert.rejects(read(),/backup.temporarily_unavailable/);
 await recovery.close(session.token,session.csrfToken,box.id);
 await assert.rejects(read(),/backup.unavailable/);
});

test('a failed live-only approval can be retried',async()=>{
 const {authority,requests,box,session,venueId,recovery,advance,store,body,signature}=await liveFixture(machineTarget(otherTarget()));
 const approve=()=>requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 advance(new Date(Date.now()+120_000).toISOString());
 assert.deepEqual((await requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId})).snapshotCheck,{venueId,status:'unavailable'});
 await assert.rejects(approve(),/temporarily_unavailable/);
 store(Buffer.from(JSON.stringify({body,signature})));
 const read=authority.read;
 authority.read=async()=>{throw Error('offline');};
 assert.deepEqual((await requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId})).snapshotCheck,{venueId,status:'unavailable'});
 await assert.rejects(approve(),/temporarily_unavailable/);
 authority.read=read;
 await approve();
 assert((await recovery.points(box.id,box.envelope('points'))).live);
});

test('storage reads do not hold the database connection',async()=>{
 const {authority,requests,box,session,venueId,recovery}=await liveFixture();
 const read=authority.read;
 const locks:number[]=[];
 authority.read=async(...args)=>{
  const busy=await db.secondPool.query("SELECT count(*) FROM pg_stat_activity WHERE application_name=$1 AND state='idle in transaction'",[db.schema]);
  locks.push(Number(busy.rows[0].count));
  return read(...args);
 };
 await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {live}=await recovery.points(box.id,box.envelope('points'));
 assert(live);
 await recovery.select(box.id,box.envelope('select',live.sourceDigest));
 await recovery.target(box.id,'read',box.envelope('read',live.sourceDigest));
 assert.deepEqual(locks,[0,0,0,0]);
 authority.read=async()=>{throw Error('offline');};
 await assert.rejects(recovery.target(box.id,'restored',box.envelope('restored',live.sourceDigest)),/temporarily_unavailable/);
});

test('a future live copy warns until the clock catches up',async t=>{
 const {requests,box,session,venueId,body,signature,store,upload,advance}=await liveFixture(machineTarget(),true);
 let now=Date.now();
 t.mock.method(Date,'now',()=>now);
 upload(new Date(now).toISOString());
 const writtenAt=new Date(now+120_000).toISOString();
 const inspect=async()=>(await requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId})).snapshotCheck;
 store(Buffer.from(JSON.stringify({body:{...body,writtenAt},signature})));
 assert.deepEqual(await inspect(),{venueId,status:'checked'});
 advance(writtenAt,false);
 assert.deepEqual(await inspect(),{venueId,status:'checked'});
 advance(writtenAt);
 assert.deepEqual(await inspect(),{venueId,status:'checked',liveUnavailable:true});
 now+=60_000;
 assert.deepEqual(await inspect(),{venueId,status:'live'});
 advance(new Date(now+120_000).toISOString());
 await requests.approve(box.id,box.code,session.token,session.csrfToken,{source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {rows:[row]}=await db.pool.query('SELECT extract(epoch from expires_at-created_at)::int AS seconds FROM backup_recoveries WHERE id=$1',[box.id]);
 assert.equal(row.seconds,3600);
});

test('a scheduled fallback survives a storage outage and the owner can approve the missing live copy again',async()=>{
 const {authority,requests,box,session,venueId,recovery}=await liveFixture();
 const approve=()=>requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const read=authority.read;
 authority.read=async()=>{throw Error('offline');};
 assert.deepEqual((await requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId})).snapshotCheck,{venueId,status:'checked',liveUnavailable:true});
 const first=await approve();
 assert.equal(first.operation?.liveUnavailable,true);
 const list=()=>recovery.points(box.id,box.envelope('points'));
 assert.equal((await list()).points.length,1);
 assert.equal((await approve()).operation?.expiresAt,first.operation?.expiresAt);
 authority.read=read;
 assert.equal((await list()).live,undefined);
 assert.equal((await approve()).operation?.expiresAt,first.operation?.expiresAt);
 const {live,points}=await list();
 assert(live);
 let contacted=false;
 authority.read=async()=>{contacted=true;throw Error('offline');};
 const selected=await recovery.select(box.id,box.envelope('select',points[0]!.id));
 assert('point' in selected);
 assert.equal(selected.point.id,points[0]!.id);
 assert.equal(contacted,false);
});

test('a settings change during the storage read invalidates the observation',async()=>{
 const {authority,requests,box,session,venueId}=await liveFixture(machineTarget(otherTarget()));
 const read=authority.read;
 authority.read=async(...args)=>{
  await db.secondPool.query('UPDATE backup_managed_streams SET configuration_revision=configuration_revision+1 WHERE venue_id=$1',[venueId]);
  return read(...args);
 };
 await assert.rejects(requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true}),/temporarily_unavailable/);
});

test('customer live writer requires production and current billing even on replay and observation',async()=>{
 const {installed,vault,owner}=await recoveryFixture(db);
 const {venueId,installationId}=installed;
 const billing=new BillingStore(db.pool),scope={organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await billing.execute(scope,event(),{type:'ensure_business'});
 let grants=0;
 const authority:ManagedStreamAuthority={
  async provision(){grants++;return {writerReference:'writer',readerReference:'reader',writerCredentials:{accessKeyId:'write',secretAccessKey:'secret'}};},
  async read(){throw Error('unexpected storage read');}
 };
 const streams=new ManagedStreams(db.pool,vault,authority,'existing',true);
 const revision=(await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[installationId])).rows[0].configuration_revision;
 const signer=generateKeyPairSync('ed25519');
 const input={sourceNodeId:randomUUID(),pointerSignerPublicKey:signer.publicKey.export({type:'spki',format:'der'}).toString('base64')};
 const configure=()=>streams.configure(installationId,revision,input);
 const production=()=>db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[venueId]);
 await production();
 await assert.rejects(configure(),/backup.permission_denied/);
 async function level(value:'connected'|'hosted'|'registered',lapsedOn:string|null=null){
  const old=await billing.venue(scope,venueId);
  await billing.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:old.revision,value:{level:value,connectedFrom:null,lapsedOn,scheduledLevel:null,scheduledOn:null}});
 }
 const {rows:[dates]}=await db.pool.query("SELECT (current_date-1)::text AS start");
 await billing.execute(scope,event(),{type:'start_trial',venueId,level:'connected',on:dates.start});
 await db.pool.query("UPDATE billing_venues SET scheduled_level='registered',scheduled_on=current_date-1 WHERE venue_id=$1",[venueId]);
 const trial=await configure();
 assert.equal(trial.venueId,venueId);
 await db.pool.query("UPDATE billing_trials SET started_on=current_date-31,ends_on=current_date-1 WHERE venue_id=$1",[venueId]);
 await assert.rejects(configure(),/backup.permission_denied/);
 await db.pool.query("UPDATE billing_venues SET scheduled_level='connected' WHERE venue_id=$1",[venueId]);
 await assert.rejects(configure(),/backup.permission_denied/);
 await level('connected');
 await assert.rejects(new ManagedStreams(db.pool,vault,authority).configure(installationId,revision,input),/local_integration_only/);
 await db.pool.query("UPDATE venues SET environment='test' WHERE id=$1",[venueId]);
 await assert.rejects(configure(),/backup.permission_denied/);
 assert.equal(grants,1);
 await production();
 const schedule=(days:number)=>db.pool.query(`UPDATE billing_venues SET scheduled_level='registered',
  scheduled_on=(clock_timestamp() AT TIME ZONE 'UTC')::date+$2::int WHERE venue_id=$1`,[venueId,days]);
 await schedule(1);
 const configured=await configure();
 assert.equal(configured.venueId,venueId);
 await schedule(0);
 await assert.rejects(configure(),/backup.permission_denied/);
 await level('hosted');
 await schedule(1);
 assert.deepEqual(await configure(),configured);
 await billing.execute(scope,event(),{type:'start_trial',venueId,level:'hosted',on:dates.start});
 authority.read=async()=>{
  await level('hosted','2026-01-01');
  return pointer(venueId,input.sourceNodeId,signer.privateKey,`gen-2-${input.sourceNodeId}-20260925T175500Z`,'2026-09-25T18:00:00.000Z');
 };
 await assert.rejects(streams.observe(installationId,configured.configurationRevision),/backup.permission_denied/);
 await assert.rejects(configure(),/backup.permission_denied/);
 await level('registered','2026-01-01');
 await assert.rejects(configure(),/backup.permission_denied/);
 await assert.rejects(streams.observe(installationId,configured.configurationRevision),/backup.permission_denied/);
 await level('connected','2026-01-01');
 await assert.rejects(configure(),/backup.permission_denied/);
 await level('connected');
 await schedule(0);
 assert.deepEqual(await configure(),configured);
});

test('customer live code without a matching snapshot checks access through replacement',async()=>{
 const {box,venueId,installationId,body,vault,requests,recovery,session,objects,authority}=await liveFixture(machineTarget(otherTarget()),true);
 const level=(value:string)=>db.pool.query('UPDATE billing_venues SET level=$2 WHERE venue_id=$1',[venueId,value]);
 const inspect=()=>requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId});
 assert.equal((await inspect()).snapshotCheck?.status,'live');
 await level('registered');
 assert.equal((await inspect()).snapshotCheck?.status,'none');
 await level('connected');
 const approval=await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal(approval.operation?.liveApproved,true);
 const {live,points}=await recovery.points(box.id,box.envelope('points'));
 assert.deepEqual(points,[]);
 assert(live);
 const digest=live.sourceDigest;
 await recovery.select(box.id,box.envelope('select',digest));
 const read=()=>recovery.target(box.id,'read',box.envelope('read',digest));
 await level('registered');
 await assert.rejects(read(),/backup.unavailable/);
 await assert.rejects(requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'continuous',venueId,oldServerUnavailable:true,acceptDataLoss:true}),/backup.permission_denied/);
 await level('hosted');
 assert('stream' in await read());
 await recovery.target(box.id,'restored',box.envelope('restored',digest));
 const key=generateKeyPairSync('ed25519');
 const peerPublicKey=randomBytes(32).toString('base64');
 const envelope=(action:'prepare'|'status')=>{
 const bytes=replacementPayload(origin,action,{id:box.id,nodeId:body.nodeId,environment:'production',
  publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),peerPublicKey},Date.now());
 return {id:box.id,payload:bytes.toString('base64url'),signature:box.sign(bytes),keySignature:sign(null,bytes,key.privateKey).toString('base64url')};
 };
 const proof=envelope('prepare');
 const off=new ReplacementStore(db.pool,vault,origin,'existing',true);
 await assert.rejects(off.machine('prepare',proof),/backup.permission_denied/);
 const replacements=new ReplacementStore(db.pool,vault,origin,'existing',true,false,true);
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,
  config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
  captures:{customerSnapshotsOnly:true,vault,objects:()=>objects,managedStreams:authority,async grant(){throw Error('unexpected snapshot');}}});
 const bindings={incoming:{socket:{remoteAddress:'192.0.2.77'}}};
 const prepared=await app.request(origin+'/api/replacement/prepare',{method:'POST',
  headers:{'content-type':'application/json'},body:JSON.stringify(proof)},bindings);
 assert.equal(prepared.status,200,await prepared.clone().text());
 assert.equal((await prepared.json()).environment,'production');
 const complete=()=>replacements.complete(box.id,session.token,session.csrfToken,{oldInstallationId:installationId,oldServerUnavailable:true,confirmReplacement:true});
 await level('registered');
 await assert.rejects(complete(),/backup.permission_denied/);
 assert.equal((await replacements.machine('status',envelope('status'))).state,'awaiting_owner');
 await level('connected');
 const completed=await app.request(origin+'/api/account/recovery/replace',{method:'POST',
  headers:{'content-type':'application/json',origin,cookie:'__Host-cloud_session='+session.token,'x-csrf-token':session.csrfToken},
  body:JSON.stringify({requestId:box.id,code:box.code,oldInstallationId:installationId,oldServerUnavailable:'true',confirmReplacement:'true'})},bindings);
 assert.equal(completed.status,200,await completed.clone().text());
 const result=(await completed.json()).replacement;
 assert.equal(result.registration.venueId,venueId);
 await level('registered');
 assert.deepEqual(await off.machine('status',envelope('status')),result);
 assert.deepEqual(await complete(),result);
});

test('customer live request without entitlement keeps the scheduled approval deadline',async()=>{
 const {box,venueId,requests,session,recovery}=await liveFixture(machineTarget(),true);
 await db.pool.query("UPDATE billing_venues SET level='registered' WHERE venue_id=$1",[venueId]);
 const result=await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal(result.operation?.liveApproved,undefined);
 const {rows:[row]}=await db.pool.query('SELECT created_at,extract(epoch from expires_at-created_at)::int AS seconds FROM backup_recoveries WHERE id=$1',[box.id]);
 assert.equal(row.seconds,3600);
 const {points,live}=await recovery.points(box.id,box.envelope('points'));
 assert.equal(live,undefined);
 assert.equal(points.length,1);
 await db.pool.query("UPDATE billing_venues SET level='connected' WHERE venue_id=$1",[venueId]);
 const retry=await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal(retry.operation?.liveApproved,true);
 assert.equal(Date.parse(retry.operation!.expiresAt)-row.created_at.getTime(),150*60*1000);
});

test('customer live selection remains visible and closable after a lapse',async()=>{
 const {box,venueId,requests,recovery,vault,session}=await liveFixture(machineTarget(),true);
 await requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 const {live}=await recovery.points(box.id,box.envelope('points'));
 assert(live);
 await recovery.select(box.id,box.envelope('select',live.sourceDigest));
 await db.pool.query("UPDATE billing_venues SET level='registered' WHERE venue_id=$1",[venueId]);
 const replacements=new ReplacementStore(db.pool,vault,origin,'existing',true,false,true);
 assert.equal(await replacements.inspect(box.id,session.token,session.csrfToken),null);
 assert.equal((await recovery.close(session.token,session.csrfToken,box.id)).status,'closed');
});

for(const damaged of [false,true])for(const outage of [false,true])test(`only monthly backups remain (live outage: ${outage}, damaged: ${damaged})`,async()=>{
 const {authority,requests,box,session,venueId,recovery,store}=await liveFixture();
 const {rows:[{id}]}=await db.pool.query("UPDATE backup_points SET weekly=true,paris_only=true,paris_month='2026-07-01' WHERE venue_id=$1 RETURNING id",[venueId]);
 await db.pool.query("UPDATE backup_jobs SET status='completed' WHERE target_id=$1",[id]);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 const inspect=async()=>(await requests.inspect(box.id,box.code,session.token,session.csrfToken,{venueId})).snapshotCheck;
 const approve=()=>requests.approve(box.id,box.code,session.token,session.csrfToken,
  {source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
 assert.equal((await inspect())?.status,'live');
 if(outage)authority.read=async()=>{throw Error('offline');};
 else store(Buffer.from('{}'));
 if(damaged){
  await admitPointFixture(db.pool,id,'invalid','archive_invalid');
  assert.deepEqual(await inspect(),{venueId,status:outage?'unavailable':'none'});
  if(outage)await assert.rejects(approve(),/temporarily_unavailable/);
  return;
 }
 assert.deepEqual(await inspect(),{venueId,status:'months',...(outage?{liveUnavailable:true}:{})});
 const first=(await approve()).operation;
 assert(first);
 assert.equal(first.liveUnavailable,outage||undefined);
 assert.equal((await approve()).operation?.expiresAt,first.expiresAt);
 const list=await recovery.points(box.id,box.envelope('points'));
 assert.deepEqual(list.points,[]);
 assert.equal(list.monthsToCheck?.[0]?.id,id);
});

test('checking and retryable months count until a checked copy takes priority',async()=>{
 const f=await recoveryFixture(db),venueId=f.installed.venueId,box=machineTarget();
 const inspect=async()=>(await f.recovery.snapshotCheck(f.owner.accountId,venueId,box.target)).status;
 await db.pool.query("UPDATE backup_points SET weekly=true,paris_only=true,paris_month='2026-07-01' WHERE id=$1",[f.point.id]);
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 for(const state of ['pending','failed']){
  await db.pool.query("UPDATE backup_jobs SET status=$2 WHERE target_id=$1",[f.point.id,state]);
  assert.equal(await inspect(),'months');
 }
 await anotherCopy(db.pool,f);
 assert.equal(await inspect(),'checked');
});

test('Billing stops live access at downgrade and Hosted lapse but keeps a paid March',async t=>{
 const {Pool}=await import('pg');
 const {BillingPriceStore}=await import('@waitron-cloud/registration');
 const {customerLiveAllowed}=await import('../src/managed-streams.ts');
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:'-c search_path='+db.schema+',pg_catalog'});
 t.after(async()=>{await pool.end();await db.pool.query('DROP FUNCTION IF EXISTS '+db.schema+'.clock_timestamp()');});
 const clock=(at:string)=>db.pool.query("CREATE OR REPLACE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '"+at+"Z'::timestamptz$$");
 await clock('2027-02-22T00:00:00');
 const billing=new BillingStore(pool);
 await new BillingPriceStore(pool).publish({revision:1,effectiveFrom:'2027-01-01',currency:'EUR',
  prices:{connectedMonthlyCents:1000,hostedMonthlyCents:3000},vatRateBasisPoints:2100});
 for(const scenario of ['paid','downgrade','hosted']){
  const {installed:{venueId},owner}=await recoveryFixture(db,true,true);
  const scope={organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
  const allowed=()=>transaction(pool,client=>customerLiveAllowed(client,venueId));
  const renew=()=>billing.applyRenewal(scope,venueId,'2027-03-01',3);
  const hosted=scenario==='hosted';
  const set=(revision:number,cancel:boolean)=>billing.execute(scope,event(),{type:'set_venue',venueId,expectedRevision:revision,
   value:{level:hosted?'hosted':'connected',connectedFrom:hosted?null:'2027-02-01',lapsedOn:null,
    scheduledLevel:cancel?'registered':null,scheduledOn:cancel?'2027-03-01':null}});
  await clock('2027-02-22T00:00:00');
  await billing.execute(scope,event(),{type:'ensure_business'});
  await set(0,scenario==='downgrade');
  assert.equal(await allowed(),true);
  if(scenario!=='downgrade'){
   if(hosted)await billing.execute(scope,event(),{type:'hosted_day',venueId,on:'2027-02-10',coveredByChargeId:null});
   const chargeId=randomUUID(),attemptId=randomUUID(),methodId=randomUUID();
   await billing.execute(scope,event(),{type:'freeze_charge',chargeId,kind:'renewal',renewalDate:'2027-03-01',connectedUntil:'2027-04-01',
    window:{from:'2027-02-01',through:'2027-02-21'},priceRevision:1});
   await billing.execute(scope,event(),{type:'set_method',method:{id:methodId,kind:'card',provider:'sumup',providerAccountId:'test',
    customerId:'test',methodId:randomUUID(),mandateId:null}});
   await billing.execute(scope,event(),{type:'begin_attempt',attemptId,chargeId,methodId,requestKey:randomUUID()});
   await billing.execute(scope,{...event(),occurredAt:'2027-02-22T00:00:00.000Z'},{type:'observe_payment',attemptId,
    expectedRevision:0,state:hosted?'failed':'succeeded',providerPaymentId:randomUUID()});
   if(!hosted)await set(1,true);
   await renew();
  }
  await clock('2027-03-01T00:00:00');
  await renew();
  assert.equal(await allowed(),scenario!=='downgrade');
  if(scenario==='downgrade')assert.equal((await billing.venue(scope,venueId)).level,'registered');
  if(hosted){
   await clock('2027-03-31T03:00:00');
   await renew();
   assert.equal(await allowed(),false);
  }
 }
});
