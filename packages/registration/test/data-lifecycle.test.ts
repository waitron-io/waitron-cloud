import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {LifecycleStore} from '../src/data-lifecycle.ts';
import {RegistrationStore} from '../src/index.ts';
import {transaction} from '../src/transaction.ts';
import {lifecycleFixture} from './fixtures/data-lifecycle.ts';

const f=lifecycleFixture('lifecycle'),store=new LifecycleStore(f.pool);
const request=(extra:Record<string,unknown>={})=>({venueId:f.venueId,operationId:randomUUID(),expectedRevision:0,
 kind:'cancel' as const,fingerprint:'a'.repeat(64),effectiveEndAt:'2027-03-28T00:30:00.000Z',...extra});

async function seedDemoMenu(venueId:string,installationId:string){
 const {pool}=f,cellId=randomUUID(),staff=`staff-v-${venueId}.prepare.example.test`,menu=`v-${venueId}.menus.example.test`;
 await pool.query(`INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint)
  VALUES($1,'ES','aws','test','prepare.example.test',55,'gateway-key','gateway.example.test:51820')`,[cellId]);
 await pool.query(`INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port)
  VALUES($1,$2,$3,'10.77.55.2','demo-peer',443)`,[venueId,installationId,cellId]);
 await pool.query("INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname) VALUES($1,$2,'staff',$1),($3,$2,'public',$3)",[staff,venueId,menu]);
 await pool.query(`INSERT INTO staff_certificate_exchange(installation_id,request_id,request_digest,revision,hostname,csr)
  VALUES($1,$2,$3,1,$4,'synthetic certificate request')`,[installationId,randomUUID(),'c'.repeat(64),staff]);
 return [staff,menu].sort();
}

test('scheduled demo cleanup removes only expired demo content and preserves its audit and account binding',async()=>{
 const {pool}=f;
 const accountId=randomUUID(),organisationId=randomUUID(),legalBusinessId=randomUUID(),operationId=randomUUID();
 const installationKey='synthetic-demo-installation';
 const binding={operationId,installationKey,organisationId,legalBusinessId,venueId:'',environment:'test'};
 const registration=new RegistrationStore(pool);
 const existingOrganisationId=(await pool.query('SELECT organisation_id FROM venues WHERE id=$1',[f.venueId])).rows[0].organisation_id;
 await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
 await pool.query("INSERT INTO organisations(id,name) VALUES($1,'Waitron Demo S.L.')",[organisationId]);
 await pool.query(`INSERT INTO legal_businesses(id,organisation_id,name,country_code)
  VALUES($1,$2,'Waitron Demo S.L.','ES')`,[legalBusinessId,organisationId]);
 await pool.query(`INSERT INTO organisation_memberships(account_id,organisation_id,can_register_venues,is_owner,owner_since)
  VALUES($1,$2,true,true,clock_timestamp()),($1,$3,true,true,clock_timestamp())`,[accountId,organisationId,existingOrganisationId]);
 await registration.start(binding);
 await registration.approveCloud(binding,accountId);
 await registration.approveLocal(binding,operationId);
 const paired=await registration.complete(binding);
 const {venueId,installationId}=paired;
 const expiry='2027-02-28T12:00:00.000Z';
 await pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=$3,
  display_name='Synthetic café',setup_address='["Synthetic address"]',invoice_letters='B2',invoice_letters_tax_number='12345678Z' WHERE id=$1`,[venueId,accountId,expiry]);
 await seedDemoMenu(venueId,installationId);
 const menuName=`v-${venueId}.menus.example.test`;
 await pool.query(`INSERT INTO remote_probe_observations(installation_id,venue_id,service,configuration_revision,hostname,status,checked_at,elapsed_ms)
  VALUES($1,$2,'public',1,$3,'healthy',now(),10)`,[installationId,venueId,menuName]);
 await pool.query(`INSERT INTO remote_hostname_changes(installation_id,account_id,kind,hostname,configuration_revision)
  VALUES($1,$2,'public',$3,1)`,[installationId,accountId,menuName]);
 await pool.query("INSERT INTO guest_menus(venue_id,revision,state) VALUES($1,1,'blocked')",[venueId]);
 await pool.query(`INSERT INTO menu_blocks(id,venue_id,ground,rule,facts,explanation,report_led,created_at,lifted_at)
  VALUES($2,$1,'law','rule','facts','why',false,now(),now()),($3,$1,'terms','rule','facts','why',true,now(),NULL),
   ($4,$5,'law','rule','facts','why',false,now(),NULL)`,[venueId,randomUUID(),randomUUID(),randomUUID(),f.venueId]);
 await pool.query(`UPDATE venues SET display_name='Existing venue',setup_address='["Existing address"]' WHERE id=$1`,[f.venueId]);
 await pool.query(`INSERT INTO setup_pairing_attempts(id,intent,public_key,redirect_uri,state,code_challenge,cloud_account_id,result)
  VALUES($1,'waitron-cloud-pair-demo-v1',$2,'https://box.example.test/return','state','challenge',$3,$4)`,[operationId,installationKey,accountId,paired]);
 await pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result) VALUES($1,$2,'digest',$3)`,[installationId,operationId,paired]);
 await pool.query(`INSERT INTO owner_transfers(id,organisation_id,sender_id,sender_email,recipient_email,recipient_needs_enrolment,locale)
  VALUES($1,$2,$3,'owner@example.test','recipient@example.test',true,'en')`,[randomUUID(),organisationId,accountId]);
 await pool.query(`INSERT INTO translation_consents(id,venue_id,organisation_id,account_id,consent_version,providers)
  VALUES($1,$2,$3,$4,'providers-2026-10-14',ARRAY['openai','anthropic','google'])`,[randomUUID(),venueId,organisationId,accountId]);
 const recoveryTokenHash='a'.repeat(64);
 await pool.query(`INSERT INTO password_reset_requests(token_hash,email,account_id,password_fingerprint,created_at,expires_at,
  purpose,recovery_id,mailbox_proven_at,recovery_binding) VALUES($1,'owner@example.test',$2,$3,clock_timestamp(),
   clock_timestamp()+interval '10 minutes','owner_recovery',$4,clock_timestamp(),$5)`,
 [recoveryTokenHash,accountId,'b'.repeat(64),randomUUID(),paired]);
 await pool.query(`INSERT INTO security_audit_events(organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id,source_id)
  VALUES($1,$2,'pairing.local_approved','local_authority',$3,'pairing_request',$3,$3)`,[organisationId,venueId,operationId]);
 const audit=(await pool.query('SELECT * FROM security_audit_events')).rows;
 const setClock=(at:string)=>pool.query(`CREATE OR REPLACE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql
  AS $$ SELECT '${at}'::timestamptz $$`);
 const failures:unknown[]=[];
 const purge=()=>store.purgeExpiredDemos((_venueId,error)=>failures.push(error));
 await setClock('2027-02-28T11:59:59.999Z');
 assert.equal(await purge(),0);
 assert.equal((await pool.query('SELECT 1 FROM installations WHERE id=$1',[installationId])).rowCount,1);

 await setClock(expiry);
 await pool.query(`CREATE FUNCTION refuse_demo_removal() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN RAISE EXCEPTION 'synthetic deletion failure'; END $$;
  CREATE TRIGGER refuse_demo_removal BEFORE DELETE ON installations FOR EACH ROW EXECUTE FUNCTION refuse_demo_removal()`);
 assert.equal(await purge(),0);
 assert.equal(failures.length,1);
 assert.match((failures[0] as Error).message,/synthetic deletion failure/);
 assert.equal((await pool.query('SELECT display_name FROM venues WHERE id=$1',[venueId])).rows[0].display_name,'Synthetic café');
 assert.equal((await pool.query('SELECT 1 FROM setup_pairing_attempts WHERE id=$1',[operationId])).rowCount,1);
 await pool.query('DROP TRIGGER refuse_demo_removal ON installations');
 assert.deepEqual((await Promise.all([purge(),purge()])).sort(),[0,1]);
 assert.equal(await purge(),0);
 for(const [table,column,id] of [
  ['installations','id',installationId],['installation_services','installation_id',installationId],
  ['installation_operations','installation_id',installationId],['connection_requests','operation_id',operationId],
  ['setup_pairing_attempts','id',operationId],['organisation_memberships','organisation_id',organisationId],
  ['owner_transfers','organisation_id',organisationId],['translation_consents','venue_id',venueId],
  ['password_reset_requests','token_hash',recoveryTokenHash],
  ['remote_hostnames','venue_id',venueId],['remote_placements','venue_id',venueId],['staff_certificate_exchange','installation_id',installationId],
  ['remote_probe_observations','installation_id',installationId],['remote_hostname_changes','installation_id',installationId],['guest_menus','venue_id',venueId],['menu_blocks','venue_id',venueId],
 ]) assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE ${column}=$1`,[id])).rowCount,0,table);
 assert.deepEqual((await pool.query(`SELECT display_name,setup_address,invoice_letters,invoice_letters_tax_number,venue_kind,demo_account_id
  FROM venues WHERE id=$1`,[venueId])).rows,
  [{display_name:null,setup_address:null,invoice_letters:null,invoice_letters_tax_number:null,venue_kind:'demo',demo_account_id:accountId}]);
 assert.deepEqual((await pool.query('SELECT name,country_code FROM legal_businesses WHERE id=$1',[legalBusinessId])).rows,
  [{name:null,country_code:null}]);
 assert.deepEqual((await pool.query('SELECT name FROM organisations WHERE id=$1',[organisationId])).rows,[{name:null}]);
 assert.deepEqual((await pool.query('SELECT * FROM security_audit_events')).rows,audit);
 assert.deepEqual((await pool.query('SELECT display_name,setup_address FROM venues WHERE id=$1',[f.venueId])).rows,
  [{display_name:'Existing venue',setup_address:['Existing address']}]);
 assert.equal((await pool.query('SELECT 1 FROM organisation_memberships WHERE organisation_id=$1',[existingOrganisationId])).rowCount,1);
 assert.equal((await pool.query('SELECT 1 FROM menu_blocks WHERE venue_id=$1',[f.venueId])).rowCount,1,"another venue's block stays");
});
test('scheduled demo cleanup preserves the placement, names and certificate request of a live demo',async()=>{
 const {pool,venueId}=f,accountId=randomUUID(),installationId=randomUUID();
 await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
 await pool.query(`UPDATE venues SET venue_kind='demo',demo_account_id=$2,demo_expires_at=now()+interval '1 day',
  setup_address='["Synthetic address"]' WHERE id=$1`,[venueId,accountId]);
 await pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installationId,venueId,'demo-box-key']);
 const names=await seedDemoMenu(venueId,installationId);
 assert.equal(await store.purgeExpiredDemos(()=>assert.fail('the live demo was selected')),0);
 assert.deepEqual((await pool.query('SELECT hostname FROM remote_hostnames WHERE venue_id=$1 ORDER BY hostname',[venueId])).rows.map(row=>row.hostname),names);
 assert.equal((await pool.query('SELECT 1 FROM remote_placements WHERE installation_id=$1',[installationId])).rowCount,1);
 assert.equal((await pool.query('SELECT 1 FROM staff_certificate_exchange WHERE installation_id=$1',[installationId])).rowCount,1);
});
test('one expired demo can retry without holding up another demo',async()=>{
 const {pool}=f;
 const expired:Array<{venueId:string;installationId:string}>=[];
 for(const age of [2,1]){
  const accountId=randomUUID(),organisationId=randomUUID(),businessId=randomUUID(),venueId=randomUUID(),installationId=randomUUID();
  await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[accountId]);
  await pool.query('INSERT INTO organisations(id) VALUES($1)',[organisationId]);
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[businessId,organisationId]);
  await pool.query(`INSERT INTO venues(id,organisation_id,legal_business_id,environment,venue_kind,demo_account_id,demo_expires_at,setup_address)
   VALUES($1,$2,$3,'test','demo',$4,clock_timestamp()-$5::int*interval '1 day','["Synthetic address"]')`,
  [venueId,organisationId,businessId,accountId,age]);
  await pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installationId,venueId,`key:${installationId}`]);
  expired.push({venueId,installationId});
 }
 const [blocked,ready]=expired;
 assert.ok(blocked&&ready);
 const failures:Array<{venueId:string;error:unknown}>=[];
 const purge=()=>store.purgeExpiredDemos((venueId,error)=>failures.push({venueId,error}));
 await pool.query('CREATE TABLE demo_cleanup_blocker (installation_id uuid REFERENCES installations(id))');
 await pool.query('INSERT INTO demo_cleanup_blocker VALUES($1)',[blocked.installationId]);
 assert.equal(await purge(),1);
 assert.deepEqual(failures.map(({venueId,error})=>({venueId,code:(error as {code:string}).code})),
  [{venueId:blocked.venueId,code:'23503'}]);
 assert.equal((await pool.query('SELECT 1 FROM installations WHERE id=$1',[blocked.installationId])).rowCount,1);
 assert.equal((await pool.query('SELECT 1 FROM installations WHERE id=$1',[ready.installationId])).rowCount,0);
 await pool.query('DELETE FROM demo_cleanup_blocker');
 assert.equal(await purge(),1);
 assert.equal((await pool.query('SELECT 1 FROM installations WHERE id=$1',[blocked.installationId])).rowCount,0);
});

async function waitForLock(prefix:string,pending:Promise<unknown>){
 let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});
 for(let attempt=0;attempt<100&&!settled;attempt++){
  const rows=await f.pool.query("SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE $1 AND application_name=$2",[prefix+'%',f.schema]);
  if(rows.rowCount)return;await delay(10);
 }
 assert.fail('mutation did not acknowledge the lifecycle row lock');
}

test('fixed_utc_deadline_survives_retry_restart',async()=>{
 const input=request();
 const before=(await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
 let ref:unknown;
 await assert.doesNotReject(async()=>{ref=await store.request(input);});
 assert.deepEqual(ref,{venueId:f.venueId,revision:1});
 const first=await store.read(f.venueId);
 assert.equal(first.state,'exit preparing');
 assert.equal(first.effectiveEndAt,'2027-03-28T00:30:00.000Z');
 assert.equal(first.deadlineAt,'2027-06-26T00:30:00.000Z');
 const now=(await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now as Date;
 assert.ok(Date.parse(first.requestedAt)>=before.getTime()&&Date.parse(first.requestedAt)<=now.getTime());
 assert.deepEqual(await new LifecycleStore(f.pool).request(input),ref);
 assert.deepEqual(await new LifecycleStore(f.pool).read(f.venueId),first);
});

test('a caller can roll back both journal rows with its own transaction',async()=>{
 const input=request();
 await assert.rejects(transaction(f.pool,async client=>{
  assert.deepEqual(await store.requestOn(client,input),{venueId:f.venueId,revision:1});
  throw new Error('caller refused');
 }),{message:'caller refused'});
 assert.equal((await f.pool.query('SELECT 1 FROM data_lifecycles WHERE venue_id=$1',[f.venueId])).rowCount,0);
 assert.equal((await f.pool.query('SELECT 1 FROM data_lifecycle_operations WHERE venue_id=$1',[f.venueId])).rowCount,0);
});

test('an omitted service end uses the database clock instead of the worker clock',async()=>{
 await f.pool.query("CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-01-01T12:00:00.000Z'::timestamptz$$");
 await store.request(request({effectiveEndAt:undefined}));
 const value=await store.read(f.venueId);
 assert.equal(value.requestedAt,'2027-01-01T12:00:00.000Z');
 assert.equal(value.effectiveEndAt,'2027-01-01T12:00:00.000Z');
 assert.equal(value.deadlineAt,'2027-04-01T12:00:00.000Z');
});

for(const [end,deadline] of [
 ['2024-02-29T12:00:00.000Z','2024-05-29T12:00:00.000Z'],
 ['2027-10-31T00:30:00.000Z','2028-01-29T00:30:00.000Z'],
] as const)test(`cancellation fixes 2160 hours across leap and daylight-saving boundaries: ${end}`,async()=>{
 await store.request(request({effectiveEndAt:end}));
 assert.equal((await store.read(f.venueId)).deadlineAt,deadline);
});

test('changed_input_conflicts without moving the fixed deadline',async()=>{
 const input=request(),ref=await store.request(input),before=await store.read(f.venueId);
 for(const changed of [{fingerprint:'b'.repeat(64)},{kind:'delete' as const,effectiveEndAt:undefined},{effectiveEndAt:'2027-03-29T00:30:00.000Z'},{expectedRevision:1}])
  await assert.rejects(store.request({...input,...changed}),{message:'lifecycle_conflict'});
 await assert.rejects(store.request(request({expectedRevision:ref.revision,effectiveEndAt:'2027-03-29T00:30:00.000Z'})),{message:'lifecycle_conflict'});
 assert.deepEqual(await store.read(f.venueId),before);
});

test('new concurrent requests serialize on the venue revision',async()=>{
 const results=await Promise.allSettled([store.request(request()),new LifecycleStore(f.pool).request(request())]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.message==='lifecycle_conflict').length,1);
 assert.equal((await store.read(f.venueId)).operations.length,1);
});

test('unknown venues and malformed input cannot create a lifecycle',async()=>{
 await assert.rejects(store.request(request({venueId:randomUUID()})),{message:'lifecycle_unavailable'});
 for(const extra of [{fingerprint:'private payload'},{expectedRevision:-1},{expectedRevision:1.5},{kind:'purge'},
  {effectiveEndAt:'2027-03-28'},{venueId:'bad'},{operationId:'bad'},{extra:true}])
  await assert.rejects(store.request(request(extra)),{message:'invalid_lifecycle_input'});
 assert.equal((await f.pool.query('SELECT count(*) FROM data_lifecycles')).rows[0].count,'0');
});

test('purging_blocks_resubscribe and retains a payload-free purged tombstone',async()=>{
 const ref=await store.request(request());
 for(const state of ['purging','purged']){
  await f.pool.query('UPDATE data_lifecycles SET state=$2 WHERE venue_id=$1',[f.venueId,state]);
  const before=await store.read(f.venueId);
  await assert.rejects(store.request(request({expectedRevision:ref.revision,kind:'resubscribe',effectiveEndAt:undefined})),{message:'lifecycle_unavailable'});
  assert.deepEqual(await store.read(f.venueId),before);
 }
});

test('exact deadline refuses resubscribe and an earlier request grants no service authority',async()=>{
 const ref=await store.request(request());
 await f.pool.query("UPDATE data_lifecycles SET state='read-only until deadline' WHERE venue_id=$1",[f.venueId]);
 const next=await store.request(request({expectedRevision:ref.revision,kind:'resubscribe',effectiveEndAt:undefined}));
 assert.equal((await store.read(f.venueId)).state,'read-only until deadline','retained-data proof belongs to a later adapter');
 await f.pool.query("CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-06-26T00:30:00.000Z'::timestamptz$$");
 assert.equal((await f.pool.query('SELECT clock_timestamp() AS now')).rows[0].now.toISOString(),(await store.read(f.venueId)).deadlineAt);
 await assert.rejects(store.request(request({expectedRevision:next.revision,kind:'resubscribe',effectiveEndAt:undefined})),{message:'lifecycle_unavailable'});
});

test('two_claimants_one_outcome and stale_completion_refused after lease takeover',async()=>{
 const input=request(),ref=await store.request(input);
 const claim=()=>Promise.resolve().then(()=>store.claim(ref,input.operationId));
 const results=await Promise.allSettled([claim(),claim()]);
 const winners=results.filter(r=>r.status==='fulfilled'&&r.value!==null);
 assert.equal(winners.length,1);
 assert.equal(results.filter(r=>r.status==='fulfilled'&&r.value===null).length,1);
 const old=(winners[0] as PromiseFulfilledResult<{claimRevision:number}>).value;
 await f.pool.query("UPDATE data_lifecycle_operations SET lease_until=clock_timestamp()-interval '1 second' WHERE venue_id=$1",[f.venueId]);
 const current=await store.claim(ref,input.operationId);assert.ok(current);assert.equal(current.claimRevision,old.claimRevision+1);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await assert.rejects(store.recordEffect(ref,input.operationId,old.claimRevision,effect),{message:'stale_lifecycle_claim'});
 await assert.doesNotReject(()=>store.recordEffect(ref,input.operationId,current.claimRevision,effect));
});

test('outcomes need an unchanged intent and terminal outcomes cannot be rewritten',async()=>{
 const input=request(),ref=await store.request(input),claim=await store.claim(ref,input.operationId);assert.ok(claim);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'confirmed'}),{message:'lifecycle_conflict'});
 await store.recordEffect(ref,input.operationId,claim.claimRevision,effect);
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,requestFingerprint:'c'.repeat(64),phase:'confirmed'}),{message:'lifecycle_conflict'});
 await store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'confirmed',resourceReference:'object/123'});
 const before=await store.read(f.venueId);
 await store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'confirmed',resourceReference:'object/123'});
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'refused'}),{message:'lifecycle_conflict'});
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'confirmed',resourceReference:'object/other'}),{message:'lifecycle_conflict'});
 assert.deepEqual(await store.read(f.venueId),before);
});

test('lost_reply_requires_lookup instead of replaying an unresolved effect',async()=>{
 const input=request(),ref=await store.request(input),claim=await store.claim(ref,input.operationId);assert.ok(claim);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await store.recordEffect(ref,input.operationId,claim.claimRevision,effect);
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,effect),{message:'effect_uncertain'});
 await f.pool.query("UPDATE data_lifecycle_operations SET lease_until=clock_timestamp()-interval '1 second' WHERE venue_id=$1",[f.venueId]);
 const next=await new LifecycleStore(f.pool).claim(ref,input.operationId);assert.ok(next);
 assert.equal((await store.read(f.venueId)).effects[0]!.phase,'uncertain');
 await assert.rejects(store.recordEffect(ref,input.operationId,next.claimRevision,effect),{message:'effect_uncertain'});
 await assert.rejects(store.recordEffect(ref,input.operationId,next.claimRevision,{...effect,effectId:randomUUID()}),{message:'effect_uncertain'});
 await store.recordEffect(ref,input.operationId,next.claimRevision,{...effect,phase:'refused'});
 assert.equal((await store.read(f.venueId)).effects[0]!.phase,'refused');
});

test('new requests fence old completions and a current claim can reconcile their intent',async()=>{
 const input=request(),ref=await store.request(input),claim=await store.claim(ref,input.operationId);assert.ok(claim);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await store.recordEffect(ref,input.operationId,claim.claimRevision,effect);
 const next=await store.request(request({expectedRevision:ref.revision,kind:'export',effectiveEndAt:undefined}));
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,{...effect,phase:'confirmed'}),{message:'lifecycle_conflict'});
 assert.equal((await store.read(f.venueId)).effects[0]!.phase,'uncertain');
 const replacement=await store.claim(next,input.operationId);assert.ok(replacement);
 await store.recordEffect(next,input.operationId,replacement.claimRevision,{...effect,phase:'confirmed'});
 assert.deepEqual(await store.request(input),ref,'lost request replies retain their original result');
 assert.equal((await store.read(f.venueId)).ref.revision,next.revision);
});

test('venue bindings and database lease time fence every mutation',async()=>{
 const input=request(),ref=await store.request(input),claim=await store.claim(ref,input.operationId);assert.ok(claim);
 const foreign=await store.request(request({venueId:f.foreignVenueId}));
 assert.equal(await store.claim(foreign,input.operationId),null);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await assert.rejects(store.recordEffect(foreign,input.operationId,claim.claimRevision,effect),{message:'stale_lifecycle_claim'});
 await f.pool.query("UPDATE data_lifecycle_operations SET lease_until=clock_timestamp()-interval '1 second' WHERE venue_id=$1",[f.venueId]);
 await assert.rejects(store.recordEffect(ref,input.operationId,claim.claimRevision,effect),{message:'stale_lifecycle_claim'});
 assert.equal((await store.read(f.venueId)).effects.length,0);
 assert.equal((await store.read(f.foreignVenueId)).effects.length,0);
});

test('later cancellation cannot reopen a read-only period or replace its deadline',async()=>{
 const ref=await store.request(request());
 await f.pool.query("UPDATE data_lifecycles SET state='read-only until deadline' WHERE venue_id=$1",[f.venueId]);
 await store.request(request({expectedRevision:ref.revision}));
 const value=await store.read(f.venueId);
 assert.equal(value.state,'read-only until deadline');
 assert.equal(value.deadlineAt,'2027-06-26T00:30:00.000Z');
});

test('later requests preserve the database deadline including sub-millisecond precision',async()=>{
 const ref=await store.request(request());
 await f.pool.query(`UPDATE data_lifecycles SET effective_end_at='2027-03-28T00:30:00.000123Z',
  deadline_at='2027-03-28T00:30:00.000123Z'::timestamptz+interval '2160 hours' WHERE venue_id=$1`,[f.venueId]);
 const before=(await f.pool.query('SELECT effective_end_at::text,deadline_at::text FROM data_lifecycles WHERE venue_id=$1',[f.venueId])).rows;
 await store.request(request({expectedRevision:ref.revision,kind:'export',effectiveEndAt:undefined}));
 assert.deepEqual((await f.pool.query('SELECT effective_end_at::text,deadline_at::text FROM data_lifecycles WHERE venue_id=$1',[f.venueId])).rows,before);
});

test('the SQL journal refuses partial deadlines and partial lease bindings',async()=>{
 await store.request(request());
 await assert.rejects(f.pool.query('UPDATE data_lifecycles SET deadline_at=NULL WHERE venue_id=$1',[f.venueId]),{code:'23514'});
 await assert.rejects(f.pool.query('UPDATE data_lifecycle_operations SET lease_until=clock_timestamp() WHERE venue_id=$1',[f.venueId]),{code:'23514'});
});

test('only one operation per venue can have a live claim',async()=>{
 const first=request(),ref=await store.request(first),second=request({expectedRevision:ref.revision,kind:'export',effectiveEndAt:undefined});
 const current=await store.request(second);
 assert.ok(await store.claim(current,first.operationId));
 assert.equal(await store.claim(current,second.operationId),null);
});

test('claims and effects acknowledge the common lifecycle row lock',async()=>{
 const input=request(),ref=await store.request(input),held=await f.pool.connect();
 const pending:Promise<unknown>[]=[];
 async function waiting(pending:Promise<unknown>){
  let settled=false;void pending.then(()=>{settled=true;},()=>{settled=true;});
  for(let attempt=0;attempt<100&&!settled;attempt++){
   const rows=await f.pool.query(`SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock'
    AND query LIKE 'SELECT * FROM data_lifecycles WHERE venue_id=%FOR UPDATE' AND application_name=$1`,[f.schema]);
   if(rows.rowCount)return;await delay(10);
  }
  assert.fail('mutation did not acknowledge the lifecycle row lock');
 }
 try{
  await held.query('BEGIN');await held.query('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  const claiming=store.claim(ref,input.operationId);pending.push(claiming);await waiting(claiming);await held.query('COMMIT');const claim=await claiming;assert.ok(claim);
  await held.query('BEGIN');await held.query('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  const effect=store.recordEffect(ref,input.operationId,claim.claimRevision,{effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent'});
  pending.push(effect);await waiting(effect);await held.query('COMMIT');await effect;
 }finally{await held.query('ROLLBACK');held.release();await Promise.allSettled(pending);}
});

test('request arguments stay bound while the venue lock is awaited',async()=>{
 const input=request(),original={...input},held=await f.pool.connect();
 let pending:Promise<unknown>|undefined;
 try{
  await held.query('BEGIN');await held.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[f.venueId]);
  pending=store.request(input);await waitForLock('SELECT id FROM venues WHERE id=',pending);
  input.venueId=f.foreignVenueId;input.operationId=randomUUID();input.fingerprint='c'.repeat(64);
  await held.query('COMMIT');
  assert.deepEqual(await pending,{venueId:f.venueId,revision:1});
  assert.equal((await store.read(f.venueId)).operations[0]!.operationId,original.operationId);
  assert.deepEqual(await store.request(original),{venueId:f.venueId,revision:1});
  await assert.rejects(store.read(f.foreignVenueId),{message:'lifecycle_unavailable'});
 }finally{await held.query('ROLLBACK');held.release();await pending?.catch(()=>{});}
});

test('claim references and effect fingerprints stay bound across the lifecycle lock',async()=>{
 const input=request(),ref=await store.request(input),held=await f.pool.connect();
 let pending:Promise<unknown>|undefined;
 try{
  const mutableRef={...ref};
  await held.query('BEGIN');await held.query('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  const claiming=store.claim(mutableRef,input.operationId);pending=claiming;await waitForLock('SELECT * FROM data_lifecycles WHERE venue_id=',claiming);
  mutableRef.venueId=f.foreignVenueId;
  await held.query('COMMIT');const claim=await claiming;assert.ok(claim);
  const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const},original={...effect};
  await held.query('BEGIN');await held.query('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  const effectRef={...ref};
  pending=store.recordEffect(effectRef,input.operationId,claim.claimRevision,effect);await waitForLock('SELECT * FROM data_lifecycles WHERE venue_id=',pending);
  effectRef.venueId=f.foreignVenueId;
  effect.effectId=randomUUID();effect.requestFingerprint='c'.repeat(64);
  await held.query('COMMIT');await assert.doesNotReject(()=>pending!);
  const recorded=(await store.read(f.venueId)).effects[0]!;
  assert.equal(recorded.effectId,original.effectId);assert.equal(recorded.requestFingerprint,original.requestFingerprint);
 }finally{await held.query('ROLLBACK');held.release();await pending?.catch(()=>{});}
});

test('uncertainty on an older operation blocks a new operation for the same venue',async()=>{
 const input=request(),ref=await store.request(input),first=await store.claim(ref,input.operationId);assert.ok(first);
 const effect={effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent' as const};
 await store.recordEffect(ref,input.operationId,first.claimRevision,effect);
 const newer=request({expectedRevision:ref.revision,kind:'export',effectiveEndAt:undefined}),current=await store.request(newer);
 const second=await store.claim(current,newer.operationId);assert.ok(second);
 const pending={effectId:randomUUID(),requestFingerprint:'c'.repeat(64),phase:'intent' as const};
 await assert.rejects(store.recordEffect(current,newer.operationId,second.claimRevision,pending),{message:'effect_uncertain'});
 assert.equal((await store.read(f.venueId)).effects.length,1);
});

for(const end of ['+275760-09-13T00:00:00.000Z','+275760-06-01T00:00:00.000Z','-000001-01-01T00:00:00.000Z','0000-06-01T00:00:00.000Z','9999-12-31T00:00:00.000Z'])
 test(`unsupported service end refuses before database mutation: ${end}`,async()=>{
  await assert.rejects(store.request(request({effectiveEndAt:end})),{message:'invalid_lifecycle_input'});
  assert.equal((await f.pool.query('SELECT count(*) FROM data_lifecycles')).rows[0].count,'0');
 });

test('the largest issued claim revision remains usable and exhaustion refuses explicitly',async()=>{
 const input=request(),ref=await store.request(input);
 await f.pool.query('UPDATE data_lifecycle_operations SET claim_revision=2147483646 WHERE venue_id=$1',[f.venueId]);
 const claim=await store.claim(ref,input.operationId);assert.ok(claim);assert.equal(claim.claimRevision,2147483647);
 await assert.doesNotReject(()=>store.recordEffect(ref,input.operationId,claim.claimRevision,{effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent'}));
 await f.pool.query("UPDATE data_lifecycle_operations SET lease_until=clock_timestamp()-interval '1 second' WHERE venue_id=$1",[f.venueId]);
 await assert.rejects(store.claim(ref,input.operationId),{message:'lifecycle_conflict'});
});

test('the largest issued lifecycle revision can finish work without overflowing on a new request',async()=>{
 const input=request(),first=await store.request(input);
 await f.pool.query('UPDATE data_lifecycles SET revision=2147483646 WHERE venue_id=$1',[f.venueId]);
 const last=request({expectedRevision:2147483646,kind:'export',effectiveEndAt:undefined}),ref=await store.request(last);
 assert.equal(first.revision,1);assert.equal(ref.revision,2147483647);
 const claim=await store.claim(ref,last.operationId);assert.ok(claim);
 await store.recordEffect(ref,last.operationId,claim.claimRevision,{effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent'});
 await assert.rejects(store.request(request({expectedRevision:2147483647,kind:'export',effectiveEndAt:undefined})),{message:'lifecycle_conflict'});
 assert.deepEqual(await store.request(last),ref);
});

test('operation IDs are scoped to their venue and a delete intent grants no service authority',async()=>{
 const input=request({kind:'delete',effectiveEndAt:undefined});
 const first=await store.request(input),other=await store.request({...input,venueId:f.foreignVenueId});
 assert.deepEqual(first,{venueId:f.venueId,revision:1});assert.deepEqual(other,{venueId:f.foreignVenueId,revision:1});
 const view=await store.read(f.venueId);
 assert.equal(view.state,'exit preparing');assert.equal(view.deadlineAt,null);assert.equal(view.effectiveEndAt,null);
 const current=await store.request(request({expectedRevision:first.revision}));
 const next=await store.read(f.venueId);
 assert.equal(next.ref.revision,current.revision);assert.deepEqual(next.operations.map(op=>op.kind),['delete','cancel']);
 assert.equal(next.state,'exit preparing','neither request attests a verified delete or completed stop');
});

test('lease equality refuses the old completion and admits a fresh claimant',async()=>{
 await f.pool.query("CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-01-01T12:00:00.000Z'::timestamptz$$");
 const input=request(),ref=await store.request(input),first=await store.claim(ref,input.operationId);assert.ok(first);
 assert.equal((await store.read(f.venueId)).operations[0]!.leaseUntil,'2027-01-01T12:01:00.000Z');
 await f.pool.query("CREATE OR REPLACE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-01-01T12:01:00.000Z'::timestamptz$$");
 await assert.rejects(store.recordEffect(ref,input.operationId,first.claimRevision,{effectId:randomUUID(),requestFingerprint:'b'.repeat(64),phase:'intent'}),{message:'stale_lifecycle_claim'});
 const next=await store.claim(ref,input.operationId);assert.ok(next);assert.equal(next.claimRevision,first.claimRevision+1);
});

test('reads acknowledge the lifecycle row lock before observing operations and effects',async()=>{
 await store.request(request());const held=await f.pool.connect();let reading:Promise<unknown>|undefined;
 try{
  await held.query('BEGIN');await held.query('SELECT * FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  reading=store.read(f.venueId);await waitForLock('SELECT * FROM data_lifecycles WHERE venue_id=',reading);
  await held.query('COMMIT');await reading;
 }finally{await held.query('ROLLBACK');held.release();await reading?.catch(()=>{});}
});

test('exit download window opens at service end and closes at the stored deadline',async()=>{
 const read=()=>transaction(f.pool,client=>LifecycleStore.readExitRecovery(client,f.venueId));
 const effectiveEndAt='2027-03-28T00:30:00.000Z',deadlineAt='2027-06-26T00:30:00.000Z';
 assert.deepEqual(await read(),{allowed:true});
 await store.request(request());
 for(const [now,expected] of [
  ['2027-03-28T00:29:59.999999Z',{allowed:true}],
  [effectiveEndAt,{allowed:true,window:{effectiveEndAt,deadlineAt,expired:false}}],
  ['2027-06-26T00:29:59.999999Z',{allowed:true,window:{effectiveEndAt,deadlineAt,expired:false}}],
  [deadlineAt,{allowed:false,window:{effectiveEndAt,deadlineAt,expired:true}}],
 ] as const){
  await f.pool.query(`CREATE OR REPLACE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '${now}'::timestamptz$$`);
  assert.deepEqual(await read(),expected,now);
 }
 for(const state of ['purging','purged']){
  await f.pool.query('UPDATE data_lifecycles SET state=$2,effective_end_at=NULL,deadline_at=NULL WHERE venue_id=$1',[f.venueId,state]);
  assert.deepEqual(await read(),{allowed:false},state);
 }
});

test('exit download window checks database time after waiting for a lifecycle row lock',async()=>{
 await f.pool.query(`CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-03-28T00:30:00.000Z'::timestamptz$$`);
 await store.request(request());
 const held=await f.pool.connect();let reading:Promise<unknown>|undefined;
 try{
  await held.query('BEGIN');
  await held.query('SELECT 1 FROM data_lifecycles WHERE venue_id=$1 FOR UPDATE',[f.venueId]);
  reading=transaction(f.pool,client=>LifecycleStore.readExitRecovery(client,f.venueId));
  await waitForLock('SELECT state FROM data_lifecycles WHERE venue_id=',reading);
  await held.query(`CREATE OR REPLACE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql AS $$SELECT '2027-06-26T00:30:00.000Z'::timestamptz$$`);
  await held.query('COMMIT');
  assert.deepEqual(await reading,{allowed:false,window:{effectiveEndAt:'2027-03-28T00:30:00.000Z',deadlineAt:'2027-06-26T00:30:00.000Z',expired:true}});
 }finally{await held.query('ROLLBACK');held.release();await reading?.catch(()=>{});}
});

test('exit download waits for a first cancellation to fix the deadline',async()=>{
 const held=await f.pool.connect();let reading:Promise<unknown>|undefined;
 try{
  await held.query('BEGIN');
  await held.query('SELECT id FROM venues WHERE id=$1 FOR UPDATE',[f.venueId]);
  await held.query(`INSERT INTO data_lifecycles(venue_id,revision,state,requested_at,effective_end_at,deadline_at)
   VALUES($1,1,'exit preparing',clock_timestamp(),'2026-01-01T00:00:00Z','2026-04-01T00:00:00Z')`,[f.venueId]);
  reading=transaction(f.pool,client=>LifecycleStore.readExitRecovery(client,f.venueId));
  await waitForLock('SELECT id FROM venues WHERE id=',reading);
  await held.query('COMMIT');
  assert.deepEqual(await reading,{allowed:false,window:{effectiveEndAt:'2026-01-01T00:00:00.000Z',deadlineAt:'2026-04-01T00:00:00.000Z',expired:true}});
 }finally{await held.query('ROLLBACK');held.release();await reading?.catch(()=>{});}
});
