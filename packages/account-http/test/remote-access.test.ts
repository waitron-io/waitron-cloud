import {recordPublicCopy} from '../../remote-access/test/fixtures/public-copy.ts';
import {setRecoveryScope} from '../../registration/test/fixtures/recovery-scope.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {after,before,beforeEach,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {SignupStore,RegistrationStore,createLeaseIssuer,installationView,transaction} from '@waitron-cloud/registration';
import {RemoteAccessStore} from '../../remote-access/src/placement.ts';
import {RemoteConfigurationReconciler,type ReconcilerArtifacts} from '../../remote-access/src/reconciler.ts';
import {createAccountApp} from '../src/app.ts';
import {database,completeEmailProof,emailLoginPolicy} from './fixtures.ts';
import {prepareConnectionProof} from '../../registration/test/fixtures/action-proof.ts';
const origin='https://cloud.example.test',password='A sufficiently long test password';
const bindings={incoming:{socket:{remoteAddress:'192.0.2.1'}}} as HttpBindings;
let db:Awaited<ReturnType<typeof database>>,app:ReturnType<typeof createAccountApp>,store:RemoteAccessStore,cookie:string,csrf:string;
let owner:{accountId:string;organisationId:string;legalBusinessId:string},venue:{venueId:string;installationId:string},assigned:string;
let resolve:(name:string)=>Promise<string[]>;
const options=()=>({factor:{keys:null,policy:emailLoginPolicy},pool:db.pool,outbox:db.outbox,config:{portalOrigin:origin,production:true,rateKey:db.rateKey,trustedProxyIps:[]},remoteResolve:(name:string)=>resolve(name)});
const request=async(action:string,extra:Record<string,string>={},headers:Record<string,string>={})=>app.request(origin+'/api/account/remote-access/'+action,{method:'POST',headers:{origin,cookie,'content-type':'application/json','x-csrf-token':csrf,...headers},body:JSON.stringify({installationId:venue.installationId,...extra})},bindings);
before(async()=>{db=await database();});after(async()=>db?.close());
beforeEach(async()=>{
 await resetSchema(db.pool);
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('owner@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox')).rows[0]);assert('token' in mail);
 owner=await signup.complete(mail.token,{password,organisationName:'Sol',legalBusinessName:'Sol SL',countryCode:'ES'});
 const r=new RegistrationStore(db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:owner.organisationId,legalBusinessId:owner.legalBusinessId};await r.start(b);await r.approveCloud(b,owner.accountId);await r.approveLocal(b,randomUUID());venue=await r.complete(b);
 store=new RemoteAccessStore(db.pool);const cell={id:randomUUID(),country:'ES',provider:'aws',environment:'test',suffix:'cell.example.test',subnet:7,publicKey:randomBytes(32).toString('base64'),endpoint:'gateway.example.test:51820'};await store.createCell(cell);const p=await store.provision(venue.installationId,cell.id,randomBytes(32).toString('base64'));assigned=p.staffHostname;
 resolve=async name=>[name.startsWith('_acme-challenge.')?'_acme-challenge.'+assigned:assigned];app=createAccountApp(options());
 const login=await completeEmailProof(db,await app.request(origin+'/api/account/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:'owner@example.test',password})},bindings),body=>app.request(origin+'/api/account/login/email',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)},bindings));assert.equal(login.status,200);cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');csrf=/__Host-cloud_csrf=([^;]+)/.exec(cookie)![1]!;
 await prepareConnectionProof(db.pool,owner.accountId,/__Host-cloud_session=([^;]+)/.exec(cookie)![1]!);
});
for(const condition of ['unenrolled','unproved','stale'] as const)test(`remote apply refuses ${condition} authority before DNS while status and instructions stay readable`,async()=>{
 if(condition==='unenrolled')await db.pool.query('DELETE FROM cloud_passkeys');
 if(condition==='unproved')await db.pool.query('UPDATE cloud_sessions SET action_proved_at=NULL');
 if(condition==='stale')await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes'");
 assert.equal((await request('status')).status,200);
 assert.equal((await request('dns',{kind:'staff',hostname:'staff.cafe.example'})).status,200);
 let lookups=0;resolve=async()=>{lookups++;return [];};
 const reply=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});
 assert.equal(reply.status,403);assert.deepEqual(await reply.json(),{error:condition==='unenrolled'?'enrollment_required':'proof_required'});
 assert.equal(lookups,0);assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
});
for(const condition of ['unenrolled','security','password'] as const)test(`remote apply rechecks ${condition} after DNS before committing`,async()=>{
 resolve=async name=>{
  if(condition==='unenrolled')await db.secondPool.query('DELETE FROM cloud_passkeys');
  if(condition==='security')await db.secondPool.query('UPDATE cloud_sessions SET action_security_revision=action_security_revision+1');
  if(condition==='password')await db.secondPool.query("UPDATE cloud_credentials SET password_hash=password_hash||'changed'");
  return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];
 };
 const reply=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});
 assert.equal(reply.status,403);assert.deepEqual(await reply.json(),{error:condition==='unenrolled'?'enrollment_required':'proof_required'});
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
 assert.equal((await db.pool.query('SELECT configuration_revision FROM installations')).rows[0].configuration_revision,1);
 assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
});
test('owner sees only public setup metadata with passive session, exact origin and CSRF',async()=>{
 const before=(await db.pool.query('SELECT last_seen_at FROM cloud_sessions')).rows;
 const response=await request('status');assert.equal(response.status,200);const view=await response.json();
 assert.equal(view.installationId,venue.installationId);assert.equal(view.names.staff.assigned,assigned);assert.equal(view.names.staff.current,assigned);assert.equal(view.revision,1);assert.equal(view.service.state,'provisioning');
 for(const secret of ['gatewayPublicKey','peerPublicKey','10.77.','51820','configuration'])assert(!JSON.stringify(view).includes(secret));
 assert.deepEqual((await db.pool.query('SELECT last_seen_at FROM cloud_sessions')).rows,before);
 for(const h of [{cookie:''},{origin:'https://bad.test'},{'x-csrf-token':'wrong'}] as Record<string,string>[])assert([401,403].includes((await request('status',{},h)).status));
 assert.equal((await request('status',{installationId:randomUUID()})).status,403);
 assert.equal((await request('status',{cellId:randomUUID()})).status,400);
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');assert.equal((await request('status')).status,403);
});
test('custom DNS instructions and revision-bound apply preserve other name and audit actor',async()=>{
 const input={kind:'staff',hostname:'staff.cafe.example'};
 const instructions=await request('dns',input);assert.equal(instructions.status,200);
 assert.deepEqual(await instructions.json(),{installationId:venue.installationId,...input,records:[{type:'CNAME',name:input.hostname,value:assigned}]});
 resolve=async()=>['wrong.example'];assert.equal((await request('apply',{...input,expectedRevision:'1'})).status,400);
 resolve=async name=>name===input.hostname?[assigned]:[];
 const applied=await request('apply',{...input,expectedRevision:'1'});assert.equal(applied.status,200);const view=await applied.json();assert.equal(view.names.staff.current,input.hostname);assert.equal(view.names.public.current,view.names.public.assigned);assert.equal(view.revision,2);assert.equal(view.service.state,'provisioning');
 assert.equal((await request('apply',{...input,expectedRevision:'1'})).status,409);
 const audit=(await db.pool.query('SELECT * FROM remote_hostname_changes')).rows;assert.equal(audit.length,1);assert.equal(audit[0].account_id,owner.accountId);assert.equal(audit[0].hostname,input.hostname);
 const restored=await request('apply',{kind:'staff',hostname:assigned,expectedRevision:'2'});assert.equal(restored.status,200);assert.equal((await restored.json()).names.staff.current,assigned);
});
test('owner loss during DNS verification prevents committing a hostname change',async()=>{
 resolve=async name=>{await db.secondPool.query('UPDATE organisation_memberships SET is_owner=false');return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];};
 assert.equal((await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'})).status,403);
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
});
test('revocation during DNS refuses, while accepted setup outlasts the browser idle and proof windows',async()=>{
 resolve=async name=>{await db.secondPool.query('UPDATE installations SET revoked_at=clock_timestamp()');return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];};
 assert.equal((await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'})).status,403);
 await db.pool.query('UPDATE installations SET revoked_at=NULL');
 resolve=async name=>{await db.secondPool.query("UPDATE cloud_sessions SET last_seen_at=clock_timestamp()-interval '31 minutes',action_proved_at=clock_timestamp()-interval '11 minutes'");return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];};
 assert.equal((await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'})).status,200);
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,'staff.cafe.example');
 assert.equal((await db.pool.query('SELECT configuration_revision FROM installations')).rows[0].configuration_revision,2);
});
test('reserved names, malformed inputs and DNS failures cannot change configuration',async()=>{
 for(const hostname of ['https://cafe.example','127.0.0.1','cafe','staff-v-'+randomUUID()+'.cell.example.test'])assert.equal((await request('apply',{kind:'staff',hostname,expectedRevision:'1'})).status,400);
 for(const extra of [{kind:'admin',hostname:'staff.cafe.example',expectedRevision:'1'},{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1.5'}])assert.equal((await request('apply',extra)).status,400);
 assert.equal((await request('dns',{kind:'staff',hostname:assigned})).status,400);
 resolve=async()=>{throw Error('resolver offline');};const response=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});assert.equal(response.status,400);assert.equal((await response.json()).error,'dns_not_verified');
});
test('status shows missing placement and revoked access without claiming readiness',async()=>{
 await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');const revoked=await request('status');assert.equal(revoked.status,200);assert.equal((await revoked.json()).revoked,true);
 await db.pool.query('DELETE FROM remote_hostnames');await db.pool.query('DELETE FROM remote_placements');const empty=await request('status');assert.equal(empty.status,200);assert.equal((await empty.json()).names,null);
});
test('request rate limits persist across processes',async()=>{
 for(let n=0;n<30;n++){assert.equal((await request('status')).status,200);app=createAccountApp({...options(),pool:db.secondPool});}
 const limited=await request('status');assert.equal(limited.status,429);assert(Number(limited.headers.get('retry-after'))>0);
});
test('stale received observations and old revisions never advertise working remote access',async()=>{
 await db.pool.query("UPDATE installations SET lease_expires_at=clock_timestamp()+interval '2 minutes'");
 await db.pool.query("UPDATE installation_services SET state='ready' WHERE service='remote_access'");
 await db.pool.query("INSERT INTO installation_observations(installation_id,service,revision,health,observed_at,received_at) VALUES($1,'remote_access',1,'healthy',clock_timestamp(),clock_timestamp()-interval '6 minutes')",[venue.installationId]);
 assert.equal((await (await request('status')).json()).service.health,'unknown');
 await db.pool.query('UPDATE installation_observations SET received_at=clock_timestamp()');const fresh=(await (await request('status')).json()).service;assert.equal(fresh.health,'healthy');assert(Date.parse(fresh.validUntil)<=Date.now()+120000);
 await db.pool.query('UPDATE installation_observations SET revision=0');assert.equal((await (await request('status')).json()).service.health,'unknown');
});
test('DNS timeout returns a bounded refusal without changing the hostname',async()=>{
 resolve=()=>new Promise(()=>{});const start=Date.now();const response=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});
 assert.equal(response.status,400);assert.equal((await response.json()).error,'dns_not_verified');assert(Date.now()-start<5000);
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
});
test('a known installation in another organisation is refused before DNS queries',async()=>{
 const signup=new SignupStore(db.pool,db.outbox);await signup.request('other@example.test');const mail=db.outbox.open((await db.pool.query('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1')).rows[0]);assert('token' in mail);
 const other=await signup.complete(mail.token,{password,organisationName:'Luna',legalBusinessName:'Luna SL',countryCode:'ES'}),r=new RegistrationStore(db.pool),b={operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),venueId:'',environment:'test',organisationId:other.organisationId,legalBusinessId:other.legalBusinessId};await r.start(b);await r.approveCloud(b,other.accountId);await r.approveLocal(b,randomUUID());const foreign=await r.complete(b);
 let lookups=0;resolve=async()=>{lookups++;return [];};
 for(const action of ['status','dns','apply','recheck']){
  const extra=action==='status'?{}:action==='recheck'?{kind:'staff'}:action==='dns'?{kind:'staff',hostname:'staff.cafe.example'}:{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'};
  assert.equal((await request(action,{installationId:foreign.installationId,...extra} as Record<string,string>)).status,403);
 }
 assert.equal(lookups,0);
});
async function untilLock(fragment:string){
 const end=Date.now()+2000;while(Date.now()<end){const waiting=await db.secondPool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE $2",[db.schema,'%'+fragment+'%']);if(waiting.rowCount)return;await new Promise(r=>setTimeout(r,10));}assert.fail('request did not reach the expected lock');
}
test('ownership read waits for an in-flight membership revocation before committing',async()=>{
 const blocker=await db.secondPool.connect();let response:Promise<Response>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('UPDATE organisation_memberships SET is_owner=false');
  let settled=false;response=request('apply',{kind:'staff',hostname:'race.cafe.example',expectedRevision:'1'});void response.then(()=>{settled=true;});
  await new Promise(r=>setTimeout(r,100));assert.equal(settled,false,'owner check must wait for the membership writer');
  await blocker.query('COMMIT');assert.equal((await response).status,403);
  assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
  assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
 }finally{await blocker.query('ROLLBACK');blocker.release();await response;}
});
for(const action of ['apply','status','check-name'])test(`session expiry while ${action} waits for installation lock is refused before commit`,async()=>{
 if(action==='check-name')await customerNames();
 const blocker=await db.secondPool.connect();let response:Promise<Response>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('SELECT id FROM installations WHERE id=$1 FOR UPDATE',[venue.installationId]);
  await db.pool.query("UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '1 second'");
  response=request(action,action==='check-name'?{label:'sol'}:action==='apply'?{kind:'staff',hostname:'late.cafe.example',expectedRevision:'1'}:{});
  await untilLock(action==='apply'?'SELECT * FROM installations WHERE id':'SELECT configuration_revision,revoked_at');
  await new Promise(r=>setTimeout(r,1100));await blocker.query('COMMIT');assert.equal((await response).status,401);
  assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
  assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
 }finally{await blocker.query('ROLLBACK');blocker.release();await response;}
});
test('DNS instructions recheck ownership after a blocked metadata lookup',async()=>{
 const blocker=await db.secondPool.connect();let response:Promise<Response>|undefined;
 try{
  await blocker.query('BEGIN');await blocker.query('LOCK remote_hostnames IN ACCESS EXCLUSIVE MODE');
  response=request('dns',{kind:'staff',hostname:'staff.cafe.example'});await untilLock('SELECT p.venue_id,h.assigned_hostname,i.revoked_at');
  await db.pool.query('UPDATE organisation_memberships SET is_owner=false');await blocker.query('COMMIT');assert.equal((await response).status,403);
 }finally{await blocker.query('ROLLBACK');blocker.release();await response;}
});

for(const [condition,code] of [['free','remote_plan_required'],['unconfigured','remote_setup_required'],['production','remote_test_only'],['revoked','revoked']] as const)
 test(`real database: ${condition} explains the remote refusal without changing setup`,async()=>{
  app=createAccountApp({...options(),planMode:'test-free-paid'});
  await db.pool.query("UPDATE organisations SET service_plan=$1",[condition==='free'?'free':'paid']);
  if(condition==='unconfigured')await db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE service='remote_access'");
  if(condition==='production')await db.pool.query("UPDATE venues SET environment='production'");
  if(condition==='revoked')await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');
  const before=(await db.pool.query('SELECT * FROM installations')).rows;
  for(const action of ['dns','apply']){
   const response=await request(action,{kind:'staff',hostname:'staff.cafe.example',...(action==='apply'?{expectedRevision:'1'}:{})});
   assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:code});
  }
  assert.deepEqual((await db.pool.query('SELECT * FROM installations')).rows,before);
  assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
  assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
 });

for(const condition of ['free','unconfigured','revoked'] as const)test(`real database: ${condition} during DNS is refused with its current cause`,async()=>{
 app=createAccountApp({...options(),planMode:'test-free-paid'});
 await db.pool.query("UPDATE organisations SET service_plan='paid'");
 resolve=async name=>{
  if(condition==='free')await db.secondPool.query("UPDATE organisations SET service_plan='free'");
  if(condition==='unconfigured')await db.secondPool.query("UPDATE installation_services SET state='unconfigured' WHERE service='remote_access'");
  if(condition==='revoked')await db.secondPool.query('UPDATE installations SET revoked_at=clock_timestamp()');
  return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];
 };
 const response=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});
 assert.equal(response.status,403);assert.deepEqual(await response.json(),{error:condition==='free'?'remote_plan_required':condition==='unconfigured'?'remote_setup_required':'revoked'});
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
 assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
});

for(const condition of ['free','revoked'] as const)test(`real database: late owner loss hides ${condition} remote metadata`,async()=>{
 app=createAccountApp({...options(),planMode:'test-free-paid'});
 await db.pool.query("UPDATE organisations SET service_plan='paid'");
 if(condition==='revoked')await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');
 const blocker=await db.secondPool.connect();let response:Promise<Response>|undefined;
 try{
  await blocker.query('BEGIN');
  if(condition==='free')await blocker.query("UPDATE organisations SET service_plan='free'");
  else await blocker.query('LOCK remote_hostnames IN ACCESS EXCLUSIVE MODE');
  response=request('dns',{kind:'staff',hostname:'staff.cafe.example'});
  await untilLock(condition==='free'?'SELECT id,service_plan,service_plan_revision FROM organisations':'SELECT p.venue_id,h.assigned_hostname,i.revoked_at');
  await db.secondPool.query('UPDATE organisation_memberships SET is_owner=false');
  await blocker.query('COMMIT');const reply=await response;
  assert.equal(reply.status,403);assert.deepEqual(await reply.json(),{error:'permission_denied'});
  assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
  assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
 }finally{await blocker.query('ROLLBACK');blocker.release();await response;}
});

for(const withdrawal of ['sign-out','deletion'] as const)test(`remote ${withdrawal} during DNS asks for sign-in again without a write`,async()=>{
 resolve=async name=>{
  await db.secondPool.query(withdrawal==='sign-out'?'UPDATE cloud_sessions SET ended_at=clock_timestamp()':'DELETE FROM cloud_sessions');
  return [name.startsWith('_acme')?'_acme-challenge.'+assigned:assigned];
 };
 const reply=await request('apply',{kind:'staff',hostname:'staff.cafe.example',expectedRevision:'1'});
 assert.equal(reply.status,401);assert.deepEqual(await reply.json(),{error:'unauthenticated'});
 assert.equal((await db.pool.query("SELECT hostname FROM remote_hostnames WHERE kind='staff'")).rows[0].hostname,assigned);
 assert.equal((await db.pool.query('SELECT count(*) FROM remote_hostname_changes')).rows[0].count,'0');
});

test('remote status retains assigned names after a move to a different cell suffix',async()=>{
 const before=await (await request('status')).json(),target=randomUUID();
 await store.createCell({id:target,country:'ES',provider:'aws',environment:'test',suffix:'destination.example.test',subnet:8,publicKey:randomBytes(32).toString('base64'),endpoint:'destination.example.test:51820'});
 const operationId=randomUUID();await store.stageMove({operationId,installationId:venue.installationId,targetCellId:target,targetPeerPublicKey:randomBytes(32).toString('base64'),expectedRevision:1});
 const manifest=await store.manifest(target);await store.markMoveReady(operationId,1,manifest.sequence);await recordPublicCopy(db.pool,operationId);await store.completeMove(operationId,1);
 const response=await request('status');assert.equal(response.status,200);assert.deepEqual((await response.json()).names,before.names);
});

test('recovered scope: remote status refuses another retained business',async()=>{
 await setRecoveryScope(db.pool,owner.accountId);assert.equal((await request('status')).status,403);
 await setRecoveryScope(db.pool,owner.accountId,owner.organisationId);assert.equal((await request('status')).status,200);
});

async function movedStaffRecord() {
 const hostname='staff.cafe.example';
 await db.pool.query("UPDATE remote_hostnames SET hostname=$1,record_moved_at=clock_timestamp() WHERE kind='staff'",[hostname]);
 await db.pool.query(`INSERT INTO remote_configuration_jobs(kind,target_id,desired_digest,status,attempts,last_error,available_at)
  VALUES('certificate_staff',$1,repeat('a',64),'failed',8,'dns_not_verified',clock_timestamp()+interval '1 day')`,[venue.installationId]);
 return hostname;
}

test('only the affected custom name reports its moved record and leaves probe dates out',async()=>{
 const hostname=await movedStaffRecord(),expiry='2026-12-01T12:00:00.000Z';
 await db.pool.query(`INSERT INTO remote_probe_observations
  (installation_id,venue_id,service,configuration_revision,hostname,status,checked_at,elapsed_ms,certificate_not_before,certificate_not_after,certificate_fingerprint256)
  VALUES($1,$2,'staff',1,$3,'healthy',clock_timestamp(),12,'2026-09-01T12:00:00Z',$4,'AA:BB')`,[venue.installationId,venue.venueId,hostname,expiry]);
 const reply=await request('status');
 assert.equal(reply.status,200);
 const {names}=await reply.json();
 assert.deepEqual(names.staff,{assigned,current:hostname,recordMoved:true});
 assert.equal(names.public.recordMoved,false);
});

test('Check again clears a verified record notice and makes a failed job due',async()=>{
 const hostname=await movedStaffRecord();
 resolve=async name=>name===hostname?[assigned]:[];
 const reply=await request('recheck',{kind:'staff'});
 assert.equal(reply.status,200);
 const view=await reply.json();
 assert.equal(view.names.staff.recordMoved,false);
 assert.equal(view.publicForward,null);
 const {rows}=await db.pool.query(`SELECT status,attempts,last_error,available_at<=clock_timestamp() AS due
  FROM remote_configuration_jobs WHERE kind='certificate_staff'`);
 assert.deepEqual(rows,[{status:'pending',attempts:0,last_error:null,due:true}]);
});

test('Check again preserves existing rows when DNS is still wrong or the session loses ownership',async()=>{
 await movedStaffRecord();
 const state=async()=> (await db.pool.query(`SELECT row_to_json(h) AS name,row_to_json(j) AS job
  FROM remote_hostnames h CROSS JOIN remote_configuration_jobs j WHERE h.kind='staff' AND j.kind='certificate_staff'`)).rows;
 const before=await state();
 resolve=async()=>['elsewhere.example.test'];
 const wrong=await request('recheck',{kind:'staff'});
 assert.equal(wrong.status,400);
 assert.deepEqual(await wrong.json(),{error:'dns_not_verified'});
 assert.deepEqual(await state(),before);

 resolve=async()=>{
  await db.secondPool.query('UPDATE organisation_memberships SET is_owner=false');
  return [assigned];
 };
 assert.equal((await request('recheck',{kind:'staff'})).status,403);
 assert.deepEqual(await state(),before);
 assert.equal((await request('status')).status,403);
});

for(const mode of ['existing','test-free-paid'] as const)test(`Check again leaves a locked running claim intact in ${mode} mode`,async()=>{
 await movedStaffRecord();
 await db.pool.query("UPDATE organisations SET service_plan='paid'");
 app=createAccountApp({...options(),planMode:mode});
 await db.pool.query(`UPDATE remote_configuration_jobs SET status='running',claim_id=$1,lease_until=clock_timestamp()+interval '1 minute'`,[randomUUID()]);
 const before=(await db.pool.query('SELECT * FROM remote_configuration_jobs')).rows;
 const worker=await db.secondPool.connect();
 let reply:Promise<Response>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 try{
  await worker.query('BEGIN');
  await worker.query('SELECT 1 FROM remote_configuration_jobs FOR UPDATE');
  reply=request('recheck',{kind:'staff'});
  const result=await Promise.race([reply,new Promise<null>(done=>{timer=setTimeout(()=>done(null),1500);})]);
  assert(result,'Check again must complete while the running job is still locked');
  assert.equal(result.status,200);
  assert.equal((await result.json()).names.staff.recordMoved,false);
 }finally{
  clearTimeout(timer);await worker.query('ROLLBACK');worker.release();await reply?.catch(()=>{});
 }
 assert.deepEqual((await db.pool.query('SELECT * FROM remote_configuration_jobs')).rows,before);
});

test('Check again preserves a claim committed while it waits to reset a pending job',async()=>{
 await movedStaffRecord();
 const worker=await db.secondPool.connect(),claim=randomUUID();
 let reply:Promise<Response>|undefined,committed=false;
 try{
  await worker.query('BEGIN');
  await worker.query("UPDATE remote_configuration_jobs SET status='running',claim_id=$1,lease_until=clock_timestamp()+interval '1 minute'",[claim]);
  reply=request('recheck',{kind:'staff'});
  await untilLock("UPDATE remote_configuration_jobs SET status='pending'");
  await worker.query('COMMIT');committed=true;
  assert.equal((await reply).status,200);
 }finally{
  if(!committed)await worker.query('ROLLBACK');
  worker.release();await reply?.catch(()=>{});
 }
 assert.deepEqual((await db.pool.query('SELECT status,claim_id FROM remote_configuration_jobs')).rows,[{status:'running',claim_id:claim}]);
});


test('repeated Check again requests preserve retry timing once the notice clears',async()=>{
 const hostname=await movedStaffRecord();
 let lookups=0;
 resolve=async name=>{lookups++;return name===hostname?[assigned]:[];};
 assert.equal((await request('recheck',{kind:'staff'})).status,200);
 await db.pool.query(`UPDATE remote_configuration_jobs SET attempts=7,last_error='challenge_not_answerable',
  available_at=clock_timestamp()+interval '15 minutes' WHERE kind='certificate_staff'`);
 const before=(await db.pool.query('SELECT * FROM remote_configuration_jobs')).rows;
 for(let press=0;press<2;press++){
  const reply=await request('recheck',{kind:'staff'});
  assert.equal(reply.status,200);
  assert.equal((await reply.json()).names.staff.recordMoved,false);
 }
 assert.equal(lookups,1);
 assert.deepEqual((await db.pool.query('SELECT * FROM remote_configuration_jobs')).rows,before);
});

for(const customerGuestMenu of [true,false])test(`an owner's own staff address ${customerGuestMenu?'never reaches the box or gateway of a Cloud with customer menu cells':'reaches the box and gateway of a Cloud without them'}`,async()=>{
 const hostname='staff.cafe.example',{cell_id:preparation}=(await db.pool.query('SELECT cell_id FROM remote_placements')).rows[0];
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 if(customerGuestMenu)app=createAccountApp({...options(),leaseIssuer:createLeaseIssuer(issuerKey),tunnelProvision:{mode:'customer',cells:{production:randomUUID(),preparation}}});
 const signingKey=generateKeyPairSync('ed25519').privateKey;let published='';
 const artifacts:ReconcilerArtifacts={readPublicCertificate:async()=>undefined,publishPublicCertificate:async()=>{throw Error('unused');},publishManifest:async(_cell,envelope)=>{published=envelope;}};
 const worker=new RemoteConfigurationReconciler(db.pool,{customerGuestMenu,artifacts,signingKeyForCell:async()=>signingKey});
 for(const [chosen,expected,revision] of [[hostname,customerGuestMenu?assigned:hostname,2],[assigned,assigned,3]] as const){
  // The portal refuses a new one with customer menu cells, but a venue can hold one saved before.
  const saved=customerGuestMenu&&chosen===hostname;
  if(saved)await new RemoteAccessStore(db.pool,'existing',undefined,true).setHostname(venue.installationId,'staff',chosen,1,resolve);
  const reply=await (saved?request('status'):request('apply',{kind:'staff',hostname:chosen,expectedRevision:String(revision-1)}));
  assert.equal(reply.status,200,await reply.clone().text());
  assert.deepEqual((await reply.json()).names.staff,{assigned,current:chosen,recordMoved:false});
  const box=await transaction(db.pool,client=>installationView(client,venue.installationId));
  assert.equal(box.revision,revision);
  assert.equal(box.services.find(service=>service.service==='remote_access')!.configuration.staffHostname,expected);
  await worker.schedule();
  await db.pool.query("UPDATE remote_configuration_jobs SET available_at=clock_timestamp()+CASE kind WHEN 'route' THEN interval '0' ELSE interval '1 day' END");
  await worker.runOnce();
  assert.equal((await db.pool.query("SELECT last_error FROM remote_configuration_jobs WHERE kind='route'")).rows[0].last_error,null);
  const {routes}=JSON.parse(Buffer.from(JSON.parse(published).payload,'base64url').toString());
  assert.deepEqual(routes.map((route:{staffHostname:string})=>route.staffHostname),[expected]);
 }
});

for(const customerGuestMenu of [true,false])test(`an owner ${customerGuestMenu?'can only change the public address with':'can change both addresses without'} customer menu cells`,async()=>{
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 if(customerGuestMenu)app=createAccountApp({...options(),leaseIssuer:createLeaseIssuer(issuerKey),tunnelProvision:{mode:'customer',cells:{production:randomUUID(),preparation:randomUUID()}}});
 const status=async()=>(await request('status')).json(),first=await status();
 assert.deepEqual(first.changeable,customerGuestMenu?['public']:undefined);
 const own={kind:'staff',hostname:'staff.cafe.example'};let lookups=0;
 resolve=async()=>{lookups++;return [assigned];};
 for(const reply of [await request('dns',own),await request('apply',{...own,expectedRevision:'1'})]){
  assert.equal(reply.status,customerGuestMenu?403:200);
  if(customerGuestMenu)assert.deepEqual(await reply.json(),{error:'forbidden'});
 }
 assert.equal((await status()).names.staff.current,customerGuestMenu?assigned:own.hostname);
 if(!customerGuestMenu)return;
 assert.equal(lookups,0,'the refusal needs no DNS lookup');
 await new RemoteAccessStore(db.pool,'existing',undefined,true).setHostname(venue.installationId,'staff',own.hostname,1,resolve);
 await db.pool.query("UPDATE remote_hostnames SET record_moved_at=now() WHERE kind='staff'");
 assert.deepEqual((await status()).names.staff,{assigned,current:own.hostname,recordMoved:false},'nothing answers at this name, so its DNS record does not matter');
 const back=await request('apply',{kind:'staff',hostname:assigned,expectedRevision:'2'});
 assert.equal(back.status,200);assert.equal((await back.json()).names.staff.current,assigned);
 resolve=async()=>[first.names.public.assigned];
 const shared={kind:'public',hostname:'menu.cafe.example'};
 assert.equal((await request('dns',shared)).status,200);
 const saved=await request('apply',{...shared,expectedRevision:'3'});
 assert.equal(saved.status,200);assert.equal((await saved.json()).names.public.current,shared.hostname);
});

for(const [condition,status,error] of [['revoked',403,'revoked'],['unplaced',409,'remote_not_placed']] as const)test(`with customer menu cells, an own staff name on a box that is ${condition} is refused as ${error}`,async()=>{
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 app=createAccountApp({...options(),leaseIssuer:createLeaseIssuer(issuerKey),tunnelProvision:{mode:'customer',cells:{production:randomUUID(),preparation:randomUUID()}}});
 if(condition==='revoked')await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp()');
 else{await db.pool.query('DELETE FROM remote_hostnames');await db.pool.query('DELETE FROM remote_placements');}
 let lookups=0;resolve=async()=>{lookups++;return [assigned];};
 const own={kind:'staff',hostname:'staff.cafe.example'},refusals=[];
 for(const reply of [await request('dns',own),await request('apply',{...own,expectedRevision:'1'})])refusals.push({status:reply.status,body:await reply.json()});
 assert.deepEqual(refusals,[{status,body:{error}},{status,body:{error}}]);
 assert.equal(lookups,0,'the refusal needs no DNS lookup');
});

async function customerNames(){
 const issuerKey=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64url');
 const {cell_id:preparation}=(await db.pool.query('SELECT cell_id FROM remote_placements')).rows[0];
 app=createAccountApp({...options(),config:{...options().config,contactEmail:'appeals@example.test'},leaseIssuer:createLeaseIssuer(issuerKey),tunnelProvision:{mode:'customer',cells:{production:randomUUID(),preparation}}});
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
}

test('checking a public name leaves it free and claiming it once keeps the printed and staff addresses',async()=>{
 await customerNames();
 const before=await (await request('status')).json();
 const choice={label:'Casa-Sol'},hostname='casa-sol.cell.example.test';
 const check=await request('check-name',choice);
 assert.equal(check.status,200);
 assert.deepEqual(await check.json(),{hostname,available:true});
 assert.equal((await db.pool.query('SELECT * FROM venue_names')).rowCount,0);
 const claim=await request('claim-name',choice);
 assert.equal(claim.status,200);
 const view=await claim.json();
 assert.deepEqual(view.venueName,{eligible:true,hostname,state:'setting-up'});
 assert.deepEqual(view.names,before.names);
 const box=await transaction(db.pool,client=>installationView(client,venue.installationId));
 const remote=box.services.find(service=>service.service==='remote_access')!;
 assert.equal(remote.configuration.publicHostname,before.names.public.assigned);
 assert.deepEqual(remote.configuration.publicHostnames,[before.names.public.assigned,hostname]);
 assert.deepEqual((await (await request('status')).json()).venueName,view.venueName);
 assert.equal((await request('claim-name',{label:'different'})).status,409);
 assert.deepEqual((await db.pool.query('SELECT hostname FROM venue_names')).rows,[{hostname}]);
});

test('claiming after a lapse leaves empty settings until the box reconnects',async()=>{
 await customerNames();
 await db.pool.query("UPDATE installation_services SET state='unconfigured',configuration='{}' WHERE service='remote_access'");
 assert.equal((await request('claim-name',{label:'north'})).status,200);
 const box=await transaction(db.pool,client=>installationView(client,venue.installationId));
 assert.deepEqual(box.services.find(service=>service.service==='remote_access')!.configuration,{});
});

test('public name checks require ownership and claims also require recent proof',async()=>{
 await customerNames();
 const choice={label:'sol'};
 await db.pool.query("UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '11 minutes'");
 assert.equal((await request('check-name',choice)).status,200);
 assert.deepEqual(await (await request('claim-name',choice)).json(),{error:'proof_required'});
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false');
 assert.deepEqual(await (await request('check-name',choice)).json(),{error:'permission_denied'});
 assert.equal((await db.pool.query('SELECT * FROM venue_names')).rowCount,0);
});

test('public name checks and claims exclude ordinary tests, demos and revoked boxes',async()=>{
 const input={label:'sol'};
 assert.equal((await request('claim-name',input)).status,403);
 await customerNames();
 await db.pool.query('UPDATE venues SET venue_kind=NULL');
 assert.equal((await request('claim-name',input)).status,403);
 await db.pool.query("UPDATE venues SET venue_kind='demo',demo_account_id=$1,demo_expires_at=now()+interval '1 day'",[owner.accountId]);
 assert.equal((await request('check-name',input)).status,403);
 assert.equal((await request('claim-name',input)).status,403);
 await db.pool.query("UPDATE venues SET venue_kind='preparation',demo_account_id=NULL,demo_expires_at=NULL");
 await db.pool.query('UPDATE installations SET revoked_at=now()');
 assert.equal((await request('claim-name',input)).status,403);
});

test('public names accept only one ASCII label',async()=>{
 await customerNames();
 for(const label of ['a','7','a--b','z'.repeat(63)])
  assert.equal((await (await request('check-name',{label})).json()).available,true,label);
 for(const label of ['','-a','a-','a.b','a b','a_1','K','z'.repeat(64)])
  assert.equal((await request('check-name',{label})).status,400,label);
});

test('public names reserve service and gateway addresses',async()=>{
 await customerNames();
 await db.pool.query("UPDATE remote_cells SET endpoint='edge42.cell.example.test:51820'");
 for(const label of ['prep','mail','www','gateway','EDGE42','login','account','pay','help','security','autodiscover','v-sol','Staff-sol','xn--abc']){
  assert.equal((await (await request('check-name',{label})).json()).available,false,label);
  assert.deepEqual(await (await request('claim-name',{label})).json(),{error:'hostname_conflict'});
 }
});

test('a test plan cannot claim a name, and an existing address stays unavailable in customer mode',async()=>{
 await db.pool.query("UPDATE venues SET venue_kind='preparation'");
 app=createAccountApp({...options(),planMode:'test-free-paid'});
 await db.pool.query("UPDATE organisations SET service_plan='free'");
 assert.equal((await request('claim-name',{label:'sol'})).status,403);
 await customerNames();
 await db.pool.query("UPDATE remote_hostnames SET hostname='sol.cell.example.test' WHERE kind='public'");
 assert.deepEqual(await (await request('check-name',{label:'sol'})).json(),{hostname:'sol.cell.example.test',available:false});
 assert.equal((await request('claim-name',{label:'sol'})).status,409);
 assert.equal((await request('claim-name',{label:'sol2'})).status,200);
});

test('removing a custom domain uses this venue’s opened choice without a DNS lookup',async()=>{
 await customerNames();
 const hostname='north.cell.example.test',kind='public',custom='menu.north.example';
 const claim=await (await request('claim-name',{label:'north'})).json();
 const generated=claim.names.public.assigned;
 const apply=(hostname:string,revision:number)=>request('apply',{kind,hostname,expectedRevision:String(revision)});
 assert.equal((await apply(hostname,claim.revision)).status,400);
 resolve=async name=>[name.startsWith('_acme-challenge.')?'_acme-challenge.'+generated:generated];
 const added=await (await apply(custom,claim.revision)).json();
 assert.equal(added.names.public.current,custom);
 await db.pool.query("UPDATE remote_hostnames SET opened_names=$1 WHERE kind='public'",[[custom,hostname]]);
 const view=await (await request('status')).json();
 assert.equal(view.venueName.state,'open');
 assert.deepEqual(view.openedAddresses.sort(),[custom,hostname].sort());
 resolve=async()=>assert.fail('the fallback is managed by Waitron');
 const removed=await apply(hostname,view.revision);
 assert.equal(removed.status,200);
 const result=await removed.json();
 assert.equal(result.names.public.current,generated);
 assert.deepEqual(result.openedAddresses,[hostname]);
 const box=await transaction(db.pool,client=>installationView(client,venue.installationId));
 assert.equal(box.services.find(service=>service.service==='remote_access')!.configuration.publicHostname,hostname);
 resolve=async name=>[name.startsWith('_acme-challenge.')?'_acme-challenge.'+generated:generated];
 const again=await (await apply(custom,result.revision)).json();
 assert.deepEqual(again.openedAddresses,[hostname]);
 const remote=new RemoteAccessStore(db.pool,'existing',undefined,true);
 await assert.rejects(remote.setHostname(venue.installationId,kind,hostname,again.revision,resolve,async()=>{
  await db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Disputed' WHERE hostname=$1",[hostname]);
  return owner.accountId;
 }),/revision_conflict/);
});

test('a disputed choice shows the appeal contact and disappears from opened addresses',async()=>{
 await customerNames();
 const hostname='north.cell.example.test',reason='This address is disputed.';
 await db.pool.query('INSERT INTO venue_names(venue_id,hostname,disabled_at,reason) VALUES($1,$2,now(),$3)',[venue.venueId,hostname,reason]);
 await db.pool.query("UPDATE remote_hostnames SET opened_names=ARRAY[assigned_hostname,$1::text] WHERE kind='public'",[hostname]);
 const view=await (await request('status')).json();
 assert.equal(view.venueName.state,'blocked');
 assert.equal(view.venueName.reason,reason);
 assert.equal(view.venueName.contactEmail,'appeals@example.test');
 assert.deepEqual(view.openedAddresses,[view.names.public.assigned]);
});
