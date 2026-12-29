import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import type {HttpBindings} from '@hono/node-server';
import {createSession} from '@waitron-cloud/identity';
import {lockPaidMailPause,transaction} from '@waitron-cloud/registration';
import {openProofWindow} from '../../registration/test/fixtures/action-proof.ts';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import {createAccountApp} from '../src/app.ts';
import {database} from './fixtures.ts';

const origin='https://cloud.example.test';
const operator=randomUUID(),customer=randomUUID(),organisation=randomUUID(),business=randomUUID();
const readOperator=randomUUID();
const searchOperator=randomUUID(),statusOperator=randomUUID();
let db:Awaited<ReturnType<typeof database>>;
before(async()=>{
 db=await database();
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1),($2),($3),($4),($5)',[operator,customer,readOperator,searchOperator,statusOperator]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,'venue-operator@example.test','synthetic-hash',clock_timestamp()),($2,'venue-customer@example.test','synthetic-hash',clock_timestamp())",[operator,customer]);
 await db.pool.query("INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at) VALUES($1,'status-operator@example.test','synthetic-hash',clock_timestamp())",[statusOperator]);
 await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisation]);
 await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[business,organisation]);
});
after(async()=>db?.close());

function app(enabled=true,production=false,countryCode='ES',operatorAccountId=operator,featureRequests=false){
 const options={pool:db.pool,outbox:db.outbox,operatorAccountId,operatorVenues:enabled,planMode:featureRequests?'test-venue-levels' as const:undefined,
  config:{portalOrigin:origin,rateKey:db.rateKey,production,countryCode,trustedProxyIps:[]}};
 return createAccountApp(options);
}
const session=(accountId=operator)=>transaction(db.pool,c=>createSession(c,accountId));
const send=(app:ReturnType<typeof createAccountApp>,actor?:Awaited<ReturnType<typeof session>>,ip='192.0.2.25')=>
 async (path:'read'|'owner-account/reveal-email'|'reports/find'|'reports/status'|'address-lookup'|'paid-mail-resume'|'feature-requests/list'|'feature-requests/hide'|'feature-requests/comments/list'|'feature-requests/comments/hide',body:unknown)=>app.request(origin+'/api/account/operator/venues/'+path,{
  method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':actor?.csrfToken??'',
   cookie:actor?'__Host-cloud_session='+actor.token:''},body:JSON.stringify(body),
 },{incoming:{socket:{remoteAddress:ip}}} as HttpBindings);

async function venue(name:string|null,environment='test',scope={organisation,business}){
 const id=randomUUID();
 await db.pool.query('INSERT INTO venues(id,environment,organisation_id,legal_business_id,display_name) VALUES($1,$2,$3,$4,$5)',
  [id,environment,scope.organisation,scope.business,name]);
 return id;
}

test('venue routes are off outside the demo and require the configured operator',async()=>{
 const actor=await session();
 const venueId=await venue('Demo authorization');
 const disabled=send(app(false),actor);
 assert.equal((await disabled('read',{venueId})).status,404);
 assert.equal((await disabled('address-lookup',{venueId,stopped:true})).status,404);
 assert.throws(()=>app(true,true),/operator_venues.*production/);
 const enabled=app();
 const actions=await enabled.request(origin+'/api/account/operator/actions',{
  headers:{cookie:'__Host-cloud_session='+actor.token},
 },{incoming:{socket:{remoteAddress:'192.0.2.25'}}} as HttpBindings);
 assert.equal(actions.status,200);
 assert.equal((await actions.json()).operatorVenues,true);
 assert.equal((await send(enabled)('read',{venueId})).status,401);
 const wrongOperator=send(enabled,await session(customer));
 assert.equal((await wrongOperator('read',{venueId})).status,403);
 assert.equal((await wrongOperator('address-lookup',{venueId,stopped:true})).status,403);
 const withoutProof=send(enabled,actor);
 for(const id of [venueId,randomUUID()]){
  const reply=await withoutProof('address-lookup',{venueId:id,stopped:true});
  assert.equal(reply.status,403);
  assert.deepEqual(await reply.json(),{error:'proof_required'});
 }
});

test('venue search ignores accents and case, treats wildcards literally and records only disclosed venues',async()=>{
 const id=await venue('Café Lunar');
 const other=await venue('Cafe de Luna');
 const outside=await venue('Café Lunar','production');
 const unnamed=await venue(null);
 const actor=await session(),read=send(app(),actor);
 assert.deepEqual(await (await read('read',{query:'ca'})).json(),{venues:[]});
 assert.equal((await read('read',{query:'\u0301'.repeat(3)})).status,400);
 assert.deepEqual(await (await read('read',{query:'caf%'})).json(),{venues:[]});
 const response=await read('read',{query:'CAFE LUNAR'});
 assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual(await response.json(),{venues:[{id,name:'Café Lunar',stopped:false}]});
 assert.deepEqual(await (await read('read',{venueId:unnamed})).json(),{venues:[{id:unnamed,name:null,stopped:false}]});
 assert.equal((await read('read',{venueId:outside})).status,404);
 assert.equal((await send(app(true,false,'FR'),actor)('read',{venueId:id})).status,404);
 await openProofWindow(db.pool,actor.token);
 assert.equal((await read('address-lookup',{venueId:outside,stopped:true})).status,404);
 assert.equal((await send(app(true,false,'FR'),actor)('address-lookup',{venueId:id,stopped:true})).status,404);
 const {rows}=await db.pool.query(`SELECT venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id FROM security_audit_events
  WHERE venue_id=ANY($1::uuid[]) ORDER BY occurred_at`,[[id,other,outside,unnamed]]);
 assert.deepEqual(rows,[id,unnamed].map(venueId=>({venue_id:venueId,event_type:'venue.viewed',actor_kind:'platform_account',
  actor_id:operator,subject_kind:'venue',subject_id:venueId})));
});

test('a broad venue search shows no rows until narrowed',async()=>{
 for(let n=0;n<11;n++)await venue('Harbour '+n);
 const read=send(app(),await session());
 const response=await read('read',{query:'Harbour'});
 assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual(await response.json(),{venues:[],tooMany:true});
 const {rows}=await db.pool.query(`SELECT 1 FROM security_audit_events e JOIN venues v ON v.id=e.venue_id
  WHERE v.display_name LIKE 'Harbour %'`);
 assert.deepEqual(rows,[]);
});

test('exact venue names come first, including short names and names with many partial matches',async()=>{
 const name='Lagar',exact=await venue(name),partial=await venue('A Lagar'),short=await venue('Bo');
 const longName='Esquina luminosa '.repeat(6).trim(),long=await venue(longName);
 await venue('Bodega');
 const read=send(app(),await session(),'192.0.2.26');
 const result=(id:string,name:string)=>({id,name,stopped:false});
 assert.deepEqual(await (await read('read',{query:name})).json(),{venues:[result(exact,name),result(partial,'A Lagar')]});
 assert.deepEqual(await (await read('read',{query:'bo'})).json(),{venues:[result(short,'Bo')]});
 assert.deepEqual(await (await read('read',{query:longName})).json(),{venues:[result(long,longName)]});
 for(let n=0;n<10;n++)await venue('Lagar '+n);
 assert.deepEqual(await (await read('read',{query:name})).json(),{venues:[result(exact,name)]});
 for(let n=0;n<10;n++)await venue(name);
 assert.deepEqual(await (await read('read',{query:name})).json(),{venues:[],tooMany:true});
});

test('a failed history insert blocks disclosure and rolls back the stop',async()=>{
 const venueId=await venue('Audit failure');
 const actor=await session();await openProofWindow(db.pool,actor.token);
 const request=send(app(),actor);
 await db.pool.query(`ALTER TABLE security_audit_events ADD CONSTRAINT test_refuse_venue_audit
  CHECK (venue_id IS DISTINCT FROM '${venueId}'::uuid)`);
 try{
  const read=await request('read',{venueId});
  assert.equal(read.status,503);
  assert.deepEqual(await read.json(),{error:'temporarily_unavailable'});
  const unchanged=await request('address-lookup',{venueId,stopped:false});
  assert.equal(unchanged.status,503);
  assert.deepEqual(await unchanged.json(),{error:'temporarily_unavailable'});
  const write=await request('address-lookup',{venueId,stopped:true});
  assert.equal(write.status,503);
  const saved=await db.pool.query('SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId]);
  assert.equal(saved.rowCount,0);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT test_refuse_venue_audit');}
});

test('a stop waits for the venue lock and rolls back if fresh proof expires while waiting',async()=>{
 const venueId=await venue('Venue lock');
 const actor=await session();await openProofWindow(db.pool,actor.token);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 const blocker=await db.pool.connect();
 let pending:Promise<Response>|undefined;
 try{
  await blocker.query('BEGIN');
  await blocker.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId]);
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
  const {rows:[{deadline}]}=await db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '596 seconds'
   WHERE token_hash=$1 RETURNING action_proved_at+interval '10 minutes' AS deadline`,[tokenHash]);
  pending=send(app(),actor)('address-lookup',{venueId,stopped:true});
  await waitLock(db.secondPool,db.schema,'FOR NO KEY UPDATE OF v',pid);
  await db.secondPool.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)",[deadline]);
 }finally{
  await blocker.query('ROLLBACK');blocker.release();
 }
 const response=await pending!;
 assert.equal(response.status,403);
 assert.deepEqual(await response.json(),{error:'proof_required'});
 assert.equal((await db.pool.query('SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId])).rowCount,0);
 assert.deepEqual((await db.pool.query('SELECT event_type FROM security_audit_events WHERE venue_id=$1',[venueId])).rows,
  [{event_type:'venue.address_lookup_refused'}]);
});

test('a refused stop undoes its tentative change before recording the refusal',async()=>{
 const venueId=await venue('Refused stop');
 const actor=await session(customer);await openProofWindow(db.pool,actor.token);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 const stop=()=>send(app(true,false,'ES',customer),actor,'192.0.2.48')('address-lookup',{venueId,stopped:true});
 // End the action's authority after the stop and before its final proof check.
 await db.pool.query(`CREATE FUNCTION refuse_stop() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  IF NEW.event_type='venue.address_lookup_stopped' THEN
   IF TG_ARGV[0]='session' THEN
    UPDATE cloud_sessions SET ended_at=clock_timestamp() WHERE token_hash='${tokenHash}';
   ELSIF TG_ARGV[0]='password' THEN
    UPDATE cloud_credentials SET password_hash='changed-synthetic-hash' WHERE account_id='${customer}';
   ELSE
    UPDATE cloud_sessions SET action_proved_at=NULL WHERE token_hash='${tokenHash}';
   END IF;
  ELSIF NEW.event_type='venue.address_lookup_refused' AND EXISTS(
    SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=NEW.venue_id
  ) THEN RAISE EXCEPTION 'stop still in effect';
  END IF;
  RETURN NEW;
 END $$`);
 const trigger=(cause:string)=>db.pool.query(`CREATE OR REPLACE TRIGGER refuse_stop BEFORE INSERT ON security_audit_events
  FOR EACH ROW EXECUTE FUNCTION refuse_stop('${cause}')`);
 try{
  await trigger('proof');
  const result=await stop();
  assert.equal(result.status,403);
  assert.deepEqual(await result.json(),{error:'proof_required'});
  const audit=()=>db.pool.query(`SELECT actor_id,event_type,subject_id FROM security_audit_events WHERE venue_id=$1`,[venueId]);
  const refused={actor_id:customer,event_type:'venue.address_lookup_refused',subject_id:venueId};
  assert.deepEqual((await audit()).rows,[refused]);
  await db.pool.query("ALTER TABLE security_audit_events ADD CONSTRAINT refuse_stop_history CHECK (event_type<>'venue.address_lookup_refused') NOT VALID");
  try{
   const unavailable=await stop();
   assert.equal(unavailable.status,503);
   assert.deepEqual(await unavailable.json(),{error:'temporarily_unavailable'});
   assert.deepEqual((await audit()).rows,[refused]);
   assert.equal((await db.pool.query('SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId])).rowCount,0);
  }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_stop_history');}
  for(const [cause,error] of [['session','unauthenticated'],['password','credentials_invalid']]){
   await trigger(cause!);
   const response=await stop();
   assert.equal(response.status,401);
   assert.deepEqual(await response.json(),{error});
  }
  assert.deepEqual((await audit()).rows,[refused,refused,refused]);
  assert.equal((await db.pool.query('SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id=$1',[venueId])).rowCount,0);
 }finally{
  await db.pool.query('DROP TRIGGER refuse_stop ON security_audit_events; DROP FUNCTION refuse_stop()');
 }
});

async function twoOrganisations(){
 const scopes=[0,1].map(()=>({organisation:randomUUID(),business:randomUUID()}))
  .sort((a,b)=>a.organisation.localeCompare(b.organisation));
 for(const scope of scopes){
  await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[scope.organisation]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[scope.business,scope.organisation]);
 }
 return scopes as [typeof scopes[number],typeof scopes[number]];
}

async function ownedVenue(name:string,environment='test'){
 const [scope]=await twoOrganisations();
 await db.pool.query('INSERT INTO organisation_memberships(organisation_id,account_id,is_owner) VALUES($1,$2,true)',[scope.organisation,customer]);
 return {scope,venueId:await venue(name,environment,scope)};
}

const searchApp=(enabled=true,country='ES')=>app(enabled,false,country,searchOperator);
const search=(ip:string)=>session(searchOperator).then(actor=>send(searchApp(),actor,ip));
const reveal='owner-account/reveal-email';
const reports='reports/find';

test('full staff reports show the country’s saved reports and grouped counts only after history commits',async()=>{
 const [first,second]=await twoOrganisations();
 await db.pool.query("UPDATE legal_businesses SET country_code='FR' WHERE id=$1",[second.business]);
 const localVenue=await venue('Promoted reporting venue','production',first);
 const foreignVenue=await venue('Foreign reporting venue','test',second);
 const localBox=randomUUID(),foreignBox=randomUUID(),localReport=randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1::uuid,$2,$1::uuid::text),($3::uuid,$4,$3::uuid::text)',
  [localBox,localVenue,foreignBox,foreignVenue]);
 await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,
  version_major,version_minor,version_patch,reported_at,received_at,logs,details,description)
  SELECT box,report,environment,repeat('a',64),'staff',1,2,3,'2026-12-01T10:00:00Z','2026-12-01T11:00:00Z',
   '[{"code":"printer.offline"},{"code":"printer.offline"}]','{"device":"till"}',description
  FROM (VALUES ($1::uuid,$2::uuid,'test','Synthetic printer stopped'),
   ($1,gen_random_uuid(),'production','Wrong environment'),($3,gen_random_uuid(),'test','Wrong country')) AS r(box,report,environment,description)`,
  [localBox,localReport,foreignBox]);
 await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,
  version_major,version_minor,version_patch,reported_at,occurrences,logs)
  VALUES($1,gen_random_uuid(),'test',repeat('b',64),'printer.offline','test',1,2,3,'2026-12-01T10:00:00Z',5,'[]'),
   ($2,gen_random_uuid(),'test',repeat('b',64),'printer.offline','test',1,2,3,'2026-12-01T10:00:00Z',90,'[]')`,[localBox,foreignBox]);
 await db.pool.query("UPDATE installation_error_reports SET received_at='2026-12-01T12:00:00Z' WHERE installation_id=$1 AND kind='automatic'",[localBox]);
 const body={environment:'test'},request=await search('192.0.2.77');
 assert.equal((await send(searchApp(false),await session(searchOperator),'192.0.2.77')(reports,body)).status,404);
 assert.equal((await send(searchApp(),undefined,'192.0.2.77')(reports,body)).status,401);
 assert.equal((await send(searchApp(),await session(customer),'192.0.2.77')(reports,body)).status,403);
 for(const invalid of [{environment:'staging'},{...body,venueId:localVenue},{...body,country:'FR'}]){
  assert.equal((await request(reports,invalid)).status,400);
 }
 const response=await request(reports,body);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{environment:'test',reports:[{installationId:localBox,venueId:localVenue,
  reportId:localReport,version:'1.2.3',reportedAt:'2026-12-01T10:00:00.000Z',receivedAt:'2026-12-01T11:00:00.000Z',
  codes:['printer.offline'],details:{device:'till'},description:'Synthetic printer stopped'}],
  automaticCodes:[{code:'printer.offline',restaurants:1,lastSeen:'2026-12-01T12:00:00.000Z'}],
  groups:[{code:'printer.offline',version:'1.2.3',automaticOccurrences:'5',staffReports:1}]});
 const production=await request(reports,{environment:'production'});
 assert.equal(production.status,400);
 assert.deepEqual(await production.json(),{error:'invalid_input'});
 const history=()=>db.pool.query(`SELECT venue_id,organisation_id,event_type,actor_id,subject_id FROM security_audit_events
  WHERE venue_id=ANY($1::uuid[])`,[[localVenue,foreignVenue]]).then(result=>result.rows);
 const event={venue_id:localVenue,organisation_id:first.organisation,event_type:'installation.staff_reports_read',actor_id:searchOperator,subject_id:localBox};
 assert.deepEqual(await history(),[event]);
 await db.pool.query("ALTER TABLE security_audit_events ADD CONSTRAINT refuse_full_report_history CHECK(event_type<>'installation.staff_reports_read') NOT VALID");
 try{
  const refused=await request(reports,body);
  assert.equal(refused.status,503);
  assert.deepEqual(await refused.json(),{error:'temporarily_unavailable'});
  assert.deepEqual(await history(),[event]);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_full_report_history');}
});

test('operator owner lookup identifies the owner only on the recorded venue detail',async()=>{
 const {scope,venueId}=await ownedVenue('Owner detail');
 const request=await search('192.0.2.60');
 assert.deepEqual(await (await request('read',{query:'Owner detail'})).json(),
  {venues:[{id:venueId,name:'Owner detail',stopped:false}]});
 assert.deepEqual(await (await request('read',{venueId})).json(),
  {venues:[{id:venueId,name:'Owner detail',stopped:false,ownerAccountId:customer}]});
 await db.pool.query('UPDATE organisation_memberships SET is_owner=false WHERE organisation_id=$1',[scope.organisation]);
 assert.deepEqual(await (await request('read',{venueId})).json(),
  {venues:[{id:venueId,name:'Owner detail',stopped:false}]});
 assert.deepEqual((await db.pool.query('SELECT event_type FROM security_audit_events WHERE venue_id=$1',[venueId])).rows,
  [{event_type:'venue.viewed'},{event_type:'venue.viewed'},{event_type:'venue.viewed'}]);
});

test('operator email and report routes require the demo, configured operator and venue country',async()=>{
 const {scope,venueId}=await ownedVenue('Scoped search');
 const live=await venue('Production search','production',scope),actor=await session(searchOperator);
 for(const path of [reveal,reports] as const){
  const body=(id:string)=>path===reveal?{venueId:id,ownerAccountId:customer}:{venueId:id};
  assert.equal((await send(searchApp(false),actor,'192.0.2.61')(path,body(venueId))).status,404);
  assert.equal((await send(searchApp(),undefined,'192.0.2.61')(path,body(venueId))).status,401);
  assert.equal((await send(searchApp(),await session(customer),'192.0.2.61')(path,body(venueId))).status,403);
  assert.equal((await send(searchApp(true,'FR'),actor,'192.0.2.61')(path,body(venueId))).status,404);
  assert.equal((await send(searchApp(),actor,'192.0.2.61')(path,body(live))).status,404);
 }
 assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=ANY($1::uuid[])',[[venueId,live]])).rowCount,0);
});

test('operator email appears only with a committed entry readable by the owner',async()=>{
 const {scope,venueId}=await ownedVenue('Recorded email');
 const body={venueId,ownerAccountId:customer};
 const request=await search('192.0.2.62');
 const response=await request(reveal,body);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{email:'venue-customer@example.test'});
 const owner=await session(customer);
 const page=await searchApp().request(origin+'/api/account/security-audit/read',{
  method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':owner.csrfToken,cookie:'__Host-cloud_session='+owner.token},
  body:JSON.stringify({organisationId:scope.organisation}),
 },{incoming:{socket:{remoteAddress:'192.0.2.62'}}} as HttpBindings);
 assert.equal(page.status,200,await page.clone().text());
 const {events}=await page.json();
 assert.equal(events.length,1);
 const [{id,occurredAt,...event}]=events;
 assert.match(id,/^[a-f0-9-]{36}$/);
 assert.ok(Number.isFinite(Date.parse(occurredAt)));
 assert.deepEqual(event,{organisationId:scope.organisation,venueId,venueName:'Recorded email',isYou:false,type:'account.email_displayed',actorKind:'platform_account',
  actorId:searchOperator,subjectKind:'account',subjectId:customer});
});

test('operator email withholds the address for an unverified or replaced owner',async()=>{
 const {scope,venueId}=await ownedVenue('Changed owner');
 const request=await search('192.0.2.63'),body={venueId,ownerAccountId:customer};
 assert.equal((await request(reveal,body)).status,200);
 await db.pool.query('UPDATE cloud_credentials SET email_verified_at=NULL WHERE account_id=$1',[customer]);
 try{
  const response=await request(reveal,body);
  assert.equal(response.status,404);
  assert.deepEqual(await response.json(),{error:'not_found'});
 }finally{await db.pool.query('UPDATE cloud_credentials SET email_verified_at=clock_timestamp() WHERE account_id=$1',[customer]);}
 await transaction(db.pool,async client=>{
  await client.query('UPDATE organisation_memberships SET is_owner=false WHERE organisation_id=$1',[scope.organisation]);
  await client.query('INSERT INTO organisation_memberships(organisation_id,account_id,is_owner) VALUES($1,$2,true)',[scope.organisation,operator]);
 });
 const response=await request(reveal,body);
 assert.equal(response.status,404);
 assert.deepEqual(await response.json(),{error:'not_found'});
 assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=$1',[venueId])).rowCount,1);
});

test('operator email waits for organisation cleanup and then withholds the address',async()=>{
 const {scope,venueId}=await ownedVenue('Cleaning up a demo venue');
 const request=await search('192.0.2.67');
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async holder=>{
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  await holder.query('UPDATE organisations SET name=NULL WHERE id=$1',[scope.organisation]);
  pending=request(reveal,{venueId,ownerAccountId:customer});
  await waitLock(db.pool,db.schema,'SELECT id FROM organisations WHERE id=$1 FOR SHARE',pid);
  await holder.query('DELETE FROM organisation_memberships WHERE organisation_id=$1',[scope.organisation]);
  await holder.query('UPDATE venues SET display_name=NULL WHERE id=$1',[venueId]);
 }).catch(async error=>{await pending;throw error;});
 const response=await pending!;
 assert.equal(response.status,404);
 assert.deepEqual(await response.json(),{error:'not_found'});
 assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=$1',[venueId])).rowCount,0);
});

test('operator email withholds the address if history fails at commit',async()=>{
 const {venueId}=await ownedVenue('Email history failure');
 const request=await search('192.0.2.64');
 await db.pool.query("CREATE FUNCTION fail_email_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test history failure'; END; $$");
 await db.pool.query("CREATE CONSTRAINT TRIGGER fail_email_history AFTER INSERT ON security_audit_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN(NEW.event_type='account.email_displayed') EXECUTE FUNCTION fail_email_history()");
 try{
  const response=await request(reveal,{venueId,ownerAccountId:customer});
  assert.equal(response.status,503,await response.clone().text());
  assert.deepEqual(await response.json(),{error:'temporarily_unavailable'});
  assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=$1',[venueId])).rowCount,0);
 }finally{await db.pool.query('DROP TRIGGER fail_email_history ON security_audit_events; DROP FUNCTION fail_email_history()');}
});

test('operator email rolls back its history if sign-in expires before disclosure',async()=>{
 const {venueId}=await ownedVenue('Expired email read');
 const actor=await session(searchOperator);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 await db.pool.query(`CREATE FUNCTION end_email_session() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp() WHERE token_hash='${tokenHash}';
  RETURN NEW;
 END $$;
 CREATE TRIGGER end_email_session BEFORE INSERT ON security_audit_events FOR EACH ROW
  WHEN(NEW.event_type='account.email_displayed') EXECUTE FUNCTION end_email_session()`);
 try{
  const response=await send(searchApp(),actor,'192.0.2.66')(reveal,{venueId,ownerAccountId:customer});
  assert.equal(response.status,401,await response.clone().text());
  assert.deepEqual(await response.json(),{error:'session_expired'});
  assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=$1',[venueId])).rowCount,0);
 }finally{await db.pool.query('DROP TRIGGER end_email_session ON security_audit_events; DROP FUNCTION end_email_session()');}
});

test('operator report lookup returns the ten recent summaries for the venue and records each sending box',async()=>{
 const venueId=await venue('Report summary');
 const box=async(id:string,replacement:string|null=null)=>{
  const boxId=randomUUID();
  await db.pool.query('INSERT INTO installations(id,venue_id,public_key,superseded_by,revoked_at) VALUES($1,$2,$3,$4,$5)',
   [boxId,id,randomUUID(),replacement,replacement?new Date('2026-11-20T00:00:00Z'):null]);
  return boxId;
 };
 const second=await box(venueId),first=await box(venueId,second),outside=await box(await venue('Report outside'));
 const insert=async(installationId:string,day:number,environment='test',kind='staff',reportedDay=day)=>{
  const reportId=randomUUID(),reportedAt=new Date(Date.UTC(2026,10,reportedDay)).toISOString();
  const receivedAt=new Date(Date.UTC(2026,10,day)).toISOString();
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,
   version_major,version_minor,version_patch,reported_at,received_at,logs,details,description,code,source,occurrences)
   VALUES($1,$2,$3,repeat('a',64),$5,1,2,3,$4,$6,'[]',
    CASE WHEN $5='staff' THEN '{}'::jsonb END,CASE WHEN $5='staff' THEN 'Synthetic details' END,
    CASE WHEN $5='automatic' THEN 'error' END,CASE WHEN $5='automatic' THEN 'source' END,
    CASE WHEN $5='automatic' THEN 1 END)`,[installationId,reportId,environment,reportedAt,kind,receivedAt]);
  return {installationId,reportId,reportedAt,version:'1.2.3'};
 };
 await insert(first,1,'test','staff',15);
 const expected=[await insert(second,11)];
 for(let day=10;day>=2;day--)expected.push(await insert(first,day));
 await insert(outside,12);
 await insert(first,13,'production');
 await insert(first,14,'test','automatic');
 const request=await search('192.0.2.65');
 const response=await request(reports,{venueId});
 assert.equal(response.status,200,await response.clone().text());
 assert.deepEqual(await response.json(),{reports:expected});
 const {rows}=await db.pool.query('SELECT organisation_id,event_type,actor_kind,actor_id,subject_kind,subject_id FROM security_audit_events WHERE venue_id=$1 ORDER BY subject_id',[venueId]);
 assert.deepEqual(rows,[first,second].sort().map(subject_id=>({organisation_id:organisation,event_type:'installation.staff_reports_listed',
  actor_kind:'platform_account',actor_id:searchOperator,subject_kind:'installation',subject_id})));
 await db.pool.query("ALTER TABLE security_audit_events ADD CONSTRAINT refuse_report_history CHECK(event_type<>'installation.staff_reports_listed') NOT VALID");
 try{
  const refused=await request(reports,{venueId});
  assert.equal(refused.status,503);
  assert.deepEqual(await refused.json(),{error:'temporarily_unavailable'});
  assert.equal((await db.pool.query('SELECT 1 FROM security_audit_events WHERE venue_id=$1',[venueId])).rowCount,2);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_report_history');}
});

async function readAfterExpiry(body:unknown,lockOrganisation:string){
 const actor=await session(readOperator);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async holder=>{
  await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[lockOrganisation]);
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  const {rows:[{deadline}]}=await db.pool.query(`UPDATE cloud_sessions SET absolute_expires_at=clock_timestamp()+interval '4 seconds'
   WHERE token_hash=$1 RETURNING absolute_expires_at AS deadline`,[tokenHash]);
  pending=send(app(true,false,'ES',readOperator),actor,'192.0.2.49')('read',body);
  await waitLock(db.pool,db.schema,'INSERT INTO security_audit_events',pid);
  await holder.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)",[deadline]);
 }).catch(async error=>{await pending;throw error;});
 return pending!;
}

test('a venue read refused after session expiry appears in the venue history',async()=>{
 const venueId=await venue('Read session deadline');
 const reply=await readAfterExpiry({venueId},organisation);
 assert.equal(reply.status,401);
 assert.deepEqual(await reply.json(),{error:'session_expired'});
 const {rows}=await db.pool.query(`SELECT organisation_id,event_type,actor_kind,actor_id,subject_kind,subject_id
  FROM security_audit_events WHERE venue_id=$1`,[venueId]);
 assert.deepEqual(rows,[{organisation_id:organisation,event_type:'venue.view_refused',actor_kind:'platform_account',
  actor_id:readOperator,subject_kind:'venue',subject_id:venueId}]);
});

test('refused search records in organisation order and rolls back a failed batch',async()=>{
 const [first,last]=await twoOrganisations();
 // Search returns North first. History must write South first so the failed North write tests rollback.
 const venueIds=[await venue('Refused search South','test',first),await venue('Refused search North','test',last)];
 const search=()=>readAfterExpiry({query:'Refused search'},first.organisation);
 const audit=async()=>(await db.pool.query(`SELECT venue_id,event_type FROM security_audit_events
  WHERE venue_id=ANY($1::uuid[]) ORDER BY occurred_at,id`,[venueIds])).rows;
 const refused=await search();
 assert.equal(refused.status,401);
 assert.deepEqual(await refused.json(),{error:'session_expired'});
 const events=venueIds.map(venueId=>({venue_id:venueId,event_type:'venue.view_refused'}));
 assert.deepEqual(await audit(),events);
 await db.pool.query(`ALTER TABLE security_audit_events ADD CONSTRAINT refuse_second_view_history
  CHECK (event_type<>'venue.view_refused' OR venue_id IS DISTINCT FROM '${venueIds[1]}'::uuid) NOT VALID`);
 try{
  const failed=await search();
  assert.equal(failed.status,503);
  assert.deepEqual(await failed.json(),{error:'temporarily_unavailable'});
  assert.deepEqual(await audit(),events);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_second_view_history');}
});

test('search records venues in the same organisation order as owner setup',async()=>{
 const [first,last]=await twoOrganisations();
 const north=await venue('Ordered audit North','test',last);
 const south=await venue('Ordered audit South','test',first);
 const actor=await session();
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async holder=>{
  await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[first.organisation]);
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  pending=send(app(),actor)('read',{query:'Ordered audit'});
  await waitLock(db.pool,db.schema,'INSERT INTO security_audit_events',pid);
  await holder.query("SET LOCAL lock_timeout='500ms'");
  await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[last.organisation]);
 }).catch(async error=>{await pending;throw error;});
 const result=await pending!;
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{venues:[
  {id:north,name:'Ordered audit North',stopped:false},{id:south,name:'Ordered audit South',stopped:false},
 ]});
});

test('the stop takes the organisation before the venue so setup can complete',async()=>{
 const venueId=await venue('Organisation lock');
 const actor=await session();await openProofWindow(db.pool,actor.token);
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async holder=>{
  await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[organisation]);
  const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
  pending=send(app(),actor)('address-lookup',{venueId,stopped:true});
  await waitLock(db.pool,db.schema,'',pid);
  await holder.query("SET LOCAL lock_timeout='500ms'");
  await holder.query('SELECT id FROM venues WHERE id=$1 FOR NO KEY UPDATE',[venueId]);
 }).catch(async error=>{await pending;throw error;});
 const result=await pending!;
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{id:venueId,name:'Organisation lock',stopped:true});
});


test('operator resume requires the current pause, fresh proof and the test venue’s country',async()=>{
 const venueId=await venue('Paid mail pause'),productionId=await venue('Production mail pause','production');
 const pauseId=randomUUID(),productionPause=randomUUID();
 await db.pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
  VALUES($1,$2,clock_timestamp(),'complaint',true),($3,$4,clock_timestamp(),'complaint',true)`,
 [venueId,pauseId,productionId,productionPause]);
 const actor=await session(),request=send(app(),actor,'192.0.2.27');
 const resume=(id=venueId,pause=pauseId)=>request('paid-mail-resume',{venueId:id,pauseId:pause});
 const unproved=await resume();
 assert.equal(unproved.status,403);
 assert.deepEqual(await unproved.json(),{error:'proof_required'});
 assert.deepEqual((await (await request('read',{venueId})).json()).venues[0].paidPause,{pauseId,operatorRequired:true});
 await openProofWindow(db.pool,actor.token);
 assert.equal((await send(app(false),actor)('paid-mail-resume',{venueId,pauseId})).status,404);
 const otherActor=await session(customer);
 await openProofWindow(db.pool,otherActor.token);
 const denied=await send(app(),otherActor)('paid-mail-resume',{venueId,pauseId});
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 assert.equal((await send(app(true,false,'FR'),actor)('paid-mail-resume',{venueId,pauseId})).status,404);
 assert.equal((await resume(productionId,productionPause)).status,404);
 assert.equal((await resume(venueId,randomUUID())).status,409);
 const {rows:[active]}=await db.pool.query('SELECT resumed_at FROM paid_mail_pauses WHERE venue_id=$1',[venueId]);
 assert.equal(active.resumed_at,null);
 const result=await resume();
 assert.equal(result.status,200,await result.clone().text());
 assert.deepEqual(await result.json(),{id:venueId,name:'Paid mail pause',stopped:false});
 assert.equal((await resume()).status,409);
 const refusals=await db.pool.query(`SELECT actor_id,venue_id,subject_id FROM security_audit_events
  WHERE event_type='venue.paid_mail_resume_refused' AND venue_id IN ($1,$2)`,[venueId,productionId]);
 assert.deepEqual(refusals.rows,Array.from({length:2},()=>({actor_id:operator,venue_id:venueId,subject_id:venueId})));
 const {rows}=await db.pool.query(`SELECT actor_kind,actor_id,subject_id,source_id FROM security_audit_events
  WHERE event_type='venue.paid_mail_resumed' AND venue_id=$1`,[venueId]);
 assert.deepEqual(rows,[{actor_kind:'platform_account',actor_id:operator,subject_id:venueId,source_id:pauseId}]);
});


test('operator resume rolls back if fresh proof expires waiting for the pause lock',async()=>{
 const venueId=await venue('Pause lock'),pauseId=randomUUID(),lockOperator=randomUUID();
 await db.pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
  VALUES($1,$2,clock_timestamp(),'complaint',true)`,[venueId,pauseId]);
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[lockOperator]);
 await db.pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
  VALUES($1,'lock-operator@example.test','synthetic-hash',clock_timestamp())`,[lockOperator]);
 const actor=await session(lockOperator);await openProofWindow(db.pool,actor.token);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async blocker=>{
  await lockPaidMailPause(blocker,venueId);
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
  const {rows:[{deadline}]}=await db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '596 seconds'
   WHERE token_hash=$1 RETURNING action_proved_at+interval '10 minutes' AS deadline`,[tokenHash]);
  pending=send(app(true,false,'ES',lockOperator),actor,'192.0.2.28')('paid-mail-resume',{venueId,pauseId});
  await waitLock(db.pool,db.schema,'pg_advisory_xact_lock',pid);
  await blocker.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)",[deadline]);
 }).catch(async error=>{await pending;throw error;});
 const response=await pending!;
 assert.equal(response.status,403);
 assert.deepEqual(await response.json(),{error:'proof_required'});
 assert.equal((await db.pool.query('SELECT resumed_at FROM paid_mail_pauses WHERE venue_id=$1',[venueId])).rows[0].resumed_at,null);
 assert.deepEqual((await db.pool.query('SELECT event_type FROM security_audit_events WHERE venue_id=$1',[venueId])).rows,
  [{event_type:'venue.paid_mail_resume_refused'}]);
});


test('operator feature moderation requires the country list and hides a request with one audit event',async()=>{
 const actor=await session(customer),venueId=await venue('Feature moderation');
 const installation=randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installation,venueId,randomUUID()]);
 const disabled=app(true,false,'ES',customer),enabled=app(true,false,'ES',customer,true);
 const actions=async(server:ReturnType<typeof app>)=>{
  const reply=await server.request(origin+'/api/account/operator/actions',{headers:{cookie:'__Host-cloud_session='+actor.token}},
   {incoming:{socket:{remoteAddress:'192.0.2.45'}}} as HttpBindings);
  assert.equal(reply.status,200);
  return reply.json();
 };
 assert.equal((await actions(disabled)).operatorFeatureRequests,undefined);
 assert.equal((await send(disabled,actor)('feature-requests/list',{})).status,404);
 assert.equal((await actions(enabled)).operatorFeatureRequests,true);
 const {rows:[local,foreign]}=await db.pool.query(`INSERT INTO country_feature_requests
  (country_code,environment,venue_id,installation_id,operation_id,digest,title,description)
  VALUES ('ES','test',$1,$2,gen_random_uuid(),repeat('a',64),'Shortcuts','Text'),
   ('FR','test',$1,$2,gen_random_uuid(),repeat('a',64),'Foreign','Text') RETURNING public_id`,[venueId,installation]);
 const request=send(enabled,actor,'192.0.2.45');
 const list=()=>request('feature-requests/list',{});
 const hide=(requestId=local.public_id)=>request('feature-requests/hide',{requestId});
 assert.deepEqual(await (await list()).json(),{requests:[{id:local.public_id,title:'Shortcuts',description:'Text'}]});
 const missingProof=await hide();
 assert.equal(missingProof.status,403);
 assert.deepEqual(await missingProof.json(),{error:'proof_required'});
 await openProofWindow(db.pool,actor.token);
 for(const id of [randomUUID(),foreign.public_id]){
  const reply=await hide(id);
  assert.equal(reply.status,404);
  assert.deepEqual(await reply.json(),{error:'not_found'});
 }
 await db.pool.query(`ALTER TABLE security_audit_events ADD CONSTRAINT test_refuse_hide_audit
  CHECK (venue_id IS DISTINCT FROM '${venueId}'::uuid)`);
 try{
  assert.equal((await hide()).status,503);
  assert.equal((await (await list()).json()).requests.length,1);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT test_refuse_hide_audit');}
 for(const reply of await Promise.all([hide(),hide()])){
  assert.equal(reply.status,200);
  assert.deepEqual(await reply.json(),{hidden:true});
 }
 assert.deepEqual(await (await list()).json(),{requests:[]});
 const {rows}=await db.pool.query(`SELECT event_type,actor_id,subject_kind,subject_id FROM security_audit_events
  WHERE venue_id=$1`,[venueId]);
 assert.deepEqual(rows,[{event_type:'feature_request.hidden',actor_id:customer,subject_kind:'feature_request',subject_id:local.public_id}]);
});


test('hiding refuses proof that expires while waiting for the request lock',async()=>{
 const venueId=await venue('Feature proof expiry'),installationId=randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installationId,venueId,randomUUID()]);
 const {rows:[{public_id:requestId}]}=await db.pool.query(`INSERT INTO country_feature_requests
  (country_code,environment,venue_id,installation_id,operation_id,digest,title,description)
  VALUES('ES','test',$1,$2,gen_random_uuid(),repeat('a',64),'Proof','Test') RETURNING public_id`,[venueId,installationId]);
 const actor=await session(customer);await openProofWindow(db.pool,actor.token);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async blocker=>{
  await blocker.query('SELECT id FROM country_feature_requests WHERE public_id=$1 FOR NO KEY UPDATE',[requestId]);
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
  const {rows:[{deadline}]}=await db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '596 seconds'
   WHERE token_hash=$1 RETURNING action_proved_at+interval '10 minutes' AS deadline`,[tokenHash]);
  pending=send(app(true,false,'ES',customer,true),actor,'192.0.2.46')('feature-requests/hide',{requestId});
  await waitLock(db.pool,db.schema,'FROM country_feature_requests f JOIN venues v',pid);
  await blocker.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)",[deadline]);
 }).catch(async error=>{await pending;throw error;});
 const reply=await pending!;
 assert.equal(reply.status,403);
 assert.deepEqual(await reply.json(),{error:'proof_required'});
 assert.equal((await db.pool.query('SELECT hidden_at FROM country_feature_requests WHERE public_id=$1',[requestId])).rows[0].hidden_at,null);
 assert.deepEqual((await db.pool.query('SELECT event_type FROM security_audit_events WHERE venue_id=$1',[venueId])).rows,
  [{event_type:'feature_request.hide_refused'}]);
});

test('staff see anonymous comments and record only the first hide', async () => {
 const venueId = await venue('Anonymous comments'), installationId = randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)', [installationId, venueId, randomUUID()]);
 const {rows: [parent]} = await db.pool.query(`INSERT INTO country_feature_requests
  (country_code,environment,venue_id,installation_id,operation_id,digest,title,description)
  VALUES('ES','test',$1,$2,gen_random_uuid(),repeat('a',64),'Comments','Test') RETURNING id,public_id`, [venueId, installationId]);
 const requestId = parent.public_id;
 const moderator = randomUUID();
 await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [moderator]);
 await db.pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
  VALUES($1,$2,'synthetic-hash',clock_timestamp())`, [moderator, `comment-moderator-${moderator}@example.test`]);
 const actor = await session(moderator);
 const request = send(app(true,false,'ES',moderator,true), actor, '192.0.2.47');
 const list = () => request('feature-requests/comments/list', {requestId});
 const empty = await list();
 assert.equal(empty.status, 200);
 assert.deepEqual(await empty.json(), {comments: []});
 const sourceVenue = await venue('Comment author');
 const text = 'Synthetic comment';
 const {rows: [{public_id: commentId}]} = await db.pool.query(`INSERT INTO country_feature_request_comments
  (request_id,venue_id,text) VALUES($1,$2,$3) RETURNING public_id`, [parent.id, sourceVenue, text]);
 assert.deepEqual(await (await list()).json(), {comments: [{id: commentId, text}]});
 const hide = () => request('feature-requests/comments/hide', {requestId, commentId});
 assert.equal((await hide()).status, 403);
 await openProofWindow(db.pool, actor.token);
 const tokenHash = createHash('sha256').update(actor.token).digest('hex');
 let pending: Promise<Response>|undefined;
 await transaction(db.secondPool, async blocker => {
  await blocker.query('SELECT id FROM country_feature_request_comments WHERE public_id=$1 FOR NO KEY UPDATE', [commentId]);
  const {rows: [{pid}]} = await blocker.query('SELECT pg_backend_pid() AS pid');
  const {rows: [{deadline}]} = await db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '596 seconds'
   WHERE token_hash=$1 RETURNING action_proved_at+interval '10 minutes' AS deadline`, [tokenHash]);
  pending = hide();
  await waitLock(db.pool, db.schema, 'FROM country_feature_request_comments c', pid);
  await blocker.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)", [deadline]);
 }).catch(async error => { await pending; throw error; });
 const expired = await pending!;
 assert.equal(expired.status, 403);
 assert.deepEqual(await expired.json(), {error: 'proof_required'});
 assert.deepEqual(await (await list()).json(), {comments: [{id: commentId, text}]});
 const refusal = {venue_id: sourceVenue, organisation_id: organisation, event_type: 'feature_request_comment.hide_refused',
  actor_id: moderator, subject_kind: 'feature_request_comment', subject_id: commentId};
 assert.deepEqual((await db.pool.query(`SELECT venue_id,organisation_id,event_type,actor_id,subject_kind,subject_id
  FROM security_audit_events WHERE subject_id=$1`, [commentId])).rows, [refusal]);
 await openProofWindow(db.pool, actor.token);
 for (const reply of await Promise.all([hide(), hide()])) {
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), {hidden: true});
 }
 assert.deepEqual(await (await list()).json(), {comments: []});
 assert.deepEqual((await db.pool.query('SELECT text,hidden_at IS NOT NULL AS hidden FROM country_feature_request_comments WHERE public_id=$1', [commentId])).rows,
  [{text: '', hidden: true}]);
 assert.deepEqual((await db.pool.query(`SELECT venue_id,organisation_id,event_type,actor_id,subject_kind,subject_id
  FROM security_audit_events WHERE subject_id=$1 ORDER BY occurred_at`, [commentId])).rows, [refusal, {venue_id: sourceVenue, organisation_id: organisation,
  event_type: 'feature_request_comment.hidden', actor_id: moderator, subject_kind: 'feature_request_comment', subject_id: commentId}]);
 await db.pool.query('UPDATE country_feature_requests SET hidden_at=clock_timestamp() WHERE id=$1', [parent.id]);
 for (const reply of [await list(), await hide()]) {
  assert.equal(reply.status, 404);
  assert.deepEqual(await reply.json(), {error: 'not_found'});
 }
});

async function privateReport(name:string,environment='test'){
 const {scope,venueId}=await ownedVenue(name,environment);
 await db.pool.query("UPDATE organisation_memberships SET owner_since='2026-12-01' WHERE organisation_id=$1",[scope.organisation]);
 const installationId=randomUUID();
 await db.pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',[installationId,venueId,randomUUID()]);
 const insert=async({kind='staff',environment='test',at='2026-12-02',owner=customer,receipt='{}'}:
  {kind?:string;environment?:string;at?:string;owner?:string|null;receipt?:string|null}={})=>{
  const reportId=randomUUID();
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,
   version_major,version_minor,version_patch,reported_at,logs,details,description,code,source,occurrences,staff_receipt_owner_id,staff_report_body)
   VALUES($1,$2,$3,repeat('a',64),$4,1,2,3,$5,'[]',CASE WHEN $4='staff' THEN '{}'::jsonb END,
    CASE WHEN $4='staff' THEN 'Synthetic details' END,CASE WHEN $4='automatic' THEN 'error' END,
    CASE WHEN $4='automatic' THEN 'source' END,CASE WHEN $4='automatic' THEN 1 END,$6,$7)`,
   [installationId,reportId,environment,kind,at,owner,receipt]);
  return reportId;
 };
 const reportId=await insert();
 const status=async()=>(await db.pool.query('SELECT bug_status,fixed_version FROM installation_error_reports WHERE installation_id=$1 AND operation_id=$2',
  [installationId,reportId])).rows[0];
 const history=async()=>(await db.pool.query(`SELECT event_type,actor_id,subject_kind,subject_id FROM security_audit_events
  WHERE venue_id=$1 ORDER BY occurred_at,id`,[venueId])).rows;
 return {scope,ids:{venueId,installationId,reportId},insert,status,history};
}

test('private bug status changes appear in the owner’s sent reports and each change records the box',async()=>{
 const {ids,scope,status,history}=await privateReport('Private status');
 const actor=await session(statusOperator);await openProofWindow(db.pool,actor.token);
 const request=send(app(true,false,'ES',statusOperator),actor,'192.0.2.90');
 for(const [next,fixedVersion] of [['open',null],['in_progress',null],['fixed','1.2.4'],['fixed','1.2.4'],['open',null]] as const){
  const response=await request('reports/status',{...ids,status:next,...(fixedVersion?{fixedVersion}:{})});
  assert.equal(response.status,200,await response.clone().text());
  assert.deepEqual(await response.json(),{status:next,fixedVersion});
  if(next==='in_progress'){
   await db.pool.query(`UPDATE installation_error_reports SET bug_issue_repository='waitron-io/waitron-cloud',bug_issue_number=18
    WHERE installation_id=$1 AND operation_id=$2`,[ids.installationId,ids.reportId]);
  }
  if(next==='fixed'){
   const owner=await session(customer);
   const sent=await app().request(origin+'/api/account/sent-reports/list',{
    method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':owner.csrfToken,
     cookie:'__Host-cloud_session='+owner.token},body:JSON.stringify({venueId:ids.venueId}),
   },{incoming:{socket:{remoteAddress:'192.0.2.90'}}} as HttpBindings);
   assert.equal(sent.status,200,await sent.clone().text());
   assert.deepEqual((await sent.json()).reports,[{installationId:ids.installationId,reportId:ids.reportId,
    reportedAt:'2026-12-02T00:00:00.000Z',version:'1.2.3',bugStatus:'fixed',fixedVersion:'1.2.4'}]);
  }
 }
 assert.deepEqual(await status(),{bug_status:'open',fixed_version:null});
 assert.deepEqual((await db.pool.query(`SELECT bug_issue_repository,bug_issue_number FROM installation_error_reports
  WHERE installation_id=$1 AND operation_id=$2`,[ids.installationId,ids.reportId])).rows,
 [{bug_issue_repository:'waitron-io/waitron-cloud',bug_issue_number:18}]);
 assert.deepEqual(await history(),Array.from({length:3},()=>({event_type:'installation.bug_status_changed',
  actor_id:statusOperator,subject_kind:'installation',subject_id:ids.installationId})));
 const owner=await session(customer);
 const activity=await app().request(origin+'/api/account/security-audit/read',{
  method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':owner.csrfToken,
   cookie:'__Host-cloud_session='+owner.token},body:JSON.stringify({organisationId:scope.organisation}),
 },{incoming:{socket:{remoteAddress:'192.0.2.90'}}} as HttpBindings);
 assert.equal(activity.status,200,await activity.clone().text());
 const {events}=await activity.json();
 assert.deepEqual(events.map((event:{bugStatusChange?:unknown})=>event.bugStatusChange),[
  {reportVersion:'1.2.3',status:'open',fixedVersion:null},
  {reportVersion:'1.2.3',status:'fixed',fixedVersion:'1.2.4'},
  {reportVersion:'1.2.3',status:'in_progress',fixedVersion:null},
 ]);
});

test('private bug status only accepts a known status and canonical version when fixed',async()=>{
 const {ids,history}=await privateReport('Status validation');
 const actor=await session(statusOperator);await openProofWindow(db.pool,actor.token);
 const request=send(app(true,false,'ES',statusOperator),actor,'192.0.2.91');
 for(const body of [{status:'closed'},{status:'fixed'},{status:'fixed',fixedVersion:'01.2.4'},
  {status:'fixed',fixedVersion:'1.2.4-beta'},{status:'open',fixedVersion:null},
  {status:'open',fixedVersion:'1.2.4'},{status:'open',issue:'synthetic'}]){
  assert.equal((await request('reports/status',{...ids,...body})).status,400,JSON.stringify(body));
 }
 assert.deepEqual(await history(),[]);
});

test('private bug status requires the demo operator, fresh proof and a report visible to the current owner',async()=>{
 const {ids,insert,status,history}=await privateReport('Private report authority');
 const actor=await session(statusOperator);
 const request=send(app(true,false,'ES',statusOperator),actor,'192.0.2.92');
 const body={...ids,status:'open'};
 for(const venueId of [ids.venueId,randomUUID()]){
  const unproved=await request('reports/status',{...body,venueId});
  assert.equal(unproved.status,403);
  assert.deepEqual(await unproved.json(),{error:'proof_required'});
 }
 await openProofWindow(db.pool,actor.token);
 assert.equal((await send(app(false,false,'ES',statusOperator),actor)('reports/status',body)).status,404);
 assert.equal((await send(app(false,true,'ES',statusOperator),actor)('reports/status',body)).status,404);
 const denied=await send(app(true,false,'ES',statusOperator),await session(customer))('reports/status',body);
 assert.equal(denied.status,403);
 assert.deepEqual(await denied.json(),{error:'permission_denied'});
 assert.equal((await send(app(true,false,'FR',statusOperator),actor)('reports/status',body)).status,404);
 const {ids:outside,scope:otherScope}=await privateReport('Other venue report');
 const {ids:production}=await privateReport('Production venue report','production');
 for(const target of [{venueId:outside.venueId},{installationId:outside.installationId},
  {reportId:await insert({at:'2026-11-30'})},{reportId:await insert({owner:operator})},
  {reportId:await insert({receipt:null})},{reportId:await insert({kind:'automatic'})},
  {reportId:await insert({environment:'production'})}]){
  assert.equal((await request('reports/status',{...body,...target,status:'in_progress'})).status,404,JSON.stringify(target));
 }
 assert.equal((await request('reports/status',{...production,status:'in_progress'})).status,404);
 await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=$1 WHERE id=$2',[otherScope.organisation,customer]);
 try{assert.equal((await request('reports/status',{...body,status:'in_progress'})).status,404);}
 finally{await db.pool.query('UPDATE cloud_accounts SET recovery_organisation_id=NULL WHERE id=$1',[customer]);}
 assert.deepEqual(await status(),{bug_status:null,fixed_version:null});
 assert.deepEqual(await history(),[]);
});

test('private bug status refuses expired proof after the report lock and rolls back a failed history write',async()=>{
 const {ids,status,history}=await privateReport('Report lock');
 const actor=await session(statusOperator);await openProofWindow(db.pool,actor.token);
 const request=send(app(true,false,'ES',statusOperator),actor,'192.0.2.93');
 const body={...ids,status:'in_progress'};
 let pending:Promise<Response>|undefined;
 await transaction(db.secondPool,async blocker=>{
  await blocker.query('SELECT 1 FROM installation_error_reports WHERE installation_id=$1 AND operation_id=$2 FOR UPDATE',
   [ids.installationId,ids.reportId]);
  const {rows:[{pid}]}=await blocker.query('SELECT pg_backend_pid() AS pid');
  const tokenHash=createHash('sha256').update(actor.token).digest('hex');
  const {rows:[{deadline}]}=await db.pool.query(`UPDATE cloud_sessions SET action_proved_at=clock_timestamp()-interval '596 seconds'
   WHERE token_hash=$1 RETURNING action_proved_at+interval '10 minutes' AS deadline`,[tokenHash]);
  pending=request('reports/status',{...body,status:'open'});
  await waitLock(db.pool,db.schema,'FOR NO KEY UPDATE OF r',pid);
  await blocker.query("SELECT pg_sleep(GREATEST(0,EXTRACT(epoch FROM ($1::timestamptz-clock_timestamp())))+0.05)",[deadline]);
 }).catch(async error=>{
  const response=await pending;
  if(response)assert.equal(response.status,403,await response.clone().text());
  throw error;
 });
 const refused=await pending!;
 assert.equal(refused.status,403,await refused.clone().text());
 assert.deepEqual(await refused.json(),{error:'proof_required'});
 assert.deepEqual(await history(),[{event_type:'installation.bug_status_change_refused',
  actor_id:statusOperator,subject_kind:'installation',subject_id:ids.installationId}]);
 assert.deepEqual(await status(),{bug_status:null,fixed_version:null});
 await openProofWindow(db.pool,actor.token);
 await db.pool.query(`ALTER TABLE security_audit_events ADD CONSTRAINT refuse_bug_status_audit
  CHECK(event_type<>'installation.bug_status_changed') NOT VALID`);
 try{
  assert.equal((await request('reports/status',body)).status,503);
  assert.deepEqual(await status(),{bug_status:null,fixed_version:null});
  assert.equal((await history()).length,1);
 }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_bug_status_audit');}
});

test('private bug status undoes its update when proof ends before the history commits',async()=>{
 const {ids,status,history}=await privateReport('Update loses proof');
 const actor=await session(statusOperator);await openProofWindow(db.pool,actor.token);
 const tokenHash=createHash('sha256').update(actor.token).digest('hex');
 await db.pool.query(`CREATE FUNCTION refuse_bug_status() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
  UPDATE cloud_sessions SET action_proved_at=NULL WHERE token_hash='${tokenHash}';
  RETURN NEW;
 END $$;
 CREATE TRIGGER refuse_bug_status BEFORE INSERT ON security_audit_events FOR EACH ROW
  WHEN (NEW.event_type='installation.bug_status_changed') EXECUTE FUNCTION refuse_bug_status()`);
 try{
  const request=send(app(true,false,'ES',statusOperator),actor,'192.0.2.94');
  const response=await request('reports/status',{...ids,status:'in_progress'});
  assert.equal(response.status,403,await response.clone().text());
  assert.deepEqual(await response.json(),{error:'proof_required'});
  assert.deepEqual(await status(),{bug_status:null,fixed_version:null});
  assert.deepEqual(await history(),[{event_type:'installation.bug_status_change_refused',
   actor_id:statusOperator,subject_kind:'installation',subject_id:ids.installationId}]);
 }finally{await db.pool.query('DROP TRIGGER refuse_bug_status ON security_audit_events; DROP FUNCTION refuse_bug_status()');}
});
