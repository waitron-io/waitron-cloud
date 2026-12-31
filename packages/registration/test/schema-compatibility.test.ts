import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import * as migrations from '../src/migrate.ts';
const schema=`schema_gate_${randomUUID().replaceAll('-','')}`;
const admin=new Pool({connectionString:process.env.TEST_DATABASE_URL});
const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
before(async()=>{await admin.query(`CREATE SCHEMA ${schema}`);await migrations.migrate(pool);});
after(async()=>{await pool.end();await admin.query(`DROP SCHEMA ${schema} CASCADE`);await admin.end();});
test('migration refuses a newer release ledger without writing',async()=>{
 await pool.query("INSERT INTO schema_migrations(name,digest) VALUES('999_future.sql','future')");
 const before=(await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
 try{await assert.rejects(migrations.migrate(pool),/schema_incompatible/);assert.deepEqual((await pool.query('SELECT * FROM schema_migrations ORDER BY name')).rows,before);}
 finally{await pool.query("DELETE FROM schema_migrations WHERE name='999_future.sql'");}
});
test('target verification release checks every applied SQL digest',async()=>{
 const {checkConsumerSchema}=await import(new URL('../../../deploy/local-stack/runtime.mjs',import.meta.url).href);
 const root=new URL('../../../',import.meta.url).pathname;
 assert.equal(migrations.migrationNames.at(45),'046_venue_service_authority.sql');
 assert.equal(migrations.migrationNames.at(46),'047_data_lifecycle.sql');assert.equal(migrations.migrationNames.at(47),'048_billing_allowances_traffic.sql');assert.equal(migrations.migrationNames.at(48),'049_ses_feedback.sql');assert.equal(migrations.migrationNames.at(49),'050_mail_legacy_suppression_scopes.sql');assert.equal(migrations.migrationNames.at(50),'051_mail_suppression_reconciliation.sql');assert.equal(migrations.migrationNames.at(51),'052_box_error_reports.sql');assert.equal(migrations.migrationNames.at(52),'053_country_flow_authority.sql');assert.equal(migrations.migrationNames.at(53),'054_staff_problem_reports.sql');assert.equal(migrations.migrationNames.at(54),'055_billing_method_setups.sql');assert.equal(migrations.migrationNames.at(55),'056_sign_in_checks.sql');assert.equal(migrations.migrationNames.at(56),'057_recognised_browsers.sql');assert.equal(migrations.migrationNames.at(57),'058_account_recovery_codes.sql');assert.equal(migrations.migrationNames.at(58),'059_account_action_proof.sql');assert.equal(migrations.migrationNames.at(59),'060_account_email_changes.sql');assert.equal(migrations.migrationNames.at(60),'061_connection_action_proof.sql');assert.equal(migrations.migrationNames.at(61),'062_billing_method_action_proof.sql');assert.equal(migrations.migrationNames.at(62),'063_recovery_action_proof.sql');assert.equal(migrations.migrationNames.at(63),'064_cloud_pairing_v2.sql');assert.equal(migrations.migrationNames.at(64),'065_guest_menus.sql');assert.equal(migrations.migrationNames.at(65),'066_guest_menu_languages.sql');
 assert.equal(migrations.migrationNames[44],'045_billing_store.sql');assert.equal(migrations.migrationNames[43],'044_remote_forward_observations.sql');
 assert.equal(migrations.migrationNames[42],'043_backup_target_verification.sql');
 const row=(await pool.query("SELECT * FROM schema_migrations WHERE name='043_backup_target_verification.sql'")).rows[0];
 assert.ok(row);
 await checkConsumerSchema(pool,root);
 try{
  await pool.query("UPDATE schema_migrations SET digest='tampered' WHERE name='043_backup_target_verification.sql'");
  await assert.rejects(migrations.migrate(pool),/Applied migration has changed/);
  await assert.rejects(checkConsumerSchema(pool,root),/schema_incompatible/);
 }finally{await pool.query('UPDATE schema_migrations SET digest=$2 WHERE name=$1',[row.name,row.digest]);}
 await checkConsumerSchema(pool,root);
});

test('lifecycle upgrade preserves the full previous ledger and rejects changed applied SQL',async()=>{
 const name=`lifecycle_upgrade_${randomUUID().replaceAll('-','')}`;
 const p=new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${name}`});
 const previous=await mkdtemp(join(tmpdir(),'lifecycle-previous-manifest-'));
 const {checkConsumerSchema}=await import(new URL('../../../deploy/local-stack/runtime.mjs',import.meta.url).href);
 const {hasReleaseMigrationCount}=await import(new URL('../../../scripts/database-recovery-migrations.mjs',import.meta.url).href);
 try{
  await admin.query(`CREATE SCHEMA ${name}`);
  await p.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
  const priorNames=migrations.migrationNames.slice(0,46);
  await mkdir(join(previous,'packages/registration/src'),{recursive:true});
  await mkdir(join(previous,'packages/registration/migrations'));
  await writeFile(join(previous,'packages/registration/src/migrate.ts'),'export const migrationNames='+JSON.stringify(priorNames)+';');
  for(const entry of priorNames){
   const sql=await readFile(new URL('../migrations/'+entry,import.meta.url),'utf8');
   await p.query(sql);await p.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)',[entry,createHash('sha256').update(sql).digest('hex')]);
   await writeFile(join(previous,'packages/registration/migrations',entry),sql);
  }
  const venue=randomUUID(),business=randomUUID(),org=randomUUID();
  await p.query('INSERT INTO organisations(id) VALUES($1)',[org]);
  await p.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)',[business,org]);
  await p.query("INSERT INTO venues(id,organisation_id,legal_business_id,local_venue_id,environment) VALUES($1,$2,$3,$1,'test')",[venue,org,business]);
  await p.query('INSERT INTO billing_businesses(organisation_id,legal_business_id) VALUES($1,$2)',[org,business]);
  await p.query('INSERT INTO billing_venues(organisation_id,legal_business_id,venue_id) VALUES($1,$2,$3)',[org,business,venue]);
  const ledger=(await p.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  const venues=(await p.query('SELECT * FROM venues')).rows;
  await checkConsumerSchema(p,previous);
  assert.equal(hasReleaseMigrationCount('45'),false);assert.equal(hasReleaseMigrationCount('46'),false);
  await Promise.all([migrations.migrate(p),migrations.migrate(p)]);await migrations.migrate(p);
  const rows=(await p.query('SELECT * FROM schema_migrations ORDER BY name')).rows;
  assert.deepEqual((await p.query('SELECT plan_chosen FROM billing_venues WHERE venue_id=$1',[venue])).rows,[{plan_chosen:false}]);
  assert.equal(rows.length,152);assert.equal(rows[77].name,'078_installation_portal_removal.sql');assert.equal(rows[46].name,'047_data_lifecycle.sql');assert.equal(rows[47].name,'048_billing_allowances_traffic.sql');assert.deepEqual(rows.slice(0,46),ledger);
  for(const v of venues){delete v.local_venue_id;v.display_name=null;v.setup_address=null;v.waitron_mail_reply_to=null;v.waitron_mail_from=null;v.waitron_mail_dns_token=null;v.venue_kind=null;v.demo_account_id=null;v.demo_expires_at=null;v.relay_stopped_at=null;v.went_live_at=null;v.invoice_letters=null;v.invoice_letters_tax_number=null;}
  assert.deepEqual((await p.query('SELECT * FROM venues')).rows,venues);
  assert.equal((await p.query('SELECT count(*) FROM data_lifecycles')).rows[0].count,'0');
  assert.equal(hasReleaseMigrationCount('47'),false);assert.equal(hasReleaseMigrationCount('48'),false);assert.equal(hasReleaseMigrationCount('49'),false);assert.equal(hasReleaseMigrationCount('50'),false);assert.equal(hasReleaseMigrationCount('51'),false);assert.equal(hasReleaseMigrationCount('52'),false);assert.equal(hasReleaseMigrationCount('53'),false);assert.equal(hasReleaseMigrationCount('54'),false);assert.equal(hasReleaseMigrationCount('55'),false);assert.equal(hasReleaseMigrationCount('56'),false);assert.equal(hasReleaseMigrationCount('57'),false);assert.equal(hasReleaseMigrationCount('58'),false);assert.equal(hasReleaseMigrationCount('59'),false);assert.equal(hasReleaseMigrationCount('60'),false);assert.equal(hasReleaseMigrationCount('61'),false);assert.equal(hasReleaseMigrationCount('62'),false);assert.equal(hasReleaseMigrationCount('63'),false);assert.equal(hasReleaseMigrationCount('64'),false);assert.equal(hasReleaseMigrationCount('65'),false);assert.equal(hasReleaseMigrationCount('66'),false);assert.equal(hasReleaseMigrationCount('67'),false);assert.equal(hasReleaseMigrationCount('68'),false);assert.equal(hasReleaseMigrationCount('69'),false);assert.equal(hasReleaseMigrationCount('70'),false);assert.equal(hasReleaseMigrationCount('71'),false);assert.equal(hasReleaseMigrationCount('72'),false);assert.equal(hasReleaseMigrationCount('73'),false);assert.equal(hasReleaseMigrationCount('74'),false);assert.equal(hasReleaseMigrationCount('75'),false);assert.equal(hasReleaseMigrationCount('76'),false);assert.equal(hasReleaseMigrationCount('77'),false);assert.equal(hasReleaseMigrationCount('78'),false);assert.equal(hasReleaseMigrationCount('79'),false);assert.equal(hasReleaseMigrationCount('80'),false);assert.equal(hasReleaseMigrationCount('81'),false);assert.equal(hasReleaseMigrationCount('82'),false);assert.equal(hasReleaseMigrationCount('83'),false);assert.equal(hasReleaseMigrationCount('84'),false);assert.equal(hasReleaseMigrationCount('85'),false);assert.equal(hasReleaseMigrationCount('86'),false);assert.equal(hasReleaseMigrationCount('87'),false);assert.equal(hasReleaseMigrationCount('88'),false);assert.equal(hasReleaseMigrationCount('89'),false);assert.equal(hasReleaseMigrationCount('90'),false);assert.equal(hasReleaseMigrationCount('91'),false);assert.equal(hasReleaseMigrationCount('92'),false);assert.equal(hasReleaseMigrationCount('93'),false);assert.equal(hasReleaseMigrationCount('94'),false);assert.equal(hasReleaseMigrationCount('95'),false);assert.equal(hasReleaseMigrationCount('96'),false);assert.equal(hasReleaseMigrationCount('97'),false);assert.equal(hasReleaseMigrationCount('98'),false);assert.equal(hasReleaseMigrationCount('99'),false);assert.equal(hasReleaseMigrationCount('100'),false);assert.equal(hasReleaseMigrationCount('101'),false);assert.equal(hasReleaseMigrationCount('102'),false);assert.equal(hasReleaseMigrationCount('103'),false);assert.equal(hasReleaseMigrationCount('104'),false);assert.equal(hasReleaseMigrationCount('105'),false);assert.equal(hasReleaseMigrationCount('106'),false);assert.equal(hasReleaseMigrationCount('107'),false);assert.equal(hasReleaseMigrationCount('108'),false);assert.equal(hasReleaseMigrationCount('109'),false);assert.equal(hasReleaseMigrationCount('110'),false);assert.equal(hasReleaseMigrationCount('111'),false);assert.equal(hasReleaseMigrationCount('112'),false);assert.equal(hasReleaseMigrationCount('113'),false);assert.equal(hasReleaseMigrationCount('114'),false);assert.equal(hasReleaseMigrationCount('115'),false);assert.equal(hasReleaseMigrationCount('116'),false);assert.equal(hasReleaseMigrationCount('117'),false);assert.equal(hasReleaseMigrationCount('118'),false);assert.equal(hasReleaseMigrationCount('119'),false);assert.equal(hasReleaseMigrationCount('120'),false);assert.equal(hasReleaseMigrationCount('121'),false);assert.equal(hasReleaseMigrationCount('122'),false);assert.equal(hasReleaseMigrationCount('123'),false);assert.equal(hasReleaseMigrationCount('124'),false);assert.equal(hasReleaseMigrationCount('125'),false);assert.equal(hasReleaseMigrationCount('126'),false);assert.equal(hasReleaseMigrationCount('127'),false);assert.equal(hasReleaseMigrationCount('128'),false);assert.equal(hasReleaseMigrationCount('129'),false);assert.equal(hasReleaseMigrationCount('130'),false);assert.equal(hasReleaseMigrationCount('131'),false);assert.equal(hasReleaseMigrationCount('132'),false);assert.equal(hasReleaseMigrationCount('133'),false);assert.equal(hasReleaseMigrationCount('134'),false);assert.equal(hasReleaseMigrationCount('135'),false);assert.equal(hasReleaseMigrationCount('136'),false);assert.equal(hasReleaseMigrationCount('137'),false);assert.equal(hasReleaseMigrationCount('138'),false);assert.equal(hasReleaseMigrationCount('139'),false);assert.equal(hasReleaseMigrationCount('140'),false);assert.equal(hasReleaseMigrationCount('141'),false);assert.equal(hasReleaseMigrationCount('142'),false);assert.equal(hasReleaseMigrationCount('143'),false);assert.equal(hasReleaseMigrationCount('144'),false);assert.equal(hasReleaseMigrationCount('145'),false);assert.equal(hasReleaseMigrationCount('146'),false);assert.equal(hasReleaseMigrationCount('147'),false);assert.equal(hasReleaseMigrationCount('148'),false);assert.equal(hasReleaseMigrationCount('149'),false);assert.equal(hasReleaseMigrationCount('150'),false);assert.equal(hasReleaseMigrationCount('151'),false);assert.equal(hasReleaseMigrationCount('152'),true);
  await assert.rejects(checkConsumerSchema(p,previous),/schema_incompatible/);
  await checkConsumerSchema(p,new URL('../../../',import.meta.url).pathname);
  const applied=rows[46]!;
  await p.query("UPDATE schema_migrations SET digest='tampered' WHERE name='047_data_lifecycle.sql'");
  await assert.rejects(migrations.migrate(p),/Applied migration has changed: 047_data_lifecycle.sql/);
  await assert.rejects(checkConsumerSchema(p,new URL('../../../',import.meta.url).pathname),/schema_incompatible/);
  await p.query('UPDATE schema_migrations SET digest=$2 WHERE name=$1',[applied.name,applied.digest]);
  await migrations.migrate(p);await checkConsumerSchema(p,new URL('../../../',import.meta.url).pathname);
 }finally{await p.end();await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);await rm(previous,{recursive:true,force:true});}
});


test('menu retirement strips saved copies and preserves live sharing blocks on upgrade', async () => {
  const name = `menu_upgrade_${randomUUID().replaceAll('-', '')}`;
  const old = new Pool({ connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${name}` });
  try {
    await admin.query(`CREATE SCHEMA ${name}`);
    await old.query('CREATE TABLE schema_migrations(name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())');
    const priorNames = migrations.migrationNames.slice(0, 97);
    assert.equal(priorNames.at(-1), '097_cloud_country_release.sql');
    for (const entry of priorNames) {
      const sql = await readFile(new URL(`../migrations/${entry}`, import.meta.url), 'utf8');
      await old.query(sql);
      await old.query('INSERT INTO schema_migrations(name,digest) VALUES($1,$2)', [entry, createHash('sha256').update(sql).digest('hex')]);
    }

    const organisation = randomUUID(), business = randomUUID();
    const current = randomUUID(), off = randomUUID(), blocked = randomUUID(), installation = randomUUID();
    await old.query('INSERT INTO organisations(id) VALUES($1)', [organisation]);
    await old.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)', [business, organisation]);
    await old.query(`INSERT INTO venues(id,organisation_id,legal_business_id,environment)
      VALUES ($1,$4,$5,'test'),($2,$4,$5,'test'),($3,$4,$5,'test')`, [current, off, blocked, organisation, business]);
    await old.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'synthetic-menu-key')", [installation, current]);
    await old.query(`INSERT INTO guest_menus(venue_id,revision,state,source_installation_id,body_sha256,default_language,received_at,pages)
      VALUES ($1,2,'current',$4,$5,'en',now(),'{"en":"<h1>Synthetic menu</h1>"}'),
        ($2,3,'off',NULL,NULL,NULL,NULL,NULL),($3,4,'blocked',NULL,NULL,NULL,NULL,NULL)`,
      [current, off, blocked, installation, 'a'.repeat(64)]);

    await migrations.migrate(old);

    assert.deepEqual((await old.query('SELECT * FROM guest_menus ORDER BY revision')).rows, [
      { venue_id: current, revision: '2', state: 'off' },
      { venue_id: off, revision: '3', state: 'off' },
      { venue_id: blocked, revision: '4', state: 'blocked' },
    ]);
    await assert.rejects(old.query("UPDATE guest_menus SET state='current' WHERE venue_id=$1", [current]), { constraint: 'guest_menus_state_check' });
  } finally {
    await old.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
  }
});
