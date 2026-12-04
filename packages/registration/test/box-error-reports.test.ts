import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {Pool} from 'pg';
import {migrate,migrationNames} from '../src/migrate.ts';

test('migration 052 preserves populated release51 and every applied SQL digest across retries',async()=>{
 assert.equal(migrationNames[51],'052_box_error_reports.sql');
 const schema='error_upgrade_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);
  await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
  for(const name of migrationNames.slice(0,51)){
   const sql=await readFile(new URL('../migrations/'+name,import.meta.url),'utf8');await pool.query(sql);
   await pool.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[name,createHash('sha256').update(sql).digest('hex')]);
  }
  const id=randomUUID();await pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[id,'Synthetic preserved organisation']);
  const before=(await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  await Promise.all([migrate(pool),migrate(pool)]);await migrate(pool);
  const after=(await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  assert.deepEqual(after.slice(0,51),before);assert.equal(after[51].name,'052_box_error_reports.sql');
  assert.equal((await pool.query('SELECT name FROM organisations WHERE id=$1',[id])).rows[0].name,'Synthetic preserved organisation');
  assert.equal((await pool.query('SELECT count(*) FROM installation_error_reports')).rows[0].count,'0');
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});

test('automatic receipt columns must be paired and belong to an automatic test report',async()=>{
 const schema='automatic_receipt_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);
  await migrate(pool);
  const [organisation,legalBusiness,venue,installation,operation,owner]=Array.from({length:6},()=>randomUUID());
  await pool.query("INSERT INTO organisations(id,name) VALUES($1,'Synthetic organisation')",[organisation]);
  await pool.query("INSERT INTO legal_businesses(id,organisation_id,name,country_code) VALUES($1,$2,'Synthetic business','ES')",[legalBusiness,organisation]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",[venue,organisation,legalBusiness]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-key')",[installation,venue]);
  await pool.query(`INSERT INTO installation_error_reports(installation_id,operation_id,environment,digest,code,source,
   version_major,version_minor,version_patch,reported_at,occurrences,logs)
   VALUES($1,$2,'test',repeat('a',64),'storage.disk_full','disk.ts#write',1,2,3,clock_timestamp(),1,'[]')`,[installation,operation]);
  await pool.query("UPDATE installation_error_reports SET automatic_receipt_owner_id=$1,automatic_report_body='{}'",[owner]);
  for(const change of [
   'automatic_receipt_owner_id=NULL','automatic_report_body=NULL',"environment='production'",
   "kind='staff',code=NULL,source=NULL,occurrences=NULL,details='{}'",
  ])await assert.rejects(pool.query(`UPDATE installation_error_reports SET ${change}`),{code:'23514',constraint:'installation_error_reports_automatic_receipt'});
 }finally{await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
});
