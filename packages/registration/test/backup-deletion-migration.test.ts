import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Pool} from 'pg';
import {migrate} from '../src/migrate.ts';
import {migrationRelease} from './fixtures/migration-release.ts';

test('release 130 upgrades with no copy ordered, and keeps every earlier email and history kind', async t => {
  const release = await migrationRelease(130), schema = `backup_deletion_upgrade_${randomUUID().replaceAll('-', '')}`;
  const connectionString = process.env.TEST_DATABASE_URL;
  const admin = new Pool({connectionString}), pool = new Pool({connectionString, options: `-c search_path=${schema}`});
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    await release.close();
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await release.migrate(pool);
  const [organisation, business, venue, installation, copy] = Array.from({length: 5}, () => randomUUID());
  await pool.query('INSERT INTO organisations(id) VALUES($1)', [organisation]);
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)', [business, organisation]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')", [venue, organisation, business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'key')", [installation, venue]);
  await pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','place','local')", [venue, installation]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venue]);
  await pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)', [copy, venue, installation]);
  await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,deleting)
    VALUES($1::uuid,$2,$3,1,'snapshot','snapshots/'||$1,repeat('a',64),1,clock_timestamp(),'daily',$1,'{}',true)`, [copy, venue, installation]);
  const checks = async () => Object.fromEntries((await pool.query(`SELECT conname AS name,pg_get_constraintdef(oid) AS rule FROM pg_constraint
    WHERE connamespace=$1::regnamespace AND conname IN('email_outbox_kind_check','email_outbox_notice_token_check','security_audit_events_event_type_check','security_audit_events_subject_kind_check')`, [schema]))
    .rows.map(({name, rule}) => [name, [...rule.matchAll(/'([^']+)'::text/g)].map(match => match[1]).sort()]));
  const point = async () => (await pool.query("SELECT to_jsonb(p)-'ordered_at' AS kept,p.deleting FROM backup_points p")).rows;
  const before = await checks(), kept = await point();

  await migrate(pool);

  assert.deepEqual(await point(), kept.map(row => ({...row, kept: {...row.kept, weekly: false, paris_month: null, paris_only: false, paris_transfer: null, paris_seen: false, paris_recheck: false}})));
  assert.deepEqual((await pool.query('SELECT ordered_at FROM backup_points')).rows, [{ordered_at: null}], 'a mark is not an order');
  assert.match((await pool.query("SELECT indexdef AS rule FROM pg_indexes WHERE schemaname=$1 AND indexname='backup_points_catalogue'", [schema])).rows[0].rule,
    /\(venue_id, captured_at DESC, id DESC\) WHERE \(\(\(NOT deleting\) AND \(deleted_at IS NULL\)\) OR \(ordered_at IS NOT NULL\)\)$/);
  const added = {email_outbox_kind_check: 'backups_deleted', email_outbox_notice_token_check: 'backups_deleted',
    security_audit_events_event_type_check: 'backup.deleted', security_audit_events_subject_kind_check: 'backup'};
  assert.deepEqual(await checks(), Object.fromEntries(Object.entries(added).map(([name, kind]) => [name, [...before[name], kind].sort()])));
});
