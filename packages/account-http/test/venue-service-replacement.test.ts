import {verificationOutput,verifyPointFixture} from '../../backups/test/fixtures/verification.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {after,before,test} from 'node:test';
import {BillingStore,createLeaseIssuer,type BillingLevel} from '@waitron-cloud/registration';
import {database} from './fixtures.ts';
import {event} from '../../registration/test/fixtures/venue-service.ts';
import {recoveryFixture,machineTarget,origin} from '../../backups/test/fixtures/recovery-v2.ts';
import {BackupRecovery,streamRecoveryDigest} from '../../backups/src/recovery.ts';
import {requestPayloadV2} from '../../backups/src/recovery-v2.ts';
import {RecoveryRequests} from '../../backups/src/recovery-request.ts';
import {replacementPayload} from '../../backups/src/replacement.ts';
import {ManagedStreams,type ManagedStreamAuthority} from '../../backups/src/managed-streams.ts';
import {createAccountApp} from '../src/app.ts';
import {createVenueServiceTemplate} from '../../registration/test/fixtures/venue-service-template.ts';

let template:Awaited<ReturnType<typeof createVenueServiceTemplate>>;
before(async()=>{template=await createVenueServiceTemplate();});
after(async()=>{await template?.close();});

async function fixture(source:'snapshot'|'continuous'|'live',initial:BillingLevel='connected'){
 const db=await database(template.name);
 try{
  const f=await recoveryFixture(db),venueId=f.installed.venueId,billing=new BillingStore(db.pool),scope={organisationId:f.owner.organisationId,legalBusinessId:f.owner.legalBusinessId};
  await billing.execute(scope,event(),{type:'ensure_business'});
  async function level(value:BillingLevel='connected'){
   const old=await billing.venue(scope,venueId);
   await billing.transition(scope,event(),{type:'set_venue',venueId,expectedRevision:old.revision,value:{level:value,connectedFrom:null,lapsedOn:null,scheduledLevel:null,scheduledOn:null}});
  }
  await level(initial);let nodeId=f.point.sourceNodeId;
  let authority:ManagedStreamAuthority|undefined,renewWriter:(()=>Promise<unknown>)|undefined;
  if(source!=='snapshot'){
   nodeId=randomUUID();const pointerKey=generateKeyPairSync('ed25519');
   const pointerSignerPublicKey=pointerKey.publicKey.export({type:'spki',format:'der'}).toString('base64');
   const recoveryFields=source==='live'?{recovery:{keyNumber:1,masterKeyId:'0123456789abcdef',signerPublicKey:pointerSignerPublicKey}}:{};
   const pointer={generation:`gen-2-${nodeId}-20261030T090000Z`,nodeId,...recoveryFields,streamId:venueId,term:2,writtenAt:'2026-10-30T09:00:00.000Z'};
   const bytes=Buffer.from(JSON.stringify({pointer,purpose:'waitron.stream.pointer.v1'}));
   authority={
    async reader(){return {accessKeyId:'temporary',secretAccessKey:'test',sessionToken:'session',expiresAt:new Date(Date.now()+890000).toISOString()};},
    async newestUpload(){return new Date(pointer.writtenAt);},
    async provision(){return {writerReference:'http-replacement-writer',readerReference:'http-replacement-reader',writerCredentials:{accessKeyId:'synthetic-writer',secretAccessKey:'synthetic-secret'}};},
    async read(){return Buffer.from(JSON.stringify({body:pointer,signature:sign(null,bytes,pointerKey.privateKey).toString('base64')}));},
   };
   const streams=new ManagedStreams(db.pool,f.vault,authority,'test-venue-levels');
   const revision=Number((await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].configuration_revision);
   const configured=await streams.configure(f.installed.installationId,revision,{sourceNodeId:nodeId,pointerSignerPublicKey:pointerKey.publicKey.export({type:'spki',format:'der'}).toString('base64')});
   renewWriter=()=>streams.configure(f.installed.installationId,configured.configurationRevision,{sourceNodeId:nodeId,pointerSignerPublicKey});
   await streams.observe(f.installed.installationId,configured.configurationRevision);
  }
  const target=machineTarget(),version=source==='continuous'?1:2;
  const requests=new RecoveryRequests(db.pool,f.vault,origin,undefined,'test-venue-levels',false,authority);
  const recovery=new BackupRecovery(db.pool,f.vault,origin,undefined,'test-venue-levels',false,authority);
  let digest:string;
  if(source==='live'){
   const payload=requestPayloadV2(origin,target.id,'start',target.publicKey,target.code,target.target.digest,Date.now(),true);
   await requests.machine('start',{...target.envelope('start'),payload:payload.toString('base64url'),signature:target.sign(payload)});
   await requests.approve(target.id,target.code,f.session.token,f.session.csrfToken,{source:'snapshot',venueId,oldServerUnavailable:true,acceptDataLoss:true});
   const {live}=await recovery.points(target.id,target.envelope('points'));
   assert(live);
   digest=live.sourceDigest;
   await recovery.select(target.id,target.envelope('select',digest));
  }else{
   await requests.machine('start',target.envelope('start','',Date.now(),origin,version));
   await requests.approve(target.id,target.code,f.session.token,f.session.csrfToken,source==='snapshot'?f.input:{source:'continuous',venueId,oldServerUnavailable:true,acceptDataLoss:true});
   digest=source==='snapshot'?f.point.digest:streamRecoveryDigest(`gen-2-${nodeId}-20261030T090000Z`);
  }
  await recovery.target(target.id,'restored',target.envelope('restored',digest,Date.now(),origin,version));
  const readLive=()=>recovery.target(target.id,'read',target.envelope('read',digest));
  const key=generateKeyPairSync('ed25519');
  const proposed={id:target.id,nodeId,publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),peerPublicKey:randomBytes(32).toString('base64')};
  function proof(action:'prepare'|'status'|'reissue',issuedAt=Date.now()){
   const bytes=replacementPayload(origin,action,proposed,issuedAt);
   return {id:target.id,payload:bytes.toString('base64url'),signature:target.sign(bytes),keySignature:sign(null,bytes,key.privateKey).toString('base64url')};
  }
  const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},planMode:'test-venue-levels',leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),captures:{...(source==='live'?{managedStreams:authority}:{}),vault:f.vault,objects:()=>f.store,async grant(){throw new Error('replacement must not issue data credentials');}}});
  const download=()=>app.request(origin+'/api/recovery/read',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify(target.envelope('read',digest))},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
  const confirmation={oldInstallationId:f.installed.installationId,oldServerUnavailable:'true',confirmReplacement:'true'};
  async function machine(action:'prepare'|'status'|'reissue',envelope=proof(action)){
   return app.request(origin+'/api/replacement/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(envelope)},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
  }
  async function account(action:'inspect'|'replace'|'close',extra:Record<string,string>={},headers:Record<string,string>={}){
   return app.request(origin+'/api/account/recovery/'+action,{method:'POST',headers:{'content-type':'application/json',origin,cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken,...headers},body:JSON.stringify({requestId:target.id,code:target.code,...(action==='replace'?confirmation:{}),...extra})},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
  }
  async function state(){const value:Record<string,unknown>={};for(const table of ['installations','backup_locations','backup_key_versions','backup_points','backup_recoveries','backup_managed_streams','installation_replacements','security_audit_events'])value[table]=(await db.pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;return value;}
  return {...f,db,app,venueId,download,readLive,renewWriter,target,proposed,proof,level,machine,account,state,close:()=>db.close()};
 }catch(error){await db.close();throw error;}
}
async function json(response:Response,status:number){assert.equal(response.status,status,await response.clone().text());return response.json();}
async function refused(response:Response,status:number,error:string){assert.deepEqual(await json(response,status),{error});}

// Dropping the mode at either HTTP composition point must not silently use the permissive legacy default.
for(const source of ['snapshot','continuous'] as const)test(`venue ${source} replacement HTTP refuses machine proposals at level one`,async()=>{
 const f=await fixture(source);try{
  await f.level('registered');const before=await f.state();
  await refused(await f.machine('prepare'),403,'permission_denied');
  assert.deepEqual(await f.state(),before);assert.equal((await json(await f.account('inspect'),200)).replacement,null);
 }finally{await f.close();}
});

for(const source of ['snapshot','continuous'] as const)test(`venue ${source} replacement HTTP refuses activation but retains owner inspection and close`,async()=>{
 const f=await fixture(source);try{
  const proposal=await json(await f.machine('prepare'),200);await f.level('registered');const before=await f.state(),objects=new Map(f.objects);
  await refused(await f.account('replace'),403,'permission_denied');
  for(const action of ['prepare','status'] as const)await refused(await f.machine(action),403,'permission_denied');
  const inspected=await json(await f.account('inspect'),200);assert.equal(inspected.operation.status,'restored');
  assert.equal(inspected.replacement.state,'awaiting_owner');assert.equal(inspected.replacement.publicKey,proposal.publicKey);
  assert.equal(inspected.replacement.source.kind,source);assert.deepEqual(await f.state(),before);
  const closed=await json(await f.account('close'),200);assert.equal(closed.operation.status,'closed');assert.equal(closed.replacement,null);
  assert.deepEqual(await json(await f.account('inspect'),200),closed);
  assert.deepEqual(f.objects,objects);
 }finally{await f.close();}
});

// Machine responses retain their exact existing fields while the owner view includes the chosen recovery source.
for(const source of ['snapshot','continuous'] as const)for(const level of ['connected','hosted'] as const)test(`venue ${source} replacement HTTP at ${level} keeps the machine wire and activates once`,async()=>{
 const f=await fixture(source,level);try{
  const points=(await f.db.pool.query('SELECT * FROM backup_points ORDER BY id')).rows,objects=new Map(f.objects);
  const proposal=await json(await f.machine('prepare'),200);
  const fields=['requestId','pointId','venueId','oldInstallationId','nodeId','environment','publicKey','peerPublicKey','state','expiresAt','organisationName','legalBusinessName','registration'];
  assert.deepEqual(Object.keys(proposal).sort(),fields.sort());assert.equal(proposal.state,'awaiting_owner');assert.equal(proposal.registration,null);
  assert.equal(proposal.venueId,f.venueId);assert.equal(proposal.pointId,source==='snapshot'?f.point.id:null);assert.equal(proposal.nodeId,f.proposed.nodeId);
  const completed=await json(await f.account('replace'),200),replacement=completed.replacement;
  assert.equal(replacement.state,'complete');assert.equal(replacement.source.kind,source);assert.equal(replacement.registration.venueId,f.venueId);
  assert.notEqual(replacement.registration.installationId,f.installed.installationId);
  assert.deepEqual(await json(await f.account('replace'),200),completed);
  const {source:_ownerSource,...machineView}=replacement;
  for(const action of ['prepare','status'] as const)assert.deepEqual(await json(await f.machine(action),200),machineView);
  assert.deepEqual((await f.db.pool.query('SELECT * FROM backup_points ORDER BY id')).rows,points);assert.deepEqual(f.objects,objects);
  assert.equal((await f.db.pool.query('SELECT count(*) FROM installations WHERE venue_id=$1',[f.venueId])).rows[0].count,'2');
  assert.equal((await f.db.pool.query('SELECT count(*) FROM backup_key_versions WHERE venue_id=$1',[f.venueId])).rows[0].count,'2');
  assert.equal((await f.db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='replacement.approved' AND source_id=$1",[f.target.id])).rows[0].count,'1');
  for(const secret of ['recoveryKey','credentials','synthetic-secret'])assert.equal(JSON.stringify(completed).includes(secret),false);
 }finally{await f.close();}
});

for(const source of ['snapshot','continuous'] as const)test(`venue ${source} replacement HTTP completed replay refuses a downgrade`,async()=>{
 const f=await fixture(source);try{
  await json(await f.machine('prepare'),200);const completed=await json(await f.account('replace'),200);
  await f.level('registered');const before=await f.state();
  for(const action of ['prepare','status'] as const)await refused(await f.machine(action),403,'permission_denied');
  await refused(await f.account('replace'),403,'permission_denied');
  assert.deepEqual((await json(await f.account('inspect'),200)).replacement,completed.replacement);assert.deepEqual(await f.state(),before);
 }finally{await f.close();}
});

for(const source of ['snapshot','continuous'] as const)test(`venue ${source} replacement HTTP authenticates both proofs before reporting level refusal`,async()=>{
 const f=await fixture(source);try{
  await f.level('registered');const before=await f.state(),proof=f.proof('prepare'),forged=machineTarget().sign(Buffer.from('forged'));
  for(const field of ['signature','keySignature'] as const)await refused(await f.machine('prepare',{...proof,[field]:forged}),401,'invalid_proof');
  await refused(await f.machine('prepare',f.proof('prepare',Date.now()-61000)),401,'invalid_proof');
  await refused(await f.machine('prepare'),403,'permission_denied');assert.deepEqual(await f.state(),before);
 }finally{await f.close();}
});

for(const source of ['snapshot','continuous'] as const)test(`venue ${source} replacement HTTP retains confirmation session owner and binding guards`,async()=>{
 const f=await fixture(source);try{
  await json(await f.machine('prepare'),200);const before=await f.state();
  await refused(await f.account('replace',{confirmReplacement:'false'}),400,'confirmation_required');
  await refused(await f.account('replace',{oldInstallationId:randomUUID()}),409,'conflict');
  const csrf=await f.account('replace',{}, {'x-csrf-token':'wrong'});assert.equal(csrf.status,403,await csrf.text());
  const session=await f.account('replace',{}, {cookie:''});assert.equal(session.status,401,await session.text());
  f.proposed.nodeId=randomUUID();await refused(await f.machine('prepare'),409,'conflict');
  await f.db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);
  await refused(await f.account('replace'),403,'permission_denied');await refused(await f.account('inspect'),403,'permission_denied');
  assert.deepEqual(await f.state(),before);
 }finally{await f.close();}
});

test('reissue HTTP keeps the machine response and refuses malformed or unsigned requests',async()=>{
 const f=await fixture('snapshot');try{
  const response=await json(await f.machine('reissue'),200);
  assert.equal(response.state,'awaiting_owner');assert.equal(response.publicKey,f.proposed.publicKey);
  assert.equal('source' in response,false);assert.equal('recoveryKey' in response,false);
  await refused(await f.machine('reissue',{...f.proof('reissue'),signature:machineTarget().sign(Buffer.from('forged'))}),401,'invalid_proof');
  await refused(await f.machine('reissue',{...f.proof('reissue'),extra:'unexpected'} as ReturnType<typeof f.proof>),400,'invalid_input');
  await f.db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[f.target.id]);
  await refused(await f.machine('reissue'),410,'unavailable');
 }finally{await f.close();}
});
test('reissue HTTP limits one recovery even when candidate keys and caller IP change',async()=>{
 const f=await fixture('snapshot');try{
  for(let n=0;n<31;n++){
   const candidate=machineTarget(),claims={...f.proposed,publicKey:candidate.publicKey,peerPublicKey:randomBytes(32).toString('base64')};
   const bytes=replacementPayload(origin,'reissue',claims,Date.now());
   const response=await f.app.request(origin+'/api/replacement/reissue',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:f.target.id,payload:bytes.toString('base64url'),signature:f.target.sign(bytes),keySignature:candidate.sign(bytes)})},{incoming:{socket:{remoteAddress:'192.0.2.'+(n+1)}}});
   if(n<30)assert.equal((await json(response,200)).publicKey,candidate.publicKey);
   else assert.equal(response.status,429,await response.text());
  }
 }finally{await f.close();}
});

for(const outcome of ['passed','failed'] as const)test(`Close reports closed after a second check ${outcome}`,async()=>{
 const f=await fixture('snapshot');try{
  await json(await f.machine('prepare'),200);
  await verifyPointFixture(f.db.pool,f.catalogue,f.point.id,outcome==='passed'?undefined:async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'));
  if(outcome==='passed')assert.equal((await json(await f.account('inspect'),200)).replacement.state,'awaiting_owner');
  else await refused(await f.account('inspect'),410,'unavailable');
  const closed=await json(await f.account('close'),200);
  assert.equal(closed.operation.status,'closed');assert.equal(closed.replacement,null);
  if(outcome==='passed'){
   const next=machineTarget();await f.requests.machine('start',next.envelope('start'));
   assert.equal((await f.requests.approve(next.id,next.code,f.session.token,f.session.csrfToken,f.input)).operationId,next.id);
  }else await refused(await f.account('inspect'),410,'unavailable');
 }finally{await f.close();}
});

test('replacing a box after live restore ends both old writer renewal and further recovery grants',async()=>{
 const f=await fixture('live');
 try{
  assert(f.renewWriter);
  await f.renewWriter();
  assert('stream' in await f.readLive());
  assert.equal((await json(await f.download(),200)).source.kind,'continuous');
  await json(await f.machine('prepare'),200);
  const result=await json(await f.account('replace'),200);
  assert.equal(result.replacement.source.kind,'continuous');
  assert.equal(result.replacement.source.sourceNodeId,f.proposed.nodeId);
  await assert.rejects(f.renewWriter(),/backup.revoked/);
  await assert.rejects(f.readLive(),/backup.unavailable/);
 }finally{await f.close();}
});
