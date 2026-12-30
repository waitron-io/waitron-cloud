import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setImmediate} from 'node:timers/promises';
import {test} from 'node:test';
import {Pool} from 'pg';
import {migrate,migrationNames} from '../src/migrate.ts';
import {migrationRelease} from './fixtures/migration-release.ts';

const added=['billing_allowance_versions','billing_allowance_reservations','remote_traffic_processes','remote_traffic_samples','remote_traffic_coverage','remote_traffic_reports'];
async function fixture(){
 const schema='allowance_upgrade_'+randomUUID().replaceAll('-',''),admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
 const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`,application_name:schema}),old=await migrationRelease(47);
 try{
  await admin.query(`CREATE SCHEMA ${schema}`);await old.migrate(pool);
  await pool.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[randomUUID(),'retained allowance predecessor']);
  const names=(await pool.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename')).rows.map(r=>r.tablename as string);
  const prior:Record<string,unknown>={};for(const name of names)prior[name]=(await pool.query(`SELECT to_jsonb(t) AS row FROM "${name}" t ORDER BY ${name==='schema_migrations'?'name':'to_jsonb(t)::text'}`)).rows;
  return {schema,admin,pool,old,prior,async close(){await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();await old.close();}};
 }catch(error){await pool.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();await old.close();throw error;}
}

test('allowance upgrade preserves every prior ledger row',async()=>{
 const f=await fixture();try{
  assert.equal((f.prior.schema_migrations as unknown[]).length,47);
  for(const name of f.old.names)assert.deepEqual(await readFile(new URL('../migrations/'+name,import.meta.url)),await readFile(f.old.root+'/packages/registration/migrations/'+name),name);
  await Promise.all([migrate(f.pool),migrate(f.pool)]);
  const ledger=(await f.pool.query('SELECT to_jsonb(t) AS row FROM schema_migrations t ORDER BY name')).rows;
  assert.equal(ledger.length,145,'the current migration retains allowances and appends SES persistence and handoff mapping');
  assert.deepEqual(ledger.slice(0,47),f.prior.schema_migrations);
  assert.equal(ledger[48].row.name,'049_ses_feedback.sql');assert.equal(ledger[47].row.name,'048_billing_allowances_traffic.sql');assert.equal(migrationNames.at(47),'048_billing_allowances_traffic.sql');assert.equal(migrationNames.at(48),'049_ses_feedback.sql');assert.equal(migrationNames.at(49),'050_mail_legacy_suppression_scopes.sql');assert.equal(migrationNames.at(50),'051_mail_suppression_reconciliation.sql');assert.equal(migrationNames.at(51),'052_box_error_reports.sql');assert.equal(migrationNames.at(52),'053_country_flow_authority.sql');assert.equal(migrationNames.at(53),'054_staff_problem_reports.sql');assert.equal(migrationNames.at(54),'055_billing_method_setups.sql');assert.equal(migrationNames.at(55),'056_sign_in_checks.sql');assert.equal(migrationNames.at(56),'057_recognised_browsers.sql');assert.equal(migrationNames.at(57),'058_account_recovery_codes.sql');assert.equal(migrationNames.at(58),'059_account_action_proof.sql');assert.equal(migrationNames.at(59),'060_account_email_changes.sql');assert.equal(migrationNames.at(60),'061_connection_action_proof.sql');assert.equal(migrationNames.at(61),'062_billing_method_action_proof.sql');assert.equal(migrationNames.at(62),'063_recovery_action_proof.sql');assert.equal(migrationNames.at(63),'064_cloud_pairing_v2.sql');assert.equal(migrationNames.at(64),'065_guest_menus.sql');assert.equal(migrationNames.at(65),'066_guest_menu_languages.sql');
  // Migration 135 drops these; every other prior table stays.
  for(const name of ['relay_account_policies','relay_grants','relay_policies']){
   assert.deepEqual(f.prior[name],[],name);delete f.prior[name];
   assert.equal((await f.pool.query('SELECT to_regclass($1) AS relation',[name])).rows[0].relation,null,name);
  }
  for(const [name,before] of Object.entries(f.prior))if(name!=='schema_migrations')assert.deepEqual((await f.pool.query(`SELECT to_jsonb(t) AS row FROM "${name}" t ORDER BY to_jsonb(t)::text`)).rows,before,name);
  for(const name of added)assert.equal((await f.pool.query(`SELECT count(*) FROM ${name}`)).rows[0].count,'0',name);
  await migrate(f.pool);assert.deepEqual((await f.pool.query('SELECT to_jsonb(t) AS row FROM schema_migrations t ORDER BY name')).rows,ledger);
  await assert.rejects(f.old.migrate(f.pool),/schema_incompatible/);
 }finally{await f.close();}
});

test('interrupted allowance migration rolls back and retries once',async()=>{
 const f=await fixture(),blocker=await f.pool.connect();let pending:Promise<unknown>|undefined;
 try{
  assert.equal(migrationNames.at(47),'048_billing_allowances_traffic.sql');assert.equal(migrationNames.at(48),'049_ses_feedback.sql');assert.equal(migrationNames.at(49),'050_mail_legacy_suppression_scopes.sql');assert.equal(migrationNames.at(50),'051_mail_suppression_reconciliation.sql','the interrupted candidate must contain the actual allowance migration');assert.equal(migrationNames.at(51),'052_box_error_reports.sql');assert.equal(migrationNames.at(52),'053_country_flow_authority.sql');assert.equal(migrationNames.at(53),'054_staff_problem_reports.sql');assert.equal(migrationNames.at(54),'055_billing_method_setups.sql');assert.equal(migrationNames.at(55),'056_sign_in_checks.sql');assert.equal(migrationNames.at(56),'057_recognised_browsers.sql');assert.equal(migrationNames.at(57),'058_account_recovery_codes.sql');assert.equal(migrationNames.at(58),'059_account_action_proof.sql');assert.equal(migrationNames.at(59),'060_account_email_changes.sql');assert.equal(migrationNames.at(60),'061_connection_action_proof.sql');assert.equal(migrationNames.at(61),'062_billing_method_action_proof.sql');assert.equal(migrationNames.at(62),'063_recovery_action_proof.sql');assert.equal(migrationNames.at(63),'064_cloud_pairing_v2.sql');assert.equal(migrationNames.at(64),'065_guest_menus.sql');assert.equal(migrationNames.at(65),'066_guest_menu_languages.sql');
  await blocker.query('BEGIN');await blocker.query('LOCK TABLE schema_migrations IN SHARE MODE');
  const blockerPid=Number((await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  pending=migrate(f.pool).then(()=>({ok:true}),error=>({error}));let target:number|undefined;const until=performance.now()+5000;
  do{
   const row=(await f.admin.query("SELECT pid FROM pg_stat_activity WHERE application_name=$1 AND query LIKE 'INSERT INTO schema_migrations%' AND $2=ANY(pg_blocking_pids(pid))",[f.schema,blockerPid])).rows[0];
   if(row){target=Number(row.pid);break;}await setImmediate();
  }while(performance.now()<until);
  assert.ok(target,'the owned migration backend must reach its blocked ledger insert');
  assert.equal((await f.admin.query('SELECT pg_terminate_backend($1) AS stopped',[target])).rows[0].stopped,true);
  const stopped=await pending;assert.ok(stopped&&typeof stopped==='object'&&'error' in stopped);
  await blocker.query('ROLLBACK');
  for(const name of added)assert.equal((await f.pool.query('SELECT to_regclass($1) AS relation',[name])).rows[0].relation,null,name);
  assert.deepEqual((await f.pool.query('SELECT to_jsonb(t) AS row FROM schema_migrations t ORDER BY name')).rows,f.prior.schema_migrations);
  await Promise.all([migrate(f.pool),migrate(f.pool)]);const ledger=(await f.pool.query('SELECT to_jsonb(t) AS row FROM schema_migrations t ORDER BY name')).rows;
  assert.equal(ledger.length,145);assert.deepEqual(ledger.slice(0,47),f.prior.schema_migrations);
  await migrate(f.pool);assert.deepEqual((await f.pool.query('SELECT to_jsonb(t) AS row FROM schema_migrations t ORDER BY name')).rows,ledger);
 }finally{await blocker.query('ROLLBACK');blocker.release();await pending;await f.close();}
});
