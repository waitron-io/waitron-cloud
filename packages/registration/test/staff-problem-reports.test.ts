import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Pool} from 'pg';
import {migrate,migrationNames} from '../src/migrate.ts';

async function applyPriorMigrations(pool:Pool,count:number){
 await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
 for(const name of migrationNames.slice(0,count)){
  const sql=await readFile(new URL('../migrations/'+name,import.meta.url),'utf8');
  await pool.query(sql);
  await pool.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
 }
}

test('staff migration preserves populated automatic reports and applied digests across concurrent retries',async()=>{
 assert.equal(migrationNames[52],'053_country_flow_authority.sql');assert.equal(migrationNames[53],'054_staff_problem_reports.sql');
 const schema='staff_upgrade_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);
  await applyPriorMigrations(pool,53);
  const org=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID(),operation=randomUUID();
  await pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic preserved organisation')",[org]);
  await pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Synthetic business','ES')",[business,org]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,local_venue_id,environment) VALUES($1,$2,$3,$1,'test')",[venue,org,business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[installation,venue]);
  await pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,version_major,version_minor,version_patch,reported_at,occurrences,logs)
   VALUES($1,$2,'test',$3,'storage.disk_full','packages/storage/src/archive.ts#write',1,2,3,'2026-11-01T12:00:00Z',5,'[]')`,[installation,operation,'a'.repeat(64)]);
  const before=(await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows,prior=(await pool.query('SELECT * FROM installation_error_reports')).rows[0];
  await Promise.all([migrate(pool),migrate(pool)]);await migrate(pool);
  const after=(await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  assert.deepEqual(after.slice(0,53),before);assert.equal(after[52].name,'053_country_flow_authority.sql');assert.equal(after[53].name,'054_staff_problem_reports.sql');assert.equal(after.length,126);assert.equal(after[58].name,'059_account_action_proof.sql');assert.equal(after[59].name,'060_account_email_changes.sql');assert.equal(after[60].name,'061_connection_action_proof.sql');
  assert.deepEqual((await pool.query('SELECT * FROM installation_error_reports')).rows,[{...prior,kind:'automatic',details:null,description:null,description_operation_id:null,description_digest:null,staff_receipt_owner_id:null,staff_report_body:null,staff_description_body:null,staff_description_at:null,bug_issue_repository:null,bug_issue_number:null,bug_status:null,fixed_version:null,automatic_receipt_owner_id:null,automatic_report_body:null}]);
  await assert.rejects(pool.query("UPDATE installation_error_reports SET bug_issue_repository='clintongormley/waitron',bug_issue_number=17,bug_status='open'"),{code:'23514'});
  for(const change of ["code=NULL","occurrences=NULL","details='{}'::jsonb","description='Private text'","kind='staff'","kind='other'"]){
   await assert.rejects(pool.query('UPDATE installation_error_reports SET '+change),(error:unknown)=>(error as {code?:string}).code==='23514');
  }
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});

test('Sent reports upgrade dates existing owners without exposing legacy staff reports',async()=>{
 const schema='sent_reports_upgrade_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);
  await applyPriorMigrations(pool,82);
  const owner=randomUUID(),member=randomUUID(),org=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID();
  await pool.query('INSERT INTO cloud_accounts(id) VALUES($1),($2)',[owner,member]);
  await pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic group')",[org]);
  await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,is_owner) VALUES($1,$3,true),($2,$3,false)',[owner,member,org]);
  await pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Synthetic business','ES')",[business,org]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,org,business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[installation,venue]);
  await pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,version_minor,version_patch,reported_at,logs,details,description)
   VALUES($1,$2,'test',repeat('a',64),'staff',1,2,3,'2026-11-01T12:00:00Z','[]','{}','Legacy text')`,[installation,randomUUID()]);
  const before=(await pool.query('SELECT name,digest FROM schema_migrations ORDER BY name')).rows;
  const start=(await pool.query('SELECT clock_timestamp()::text AS at')).rows[0].at;
  await migrate(pool);
  const end=(await pool.query('SELECT clock_timestamp()::text AS at')).rows[0].at;
  const membership=await pool.query(`SELECT (to_jsonb(m)->>'owner_since')::timestamptz BETWEEN $1::timestamptz AND $2::timestamptz AS dated, is_owner
   FROM organisation_memberships m ORDER BY is_owner DESC`,[start,end]);
  assert.deepEqual(membership.rows,[{dated:true,is_owner:true},{dated:null,is_owner:false}]);
  const result=(await pool.query('SELECT * FROM installation_error_reports')).rows[0];
  assert.equal(result.description,'Legacy text');
  assert.equal(result.staff_report_body,null);
  assert.equal(result.staff_receipt_owner_id,null);
  assert.equal(result.staff_description_body,null);
  assert.equal(result.staff_description_at,null);
  const status = () => pool.query('SELECT bug_issue_repository,bug_issue_number,bug_status,fixed_version FROM installation_error_reports');
  assert.deepEqual((await status()).rows,[{bug_issue_repository:null,bug_issue_number:null,bug_status:null,fixed_version:null}]);
  const link = (repository:string|null,issue:number|null,state:string|null,fixedVersion:string|null,environment='test') =>
   pool.query('UPDATE installation_error_reports SET bug_issue_repository=$1,bug_issue_number=$2,bug_status=$3,fixed_version=$4,environment=$5',
    [repository,issue,state,fixedVersion,environment]);
  const repo='clintongormley/waitron';
  for(const [repository,issue,state,version,environment] of [
   [null,17,'open',null], [repo,null,'open',null], [repo,17,null,null], [null,null,null,'1.2.4'],
   ['other/project',17,'open',null], [repo,0,'open',null], [repo,17,'closed',null],
   [repo,17,'open',null,'production'], [null,null,'open',null,'production'],
   [repo,17,'fixed',null], [repo,17,'in_progress','1.2.4'],
  ] as const) await assert.rejects(link(repository,issue,state,version,environment),{code:'23514'});
  await link(null,null,'in_progress',null);
  assert.deepEqual((await status()).rows,[{bug_issue_repository:null,bug_issue_number:null,bug_status:'in_progress',fixed_version:null}]);
  await link(repo,17,'in_progress',null);
  await link('waitron-io/waitron-cloud',18,'fixed','1.2.4');
  assert.deepEqual((await status()).rows,[{bug_issue_repository:'waitron-io/waitron-cloud',bug_issue_number:18,bug_status:'fixed',fixed_version:'1.2.4'}]);

  const after=(await pool.query('SELECT name,digest FROM schema_migrations ORDER BY name')).rows;
  assert.deepEqual(after.slice(0,82),before);
  assert.equal(after.length,126);
  assert.equal(after.at(82)?.name,'083_sent_report_bodies.sql');assert.equal(after.at(83)?.name,'084_venue_snapshot_recovery.sql');assert.equal(after.at(84)?.name,'085_address_lookup.sql');assert.equal(after.at(85)?.name,'086_operator_venues.sql');assert.equal(after.at(86)?.name,'087_venue_mail_sender.sql');
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});

test('private bug status upgrade keeps a saved GitHub link and an unlinked report',async()=>{
 const schema='private_status_upgrade_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);
  await applyPriorMigrations(pool,119);
  const org=randomUUID(),business=randomUUID(),venue=randomUUID(),installation=randomUUID();
  const linked=randomUUID(),unlinked=randomUUID();
  await pool.query('INSERT INTO organisations(id) VALUES($1)',[org]);
  await pool.query("INSERT INTO legal_businesses(id,organisation_id,country_code) VALUES($1,$2,'ES')",[business,org]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,org,business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[installation,venue]);
  await pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,kind,version_major,
   version_minor,version_patch,reported_at,logs,details,bug_issue_repository,bug_issue_number,bug_status,fixed_version)
   VALUES($1,$2,'test',repeat('a',64),'staff',1,2,3,clock_timestamp(),'[]','{}','waitron-io/waitron-cloud',18,'fixed','1.2.4'),
         ($1,$3,'test',repeat('b',64),'staff',1,2,3,clock_timestamp(),'[]','{}',NULL,NULL,NULL,NULL)`,[installation,linked,unlinked]);
  const rows=async()=>(await pool.query('SELECT * FROM installation_error_reports ORDER BY operation_id')).rows;
  const before=await rows();
  assert.equal(before.length,2);
  await migrate(pool);
  assert.deepEqual(await rows(),before);
  await pool.query("UPDATE installation_error_reports SET bug_status='in_progress' WHERE operation_id=$1",[unlinked]);
  assert.deepEqual(await rows(),before.map(row=>row.operation_id===unlinked?{...row,bug_status:'in_progress'}:row));
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});
