import {fillCell} from '../../remote-access/test/fixtures/guest-menu.ts';
import {UsageReconciler} from '../../registration/src/usage-metering.ts';
import {HistoryCleanup,parseHistoryCleanupPolicy} from '../../registration/src/history-cleanup.ts';
import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
import {BackupWorker} from '../src/worker.ts';
import {verifyPointFixture,configureRecoveryVerification,fixtureTarget,verificationOutput} from './fixtures/verification.ts';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {login} from '@waitron-cloud/identity';
import {PairingStore,pairingPayload,SignupStore,RegistrationStore,InstallationStore,MonitorWorker,encodeMachine,transaction,createLeaseIssuer} from '@waitron-cloud/registration';
import {database} from '../../account-http/test/fixtures.ts';
import {BackupKeyVault} from '../src/keys.ts';
import {BackupCaptures} from '../src/captures.ts';
import {BackupCatalogue,pointKeys,checkedRecoveryPoints} from '../src/catalogue.ts';
import {prepareVerification} from '../src/verification-admission.ts';
import {switchPreparationVenue} from '../../registration/src/pairing.ts';
import {BackupRecovery,recoveryPayload} from '../src/recovery.ts';
import {RecoveryRequests,requestPayload} from '../src/recovery-request.ts';
import {ReplacementStore,replacementPayload} from '../src/replacement.ts';
import {venueOverview} from '../../account-http/src/venue-overview.ts';
import {createAccountApp} from '../../account-http/src/app.ts';
import {RemoteAccessStore} from '../../remote-access/src/placement.ts';
import {receipt} from '../src/storage.ts';
import {requestPayloadV2,recoveryPayloadV2} from '../src/recovery-v2.ts';
let db:Awaited<ReturnType<typeof database>>;
before(async()=>{db=await database();});after(async()=>db?.close());
const origin='https://cloud.test';let nextSubnet=60;
function target(version=2){const key=generateKeyPairSync('ed25519');return {id:randomUUID(),code:'12345678',publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),proof(action:'start'|'status',now=Date.now(),at=origin){const b=version===2?requestPayloadV2(at,this.id,action,this.publicKey,this.code,fixtureTarget.digest,now):requestPayload(at,this.id,action,this.publicKey,this.code,now);return {...(version===2?{version:2 as const,target:fixtureTarget}:{}),payload:b.toString('base64url'),signature:sign(null,b,key.privateKey).toString('base64url')};},sign(bytes:Buffer){return sign(null,bytes,key.privateKey).toString('base64url');},recovery(action:'info'|'read'|'restored',digest=''){const b=version===2?recoveryPayloadV2(origin,this.id,action,digest,fixtureTarget.digest,Date.now()):recoveryPayload(origin,this.id,action,digest,Date.now());return {...(version===2?{version:2 as const,target:fixtureTarget}:{}),payload:b.toString('base64url'),signature:sign(null,b,key.privateKey).toString('base64url')};}};}
async function fixture(asReal=false){
 await configureRecoveryVerification(db.pool);
 const vault=new BackupKeyVault(randomBytes(32)),objects=new Map<string,Buffer>(),catalogue=new BackupCatalogue(db.pool,vault,()=>({async copyMonthly(k){
  const bytes=objects.get(k)!;
  objects.set('paris/'+k,bytes);
  return receipt(bytes);
 },async read(k){return objects.get(k)!;},async put(k,b){objects.set(k,Buffer.from(b));return receipt(b);},async remove(k){objects.delete(k);}}),'existing',undefined,asReal);
 const email=randomUUID()+'@example.test',password='a long enough recovery password',signup=new SignupStore(db.pool,db.outbox);
 await signup.request(email);const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);assert('token' in mail);
 const owner=await signup.complete(mail.token,{password,organisationName:email,legalBusinessName:'Recovery SL',countryCode:'ES'}),session=await transaction(db.pool,c=>login(c,{email,password}));
 await prepareConnectionProof(db.pool,owner.accountId,session.token);
 const installedKey=target(),reg=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:installedKey.publicKey,venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await reg.start(binding);await reg.approveCloud(binding,owner.accountId);await reg.approveLocal(binding,randomUUID());const installed=await reg.complete(binding);
 if(asReal)await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[installed.venueId]);
 await catalogue.provision(installed.installationId,{endpoint:'https://store.test',bucket:'recovery-'+randomUUID(),region:'local'});const capture=await catalogue.reserveCapture(installed.installationId,randomUUID()),bytes=Buffer.from('encrypted archive');objects.set(capture.incomingKey,bytes);
 const point=await catalogue.publish(installed.installationId,capture.id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});if(asReal){
  const worker=new BackupWorker(db.pool,catalogue,async(_archive,_key,request)=>verificationOutput(request),'real-replacement-fixture',{customerSnapshotsOnly:true});
  await db.pool.query("INSERT INTO backup_jobs(kind,venue_id,target_id,available_at) VALUES('verify',$1,$2,'-infinity')",[installed.venueId,point.id]);
  assert.equal(await worker.runOnce(),true);
 }else await verifyPointFixture(db.pool,catalogue,point.id);
 return {installedKey,reg,binding,owner,session,installed,point,capture,vault,objects,catalogue,recovery:new BackupRecovery(db.pool,vault,origin,undefined,'existing',asReal),requests:new RecoveryRequests(db.pool,vault,origin,undefined,'existing',asReal)};
}

async function ready(asReal=false,existing?:Awaited<ReturnType<typeof fixture>>,chart?:string){
 const f=existing??await fixture(asReal),t=target();await f.requests.machine('start',t.proof('start'));
 await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{pointId:f.point.id,oldServerUnavailable:true,acceptDataLoss:true});
  await f.recovery.target(t.id,'restored',t.recovery('restored',f.point.digest));
 const key=generateKeyPairSync('ed25519'),publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),peerPublicKey=randomBytes(32).toString('base64');
 const proposed={id:t.id,nodeId:f.point.sourceNodeId,publicKey,peerPublicKey};
 const envelope=(action:'prepare'|'status'|'reissue',environment=asReal?'production':'test')=>{const issuedAt=Date.now();
  const bytes=environment==='test'?replacementPayload(origin,action,proposed,issuedAt)
   :Buffer.from(JSON.stringify(['waitron-cloud-replacement-v2',origin,t.id,action,proposed.nodeId,environment,publicKey,peerPublicKey,issuedAt,...(chart&&action!=='status'?[chart]:[])]));return {id:t.id,payload:bytes.toString('base64url'),signature:t.sign(bytes),keySignature:sign(null,bytes,key.privateKey).toString('base64url')};};
 return {...f,t,key,proposed,envelope,store:new ReplacementStore(db.pool,f.vault,origin,'existing',asReal)};
}
function renewalClient(vault:BackupKeyVault){
  const captures={customerSnapshotsOnly:true,vault,objects:()=>({async read():Promise<Buffer>{throw Error();},async put():Promise<never>{throw Error();},async remove(){throw Error();}}),async grant():Promise<never>{throw Error();}};
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,
  config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
  captures,leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'))});
 async function renew(installationId:string,signBytes:(bytes:Buffer)=>string){
  const bytes=encodeMachine({origin,action:'renew',installationId,operationId:randomUUID(),issuedAt:Date.now(),lease:'',body:'{}'});
  return app.request(origin+'/api/installations/renew',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({payload:bytes.toString('base64url'),signature:signBytes(bytes)})},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
 }
 return {renew,app};
}
test('a practice restore does not become a live restore when the venue goes live',async()=>{
 const f=await ready();
 await f.store.machine('prepare',f.envelope('prepare'));
 await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[f.installed.venueId]);
 const reply=await renewalClient(f.vault).renew(f.installed.installationId,f.installedKey.sign);
 assert.equal(reply.status,403);
 assert.deepEqual(await reply.json(),{error:'revoked',wentLive:true});
});
for(const action of ['prepare','status'] as const)test(`reject a list on ${action==='prepare'?'practice prepare':'Live status'}`,async()=>{
 const live=action==='status',f=await ready(live);
 if(live)await f.store.machine('prepare',f.envelope('prepare'));
 const bytes=replacementPayload(origin,action,{...f.proposed,environment:live?'production':'test',replacementChart:'YQ'},Date.now());
 await assert.rejects(f.store.machine(action,{id:f.t.id,payload:bytes.toString('base64url'),signature:f.t.sign(bytes),
  keySignature:sign(null,bytes,f.key.privateKey).toString('base64url')}),/invalid_proof/);
});
test('only fresh keys can replace or remove a pending Live list',async()=>{
 const f=await ready(true,undefined,'YQ');
 await f.store.machine('prepare',f.envelope('prepare'));
 const saved=async()=>(await db.pool.query('SELECT replacement_chart FROM installation_replacements WHERE id=$1',[f.t.id])).rows[0].replacement_chart;
 async function reissue(key:typeof f.key,peerPublicKey:string,replacementChart?:string){
  const publicKey=key.publicKey.export({type:'spki',format:'der'}).toString('base64url');
  const bytes=replacementPayload(origin,'reissue',{...f.proposed,environment:'production',publicKey,peerPublicKey,...(replacementChart?{replacementChart}:{})},Date.now());
  await f.store.machine('reissue',{id:f.t.id,payload:bytes.toString('base64url'),signature:f.t.sign(bytes),keySignature:sign(null,bytes,key.privateKey).toString('base64url')});
 }
 await reissue(f.key,f.proposed.peerPublicKey,'Yg');assert.equal(await saved(),'YQ');
 await reissue(generateKeyPairSync('ed25519'),randomBytes(32).toString('base64'),'Yg');assert.equal(await saved(),'Yg');
 await reissue(generateKeyPairSync('ed25519'),randomBytes(32).toString('base64'));assert.equal(await saved(),null);
});
test('the size limit rejects an extra decoded byte',async()=>{
 const f=await ready(true,undefined,Buffer.alloc(32769).toString('base64url'));
 await assert.rejects(f.store.machine('prepare',f.envelope('prepare')),/invalid_proof/);
});
test('a live replacement without a chart keeps the original response',async()=>{
 const f=await ready(true);
 await f.store.machine('prepare',f.envelope('prepare'));
 await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 const reply=await renewalClient(f.vault).renew(f.installed.installationId,f.installedKey.sign);
 assert.equal(reply.status,403);
 assert.deepEqual(await reply.json(),{error:'revoked',wentLive:true});
});
test('each live predecessor learns of its own restore even after recovery cleanup',async()=>{
 const firstChart=Buffer.alloc(32768,1).toString('base64url'),secondChart=Buffer.from('second signed list').toString('base64url');
 const first=await ready(true,undefined,firstChart);
 const {renew,app}=renewalClient(first.vault);
 const original=()=>renew(first.installed.installationId,first.installedKey.sign);
 const prepared=await app.request(origin+'/api/replacement/prepare',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(first.envelope('prepare'))},{incoming:{socket:{remoteAddress:'192.0.2.1'}}});
 assert.equal(prepared.status,200);
 assert.equal((await original()).status,200);
 const middle=await first.store.complete(first.t.id,first.session.token,first.session.csrfToken,confirm(first));
 await first.recovery.close(first.session.token,first.session.csrfToken,first.t.id);
 const second=await ready(true,first,secondChart);
 await second.store.machine('reissue',second.envelope('reissue'));
 const last=await second.store.complete(second.t.id,second.session.token,second.session.csrfToken,
  {...confirm(second),oldInstallationId:middle.registration.installationId});
 await second.recovery.close(second.session.token,second.session.csrfToken,second.t.id);
 const ids=[first.t.id,second.t.id];
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=ANY($1::uuid[])",[ids]);
 await new UsageReconciler(db.pool).runOnce(100);
 const cleanup=new HistoryCleanup(db.pool);
 await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{recoveryHistory:(await db.pool.query('SELECT clock_timestamp() AS cutoff')).rows[0].cutoff.toISOString()}}),{apply:true});
 assert.equal((await db.pool.query('SELECT id FROM installation_replacements WHERE id=ANY($1::uuid[])',[ids])).rowCount,0);
 for(const [reply,replacementChart] of [[await original(),firstChart],[await renew(middle.registration.installationId,b=>sign(null,b,first.key.privateKey).toString('base64url')),secondChart]] as const){
  assert.equal(reply.status,403);
  assert.deepEqual(await reply.json(),{error:'revoked',wentLive:true,replacementChart});
 }
 assert.equal((await renew(last.registration.installationId,b=>sign(null,b,second.key.privateKey).toString('base64url'))).status,200);
});
test('real snapshot recovery confirms and replays only a production replacement',async()=>{
 const f=await ready(true);
 await assert.rejects(f.store.machine('prepare',f.envelope('prepare','test')),/permission_denied/);
 const proposal=await f.store.machine('prepare',f.envelope('prepare'));
 assert.equal(proposal.environment,'production');
 const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 assert.equal(result.environment,'production');
 assert.equal(result.registration.venueId,f.installed.venueId);
 await assert.rejects(f.store.machine('status',f.envelope('status','test')),/permission_denied/);
 assert.deepEqual(await f.store.machine('status',f.envelope('status')),result);
});

for(const pending of [false,true])test(`reissue ${pending?'replaces a pending':'creates an absent'} proposal with fresh keys and replays completion`,async()=>{
 const f=await ready();
 if(pending)await f.store.machine('prepare',f.envelope('prepare'));
 const before=(await db.pool.query('SELECT * FROM installation_replacements WHERE id=$1',[f.t.id])).rows[0];
 const key=generateKeyPairSync('ed25519'),candidate={...f.proposed,publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),peerPublicKey:randomBytes(32).toString('base64')};
 const envelope=()=>{const b=replacementPayload(origin,'reissue',candidate,Date.now());return {id:f.t.id,payload:b.toString('base64url'),signature:f.t.sign(b),keySignature:sign(null,b,key.privateKey).toString('base64url')};};
 const proposal=await f.store.machine('reissue',envelope());
 assert.equal(proposal.state,'awaiting_owner');assert.equal(proposal.publicKey,candidate.publicKey);assert.equal(proposal.peerPublicKey,candidate.peerPublicKey);
 assert.equal(proposal.venueId,f.installed.venueId);assert.equal(proposal.nodeId,f.proposed.nodeId);
 assert.deepEqual(await f.store.machine('reissue',envelope()),proposal);
 const saved=(await db.pool.query('SELECT * FROM installation_replacements WHERE id=$1',[f.t.id])).rows[0];
 assert.equal(saved.id,f.t.id);assert.equal(saved.old_installation_id,f.installed.installationId);
 if(before)assert.deepEqual(saved.created_at,before.created_at);
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
 assert.equal((await db.pool.query('SELECT active_key_version FROM backup_locations WHERE venue_id=$1',[f.installed.venueId])).rows[0].active_key_version,1);
 const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 assert.equal(result.publicKey,candidate.publicKey);
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 day',status='closed' WHERE id=$1",[f.t.id]);
 assert.deepEqual(await f.store.machine('reissue',envelope()),result);
 await assert.rejects(f.store.machine('reissue',f.envelope('reissue')),/conflict/);
});
test('reissue refuses expired recovery without replacing its saved candidate',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 const before=(await db.pool.query('SELECT * FROM installation_replacements WHERE id=$1',[f.t.id])).rows;
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[f.t.id]);
 await assert.rejects(f.store.machine('reissue',f.envelope('reissue')),/unavailable/);
 assert.deepEqual((await db.pool.query('SELECT * FROM installation_replacements WHERE id=$1',[f.t.id])).rows,before);
});
test('restoring an older copy preserves the weekly schedule and the previous box’s newer file',async()=>{
 const f=await fixture();
 const schedule=async(id:string)=>db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[id]);
 async function send(id:string){
  const capture=await f.catalogue.reserveCapture(id,randomUUID()),bytes=Buffer.from('weekly '+id);
  f.objects.set(capture.incomingKey,bytes);
  const point=await f.catalogue.publish(id,capture.id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:f.point.sourceNodeId,modules:{core:1}});
  await verifyPointFixture(db.pool,f.catalogue,point.id);
  return point;
 }
 await schedule(f.installed.installationId);
 const month=await send(f.installed.installationId);
 const newer=await send(f.installed.installationId);
 const r=await ready(false,f);
 await r.store.machine('prepare',r.envelope('prepare'));
 const result=await r.store.complete(r.t.id,r.session.token,r.session.csrfToken,
  {oldInstallationId:f.installed.installationId,oldServerUnavailable:true,confirmReplacement:true});
 const id=result.registration.installationId;
 const settings=(await db.pool.query("SELECT configuration FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'",[id])).rows[0];
 await send(id);
 const today=new Date(),day=(n:number)=>new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()-2,n));
 for(const [point,date] of [[month,day(1)],[newer,day(8)]] as const){
  await db.pool.query('UPDATE backup_points SET captured_at=$2 WHERE id=$1',[point.id,date]);
  await db.pool.query('UPDATE backup_captures SET created_at=$2 WHERE id=$1',[point.id,date]);
 }
 assert.equal(await f.catalogue.cleanupOne(f.installed.venueId,day(8+29)),null);
 assert(f.objects.has(newer.objectKey));
 assert.equal(settings.configuration.schedule,'weekly');
 assert.equal(await f.catalogue.cleanupOne(f.installed.venueId,day(8+31)),newer.id);
 assert(f.objects.has('paris/'+month.objectKey));
});
test('restored replacement preserves venue and history, retires old authority, and replays one result',async()=>{
 const f=await ready();
 const proposal=await f.store.machine('prepare',f.envelope('prepare'));
 assert.equal(proposal.state,'awaiting_owner');assert.equal(proposal.oldInstallationId,f.installed.installationId);
 assert.deepEqual(await f.store.machine('prepare',f.envelope('prepare')),proposal);
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
 const confirmations={oldInstallationId:f.installed.installationId,oldServerUnavailable:true,confirmReplacement:true};
 const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirmations);
 assert.equal(result.state,'complete');assert.equal(result.registration.venueId,f.installed.venueId);assert.notEqual(result.registration.installationId,f.installed.installationId);
 const event=(await db.pool.query("SELECT * FROM security_audit_events WHERE event_type='replacement.approved' AND source_id=$1",[f.t.id])).rows[0];
 assert.equal(event.organisation_id,f.owner.organisationId);assert.equal(event.venue_id,f.installed.venueId);assert.equal(event.actor_kind,'account');assert.equal(event.actor_id,f.owner.accountId);assert.equal(event.subject_id,f.t.id);
 assert.deepEqual(await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirmations),result);
 assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='replacement.approved' AND source_id=$1",[f.t.id])).rows[0].count,'1');
 assert.deepEqual(await f.store.machine('status',f.envelope('status')),result);
 const rows=(await db.pool.query('SELECT * FROM installations WHERE venue_id=$1',[f.installed.venueId])).rows;
 assert.equal(rows.length,2);const old=rows.find(r=>r.id===f.installed.installationId);assert(old.revoked_at);assert.equal(old.superseded_by,result.registration.installationId);
 assert.equal(rows.filter(r=>!r.superseded_by).length,1);
 assert.equal((await db.pool.query('SELECT installation_id FROM backup_points WHERE id=$1',[f.point.id])).rows[0].installation_id,f.installed.installationId);
 await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=$1',[f.point.id]);
 let consulted=false;
 const checks=new BackupCatalogue(db.pool,f.vault,()=>{consulted=true;throw Error('unexpected storage');});
 assert.equal(await checks.weeklyPresence(result.registration.installationId,f.point.id),'unknown');
 assert.equal(consulted,false);
 await assert.rejects(f.catalogue.reserveCapture(f.installed.installationId,randomUUID()),/revoked/);
 const capture=await f.catalogue.reserveCapture(result.registration.installationId,randomUUID());assert.equal(capture.keyVersion,2);assert.notEqual(capture.keys.recoveryKey,f.capture.keys.recoveryKey);
 const states=(await db.pool.query('SELECT * FROM installation_services WHERE installation_id=$1',[result.registration.installationId])).rows;
 const originalStates=states.filter(s=>s.service!=='content_translation');assert.equal(originalStates.length,3);assert(originalStates.every(s=>s.state!=='ready'));
 assert.deepEqual(states.filter(s=>s.service==='content_translation').map(s=>[s.state,s.configuration]),[['ready',{}]]);
 await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()-interval '1 day',status='closed' WHERE id=$1",[f.t.id]);
 assert.deepEqual(await f.store.machine('status',f.envelope('status')),result);
 assert.deepEqual(await f.store.machine('prepare',f.envelope('prepare')),result);
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[result.registration.installationId]);
 await assert.rejects(f.store.machine('status',f.envelope('status')),/revoked/);
});
test('preparation replacement requires the venue label for completion and replay',async()=>{
 const f=await ready(),store=new ReplacementStore(db.pool,f.vault,origin,'existing',true);
 await assert.rejects(store.machine('prepare',f.envelope('prepare')),/permission_denied/);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 assert.equal((await store.machine('prepare',f.envelope('prepare'))).state,'awaiting_owner');
 await db.pool.query('UPDATE venues SET venue_kind=NULL WHERE id=$1',[f.installed.venueId]);
 await assert.rejects(store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/permission_denied/);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 const result=await store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 assert.equal(result.registration.venueId,f.installed.venueId);
 assert.deepEqual(await store.machine('status',f.envelope('status')),result);
 await db.pool.query('UPDATE venues SET venue_kind=NULL WHERE id=$1',[f.installed.venueId]);
 await assert.rejects(store.machine('status',f.envelope('status')),/permission_denied/);
});
test('a practice schedule and interrupted weekly removal cannot carry over to Live',async()=>{
 const f=await fixture();
 const {venueId,installationId:sourceInstallationId}=f.installed;
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[venueId]);
 await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[sourceInstallationId]);
 await db.pool.query('UPDATE backup_points SET weekly=true,deleting=true WHERE id=$1',[f.point.id]);
 const live=new BackupCatalogue(db.pool,f.vault,()=>assert.fail('no storage calls'),'existing',undefined,true);
 const registration=await transaction(db.pool,client=>switchPreparationVenue(client,{
  accountId:f.owner.accountId,venueId,sourceInstallationId,publicKey:target().publicKey,
 },(tx,id,location)=>live.provision(id,location,tx)));
 const {rows:[row]}=await db.pool.query(`SELECT s.configuration->>'schedule' AS schedule,p.practice,
  p.keep_until>clock_timestamp()+interval '719 hours' AS kept FROM installation_services s,backup_points p
  WHERE s.installation_id=$1 AND s.service='retained_snapshots' AND p.id=$2`,[registration.installationId,f.point.id]);
 assert.deepEqual(row,{schedule:null,practice:true,kept:true});
});

test('taking a preparation venue live retires its recovery and verification authority', async () => {
 const f = await ready();
 const {venueId, installationId: sourceInstallationId} = f.installed;
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1", [venueId]);
 const replacement = new ReplacementStore(db.pool, f.vault, origin, 'existing', true);
 assert.equal((await replacement.machine('prepare', f.envelope('prepare'))).state, 'awaiting_owner');
 const points = () => transaction(db.pool, client => checkedRecoveryPoints(client, venueId, fixtureTarget.digest));
 assert.deepEqual((await points()).map(({point}) => point.id), [f.point.id]);
 const {capturedAt, digest, modules, retention, size, sourceNodeId} = f.point;
 const publish = () => f.catalogue.publish(sourceInstallationId, f.capture.id, {capturedAt, digest, modules, retention, size, sourceNodeId});
 assert.equal((await publish()).id, f.point.id);

 const claimId = randomUUID();
 const {rows: [job]} = await db.pool.query(`UPDATE backup_jobs SET status='running', claim_id=$2,
   lease_until=clock_timestamp()+interval '2 minutes', attempts=attempts+1
   WHERE kind='verify' AND target_id=$1 RETURNING id,attempts`, [f.point.id,claimId]);
 const candidate = target();
 const customerCatalogue = new BackupCatalogue(db.pool, f.vault,
  () => { throw Error('provisioning does not access the archive'); }, 'existing', undefined, true);
 const state = async () => (await db.pool.query(
  'SELECT * FROM backup_points WHERE id=$1', [f.point.id])).rows[0];
 const before = await state();
 await assert.rejects(transaction(db.pool, client => switchPreparationVenue(client, {
  accountId: f.owner.accountId, venueId, sourceInstallationId, publicKey: candidate.publicKey,
 }, async () => { throw Error('reclaim failed'); })), /reclaim failed/);
 assert.deepEqual(await state(), before);
 const databaseTime = async () => (await db.pool.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime();
 const start = await databaseTime();
 const registration = await transaction(db.pool, client => switchPreparationVenue(client, {
  accountId: f.owner.accountId, venueId, sourceInstallationId, publicKey: candidate.publicKey,
 }, (transactionClient, id, location) => customerCatalogue.provision(id, location, transactionClient)));
 assert.ok(registration, 'the owner receives a production registration for the same venue');
 assert.equal(registration.venueId, venueId);
 assert.notEqual(registration.installationId, sourceInstallationId);
 assert.deepEqual((await db.pool.query('SELECT environment,venue_kind FROM venues WHERE id=$1', [venueId])).rows,
  [{environment: 'production', venue_kind: null}]);
 const kept = await state();
 assert.equal(kept.deleting, true);
 assert.equal(kept.practice, true);
 const duration = 30 * 86400000;
 assert.ok(kept.keep_until >= start + duration && kept.keep_until <= (await databaseTime()) + duration,
  'practice copy expires thirty days after the switch');
 assert.deepEqual(await points(), []);
 assert.equal(await transaction(db.pool, client => prepareVerification(client, {
  id: job.id, venueId, pointId: f.point.id, claimId, number: job.attempts,
  controllerScope: 'go-live', customerSnapshotsOnly: true,
 })), undefined);
 const {rows: [recovery]} = await db.pool.query('SELECT status FROM backup_recoveries WHERE id=$1', [f.t.id]);
 assert.equal(recovery.status, 'closed');
 await assert.rejects(replacement.complete(f.t.id, f.session.token, f.session.csrfToken, confirm(f)), /unavailable/);
 await assert.rejects(publish(), /revoked/);

 const {installationId} = registration;
 const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
 const captures = new BackupCaptures(db.pool, issuer, origin, {
  vault: f.vault,
  objects: () => { throw Error('reservation does not access the archive'); },
  async grant() { throw Error('this box uses a signed upload'); },
  async signUpload() { return {uploadUrl: 'https://store.test/synthetic-upload', expiresAt: new Date(Date.now() + 600000).toISOString()}; },
  customerSnapshotsOnly: true,
 });
 const issuedAt = Date.now(), operationId = randomUUID();
 const lease = issuer.issue({origin, leaseId: randomUUID(), installationId, venueId, environment: 'production',
  publicKey: candidate.publicKey, issuedAt, expiresAt: issuedAt + 600000});
 const bytes = encodeMachine({origin, action: 'backup-reserve', installationId, operationId, issuedAt,
  lease: JSON.stringify(lease), body: '{"upload":"presigned-put-v1"}'});
 const reservation = await captures.execute('backup-reserve', {payload: bytes.toString('base64url'), signature: candidate.sign(bytes)});
 assert.equal(reservation.venueId, venueId);
 assert.equal(reservation.installationId, installationId);
 assert.equal(reservation.keyVersion, 2);
 assert.ok('recoveryKey' in reservation);
 assert.notEqual(reservation.recoveryKey, f.capture.keys.recoveryKey);
});
test('a restored continuous operation keeps the existing owner-confirmed replacement path',async()=>{
 const f=await ready(),generation=`gen-2-${f.point.sourceNodeId}-20260925T190000Z`;
 await db.pool.query(`UPDATE backup_recoveries SET source_kind='continuous',point_id=NULL,verification_target=NULL,verification_attempt_id=NULL,selection_open=NULL,stream_configuration_revision=2,
  stream_generation=$2,stream_recoverable_at=clock_timestamp(),stream_source_node_id=$3 WHERE id=$1`,[f.t.id,generation,f.point.sourceNodeId]);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 const preparation=new ReplacementStore(db.pool,f.vault,origin,'existing',true);
 await assert.rejects(preparation.machine('prepare',f.envelope('prepare')),/permission_denied/);
 await db.pool.query('UPDATE venues SET venue_kind=NULL WHERE id=$1',[f.installed.venueId]);
 const proposal=await f.store.machine('prepare',f.envelope('prepare'));assert.equal(proposal.source.kind,'continuous');assert.equal(proposal.pointId,null);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[f.installed.venueId]);
 await assert.rejects(preparation.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/permission_denied/);
 await db.pool.query('UPDATE venues SET venue_kind=NULL WHERE id=$1',[f.installed.venueId]);
 const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));assert.equal(result.state,'complete');assert.equal(result.registration.venueId,f.installed.venueId);
});
const confirm=(f:Awaited<ReturnType<typeof ready>>)=>({oldInstallationId:f.installed.installationId,oldServerUnavailable:true,confirmReplacement:true});
test('ordinary completed replacement replay retains its authority after the owner is disabled',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 await db.pool.query('UPDATE cloud_accounts SET disabled_at=clock_timestamp() WHERE id=$1',[f.owner.accountId]);
 assert.deepEqual(await f.store.machine('status',f.envelope('status')),result);
});
test('an abandoned proposal does not prevent a new recovery replacing the same installation',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));await f.recovery.close(f.session.token,f.session.csrfToken,f.t.id);
 const t=target();await f.requests.machine('start',t.proof('start'));await f.requests.approve(t.id,t.code,f.session.token,f.session.csrfToken,{pointId:f.point.id,oldServerUnavailable:true,acceptDataLoss:true});await f.recovery.target(t.id,'restored',t.recovery('restored',f.point.digest));
 const key=generateKeyPairSync('ed25519'),c={...f.proposed,id:t.id,publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),peerPublicKey:randomBytes(32).toString('base64')};const b=replacementPayload(origin,'prepare',c,Date.now());
 assert.equal((await f.store.machine('prepare',{id:t.id,payload:b.toString('base64url'),signature:t.sign(b),keySignature:sign(null,b,key.privateKey).toString('base64url')})).state,'awaiting_owner');
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/unavailable/);
});
test('completion rechecks the verified snapshot and rolls all authority changes back',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));await db.pool.query("UPDATE backup_points SET verification='failed' WHERE id=$1",[f.point.id]);
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/unavailable/);
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
 assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='replacement.approved' AND source_id=$1",[f.t.id])).rows[0].count,'0');
});
for(const full of [true,false])test(`restoring a removed box keeps its printed name on a ${full?'full':'partly occupied'} gateway`,async()=>{
 const f=await ready(),other=await fixture(),remote=new RemoteAccessStore(db.pool),cell=randomUUID();
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:`${cell}.test`,zone:'replacement.test',subnet:nextSubnet++,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.test:51820'});
 const old=await remote.provision(f.installed.installationId,cell,randomBytes(32).toString('base64'));
 await new InstallationStore(db.pool,issuer,origin).revokeWithSession(f.session.token,f.session.csrfToken,f.installed.installationId,{removeFromPortal:true});
 const neighbour=await remote.provision(other.installed.installationId,cell,randomBytes(32).toString('base64'));
 assert.equal(neighbour.address,old.address);
 if(full)await fillCell(db,cell,63);
 await f.store.machine('prepare',f.envelope('prepare'));
 const restored=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 const id=restored.registration.installationId;
 assert.equal((await remote.manifest(cell)).routes.some(r=>r.installationId===id),false);
 const connect=()=>remote.provision(id,cell,f.proposed.peerPublicKey);
 await assert.rejects(remote.provision(id,cell,old.peerPublicKey),/placement_conflict/);
 if(full){
  await assert.rejects(connect(),/cell_full/);
  await new InstallationStore(db.pool,issuer,origin).revokeWithSession(other.session.token,other.session.csrfToken,other.installed.installationId,{removeFromPortal:true});
 }
 await connect();
 const route=(await remote.manifest(cell)).routes.find(r=>r.installationId===id)!;
 assert.deepEqual(route.publicHostnames,[old.publicHostname]);
 assert.equal(route.address,full?old.address:old.address.replace(/\.2$/,'.3'));
});
test('fresh remote peer replaces only this venue while preserving hostnames, address and history',async()=>{
 const f=await ready(),other=await fixture(),remote=new RemoteAccessStore(db.pool),cell=randomUUID();await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:'replacement.test',subnet:42,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.test:51820'});
 const old=await remote.provision(f.installed.installationId,cell,randomBytes(32).toString('base64')),neighbour=await remote.provision(other.installed.installationId,cell,randomBytes(32).toString('base64'));
 await f.store.machine('prepare',f.envelope('prepare'));const [a,b]=await Promise.all([f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),new ReplacementStore(db.secondPool,f.vault,origin).complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f))]);assert.deepEqual(a,b);
 const manifest=await remote.manifest(cell),route=manifest.routes.find(r=>r.venueId===f.installed.venueId)!;
 assert.equal(route.installationId,a.registration.installationId);assert.equal(route.peerPublicKey,f.proposed.peerPublicKey);assert.deepEqual(route.publicHostnames,[old.publicHostname]);for(const field of ['staffHostname','address','port'] as const)assert.equal(route[field],old[field]);
 assert.equal(manifest.routes.find(r=>r.venueId===other.installed.venueId)!.peerPublicKey,neighbour.peerPublicKey);assert(!JSON.stringify(manifest).includes(old.peerPublicKey));
});
for(const via of ['store','portal'] as const)for(const customerGuestMenu of [true,false])test(`a replacement approved through the ${via} ${customerGuestMenu?'with customer menu cells saves the assigned staff name':"without customer menu cells saves the owner's staff name"} for the new box`,async()=>{
 const f=await ready(),cell=randomUUID(),remote=new RemoteAccessStore(db.pool);
 await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:`${cell}.test`,zone:'replacement.test',subnet:nextSubnet++,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.test:51820'});
 const old=await remote.provision(f.installed.installationId,cell,randomBytes(32).toString('base64')),custom=`staff.${cell}.example`;
 await db.pool.query("UPDATE remote_hostnames SET hostname=$2 WHERE venue_id=$1 AND kind='staff'",[f.installed.venueId,custom]);
 const menu=`menu.${cell}.example`,chosen=`sol.${cell}.test`;
 if(customerGuestMenu)await db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)',[f.installed.venueId,chosen]);
 await db.pool.query("UPDATE remote_hostnames SET hostname=$2 WHERE venue_id=$1 AND kind='public'",[f.installed.venueId,menu]);
 await f.store.machine('prepare',f.envelope('prepare'));
 if(via==='store')await new ReplacementStore(db.pool,f.vault,origin,'existing',false,customerGuestMenu).complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 else{
  const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),captures:{vault:f.vault,objects:()=>({async read(){throw Error();},async put(){throw Error();},async remove(){throw Error();}}),async grant(){throw Error();}},
   ...(customerGuestMenu?{tunnelProvision:{mode:'customer' as const,cells:{cellId:cell}}}:{})});
  const reply=await app.request(origin+'/api/account/recovery/replace',{method:'POST',headers:{'content-type':'application/json',origin,cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken},body:JSON.stringify({requestId:f.t.id,code:f.t.code,oldInstallationId:f.installed.installationId,oldServerUnavailable:'true',confirmReplacement:'true'})},{incoming:{socket:{remoteAddress:'192.0.2.235'}}});
  assert.equal(reply.status,200,await reply.clone().text());
 }
 const saved=(await db.pool.query("SELECT s.configuration FROM installation_services s JOIN installations i ON i.id=s.installation_id WHERE i.venue_id=$1 AND i.superseded_by IS NULL AND s.service='remote_access'",[f.installed.venueId])).rows[0].configuration;
 assert.equal(saved.staffHostname,customerGuestMenu?old.staffHostname:custom);
 assert.equal(saved.publicHostname,menu);
 assert.deepEqual(saved.publicHostnames,customerGuestMenu?[old.publicHostname,chosen,menu]:[old.publicHostname,menu]);
 const route=(await remote.manifest(cell)).routes.find(r=>r.venueId===f.installed.venueId)!;
 assert.deepEqual(route.publicHostnames,customerGuestMenu?[menu,chosen,old.publicHostname]:[menu,old.publicHostname]);
});
test('proofs, actual restore, owner authority, confirmations and changed bindings are required',async()=>{
 const f=await ready();
 await assert.rejects(f.store.machine('prepare',f.envelope('status')),/invalid_proof/);
 await assert.rejects(f.store.machine('prepare',{...f.envelope('prepare'),signature:target().sign(Buffer.from('wrong'))}),/invalid_proof/);
 await assert.rejects(f.store.machine('prepare',{...f.envelope('prepare'),keySignature:target().sign(Buffer.from('wrong'))}),/invalid_proof/);
 await db.pool.query("UPDATE backup_recoveries SET status='pending' WHERE id=$1",[f.t.id]);await assert.rejects(f.store.machine('prepare',f.envelope('prepare')),/unavailable/);await db.pool.query("UPDATE backup_recoveries SET status='restored' WHERE id=$1",[f.t.id]);
 const node=f.proposed.nodeId;f.proposed.nodeId=randomUUID();await assert.rejects(f.store.machine('prepare',f.envelope('prepare')),/conflict/);f.proposed.nodeId=node;
 await f.store.machine('prepare',f.envelope('prepare'));f.proposed.peerPublicKey=randomBytes(32).toString('base64');await assert.rejects(f.store.machine('prepare',f.envelope('prepare')),/conflict/);
 const foreign=await fixture();await assert.rejects(f.store.complete(f.t.id,foreign.session.token,foreign.session.csrfToken,confirm(f)),/permission_denied/);
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,{...confirm(f),confirmReplacement:false}),/confirmation_required/);
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,{...confirm(f),oldInstallationId:randomUUID()}),/conflict/);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE account_id=$1',[f.owner.accountId]);await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/permission_denied/);
});
for(const deadline of ['recovery','session'])test(`replacement rolls back when ${deadline} expires waiting for a resource`,async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 if(deadline==='recovery')await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1",[f.t.id]);else await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '1 second' WHERE account_id=$1",[f.owner.accountId]);
 const lock=await db.secondPool.connect();let pending:Promise<unknown>|undefined;
 try{await lock.query('BEGIN');await lock.query('SELECT venue_id FROM backup_locations WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);pending=f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));const rejects=assert.rejects(pending,deadline==='recovery'?/unavailable/:/session_expired/);void rejects.catch(()=>{});
 let waited=false;for(let i=0;i<150;i++){if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%FOR UPDATE OF l%'",[db.schema])).rowCount){waited=true;break;}await new Promise(r=>setTimeout(r,10));}assert(waited);await new Promise(r=>setTimeout(r,1100));await lock.query('COMMIT');await rejects;
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);assert.equal((await db.pool.query('SELECT active_key_version FROM backup_locations WHERE venue_id=$1',[f.installed.venueId])).rows[0].active_key_version,1);
 }finally{await lock.query('ROLLBACK');lock.release();await pending?.catch(()=>{});}
});
test('HTTP requires two proofs, matching owner code and explicit confirmation; responses contain no keys or storage grants',async()=>{
 const f=await ready();const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),captures:{vault:f.vault,objects:()=>({async read(){throw Error();},async put(){throw Error();},async remove(){throw Error();}}),async grant(){throw Error('replacement must not issue storage grants');}}});
 const post=(path:string,body:unknown,owner=false,headers:Record<string,string>={},ip='192.0.2.234')=>app.request(origin+path,{method:'POST',headers:{'content-type':'application/json',...(owner?{origin,cookie:'__Host-cloud_session='+f.session.token,'x-csrf-token':f.session.csrfToken}:{}),...headers},body:JSON.stringify(body)},{incoming:{socket:{remoteAddress:ip}}});
 const owner=(action:string,extra:Record<string,string>={})=>post('/api/account/recovery/'+action,{requestId:f.t.id,code:f.t.code,...extra},true);
 assert.equal((await post('/api/replacement/prepare',f.envelope('prepare'),false,{origin})).status,403);
 const prepared=await post('/api/replacement/prepare',f.envelope('prepare'));assert.equal(prepared.status,200);assert(!('source' in await prepared.json()));
 const inspected=await owner('inspect');assert.equal(inspected.status,200);assert.equal((await inspected.json()).replacement.state,'awaiting_owner');
 assert.equal((await owner('replace',{oldInstallationId:f.installed.installationId,oldServerUnavailable:'true',confirmReplacement:'false'})).status,400);
 const body={requestId:f.t.id,code:f.t.code,oldInstallationId:f.installed.installationId,oldServerUnavailable:'true',confirmReplacement:'true'};
 assert.equal((await post('/api/account/recovery/replace',body,true,{'x-csrf-token':'wrong'})).status,403);
 assert.equal((await post('/api/account/recovery/replace',{...body,code:'00000000'},true)).status,410);
 const done=await post('/api/account/recovery/replace',body,true);assert.equal(done.status,200);const result=await done.json();assert.equal(result.replacement.state,'complete');assert(!JSON.stringify(result).includes(f.capture.keys.recoveryKey));assert(!JSON.stringify(result).includes('secretAccessKey'));
 const closed=await owner('close');assert.equal(closed.status,200);assert.equal((await closed.json()).replacement.state,'complete');
 for(let n=0;n<29;n++)assert.equal((await post('/api/replacement/status',f.envelope('status'),false,{},'198.51.100.'+(n+1))).status,200);
 assert.equal((await post('/api/replacement/status',f.envelope('status'),false,{},'198.51.100.101')).status,429);
});
test('current installation consumers preserve one venue and do not inherit the old disconnected incident',async()=>{
 const f=await ready();await db.pool.query("INSERT INTO venue_monitors(venue_id,checked_at,contact_since) VALUES($1,clock_timestamp(),clock_timestamp()-interval '1 day')",[f.installed.venueId]);
 await db.pool.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,'disconnected','open',1)",[f.installed.venueId]);
 await f.store.machine('prepare',f.envelope('prepare'));const result=await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),store=new InstallationStore(db.pool,issuer,origin);
 const list=await store.listWithSession(f.session.token);assert.equal(list.length,1);assert.equal(list[0]!.installationId,result.registration.installationId);assert(list[0]!.services.every(s=>s.health==='unknown'));
 const overview=await venueOverview(db.pool,f.session.token,list);assert.equal(overview.length,1);assert.equal(overview[0]!.monitoring.enabled,true);assert.equal(overview[0]!.monitoring.fresh,false);assert.deepEqual(overview[0]!.monitoring.incidents,[]);
 // Keep unrelated fixtures out of this worker selection, so it must evaluate this current installation.
 await db.pool.query("UPDATE venue_monitors SET next_check_at=clock_timestamp()+interval '1 day' WHERE venue_id<>$1",[f.installed.venueId]);
 await new MonitorWorker(db.pool,db.outbox).runOnce();assert.equal((await db.pool.query("SELECT status FROM venue_incidents WHERE venue_id=$1 AND kind='disconnected'",[f.installed.venueId])).rows[0].status,'recovered');
 const unrelated={...f.binding,venueId:f.installed.venueId,operationId:randomUUID(),installationKey:target().publicKey};await f.reg.start(unrelated);await f.reg.approveCloud(unrelated,f.owner.accountId);await f.reg.approveLocal(unrelated,randomUUID());await assert.rejects(f.reg.complete(unrelated));
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1',[result.registration.installationId]);
 const paired=await f.reg.complete(unrelated);assert.equal(paired.venueId,f.installed.venueId);assert.notEqual(paired.installationId,result.registration.installationId);
 assert.deepEqual((await db.pool.query('SELECT id FROM installations WHERE venue_id=$1 AND superseded_by IS NULL',[paired.venueId])).rows,[{id:paired.installationId}]);
 await assert.rejects(f.reg.configuration(f.proposed.publicKey),/installation_unavailable/);
});
test('replacement during provider grant issuance refuses to disclose old installation credentials',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 const issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 const now=Date.now(),lease=issuer.issue({origin,leaseId:randomUUID(),installationId:f.installed.installationId,venueId:f.installed.venueId,environment:'test',publicKey:f.installedKey.publicKey,issuedAt:now,expiresAt:now+600000});
 const bytes=encodeMachine({origin,action:'backup-reserve',installationId:f.installed.installationId,operationId:randomUUID(),issuedAt:Date.now(),lease:JSON.stringify(lease),body:'{}'});
 let granted=false;const captures=new BackupCaptures(db.pool,issuer,origin,{vault:f.vault,objects:()=>({async read(){throw Error();},async put(){throw Error();},async remove(){throw Error();}}),async grant(){granted=true;await new ReplacementStore(db.secondPool,f.vault,origin).complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));return {credentials:{accessKeyId:'access',secretAccessKey:'secret',sessionToken:'temporary'},expiresAt:new Date(Date.now()+600000).toISOString()};}});
 await assert.rejects(captures.execute('backup-reserve',{payload:bytes.toString('base64url'),signature:f.installedKey.sign(bytes)}),/revoked/);assert(granted);
});
test('replacement serializes with gateway export so it cannot split route identity reads',async()=>{
 const f=await ready(),cell=randomUUID(),remote=new RemoteAccessStore(db.pool);await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:'export.test',subnet:45,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.test:51820'});await remote.provision(f.installed.installationId,cell,randomBytes(32).toString('base64'));await f.store.machine('prepare',f.envelope('prepare'));
 let reached!:()=>void,release!:()=>void;const readIds=new Promise<void>(r=>reached=r),continueExport=new Promise<void>(r=>release=r);
 const exporting=new Proxy(db.secondPool,{get(pool,name){if(name==='connect')return async()=>{const client=await pool.connect();return new Proxy(client,{get(c,key){if(key==='query')return async(...args:Parameters<typeof c.query>)=>{const result=await c.query(...args);if(String(args[0]).includes('FROM remote_placements p JOIN installations i ON i.id=p.installation_id')){reached();await continueExport;}return result;};const v=Reflect.get(c,key);return typeof v==='function'?v.bind(c):v;}});};const v=Reflect.get(pool,name);return typeof v==='function'?v.bind(pool):v;}});
 const manifest=new RemoteAccessStore(exporting).manifest(cell);void manifest.catch(()=>{});await readIds;
 let finished=false;const replacement=f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)).finally(()=>{finished=true;});void replacement.catch(()=>{});
 try{let blocked=false;for(let i=0;i<150&&!finished;i++){if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%remote_cells%FOR UPDATE%'",[db.schema])).rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert(blocked,'replacement must wait for the in-progress cell export');}
 finally{release();await Promise.allSettled([manifest,replacement]);}
 assert.equal((await manifest).routes[0]!.installationId,f.installed.installationId);const done=await replacement;assert.equal((await remote.manifest(cell)).routes[0]!.installationId,done.registration.installationId);
});
test('monitor incident insertion can finish while replacement waits for its installation lock',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));await db.pool.query('INSERT INTO venue_monitors(venue_id) VALUES($1)',[f.installed.venueId]);
 const monitor=await db.secondPool.connect();let pending:Promise<any>|undefined;
 try{
  await monitor.query('BEGIN');await monitor.query('SELECT venue_id FROM venue_monitors WHERE venue_id=$1 FOR UPDATE',[f.installed.venueId]);await monitor.query('SELECT id FROM installations WHERE id=$1 FOR SHARE',[f.installed.installationId]);
  pending=f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));void pending.catch(()=>{});
  let waiting=false;for(let n=0;n<150;n++){if((await db.pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM installations WHERE venue_id%'",[db.schema])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}assert(waiting);
  // This foreign-key check takes a venue key-share lock, as MonitorWorker's incident insert does.
  await monitor.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,'disconnected','open',1)",[f.installed.venueId]);await monitor.query('COMMIT');assert.equal((await pending).state,'complete');
 }finally{await monitor.query('ROLLBACK');monitor.release();await pending?.catch(()=>{});}
});
test('a proposed key claimed by another registration returns a conflict with no partial retirement',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 const other={...f.binding,operationId:randomUUID(),venueId:'',installationKey:f.proposed.publicKey};await f.reg.start(other);await f.reg.approveCloud(other,f.owner.accountId);await f.reg.approveLocal(other,randomUUID());await f.reg.complete(other);
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/backup.conflict/);
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
});
test('expiry after key rotation begins rolls back the entire replacement',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));await db.pool.query("UPDATE backup_recoveries SET expires_at=clock_timestamp()+interval '1 second' WHERE id=$1",[f.t.id]);const blocker=await db.secondPool.connect();let pending:Promise<unknown>|undefined;
 try{await blocker.query('BEGIN');await blocker.query('LOCK backup_key_versions IN ACCESS EXCLUSIVE MODE');pending=f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));const rejected=assert.rejects(pending,/unavailable/);void rejected.catch(()=>{});
 let waiting=false;for(let n=0;n<150;n++){if((await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE 'INSERT INTO backup_key_versions%'",[db.schema])).rowCount){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}assert(waiting);await new Promise(r=>setTimeout(r,1100));await blocker.query('COMMIT');await rejected;
 assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);assert.equal((await db.pool.query('SELECT count(*) FROM backup_key_versions WHERE venue_id=$1',[f.installed.venueId])).rows[0].count,'1');
 }finally{await blocker.query('ROLLBACK');blocker.release();await pending?.catch(()=>{});}
});
test('completion refuses backup ownership that changed after preparing the proposal',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));const binding={...f.binding,operationId:randomUUID(),venueId:'',installationKey:target().publicKey};await f.reg.start(binding);await f.reg.approveCloud(binding,f.owner.accountId);await f.reg.approveLocal(binding,randomUUID());const other=await f.reg.complete(binding);
 await db.pool.query('UPDATE backup_locations SET installation_id=$2 WHERE venue_id=$1',[f.installed.venueId,other.installationId]);await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/conflict/);assert.equal((await db.pool.query('SELECT revoked_at FROM installations WHERE id=$1',[f.installed.installationId])).rows[0].revoked_at,null);
});
test('unexpected database failures are redacted and retryable at the HTTP boundary',async context=>{
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]}});
 context.mock.method(db.pool,'connect',async()=>{throw Object.assign(Error('private database diagnostics'),{code:'40P01'});});
 const response=await app.request(origin+'/api/account/recovery/replace',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'},{incoming:{socket:{remoteAddress:'192.0.2.77'}}});assert.equal(response.status,503);assert.equal(response.headers.get('retry-after'),'1');assert.deepEqual(await response.json(),{error:'temporarily_unavailable'});
});

test('relay admission racing owner-confirmed replacement cannot retain authority on the retired installation',async()=>{
 const {RelayMessages}=await import('../../registration/src/relay-messages.ts');
 const f=await ready(),issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
 await f.store.machine('prepare',f.envelope('prepare'));
 await db.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()+interval '1 hour',management_origin='https://waitron.local' WHERE id=$1",[f.installed.installationId]);
 const now=Date.now(),lease=issuer.issue({origin,leaseId:randomUUID(),installationId:f.installed.installationId,venueId:f.installed.venueId,environment:'test',publicKey:f.installedKey.publicKey,issuedAt:now,expiresAt:now+3600000});
 const body={version:1,messageId:randomUUID(),grantId:f.installed.installationId,grantRevision:1,class:'password_reset',recipient:'ana@example.test',displayName:'Ana',locale:'es-ES',timeZone:'Europe/Madrid',expiresAt:new Date(now+600000).toISOString(),code:'123456'};
 const bytes=encodeMachine({origin,action:'email-submit',installationId:f.installed.installationId,operationId:body.messageId,issuedAt:now,lease:JSON.stringify(lease),body:JSON.stringify(body)}),envelope={payload:bytes.toString('base64url'),signature:f.installedKey.sign(bytes)};
 const relay=new RelayMessages(db.pool,issuer,origin,{mode:'local-proof',payloadKeys:{activeKeyId:'p',keys:{p:randomBytes(32).toString('hex')}},replayKeys:{activeKeyId:'r',keys:{r:randomBytes(32).toString('hex')}},bounds:{version:'ample-local-v1',epoch:'2026-01-01T00:00:00.000Z',windowSeconds:3600,recipientLimit:1000,grantLimit:1000,queuedPayloadBytes:10000000,maxCounterRows:10000,recipientKeys:{activeKeyId:'b1',keys:{b1:randomBytes(32).toString('hex')}}}});
 const [admission,replacement]=await Promise.allSettled([relay.execute('email-submit',envelope),f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f))]);
 assert.equal(replacement.status,'fulfilled');if(replacement.status==='fulfilled')assert.equal(replacement.value.state,'complete');
 if(admission.status==='rejected')assert.equal(admission.reason.code,'grant_unavailable');else assert.equal(admission.value.status.state,'queued');
 await assert.rejects(relay.execute('email-submit',envelope),(e:any)=>e.code==='grant_unavailable');
});

test('replacement cancels the old disconnected episode in its approval transaction',async()=>{
 const f=await ready();await db.pool.query("INSERT INTO account_alert_preferences(account_id,enabled,locale) VALUES($1,true,'en')",[f.owner.accountId]);
 await db.pool.query("UPDATE installations SET last_contact_at=clock_timestamp()-interval '1 day' WHERE id=$1",[f.installed.installationId]);
 const monitor=new MonitorWorker(db.pool,db.outbox,{quietSeconds:2,reminderSeconds:3});await monitor.schedule();
 await db.pool.query("UPDATE venue_monitors SET next_check_at=CASE WHEN venue_id=$1 THEN clock_timestamp() ELSE clock_timestamp()+interval '1 day' END",[f.installed.venueId]);await monitor.runOnce();
 const e=(await db.pool.query("SELECT e.* FROM venue_alert_episodes e JOIN venue_incidents i ON i.id=e.incident_id WHERE i.venue_id=$1 AND i.kind='disconnected'",[f.installed.venueId])).rows[0];assert(e);
 await f.store.machine('prepare',f.envelope('prepare'));await f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f));
 const stopped=(await db.pool.query('SELECT * FROM venue_alert_episodes WHERE id=$1',[e.id])).rows[0];assert.equal(stopped.status,'suppressed');assert.equal(stopped.recovery_complete,true);
 const slot=(await db.pool.query('SELECT * FROM venue_alert_recipients WHERE episode_id=$1',[e.id])).rows[0];assert.equal(slot.reminder_status,'cancelled');assert.equal(slot.recovery_status,'cancelled');
});

test('replacement v2 signs the Cloud recovery and node without a local venue field',()=>{
 const proposed={id:'12345678-1234-4234-8234-123456789abc',nodeId:'22345678-1234-4234-8234-123456789abc',publicKey:'new-key',peerPublicKey:'peer-key'};
 assert.equal(replacementPayload('https://cloud.test','prepare',proposed,1800000000000).toString(),'["waitron-cloud-replacement-v2","https://cloud.test","12345678-1234-4234-8234-123456789abc","prepare","22345678-1234-4234-8234-123456789abc","test","new-key","peer-key",1800000000000]');
});

test('recovered scope: replacement inspection and completion refuse outside session authority',async()=>{
 const f=await ready();await f.store.machine('prepare',f.envelope('prepare'));
 await setRecoveryScope(db.pool,f.owner.accountId);
 await assert.rejects(f.store.inspect(f.t.id,f.session.token,f.session.csrfToken),/permission_denied/);
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,{oldInstallationId:f.installed.installationId,oldServerUnavailable:true,confirmReplacement:true}),/permission_denied/);
 await setRecoveryScope(db.pool,f.owner.accountId,f.owner.organisationId);assert.equal((await f.store.inspect(f.t.id,f.session.token,f.session.csrfToken))?.state,'awaiting_owner');
});

test('a pending Cloud restore cannot displace a box connected after a file restore',async()=>{
 const f=await ready(true);
 await f.store.machine('prepare',f.envelope('prepare'));
 const pairing=new PairingStore(db.pool),key=generateKeyPairSync('ed25519');
 const attempt={origin,action:'start' as const,requestId:randomUUID(),publicKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),
   environment:'production' as const,issuedAt:Date.now(),venueName:'',venueId:f.installed.venueId,code:'12345678',organisationId:'',legalBusinessId:''};
 await pairing.start(attempt);
 const {organisationId,legalBusinessId}=f.owner;
 await pairing.approve(attempt.requestId,attempt.code,organisationId,legalBusinessId,f.session.token,f.session.csrfToken,f.installed.installationId);
 const bytes=pairingPayload({...attempt,action:'complete',code:'',organisationId,legalBusinessId});
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},
   leaseIssuer:createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url')),
   captures:{vault:f.vault,objects(){throw Error();},async grant(){throw Error();}}});
 const response=await app.request(origin+'/api/pairing/complete',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({payload:bytes.toString('base64url'),signature:sign(null,bytes,key.privateKey).toString('base64url')})},{incoming:{socket:{remoteAddress:'192.0.2.27'}}});
 assert.equal(response.status,200,await response.clone().text());
 await assert.rejects(f.store.complete(f.t.id,f.session.token,f.session.csrfToken,confirm(f)),/conflict/);
 const {installationId}= (await response.json()).registration;
 const copy=await f.catalogue.reserveCapture(installationId,randomUUID()),archive=Buffer.from('next encrypted archive');
 f.objects.set(copy.incomingKey,archive);
 const next=await f.catalogue.publish(installationId,copy.id,{...receipt(archive),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
 assert.equal(next.keyVersion,2);
 assert.deepEqual((await db.pool.query('SELECT id FROM backup_points WHERE venue_id=$1 AND NOT deleting AND deleted_at IS NULL ORDER BY key_version',[attempt.venueId])).rows,[{id:f.point.id},{id:next.id}]);
 const original=await transaction(db.pool,c=>pointKeys(c,f.vault,attempt.venueId,f.point.keyVersion));
 assert.equal(original.recoveryKey,f.capture.keys.recoveryKey);
});
