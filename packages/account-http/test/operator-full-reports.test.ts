import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {test} from 'node:test';
import {serve,type HttpBindings} from '@hono/node-server';
import {createSession,hashSecret} from '@waitron-cloud/identity';
import {staffProblemReports,transaction} from '@waitron-cloud/registration';
import {main} from '../../operations/src/staff-reports-cli.ts';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import {observeSetup} from '../../registration/test/fixtures/setup-waits.ts';
import {createAccountApp} from '../src/app.ts';
import {database,emailLoginPolicy} from './fixtures.ts';

async function reportRoute(db:Awaited<ReturnType<typeof database>>,actor:string){
 const origin='https://cloud.example.test';
 const app=createAccountApp({pool:db.pool,outbox:db.outbox,operatorAccountId:actor,operatorVenues:true,
  config:{portalOrigin:origin,production:false,rateKey:db.rateKey,trustedProxyIps:[]}});
 const session=await transaction(db.pool,client=>createSession(client,actor));
 return async(environment:string)=>app.request(origin+'/api/account/operator/venues/reports/find',{
  method:'POST',headers:{origin,'content-type':'application/json','x-csrf-token':session.csrfToken,
   cookie:'__Host-cloud_session='+session.token},body:JSON.stringify({environment}),
 },{incoming:{socket:{remoteAddress:'192.0.2.87'}}} as HttpBindings);
}

test('full reports span country venues, with bounded reads, stable ties and atomic history',async()=>{
 const db=await database();try{
  const org='11111111-1111-4111-8111-111111111111',business=randomUUID(),venue=randomUUID(),installation=randomUUID(),reportId=randomUUID(),emptyId=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic organisation')",[org]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Synthetic business','ES')",[business,org]);
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,org,business]);
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[installation,venue]);
  const log={level:'error',code:'storage.disk_full',source:'packages/storage/src/archive.ts#write'},details={device:'till',equipment:['printer'],upgradedAt:null,hosting:'unknown'};
  for(const [id,logs,text,at] of [[reportId,[log,log],'Printer stopped\u202e.','2026-11-07T10:00:00Z'],[emptyId,[],null,'2026-11-07T11:00:00Z']] as const){
   await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,received_at,logs,details,description)
    VALUES($1,$2,'test',$3,'staff',1,2,3,$4,$4,$5,$6,$7)`,[installation,id,'a'.repeat(64),at,JSON.stringify(logs),JSON.stringify(details),text]);
  }
  for(const [environment,version,count] of [['test',3,5],['production',3,99],['test',4,77]] as const){
   await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,version_major,version_minor,version_patch,reported_at,occurrences,logs)
    VALUES($1,$2,$3,$4,'storage.disk_full','packages/storage/src/archive.ts#write',1,2,$5,'2026-11-07T10:00:00Z',$6,'[]')`,[installation,randomUUID(),environment,'b'.repeat(64),version,count]);
  }
  const otherOrg='ffffffff-ffff-4fff-bfff-ffffffffffff',otherBusiness=randomUUID(),
   otherVenue=randomUUID(),otherBox=randomUUID(),otherReport=randomUUID();
  await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[otherOrg]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[otherBusiness,otherOrg]);
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[otherVenue,otherOrg,otherBusiness]);
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-other-key')",[otherBox,otherVenue]);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,
   version_minor,version_patch,reported_at,received_at,logs,details)
   VALUES($1,$2,'test',$3,'staff',1,2,3,'2026-11-07T11:30:00Z','2026-11-07T11:30:00Z','[]',$4)`,
   [otherBox,otherReport,'d'.repeat(64),JSON.stringify(details)]);
  const actor=randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[actor]);
  const read=await reportRoute(db,actor);
  const response=await read('test');assert.equal(response.status,200,await response.clone().text());
  const value=await response.json();assert.equal(value.environment,'test');assert.equal(value.reports.length,3);
  assert.deepEqual(value.reports.map((r:{reportId:string})=>r.reportId),[otherReport,emptyId,reportId]);
  assert.deepEqual(value.reports[0].codes,[]);assert.equal(value.reports[2].description,'Printer stopped\u202e.');
  assert.equal(value.reports[2].venueId,venue);assert.deepEqual(value.reports[2].details,details);
  assert.deepEqual(value.groups,[{code:'storage.disk_full',version:'1.2.3',automaticOccurrences:'5',staffReports:1}]);
  const recorded=await db.pool.query(`SELECT organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id
   FROM security_audit_events ORDER BY occurred_at`);
  assert.deepEqual(recorded.rows,[{organisation_id:org,venue_id:venue,event_type:'installation.staff_reports_read',
   actor_kind:'platform_account',actor_id:actor,subject_kind:'installation',subject_id:installation},
   {organisation_id:otherOrg,venue_id:otherVenue,event_type:'installation.staff_reports_read',
    actor_kind:'platform_account',actor_id:actor,subject_kind:'installation',subject_id:otherBox}]);
  await db.pool.query(`ALTER TABLE security_audit_events ADD CONSTRAINT refuse_report_history
   CHECK (venue_id<>'${otherVenue}') NOT VALID`);
  try{
   const refused=await read('test');
   assert.equal(refused.status,503);
   assert.deepEqual(await refused.json(),{error:'temporarily_unavailable'});
   assert.equal((await db.pool.query('SELECT count(*) FROM security_audit_events')).rows[0].count,'2');
  }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_report_history');}
  const production=await read('production');assert.equal(production.status,200);
  assert.deepEqual(await production.json(),{environment:'production',reports:[],groups:[]});
  assert.equal((await db.pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'6');
  let reading:Promise<Response>|undefined;
  await transaction(db.secondPool,async holder=>{
   await holder.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[otherOrg]);
   const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
   reading=read('test');
   await waitLock(db.pool,db.schema,'SELECT id FROM organisations',pid);
   await holder.query('DELETE FROM installation_error_reports WHERE installation_id=$1',[otherBox]);
   await holder.query('DELETE FROM installations WHERE id=$1',[otherBox]);
  }).catch(async error=>{await reading;throw error;});
  const afterErasure=await reading!;
  assert.equal(afterErasure.status,404);
  assert.deepEqual(await afterErasure.json(),{error:'not_found'});
  assert.equal((await db.pool.query('SELECT count(*) FROM security_audit_events')).rows[0].count,'2');

  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,received_at,logs,details)
   SELECT $1,('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'test',$2,'staff',1,2,3,'2026-11-07T12:00:00Z','2026-11-07T12:00:00Z',$3,$4
   FROM generate_series(1,101) g`,[installation,'c'.repeat(64),JSON.stringify([{...log,code:'printer.offline'}]),JSON.stringify(details)]);
  let queries=0;
  const counted=new Proxy(db.pool,{get(target,property,receiver){
   if(property==='query')return new Proxy(target.query,{apply(fn,_self,args){queries++;return Reflect.apply(fn,target,args);}});
   return Reflect.get(target,property,receiver);
  }});
  const {result:bounded}=await staffProblemReports(counted,'test','ES');assert.equal(queries,2);assert.equal(bounded.reports.length,100);
  assert.equal(bounded.reports[0]!.reportId,'00000000-0000-4000-8000-000000000001');
  assert.equal(bounded.reports[99]!.reportId,'00000000-0000-4000-8000-000000000100');
  assert.deepEqual(bounded.groups,[{code:'printer.offline',version:'1.2.3',automaticOccurrences:'0',staffReports:101}]);
  assert.equal(JSON.stringify(bounded).includes('Synthetic organisation'),false);assert.equal(JSON.stringify(bounded).includes('synthetic-key'),false);
  queries=0;await assert.rejects(staffProblemReports(counted,'unknown' as 'test','ES'));assert.equal(queries,0);
  await db.pool.query('CREATE TABLE read_write_probe(id integer)');
  await db.pool.query('CREATE FUNCTION probe_description(value text) RETURNS text LANGUAGE plpgsql VOLATILE AS $$ BEGIN INSERT INTO read_write_probe VALUES(1); RETURN value; END $$');
  await db.pool.query('ALTER TABLE installation_error_reports RENAME TO stored_error_reports');
  await db.pool.query(`CREATE VIEW installation_error_reports AS SELECT installation_id,operation_id,environment,kind,version_major,version_minor,version_patch,
   reported_at,received_at,logs,details,probe_description(description) AS description,code,occurrences FROM stored_error_reports`);
  const guarded=await read('test');assert.equal(guarded.status,503);
  assert.deepEqual(await guarded.json(),{error:'temporarily_unavailable'});
  assert.equal((await db.pool.query('SELECT count(*) FROM read_write_probe')).rows[0].count,'0');
 }finally{await db.close();}
});

test('the command uses operator sign-in with a hidden password and emailed code',async()=>{
 const db=await database();
 const email='report-operator@example.test',otherEmail='report-reader@example.test',password='Synthetic report password';
 const operator=randomUUID(),other=randomUUID(),organisation=randomUUID(),business=randomUUID(),venue=randomUUID(),box=randomUUID();
 let app:ReturnType<typeof createAccountApp>;
 const server=serve({fetch:(...args)=>app.fetch(...args),hostname:'127.0.0.1',port:0});
 try{
  if(!server.listening)await once(server,'listening');
  const address=server.address();assert(address&&typeof address!=='string');
  const origin=`http://127.0.0.1:${address.port}`;
  app=createAccountApp({pool:db.pool,outbox:db.outbox,operatorAccountId:operator,operatorVenues:true,
   factor:{keys:null,policy:emailLoginPolicy},config:{portalOrigin:origin,production:false,rateKey:db.rateKey,trustedProxyIps:[]}});
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1),($2)',[operator,other]);
  await db.pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
   VALUES($1,$2,$5,clock_timestamp()),($3,$4,$5,clock_timestamp())`,[operator,email,other,otherEmail,await hashSecret(password)]);
  await db.pool.query('INSERT INTO organisations(id) VALUES($1)',[organisation]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[business,organisation]);
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,organisation,business]);
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[box,venue]);
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,
   version_minor,version_patch,reported_at,logs,details,description)
   VALUES($1,gen_random_uuid(),'test',repeat('a',64),'staff',1,2,3,clock_timestamp(),'[]','{}',$2)`,[box,'Printer stopped\u202e.']);
  const call=async(address:string,secret=password)=>{
   let stdout='',stderr='';const prompts:[string,boolean|undefined][]=[];
   const saved=process.env.DATABASE_URL;
   process.env.DATABASE_URL='postgres://synthetic.invalid/unused';
   try{
    const status=await main({args:['--country-origin',origin,'--environment','test'],stdout:text=>{stdout+=text;},stderr:text=>{stderr+=text;},
     terminal:()=>({close(){},async ask(prompt,hidden){
      prompts.push([prompt,hidden]);
      if(prompt==='Email: ')return address;
      if(prompt==='Password: ')return secret;
      const {rows:[row]}=await db.pool.query("SELECT * FROM email_outbox WHERE kind='sign_in_check' ORDER BY created_at DESC LIMIT 1");
      const mail=db.outbox.open(row);assert('code' in mail);return mail.code;
     }})});
    return {status,stdout,stderr,prompts};
   }finally{if(saved===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=saved;}
  };
  const result=await call(email);
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  assert.deepEqual(result.prompts,[['Email: ',undefined],['Password: ',true],['Email code: ',true]]);
  assert.equal(result.stdout.includes('\u202e'),false);assert(result.stdout.includes('\\u202e'));
  const body=JSON.parse(result.stdout);
  assert.equal(body.environment,'test');assert.deepEqual(body.groups,[]);
  assert.equal(body.reports[0].description,'Printer stopped\u202e.');
  assert.deepEqual(body.reports[0].codes,[]);assert.equal(body.reports[0].venueId,venue);
  for(const [address,secret] of [[otherEmail,password],[email,'Invalid synthetic password']]){
   const refusal=await call(address!,secret);
   assert.equal(refusal.status,1);assert.equal(refusal.stdout,'');assert.equal(refusal.stderr,'Staff report read failed.\n');
  }
  await db.pool.query("ALTER TABLE security_audit_events ADD CONSTRAINT refuse_cli_history CHECK(event_type<>'installation.staff_reports_read') NOT VALID");
  try{
   const refusal=await call(email);
   assert.equal(refusal.status,1);assert.equal(refusal.stdout,'');assert.equal(refusal.stderr,'Staff report read failed.\n');
  }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_cli_history');}
  assert.deepEqual((await db.pool.query('SELECT actor_id,subject_id FROM security_audit_events')).rows,[{actor_id:operator,subject_id:box}]);
  assert.equal((await db.pool.query('SELECT 1 FROM cloud_sessions WHERE ended_at IS NULL')).rowCount,0);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));await db.close();}
});

test('the grouped reader stays within its database deadline with 200000 reports and 800 selected codes',{timeout:30000},async t=>{
 await observeSetup(undefined,async observation=>{
 observation.mark('database');
 const db=await database();observation.attach(db.pool);try{
  const org=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID();
  await db.pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic scale organisation')",[org]);
  await db.pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Synthetic scale business','ES')",[business,org]);
  await db.pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,org,business]);
  await db.pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-scale-key')",[installation,venue]);
  observation.mark('bulk-insert');
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,version_major,version_minor,version_patch,reported_at,occurrences,logs)
   SELECT $1,gen_random_uuid(),'test',$2,'storage.disk_full','packages/storage/src/archive.ts#write',1,2,3,'2026-11-07T10:00:00Z',1,'[]'
   FROM generate_series(1,200000)`,[installation,'a'.repeat(64)]);
  const rows=Array.from({length:100},(_,i)=>({id:randomUUID(),logs:Array.from({length:8},(_,j)=>({level:'error',code:i===0&&j===0?'storage.disk_full':`probe.c${i*8+j}`,source:'packages/storage/src/archive.ts#write'}))}));
  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,logs,details)
   SELECT $1,r.id,'test',$2,'staff',1,2,3,'2026-11-07T10:00:00Z',r.logs,$4 FROM jsonb_to_recordset($3::jsonb) AS r(id uuid,logs jsonb)`,
  [installation,'b'.repeat(64),JSON.stringify(rows),JSON.stringify({device:'unknown',equipment:[],upgradedAt:null,hosting:'unknown'})]);
  observation.mark('route-read');
  const actor=randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[actor]);
  const read=await reportRoute(db,actor);
  const response=await read('test');
  assert.equal(response.status,200,await response.clone().text());
  const value=await response.json();
  assert.equal(value.reports.length,100);assert.equal(value.groups.length,800);
  assert.deepEqual(value.groups.find((g:{code:string})=>g.code==='storage.disk_full'),{code:'storage.disk_full',version:'1.2.3',automaticOccurrences:'200000',staffReports:1});
  assert(value.groups.every((g:{staffReports:number})=>g.staffReports===1));
  assert.equal(value.groups.filter((g:{automaticOccurrences:string})=>g.automaticOccurrences==='0').length,799);
 }finally{observation.mark('cleanup');await db.close();}
 },{signal:t.signal});
});
