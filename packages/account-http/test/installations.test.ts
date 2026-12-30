import {checkGuestReadiness} from '@waitron-cloud/remote-access/guest-readiness';
import {RemoteAccessStore} from '@waitron-cloud/remote-access/placement';
import {AccountRateLimiter} from '../src/rate-limit.ts';
import {connectedVenue} from '../../translation/test/fixtures.ts';
import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {verifyPointFixture,verificationOutput} from '../../backups/test/fixtures/verification.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {venueOverview} from '../src/venue-overview.ts';
import {BackupCatalogue} from '../../backups/src/catalogue.ts';
import {BackupKeyVault} from '../../backups/src/keys.ts';
import {receipt} from '../../backups/src/storage.ts';
import assert from 'node:assert/strict';
import {request as httpRequest} from 'node:http';
import {generateKeyPairSync,randomBytes,randomUUID,sign} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {SignupStore,RegistrationStore,createLeaseIssuer,encodeMachine,insertVenueInstallation,transaction,type MachineAction,type SignedEnvelope} from '@waitron-cloud/registration';
import {createAccountApp} from '../src/app.ts';
import {startAccountServer} from '../src/server.ts';
import {database,completeEmailProof,emailLoginPolicy} from './fixtures.ts';
const origin='https://cloud.example.test',password='A sufficiently long test password';
const key=generateKeyPairSync('ed25519'),issuer=createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url'));
let db:Awaited<ReturnType<typeof database>>,app:ReturnType<typeof createAccountApp>,id:string,cookie:string,csrf:string;
const config=()=>({portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]});
function request(path:string,body?:unknown,headers:Record<string,string>={}){return app.request(origin+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...headers},body:body===undefined?undefined:JSON.stringify(body)},{incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings);}
function proof(action:MachineAction,lease?:SignedEnvelope,body='{}'){const bytes=encodeMachine({origin,action,installationId:id,operationId:randomUUID(),issuedAt:Date.now(),lease:lease?JSON.stringify(lease):'',body});return {payload:bytes.toString('base64url'),signature:sign(null,bytes,key.privateKey).toString('base64url')};}
const browser=(action:string,body?:unknown,headers:Record<string,string>={})=>request('/api/account/installations'+action,body,{origin,cookie,'x-csrf-token':csrf,...headers});
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer});
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert.ok('token' in mail);
 const owner=await signup.complete(mail.token,{password,organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
 const r=new RegistrationStore(db.pool),binding={operationId:randomUUID(),installationKey:key.publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};
 await r.start(binding);await r.approveCloud(binding,owner.accountId);await r.approveLocal(binding,randomUUID());id=(await r.complete(binding)).installationId;
 const login=await completeEmailProof(db,await request('/api/account/login',{email:'owner@example.test',password},{origin}),body=>request('/api/account/login/email',body,{origin}));assert.equal(login.status,200);cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');csrf=/__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!;
});
test('only the authenticated retired box gets the exact saved emergency chart',async t=>{
 const prior=proof('renew');
 const renewed=await request('/api/installations/renew',prior);
 assert.equal(renewed.status,200);
 const {lease}=await renewed.json();
 const chart=Buffer.from('signed membership bytes').toString('base64url');
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp(),emergency_handover=$2 WHERE id=$1',
  [id,{completed:{chart}}]);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,
  config:{...config(),production:false},planMode:'test-venue-levels',leaseIssuer:issuer});
 const denied=async(action:string,body:unknown)=>{
  const response=await request('/api/installations/'+action,body);
  assert.equal(response.status,403);
  assert.deepEqual(await response.json(),{error:'revoked',emergencyChart:chart});
 };
 await denied('renew',prior);
 const later=Date.now()+3_600_001;t.mock.method(Date,'now',()=>later);
 await denied('renew',proof('renew'));
 await denied('configuration',proof('configuration',lease));
 const forged=await request('/api/installations/renew',{...proof('renew'),signature:prior.signature});
 assert.equal(forged.status,401);
 assert.deepEqual(await forged.json(),{error:'invalid_proof'});
});
const venue=async()=>(await db.pool.query('SELECT venue_id FROM installations WHERE id=$1',[id])).rows[0].venue_id as string;
const newKey=()=>generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url');
const goProduction="UPDATE venues SET environment='production' WHERE id=$1";
async function refused(action:MachineAction,body:unknown,expected:unknown){
 const response=await request('/api/installations/'+action,body);
 assert.equal(response.status,403);
 assert.deepEqual(await response.json(),expected);
}
test('a moved guest domain counts as trouble even before its first successful check',async()=>{
 const venueId=await venue(),cellId=randomUUID(),remote=new RemoteAccessStore(db.pool);
 await db.pool.query(goProduction,[venueId]);
 const peer=()=>randomBytes(32).toString('base64');
 await remote.createCell({id:cellId,country:'ES',provider:'aws',environment:'production',suffix:'cell.example.test',subnet:7,publicKey:peer(),endpoint:'gateway.example.test:51820'});
 await remote.provision(id,cellId,peer());
 const read=async()=> (await (await browser('')).json()).installations[0].overview.remoteTrouble;
 const custom='menu.cafe.example',dns=await remote.hostnameInstructions(id,'public',custom);
 await remote.setHostname(id,'public',custom,1,async name=>[dns.find(r=>r.name===name)!.value]);
 assert.equal(await read(),undefined);
 const check=(failure?:'http'|'timeout')=>checkGuestReadiness(db.pool,{venueId,cellId},new AbortController().signal,async()=>failure?{
  status:'failed',failure,elapsedMs:1,checkedAt:new Date().toISOString(),...(failure==='http'?{menuOff:true as const}:{})
 }:({
  status:'healthy',checkedAt:new Date().toISOString(),elapsedMs:1,
  certificate:{notBefore:'2026-01-01T00:00:00Z',notAfter:'2027-01-01T00:00:00Z',fingerprint256:'fixture'}
 }));
 await check('timeout');
 assert.equal(await read(),undefined);
 await db.pool.query("UPDATE remote_hostnames SET record_moved_at=now() WHERE kind='public' AND venue_id=$1",[venueId]);
 await check();
 assert.equal(await read(),true);
 await remote.recheckHostname(id,'public',async name=>[dns.find(r=>r.name===name)!.value]);
 await check();
 assert.equal(await read(),undefined);
 const {lease}=await (await request('/api/installations/renew',proof('renew'))).json();
 const service=async()=>{
  const result=await (await request('/api/installations/configuration',proof('configuration',lease))).json();
  return result.services.find((s:{service:string})=>s.service==='remote_access');
 };
 const ready=await service();
 assert.equal(ready.state,'ready');
 const menuOff=async()=> (await (await browser('')).json()).installations[0].overview.guestMenuOff;
 assert.equal(await menuOff(),undefined);
 await check('http');
 assert.equal(await menuOff(),true);
 assert.equal(await read(),undefined);
 assert.deepEqual(await service(),{...ready,state:'provisioning'});
 await check('timeout');
 assert.equal(await menuOff(),undefined);
 assert.equal(await read(),true);
 assert.deepEqual(await service(),{...ready,state:'provisioning'});
 await check();
 assert.equal(await read(),undefined);
 assert.deepEqual(await service(),ready);
});
test('only the authenticated replaced box learns that its venue went live',async()=>{
 const prior=proof('renew'),{lease}=await (await request('/api/installations/renew',prior)).json();
 const venueId=await venue();
 await transaction(db.pool,client=>insertVenueInstallation(client,venueId,newKey(),id));
 await refused('renew',proof('renew'),{error:'revoked'});
 await refused('configuration',proof('configuration',lease),{error:'revoked'});
 const withAddress=JSON.stringify({servicesVersion:2,managementOrigin:'https://192.168.1.10'});
 await refused('configuration',proof('configuration',lease,withAddress),{error:'revoked'});
 await db.pool.query(goProduction,[venueId]);
 const live = (await (await browser('')).json()).installations[0];
 assert.equal(live.environment, 'production');
 assert.equal('preparation' in live.overview, false);
 await refused('configuration',proof('configuration',lease,withAddress),{error:'revoked',wentLive:true});
 await refused('renew',proof('renew'),{error:'revoked',wentLive:true});
 await refused('configuration',proof('configuration',lease),{error:'revoked',wentLive:true});
 await refused('revoke',proof('revoke'),{error:'revoked',wentLive:true});
 const forged=await request('/api/installations/renew',{...proof('renew'),signature:prior.signature});
 assert.equal(forged.status,401);
 assert.deepEqual(await forged.json(),{error:'invalid_proof'});
});
test('pairing a different key at a live venue does not report a backup restore',async()=>{
 const venueId=await venue();
 await db.pool.query(goProduction,[venueId]);
 await transaction(db.pool,client=>insertVenueInstallation(client,venueId,newKey(),id));
 await refused('renew',proof('renew'),{error:'revoked',wentLive:true});
});
test('a box that was stopped but not replaced is not told its venue went live',async()=>{
 const stop=proof('revoke'),stopped=await request('/api/installations/revoke',stop);
 assert.equal(stopped.status,200);
 const saved=await stopped.json(),venueId=await venue();
 await db.pool.query(goProduction,[venueId]);
 await refused('renew',proof('renew'),{error:'revoked'});
 await transaction(db.pool,client=>insertVenueInstallation(client,venueId,newKey(),id));
 const replay=await request('/api/installations/revoke',stop);
 assert.equal(replay.status,200);
 assert.deepEqual(await replay.json(),saved);
});
test('a renewal that waits for the switch learns that its venue went live',async t=>{
 const venueId=await venue(),client=await db.secondPool.connect();
 let renewal:Promise<Response>|undefined;
 try{
  await client.query('BEGIN');
  const {rows:[{pid}]}=await client.query('SELECT pg_backend_pid() AS pid');
  await insertVenueInstallation(client,venueId,newKey(),id);
  await client.query(goProduction,[venueId]);
  renewal=Promise.resolve(request('/api/installations/renew',proof('renew')));
  await t.waitFor(async()=>{
   const {rows:[{waiting}]}=await db.pool.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
    WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))) AS waiting`,[db.schema,pid]);
   assert.equal(waiting,true);
  },{timeout:3000});
  await client.query('COMMIT');
  const reply=await renewal;
  assert.equal(reply.status,403);
  assert.deepEqual(await reply.json(),{error:'revoked',wentLive:true});
 }finally{
  await client.query('ROLLBACK');client.release();
  await renewal?.catch(()=>undefined);
 }
});

test('machine configuration exposes translation only through the exact signed version-2 opt-in',async()=>{
 const renewed=await request('/api/installations/renew',proof('renew'));assert.equal(renewed.status,200);
 const initial=await renewed.json() as {lease:SignedEnvelope;services:{service:string}[]};assert.equal(initial.services.length,3);
 const read=async(body:string)=>request('/api/installations/configuration',proof('configuration',initial.lease,body));
 const legacy=await read('{}');assert.equal(legacy.status,200);
 const old=await legacy.json() as {services:unknown[]};assert.equal(old.services.length,3);assert.ok(!('sameTaxId' in old));
 const current=await read('{"servicesVersion":2}');assert.equal(current.status,200);
 const result=await current.json() as {services:{service:string}[];emailRelay:unknown};assert.equal(result.services.length,4);assert.ok(!('sameTaxId' in result));
 assert.deepEqual(result.emailRelay,{version:1,grant:null});
 assert.deepEqual(result.services.find(s=>s.service==='content_translation'),{service:'content_translation',state:'ready',configuration:{},health:'unknown',failure:null,observedAt:null});
 for(const body of ['{"servicesVersion":1}','{"servicesVersion": 2}','{"servicesVersion":2,"extra":true}']){
  const invalid=await read(body);assert.equal(invalid.status,401);assert.deepEqual(await invalid.json(),{error:'invalid_proof'});
 }
 assert.equal((await request('/api/installations/configuration',proof('configuration',undefined,'{"servicesVersion":2}'))).status,401);
 assert.equal((await request('/api/installations/configuration',proof('configuration',initial.lease,'{"servicesVersion":2}'),{origin})).status,403);
});
test('a connected box is told which venues share its tax ID and keeps its connection when refused',async()=>{
 const {lease}=await(await request('/api/installations/renew',proof('renew'))).json() as {lease:SignedEnvelope};
 const read=(body:string)=>request('/api/installations/configuration',proof('configuration',lease,body));
 const answer=await read('{"servicesVersion":2,"sameTaxId":{"taxId":"B12345674","letters":"B2"}}');
 assert.equal(answer.status,200);assert.deepEqual((await answer.json() as {sameTaxId:unknown}).sameTaxId,[]);
 const refused=await read('{"servicesVersion":2,"sameTaxId":{"taxId":"B12345674","letters":"b2"}}');
 assert.equal(refused.status,401);assert.deepEqual(await refused.json(),{error:'invalid_proof'});
 assert.equal((await read('{"servicesVersion":2}')).status,200);
});
test('machine authority, browser sessions and configured issuer remain separate',async()=>{
 assert.equal((await request('/api/installations/renew',proof('renew'),{origin})).status,403);
 assert.equal((await request('/api/installations/renew',{})).status,400);
 assert.equal((await request('/api/installations/renew',proof('configuration'))).status,401);
 assert.equal((await request('/api/installations/renew')).status,405);
 assert.equal((await request('/api/installations/unknown',{})).status,404);
 assert.equal((await request('/api/installations/renew',{...proof('renew'),extra:'x'})).status,400);
 assert.equal((await request('/api/installations/renew',{payload:'x'.repeat(17000),signature:'x'})).status,413);
 const renewed=await request('/api/installations/renew',proof('renew'));assert.equal(renewed.status,200);const result=await renewed.json() as {lease:SignedEnvelope};
 assert.equal((await request('/api/installations/configuration',proof('configuration',result.lease))).status,200);
 assert.equal((await browser('')).status,200);assert.equal((await browser('',undefined,{cookie:''})).status,401);
 for(const headers of [{origin:'https://wrong.test'},{'x-csrf-token':'wrong'},{cookie:''}] as Record<string,string>[])assert.ok([401,403].includes((await browser('/revoke',{installationId:id},headers)).status));
 assert.equal((await browser('/revoke',{installationId:id})).status,200);
 assert.equal((await request('/api/installations/renew',proof('renew'))).status,403);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config()});assert.equal((await request('/api/installations/renew',proof('renew'))).status,503);
});
test('remove stops an active connection and retries without writing a second revocation',async()=>{
 const before=(await (await browser('')).json()).installations[0];
 const reply=await browser('/remove',{installationId:id});
 assert.equal(reply.status,200);
 const removed=await reply.json();
 assert.equal(removed.installationId,id);
 assert.ok(Date.parse(removed.portalRemovedAt)>0);
 assert.ok(Date.parse(removed.revokedAt)>0);
 assert.equal((await request('/api/installations/renew',proof('renew'))).status,403);
 assert.deepEqual(await (await browser('/remove',{installationId:id})).json(),removed);
 const listed=(await (await browser('')).json()).installations[0];
 assert.equal(listed.venueId,before.venueId);
 assert.equal(listed.portalRemovedAt,removed.portalRemovedAt);
 assert.equal((await db.pool.query('SELECT count(*) FROM installation_revocations WHERE installation_id=$1',[id])).rows[0].count,'1');
 assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='installation.revoked' AND subject_id=$1",[id])).rows[0].count,'1');
});
test('Billing uses the venue display name',async()=>{
 const {venueId}=(await (await browser('')).json()).installations[0];
 const {account_id:accountId}=(await db.pool.query('SELECT account_id FROM organisation_memberships')).rows[0];
 await db.pool.query("UPDATE venues SET display_name='Juniper Café' WHERE id=$1",[venueId]);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer,planMode:'test-venue-levels',billingAccount:{accountIds:[accountId]}});
 const response=await request('/api/account/billing/read',{},{origin,cookie,'x-csrf-token':csrf});
 assert.equal(response.status,200);
 assert.deepEqual((await response.json()).venues.map(({venueId,venueName}:{venueId:string;venueName?:string})=>({venueId,venueName})),[{venueId,venueName:'Juniper Café'}]);
});
test('remove hides the venue from Billing and preserves its active trial',async()=>{
 const {venueId}=(await (await browser('')).json()).installations[0];
 const {account_id:accountId}=(await db.pool.query('SELECT account_id FROM organisation_memberships')).rows[0];
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer,planMode:'test-venue-levels',billingAccount:{accountIds:[accountId]}});
 const billing=(action:string,body:unknown)=>request('/api/account/billing/'+action,body,{origin,cookie,'x-csrf-token':csrf});
 const needsPlan=async()=> (await (await browser('')).json()).installations[0].overview.needsPlan;
 assert.equal(await needsPlan(),true);
 const started=await billing('start-trial',{venueId});
 assert.equal(started.status,200);
 assert.equal(await needsPlan(),undefined);
 const plan=await started.json();
 assert.equal(plan.venues[0].trial.state,'active');
 assert.equal((await browser('/revoke',{installationId:id})).status,200);
 assert.deepEqual(await (await billing('read',{})).json(),plan,'stopping access alone keeps the venue in Billing');
 assert.equal((await browser('/remove',{installationId:id})).status,200);
 assert.deepEqual(await (await billing('read',{})).json(),{venues:[]});
 assert.deepEqual((await db.pool.query('SELECT state,ends_on::text AS "endsOn" FROM billing_trials WHERE venue_id=$1',[venueId])).rows,
  [{state:'active',endsOn:plan.venues[0].trial.endsOn}]);
});
test('starting from a stale Billing tab after removal needs a refresh',async()=>{
 const {venueId}=(await (await browser('')).json()).installations[0];
 const {account_id:accountId}=(await db.pool.query('SELECT account_id FROM organisation_memberships')).rows[0];
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer,planMode:'test-venue-levels',billingAccount:{accountIds:[accountId]}});
 const billing=(action:string,body:unknown)=>request('/api/account/billing/'+action,body,{origin,cookie,'x-csrf-token':csrf});
 const view=await (await billing('read',{})).json();
 assert.equal(view.venues[0].canStartTrial,true);
 assert.equal((await browser('/remove',{installationId:id})).status,200);
 const started=await billing('start-trial',{venueId});
 const body=await started.json();
 const {count}=(await db.pool.query('SELECT count(*)::int FROM billing_trials WHERE venue_id=$1',[venueId])).rows[0];
 assert.deepEqual({status:started.status,body,count},{status:409,body:{error:'conflict',venues:[]},count:0});
});
test('remove records removal and keeps one revocation after the connection has stopped',async()=>{
 assert.equal((await browser('/revoke',{installationId:id})).status,200);
 const removed=await browser('/remove',{installationId:id});
 assert.equal(removed.status,200);
 assert.ok(Date.parse((await removed.json()).portalRemovedAt)>0);
 assert.equal((await db.pool.query("SELECT count(*) FROM security_audit_events WHERE event_type='installation.revoked' AND subject_id=$1",[id])).rows[0].count,'1');
});
test('remove uses the guarded account write path',async()=>{
 assert.equal((await browser('/remove',{installationId:id},{'x-csrf-token':'wrong'})).status,403);
 assert.equal((await (await browser('')).json()).installations[0].revokedAt,null);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 assert.equal((await browser('/remove',{installationId:id})).status,403);
});
test('remove checks the current installation after a concurrent replacement',async()=>{
 const held=await db.secondPool.connect();
 const replacement=randomUUID();
 let pending:Promise<Response>|undefined;
 try{
  await held.query('BEGIN');
  const {venue_id:venue}=(await held.query('SELECT venue_id FROM installations WHERE id=$1',[id])).rows[0];
  await held.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venue]);
  const {pid}=(await held.query('SELECT pg_backend_pid() AS pid')).rows[0];
  let early:Response|undefined;
  pending=Promise.resolve(browser('/remove',{installationId:id})).then(response=>early=response);
  const deadline=performance.now()+5000;
  let waiting=false;
  while(!early&&!waiting&&performance.now()<deadline){
   waiting=!!(await db.pool.query('SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[db.schema,pid])).rowCount;
   if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.ok(waiting,early?`remove returned ${early.status} before taking the venue lock`:'remove did not wait for the venue lock');
  await held.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1',[id,replacement]);
  await held.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[replacement,venue,'replacement-key']);
  await held.query('COMMIT');
  assert.equal((await pending).status,403);
  const listed=(await (await browser('')).json()).installations;
  assert.deepEqual(listed.map((row:{installationId:string;portalRemovedAt:string|null})=>[row.installationId,row.portalRemovedAt]),[[replacement,null]]);
 }finally{await held.query('ROLLBACK');held.release();await pending;}
});
test('machine limits persist across app workers',async()=>{
 for(let n=0;n<30;n++){assert.equal((await request('/api/installations/renew',proof('renew'))).status,200);app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.secondPool,outbox:db.outbox,config:config(),leaseIssuer:issuer});}
 const limited=await request('/api/installations/renew',proof('renew'));assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);
});
test('real socket renewal survives server restart and revocation rejects subsequent access',async()=>{
 const start=()=>startAccountServer({pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer,port:0});let running=await start();
 const send=(action:MachineAction,body:unknown)=>new Promise<Response>((resolve,reject)=>{
  const req=httpRequest({host:'127.0.0.1',port:(running.server.address() as {port:number}).port,path:'/api/installations/'+action,method:'POST',headers:{host:'cloud.example.test','content-type':'application/json'}},res=>{let text='';res.on('data',c=>{text+=c;});res.on('end',()=>resolve(new Response(text,{status:res.statusCode!})));res.on('error',reject);});req.on('error',reject);req.end(JSON.stringify(body));
 });
 try{const renewal=proof('renew'),first=await send('renew',renewal);assert.equal(first.status,200);const result=await first.json();await running.close();running=await start();assert.deepEqual(await (await send('renew',renewal)).json(),result);assert.equal((await send('revoke',proof('revoke'))).status,200);assert.equal((await send('renew',proof('renew'))).status,403);}finally{await running.close();}
});

test('venue overview includes public business context and verified snapshot time without credentials',async()=>{
 const objects=new Map<string,Buffer>(),vault=new BackupKeyVault(randomBytes(32));
 const backups=new BackupCatalogue(db.pool,vault,()=>({async read(k){return objects.get(k)!;},async put(k,b){objects.set(k,Buffer.from(b));return receipt(b);},async remove(k){objects.delete(k);}}));
 await backups.provision(id,{endpoint:'https://storage.test',bucket:'venue-snapshots',region:'local'});
 const {configureRecoveryVerification}=await import('../../backups/test/fixtures/verification.ts');await configureRecoveryVerification(db.pool);
 const overview=async()=> (await (await browser('')).json()).installations[0].overview;
 assert.equal((await overview()).latestSnapshotVerification,null);
 const dates=[4,3,2,1].map(days=>new Date(Date.now()-days*86400000).toISOString());let secret='';
 for(let n=0;n<4;n++){
  const capture=await backups.reserveCapture(id,randomUUID()),bytes=Buffer.from('archive '+n);secret=capture.keys.recoveryKey;objects.set(capture.incomingKey,bytes);
  const point=await backups.publish(id,capture.id,{...receipt(bytes),capturedAt:dates[n]!,retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
  if(n===0){
   const first=await overview();
   assert.equal(first.latestSnapshotVerification,'pending');
   assert.equal(first.verificationOverdue,undefined);
   await db.pool.query("UPDATE backup_captures SET created_at=clock_timestamp()-interval '25 hours' WHERE id=$1",[point.id]);
  }
  if(n===1){
   assert.equal((await overview()).verificationOverdue,true);
   const oldest=(await db.pool.query('SELECT id FROM backup_points ORDER BY captured_at LIMIT 1')).rows[0];
   await verifyPointFixture(db.pool,backups,oldest.id);
  }
  if(n===1)assert.equal(await verifyPointFixture(db.pool,backups,point.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid')),'failed');
  if(n===2)await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1',[point.id]);
  if(n===3)await db.pool.query('UPDATE backup_points SET deleted_at=clock_timestamp() WHERE id=$1',[point.id]);
 }
 const response=await browser('');assert.equal(response.status,200);const json=await response.json();
 assert.deepEqual(json.installations[0].overview,{organisationName:'Sol',businessName:'Sol SL',countryCode:'ES',latestSnapshotAt:dates[1],verifiedSnapshotAt:dates[0],latestSnapshotVerification:'failed'});
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 const [member]=await venueOverview(db.pool,/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!,[{...json.installations[0],needsPlan:true}]);
 assert.ok(member);
 assert.equal('needsPlan' in member,false);
 assert.equal('needsPlan' in member.overview,false);
 assert.equal('latestSnapshotVerification' in member.overview,false);
 assert.equal(member.overview.verifiedSnapshotAt,dates[0]);
 assert(!JSON.stringify(json).includes(secret));assert(!JSON.stringify(json).includes('snapshots/'));
 await db.pool.query('DELETE FROM organisation_memberships');assert.deepEqual(await venueOverview(db.pool,/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!,json.installations),[]);assert.deepEqual(await (await browser('')).json(),{installations:[]});
});

test('venue overview reports only the configured weekly schedule',async()=>{
 const installation=async()=> (await (await browser('')).json()).installations[0];
 const daily=(await installation()).overview;
 assert.equal('weekly' in daily,false);
 await db.pool.query(`UPDATE installation_services SET state='ready',configuration='{"schedule":"weekly","private":"hidden-setting"}'
  WHERE installation_id=$1 AND service='retained_snapshots'`,[id]);
 const weekly=await installation();
 assert.deepEqual(weekly.overview,{...daily,weekly:true});
 assert(!JSON.stringify(weekly).includes('hidden-setting'));
 await db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1 AND service='retained_snapshots'",[id]);
 assert.deepEqual((await installation()).overview,daily);
});

test('only a preparation venue carries the preparation label', async () => {
 const overview = async () => (await (await browser('')).json()).installations[0].overview;
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
 assert.equal((await overview()).preparation, true);
 await db.pool.query("UPDATE venues SET venue_kind=NULL");
 assert.equal('preparation' in await overview(), false);
 await db.pool.query(`UPDATE venues SET venue_kind='demo',demo_expires_at=now()+interval '1 month',
  demo_account_id=(SELECT account_id FROM organisation_memberships)`);
 assert.equal('preparation' in await overview(), false);
});

interface ChargeState {
 level:'registered'|'connected'|'hosted';lapsed?:true;scheduled?:'registered'|'connected';
 trial?:{level:'connected'|'hosted';state?:'active'|'converted'|'lapsed';past?:true};method?:true;chosen?:true;
}
async function billingState(state:ChargeState,venueId?:string){
 const {organisation_id:organisation,legal_business_id:business,id:own}=(await db.pool.query('SELECT v.id,v.organisation_id,v.legal_business_id FROM venues v JOIN installations n ON n.venue_id=v.id WHERE n.id=$1',[id])).rows[0];
 const venue=venueId??own,event=randomUUID(),method=randomUUID();
 await transaction(db.pool,async client=>{
  await client.query('INSERT INTO billing_businesses(organisation_id,legal_business_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[organisation,business]);
  await client.query("INSERT INTO billing_events(id,organisation_id,legal_business_id,source,event_key,occurred_at,command,result) VALUES($1,$2,$3,'internal',$4,now(),'{}','{}')",[event,organisation,business,event]);
  await client.query(`INSERT INTO billing_venues(organisation_id,legal_business_id,venue_id,level,lapsed_on,scheduled_level,scheduled_on,plan_chosen)
   VALUES($1,$2,$3,$4,CASE WHEN $5 THEN current_date END,$6::text,CASE WHEN $6::text IS NOT NULL THEN current_date+10 END,$7)`,[organisation,business,venue,state.level,state.lapsed??false,state.scheduled??null,state.chosen??false]);
  if(state.trial)await client.query(`INSERT INTO billing_trials(organisation_id,legal_business_id,venue_id,level,started_on,ends_on,state,event_id)
   VALUES($1,$2,$3,$4,current_date-40,current_date+$5::int,$6,$7)`,[organisation,business,venue,state.trial.level,state.trial.past?-5:5,state.trial.state??'active',event]);
  if(state.method){
   await client.query(`INSERT INTO billing_payment_methods(organisation_id,legal_business_id,id,kind,provider,provider_account_id,customer_id,method_id,event_id)
    VALUES($1,$2,$3,'card','sumup','merchant','customer',$4,$5)`,[organisation,business,method,method,event]);
   await client.query('UPDATE billing_businesses SET current_method_id=$3 WHERE organisation_id=$1 AND legal_business_id=$2',[organisation,business,method]);
  }
 });
 return {organisation,business};
}
const charges=async()=>{
 const response=await browser('');assert.equal(response.status,200);
 const {installations}=await response.json();assert.equal(installations.length,1);
 assert.notEqual(installations[0].overview.charges,null);
 return installations[0].overview.charges;
};
for(const [name,state,expected] of [
 ['on the free plan',{level:'registered'},undefined],
 ['on the free plan at a business that pays for another venue',{level:'registered',method:true},undefined],
 ['paying for Connected',{level:'connected',method:true},'now'],
 ['paying for Hosted',{level:'hosted',method:true},'now'],
 ['on a paid plan whose payment method was taken away',{level:'connected'},'now'],
 ['on a cancelled plan',{level:'connected',scheduled:'registered',method:true},undefined],
 ['on a cancelled plan with a trial that will become paid',{level:'connected',scheduled:'registered',method:true,chosen:true,trial:{level:'hosted'}},'after_trial'],
 ['on a lapsed plan',{level:'connected',lapsed:true,method:true},undefined],
 ['on a trial whose plan was chosen, with a payment method',{level:'registered',method:true,chosen:true,trial:{level:'connected'}},'after_trial'],
 ['on a trial whose plan was chosen, without a payment method',{level:'registered',chosen:true,trial:{level:'connected'}},undefined],
 ['on a trial with a payment method, but no plan chosen',{level:'registered',method:true,trial:{level:'connected'}},undefined],
 ['on a trial without a payment method',{level:'registered',trial:{level:'connected'}},undefined],
 ['paying for Connected while trying Hosted, with a payment method',{level:'connected',method:true,trial:{level:'hosted'}},'now'],
 ['paying for Connected while trying Hosted, without a payment method',{level:'connected',trial:{level:'hosted'}},'now'],
 ['on a trial past its last day that nothing has closed yet',{level:'registered',method:true,chosen:true,trial:{level:'connected',past:true}},'after_trial'],
 ['whose trial ended without becoming paid',{level:'registered',method:true,chosen:true,trial:{level:'connected',state:'lapsed'}},undefined],
 ['moving down from Hosted to Connected',{level:'hosted',scheduled:'connected',method:true},'now'],
] as [string,ChargeState,'now'|'after_trial'|undefined][])test(`charges after removal: a venue ${name} is told ${expected??'nothing'}`,async()=>{
 await billingState(state);
 assert.equal(await charges(),expected);
});
test('charges after removal: a venue with no billing record is told nothing',async()=>{
 assert.equal(await charges(),undefined);
});
test('charges after removal: a venue in preparation is told nothing, whatever its plan or trial',async()=>{
 await billingState({level:'connected',method:true,chosen:true,trial:{level:'hosted'}});
 assert.equal(await charges(),'now');
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
 assert.equal(await charges(),undefined);
 await db.pool.query("UPDATE billing_venues SET level='registered'");
 assert.equal(await charges(),undefined);
 await db.pool.query('UPDATE venues SET venue_kind=NULL');
 assert.equal(await charges(),'after_trial');
});
test('charges after removal: only the owner is told',async()=>{
 await billingState({level:'connected',method:true});
 const {installations}=await (await browser('')).json(),token=/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!;
 assert.equal(await charges(),'now');
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 const [member]=await venueOverview(db.pool,token,installations);
 assert.ok(member);
 assert.equal('charges' in member.overview,false);
});
for(const [name,state,expected] of [
 ['pays',{level:'connected'},'after_trial'],
 ['has cancelled',{level:'connected',scheduled:'registered'},undefined],
 ['has lapsed',{level:'connected',lapsed:true},undefined],
 ['is on the free plan',{level:'registered'},undefined],
] as [string,ChargeState,'after_trial'|undefined][])test(`charges after removal: a venue on a trial, at a business whose other venue ${name}, is told ${expected??'nothing'}`,async()=>{
 const other=randomUUID();
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) SELECT $1,organisation_id,legal_business_id,'test' FROM venues",[other]);
 await billingState(state,other);
 await billingState({level:'registered',method:true,trial:{level:'connected'}});
 assert.equal(await charges(),expected);
});
test('charges after removal: another venue\'s plan and trial do not count',async()=>{
 const other=randomUUID();
 await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) SELECT $1,organisation_id,legal_business_id,'test' FROM venues",[other]);
 await billingState({level:'connected',method:true,trial:{level:'hosted'}},other);
 assert.equal(await charges(),undefined);
});
for(const table of ['billing_venues','billing_businesses','billing_trials'])test(`charges after removal: the venue list fails when ${table} cannot be read`,async()=>{
 await billingState({level:'connected',method:true});
 assert.equal(await charges(),'now');
 await db.pool.query(`ALTER TABLE ${table} RENAME TO unreadable`);
 try{
  const response=await browser('');
  assert.equal(response.status,503);
  assert.equal('installations' in await response.json(),false);
 }finally{await db.pool.query(`ALTER TABLE unreadable RENAME TO ${table}`);}
});

test('overview normalises legacy names and falls back to identifiers for unnamed businesses',async()=>{
 await db.pool.query('UPDATE organisations SET name=$1',[' '+ 'x'.repeat(200)+' ']);
 await db.pool.query('UPDATE legal_businesses SET name=$1',[' Sol SL ']);
 let response=await browser('');assert.equal(response.status,200);let item=(await response.json()).installations[0];
 assert.equal(item.overview.organisationName,'x'.repeat(200));assert.equal(item.overview.businessName,'Sol SL');
 await db.pool.query('UPDATE organisations SET name=NULL');await db.pool.query('UPDATE legal_businesses SET name=NULL');
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 response=await browser('');assert.equal(response.status,200);item=(await response.json()).installations[0];
 assert.equal(item.overview.organisationName,item.organisationId);assert.equal(item.overview.businessName,item.legalBusinessId);assert.equal(item.canRevoke,false);
 assert.equal((await browser('/revoke',{installationId:id})).status,403);
});
test('overview exposes current monitoring evidence only to current organisation members',async()=>{
 const venueId=(await db.pool.query('SELECT venue_id FROM installations WHERE id=$1',[id])).rows[0].venue_id;
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE installation_id=$1 AND service='remote_access'",[id]);
 await db.pool.query('INSERT INTO venue_monitors(venue_id,checked_at) VALUES($1,clock_timestamp())',[venueId]);
 await db.pool.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,'disconnected','open',1)",[venueId]);
 let item=(await(await browser('')).json()).installations[0];assert.equal(item.monitoring.enabled,true);assert.equal(item.monitoring.fresh,true);assert.deepEqual(item.monitoring.incidents.map((v:{kind:string})=>v.kind),['disconnected']);
 assert.deepEqual(Object.keys(item.monitoring.incidents[0]).sort(),['changedAt','kind','openedAt']);
 const cell=randomUUID(),checked='2026-09-25T12:00:00.000Z',expires='2026-10-01T12:00:00.000Z';
 await db.pool.query("INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint) VALUES($1,'ES','aws','test','cell.example.test',7,'fixture-key','gateway.example.test:51820')",[cell]);
 await db.pool.query("INSERT INTO remote_country_zones(country,environment,suffix) SELECT country,environment,min(suffix) FROM remote_cells GROUP BY country,environment ON CONFLICT(country,environment) DO NOTHING");
 await db.pool.query("INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port) VALUES($1,$2,$3,'10.77.7.2','fixture-peer',443)",[venueId,id,cell]);
 await db.pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES('public.cell.example.test',$1,'public','public.cell.example.test'),('staff.cell.example.test',$1,'staff','staff.cell.example.test')",[venueId]);
 await db.pool.query(`INSERT INTO remote_probe_observations
  (installation_id,venue_id,service,configuration_revision,hostname,status,checked_at,elapsed_ms,failure,certificate_not_before,certificate_not_after,certificate_fingerprint256,last_success_at,last_failure_at,last_failure)
  VALUES($1,$2,'public',0,'public.cell.example.test','failed',$3,12,'timeout',$3,$4,'AA:BB',$3,$3,'timeout'),
   ($1,$2,'staff',0,'staff.cell.example.test','healthy',$3,8,NULL,$3,$4,'CC:DD',$3,NULL,NULL)`,[id,venueId,checked,expires]);
 await db.pool.query("INSERT INTO venue_incidents(venue_id,kind,status,revision) VALUES($1,'public_route_failed','open',1),($1,'staff_probe_stale','open',1)",[venueId]);
 item=(await(await browser('')).json()).installations[0];
 assert.deepEqual(item.monitoring.incidents.map((v:{kind:string})=>v.kind),['disconnected','public_route_failed','staff_probe_stale']);
 assert.deepEqual(item.monitoring.remoteChecks,{public:{status:'failed',checkedAt:checked,certificateNotAfter:expires},staff:{status:'healthy',checkedAt:checked,certificateNotAfter:expires}});
 assert.deepEqual(Object.keys(item.monitoring.remoteChecks.public).sort(),['certificateNotAfter','checkedAt','status']);
 for(const secret of ['public.cell.example.test','staff.cell.example.test','AA:BB','CC:DD','timeout','10.77.7.2'])assert(!JSON.stringify(item.monitoring).includes(secret));
 await db.pool.query("DELETE FROM remote_hostnames WHERE venue_id=$1 AND kind='staff'",[venueId]);item=(await(await browser('')).json()).installations[0];
 assert.deepEqual(item.monitoring.incidents.map((v:{kind:string})=>v.kind),['disconnected','public_route_failed']);assert.equal(item.monitoring.remoteChecks.staff,null);
 await db.pool.query("UPDATE venue_monitors SET checked_at=clock_timestamp()-interval '5 minutes 1 second'");item=(await(await browser('')).json()).installations[0];assert.equal(item.monitoring.fresh,false);assert.equal(item.monitoring.incidents.length,2);
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');item=(await(await browser('')).json()).installations[0];assert.equal(item.monitoring.enabled,false);assert.deepEqual(item.monitoring.incidents,[]);assert.equal(item.monitoring.remoteChecks,null);
 await db.pool.query('DELETE FROM organisation_memberships');assert.deepEqual((await(await browser('')).json()).installations,[]);
});

test('recovered scope: overview rechecks supplied installation metadata against the restriction',async()=>{
 const initial=await (await browser('')).json() as {installations:import('@waitron-cloud/registration').InstallationView[]};
 const a=(await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id,org=initial.installations[0]!.organisationId,token=/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!;
 await setRecoveryScope(db.pool,a);assert.deepEqual(await venueOverview(db.pool,token,initial.installations),[]);
 await setRecoveryScope(db.pool,a,org);assert.equal((await venueOverview(db.pool,token,initial.installations)).length,1);
});

async function spend(scope:string,limit:number,count=limit,subject='192.0.2.1'){
 const limiter=new AccountRateLimiter(db.secondPool,db.rateKey);
 for(let i=0;i<count;i++)await limiter.consume([{scope,subject,limit,windowSeconds:60}]);
}
const renewPath='/api/installations/renew';
for(const [scope,limit] of [['installation-ip',60],['all-ip',120]] as const){
 test('signed contact survives a full '+scope,async()=>{
  await spend(scope,limit);
  for(const body of [{},{payload:'x'.repeat(17000),signature:'x'},proof('configuration'),
   {...proof('renew'),signature:proof('renew').signature}]){
   const denied=await request(renewPath,body);
   assert.equal(denied.status,429);
   assert.ok(Number(denied.headers.get('retry-after'))>0);
  }
  const renewal=await request(renewPath,proof('renew'));
  assert.equal(renewal.status,200);
  const {lease}=await renewal.json();
  assert.equal((await request('/api/installations/configuration',proof('configuration',lease))).status,200);
  const report=JSON.stringify({revision:0,observedAt:Date.now(),services:[{service:'remote_access',health:'healthy',failure:null}]});
  assert.equal((await request('/api/installations/report',proof('report',lease,report))).status,200);
  assert.equal((await request('/api/installations/revoke',proof('revoke'))).status,200);
  assert.equal((await request(renewPath,proof('renew'))).status,429);
 });
}
test('only known active boxes spend the shared admission checks after refusal',async()=>{
 await spend('installation-ip',60);
 await spend('installation-check-ip',300,298);
 const active=id;
 id=randomUUID();
 assert.equal((await request(renewPath,proof('renew'))).status,429);
 id=active;
 await db.pool.query('UPDATE installations SET revoked_at=now() WHERE id=$1',[id]);
 assert.equal((await request(renewPath,proof('renew'))).status,429);
 await db.pool.query('UPDATE installations SET revoked_at=null WHERE id=$1',[id]);
 assert.equal((await request(renewPath,{...proof('renew'),signature:proof('renew').signature})).status,429);
 assert.equal((await request(renewPath,proof('renew'))).status,200);
 assert.equal((await request(renewPath,proof('renew'))).status,429);
});
test('the box limit still applies on a busy address and leaves another box working',async()=>{
 const other=await connectedVenue(db,issuer,origin);
 await spend('installation-key',30,30,id);
 await spend('installation-verified-ip',60,59);
 await spend('installation-ip',60);
 const denied=await request(renewPath,proof('renew'));
 assert.equal(denied.status,429);
 assert.ok(Number(denied.headers.get('retry-after'))>0);
 assert.equal((await request(renewPath,other.proof('renew'))).status,200);
});
test('bad signatures spend neither verified allowance',async()=>{
 await spend('installation-key',30,29,id);
 await spend('installation-verified-ip',60,59);
 assert.equal((await request(renewPath,{...proof('renew'),signature:proof('renew').signature})).status,401);
 assert.equal((await request(renewPath,proof('renew'))).status,200);
 const other=await connectedVenue(db,issuer,origin);
 assert.equal((await request(renewPath,other.proof('renew'))).status,429);
});
test('a busy address does not hide a failed box lookup',async()=>{
 await spend('installation-ip',60);
 await db.pool.query('ALTER TABLE installations RENAME COLUMN public_key TO missing_key');
 try{
  const response=await request(renewPath,proof('renew'));
  assert.equal(response.status,503);
  assert.equal(response.headers.get('retry-after'),'1');
 }finally{await db.pool.query('ALTER TABLE installations RENAME COLUMN missing_key TO public_key');}
});

test('a configuration refresh includes the printed address for an existing custom domain',async()=>{
 const remote=new RemoteAccessStore(db.pool),cell=randomUUID(),key=()=>randomBytes(32).toString('base64');
 await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:'cell.example.test',subnet:7,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const original=await remote.provision(id,cell,key());
 const custom='menu.cafe.example',dns=await remote.hostnameInstructions(id,'public',custom);
 await remote.setHostname(id,'public',custom,1,async name=>[dns.find(r=>r.name===name)!.value]);
 await db.pool.query("UPDATE installation_services SET configuration=configuration-'publicHostnames' WHERE installation_id=$1 AND service='remote_access'",[id]);
 const {lease}=await (await request('/api/installations/renew',proof('renew'))).json();
 const response=await request('/api/installations/configuration',proof('configuration',lease));
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.revision,2);
 const config=result.services.find((s:{service:string})=>s.service==='remote_access').configuration;
 assert.equal(config.publicHostname,custom);
 assert.deepEqual(config.publicHostnames,[original.publicHostname,custom]);
});
test('the box gets a public address link only while a live or preparation venue still needs a name',async()=>{
 const remote=new RemoteAccessStore(db.pool),cell=randomUUID(),key=()=>randomBytes(32).toString('base64');
 await remote.createCell({id:cell,country:'ES',provider:'aws',environment:'test',suffix:'cell.example.test',subnet:7,publicKey:key(),endpoint:'gateway.example.test:51820'});
 const placement=await remote.provision(id,cell,key());
 let {lease}=await (await request('/api/installations/renew',proof('renew'))).json();
 async function refresh(){
  const response=await request('/api/installations/configuration',proof('configuration',lease));
  assert.equal(response.status,200);
  const reply=await response.json();
  assert.ok(JSON.stringify(reply).length<=4096);
  return reply.services.find((s:{service:string})=>s.service==='remote_access').configuration;
 }
 assert.equal((await refresh()).showAddressReminder,undefined);
 app=createAccountApp({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:config(),leaseIssuer:issuer,
  tunnelProvision:{mode:'customer',cells:{cellId:cell}}});
 assert.equal((await refresh()).showAddressReminder,false);
 await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1",[placement.venueId]);
 assert.equal((await refresh()).showAddressReminder,true);
 assert.equal((await refresh()).publicAddressUrl,origin+'/account/remote-access/'+placement.venueId+'#public-address');
 const custom='menu.cafe.example',dns=await remote.hostnameInstructions(id,'public',custom);
 await remote.setHostname(id,'public',custom,1,async name=>[dns.find(r=>r.name===name)!.value]);
 assert.equal((await refresh()).showAddressReminder,false);
 await remote.setHostname(id,'public',placement.publicHostname,2,async()=>[]);
 assert.equal((await refresh()).showAddressReminder,true);
 await db.pool.query("UPDATE venues SET environment='production',venue_kind=NULL WHERE id=$1",[placement.venueId]);
 const renewed=await (await request('/api/installations/renew',proof('renew'))).json();
 lease=renewed.lease;
 const remoteConfig=renewed.services.find((s:{service:string})=>s.service==='remote_access').configuration;
 assert.equal(remoteConfig.showAddressReminder,true);
 assert.equal(remoteConfig.publicAddressUrl,origin+'/account/remote-access/'+placement.venueId+'#public-address');
 assert.equal((await refresh()).showAddressReminder,true);
 await db.pool.query("INSERT INTO venue_names(venue_id,hostname) VALUES($1,'sol.cell.example.test')",[placement.venueId]);
 const claimed=await refresh();
 assert.equal(claimed.showAddressReminder,false);
 assert.equal(claimed.publicAddressUrl,undefined);
});
