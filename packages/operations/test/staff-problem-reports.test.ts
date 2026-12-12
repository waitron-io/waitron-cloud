import {transaction} from '../../registration/src/transaction.ts';
import {waitLock} from '../../registration/test/fixtures/relay-stop-barrier.ts';
import {observeSetup} from '../../registration/test/fixtures/setup-waits.ts';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {database} from '../../account-http/test/fixtures.ts';
import {staffProblemReports} from '../src/staff-problem-reports.ts';

const cli=new URL('../src/staff-reports-cli.ts',import.meta.url);
async function command(args:string[],env:NodeJS.ProcessEnv){
 return new Promise<{status:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
  const child=spawn(process.execPath,[cli.pathname,...args],{env,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
  child.stdout.on('data',c=>{stdout+=c;});child.stderr.on('data',c=>{stderr+=c;});child.on('error',reject);child.on('close',status=>resolve({status,stdout,stderr}));
 });
}
test('the local reader lists unmatched reports and groups distinct staff reports with automatic error counts',async()=>{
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
  const env={...process.env,DATABASE_URL:process.env.TEST_DATABASE_URL,CLOUD_OPERATOR_ACCOUNT_ID:actor,
   PGOPTIONS:`-c search_path=${db.schema}`};
  const result=await command(['--environment','test'],env);assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');
  assert.equal(result.stdout.includes('\u202e'),false);assert(result.stdout.includes('\\u202e'));
  const value=JSON.parse(result.stdout);assert.equal(value.environment,'test');assert.equal(value.reports.length,3);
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
   const refused=await command(['--environment','test'],env);
   assert.equal(refused.status,1);
   assert.equal(refused.stdout,'');
   assert.equal((await db.pool.query('SELECT count(*) FROM security_audit_events')).rows[0].count,'2');
  }finally{await db.pool.query('ALTER TABLE security_audit_events DROP CONSTRAINT refuse_report_history');}
  for(const configured of [undefined,randomUUID()]){
   const refused=await command(['--environment','test'],{...env,CLOUD_OPERATOR_ACCOUNT_ID:configured});
   assert.equal(refused.status,1);
   assert.equal(refused.stdout,'');
   assert.match(refused.stderr,/CLOUD_OPERATOR_ACCOUNT_ID/);
  }
  const production=await command(['--environment','production'],env);assert.equal(production.status,0,production.stderr);assert.deepEqual(JSON.parse(production.stdout),{environment:'production',reports:[],groups:[]});
  assert.equal((await db.pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'6');
  let reading:ReturnType<typeof command>|undefined;
  await transaction(db.secondPool,async holder=>{
   await holder.query('SELECT id FROM cloud_accounts WHERE id=$1 FOR UPDATE',[actor]);
   const {rows:[{pid}]}=await holder.query('SELECT pg_backend_pid() AS pid');
   reading=command(['--environment','test'],{...env,PGAPPNAME:db.schema});
   await waitLock(db.pool,db.schema,'SELECT id FROM cloud_accounts',pid);
   await holder.query('DELETE FROM installation_error_reports WHERE installation_id=$1',[otherBox]);
   await holder.query('DELETE FROM installations WHERE id=$1',[otherBox]);
  }).catch(async error=>{await reading;throw error;});
  const afterErasure=await reading!;
  assert.equal(afterErasure.status,1);
  assert.equal(afterErasure.stdout,'');
  assert.equal((await db.pool.query('SELECT count(*) FROM security_audit_events')).rows[0].count,'2');

  await db.pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,received_at,logs,details)
   SELECT $1,('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'test',$2,'staff',1,2,3,'2026-11-07T12:00:00Z','2026-11-07T12:00:00Z',$3,$4
   FROM generate_series(1,101) g`,[installation,'c'.repeat(64),JSON.stringify([{...log,code:'printer.offline'}]),JSON.stringify(details)]);
  let queries=0;
  const counted=new Proxy(db.pool,{get(target,property,receiver){
   if(property==='query')return new Proxy(target.query,{apply(fn,_self,args){queries++;return Reflect.apply(fn,target,args);}});
   return Reflect.get(target,property,receiver);
  }});
  const bounded=await staffProblemReports(counted,'test');assert.equal(queries,2);assert.equal(bounded.reports.length,100);
  assert.equal(bounded.reports[0]!.reportId,'00000000-0000-4000-8000-000000000001');
  assert.equal(bounded.reports[99]!.reportId,'00000000-0000-4000-8000-000000000100');
  assert.deepEqual(bounded.groups,[{code:'printer.offline',version:'1.2.3',automaticOccurrences:'0',staffReports:101}]);
  assert.equal(JSON.stringify(bounded).includes('Synthetic organisation'),false);assert.equal(JSON.stringify(bounded).includes('synthetic-key'),false);
  queries=0;await assert.rejects(staffProblemReports(counted,'unknown' as 'test'));assert.equal(queries,0);
  await db.pool.query('CREATE TABLE read_write_probe(id integer)');
  await db.pool.query('CREATE FUNCTION probe_description(value text) RETURNS text LANGUAGE plpgsql VOLATILE AS $$ BEGIN INSERT INTO read_write_probe VALUES(1); RETURN value; END $$');
  await db.pool.query('ALTER TABLE installation_error_reports RENAME TO stored_error_reports');
  await db.pool.query(`CREATE VIEW installation_error_reports AS SELECT installation_id,operation_id,environment,kind,version_major,version_minor,version_patch,
   reported_at,received_at,logs,details,probe_description(description) AS description,code,occurrences FROM stored_error_reports`);
  const guarded=await command(['--environment','test'],env);assert.equal(guarded.status,1);assert.equal(guarded.stdout,'');
  assert.equal(guarded.stderr,'Staff report read failed. The command needs DATABASE_URL, CLOUD_OPERATOR_ACCOUNT_ID and a current database schema.\n');
  assert.equal((await db.pool.query('SELECT count(*) FROM read_write_probe')).rows[0].count,'0');
  const writableUrl=new URL(env.DATABASE_URL!);writableUrl.searchParams.set('options',`-c search_path=${db.schema} -c default_transaction_read_only=off`);
  const urlGuarded=await command(['--environment','test'],{...env,DATABASE_URL:writableUrl.href});
  assert.equal(urlGuarded.status,1,'database URL options must not disable the read-only session');assert.equal(urlGuarded.stdout,'');
  assert.equal(urlGuarded.stderr,'Staff report read failed. The command needs DATABASE_URL, CLOUD_OPERATOR_ACCOUNT_ID and a current database schema.\n');
  assert.equal((await db.pool.query('SELECT count(*) FROM read_write_probe')).rows[0].count,'0');
 }finally{await db.close();}
});

test('the local reader refuses an implicit environment and extra arguments before connecting',async()=>{
 for(const args of [[],['--environment','staging'],['--environment','test','extra']]){
  const result=await command(args,{...process.env,DATABASE_URL:'postgres://synthetic.invalid/unused'});
  assert.equal(result.status,1);assert.equal(result.stdout,'');assert.equal(result.stderr,'Staff report read failed. The command needs DATABASE_URL, CLOUD_OPERATOR_ACCOUNT_ID and a current database schema.\n');
 }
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
  observation.mark('cli-read');
  const actor=randomUUID();
  await db.pool.query('INSERT INTO cloud_accounts(id) VALUES($1)',[actor]);
  const result=await command(['--environment','test'],{...process.env,DATABASE_URL:process.env.TEST_DATABASE_URL,
   CLOUD_OPERATOR_ACCOUNT_ID:actor,PGOPTIONS:`-c search_path=${db.schema}`});
  assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');const value=JSON.parse(result.stdout);
  assert.equal(value.reports.length,100);assert.equal(value.groups.length,800);
  assert.deepEqual(value.groups.find((g:{code:string})=>g.code==='storage.disk_full'),{code:'storage.disk_full',version:'1.2.3',automaticOccurrences:'200000',staffReports:1});
  assert(value.groups.every((g:{staffReports:number})=>g.staffReports===1));
  assert.equal(value.groups.filter((g:{automaticOccurrences:string})=>g.automaticOccurrences==='0').length,799);
 }finally{observation.mark('cleanup');await db.close();}
 },{signal:t.signal});
});
