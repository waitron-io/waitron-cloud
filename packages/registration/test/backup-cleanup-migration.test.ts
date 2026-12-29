import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Pool} from 'pg';
import {migrate} from '../src/migrate.ts';
import {migrationRelease} from './fixtures/migration-release.ts';

test('release 129 keeps its copies in every state, and only a dated one becomes a practice copy', async t => {
  const release = await migrationRelease(129), schema = `backup_cleanup_upgrade_${randomUUID().replaceAll('-', '')}`;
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
  const [organisation, business, venue, installation] = Array.from({length: 4}, () => randomUUID());
  await pool.query('INSERT INTO organisations(id) VALUES($1)', [organisation]);
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)', [business, organisation]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')", [venue, organisation, business]);
  await pool.query("INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,'key')", [installation, venue]);
  await pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','place','local')", [venue, installation]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venue]);
  const add = async (state?: string) => {
    const id = randomUUID();
    await pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)', [id, venue, installation]);
    if (state) await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules)
      VALUES($1::uuid,$2,$3,1,'snapshot','snapshots/'||$1,repeat('a',64),1,clock_timestamp(),'daily',$1,'{}')`, [id, venue, installation]);
    if (state) await pool.query(`UPDATE backup_points SET ${state} WHERE id=$1`, [id]);
    return id;
  };
  await add();
  for (const state of ["verification='pending'", "verification='verified'", "verification='failed'", 'deleting=true', 'deleting=true,deleted_at=clock_timestamp()']) await add(state);
  const practice = [await add("deleting=true,keep_until=clock_timestamp()+interval '1 day'"), await add("deleting=true,keep_until=clock_timestamp()-interval '1 day'")];
  for (const [kind, status, error] of [['retention', 'failed', 'attempts_exhausted'], ['incoming', 'pending', 'operation_failed']])
    await pool.query('INSERT INTO backup_jobs(kind,venue_id,target_id,status,last_error) VALUES($1,$2,$2,$3,$4)', [kind, venue, status, error]);
  const tables = ['backup_locations', 'backup_captures', 'backup_points', 'backup_jobs'];
  const rows = async () => Object.fromEntries(await Promise.all(tables.map(async table =>
    [table, (await pool.query(`SELECT to_jsonb(r)-ARRAY['cleanup_due','cleanup_allowed','unrecorded_at','practice','ordered_at'] AS kept FROM ${table} r ORDER BY to_jsonb(r)->>'id'`)).rows])));
  const before = await rows();

  await migrate(pool);

  for (const row of before.backup_points) Object.assign(row.kept, {weekly: false, paris_month: null, paris_only: false, paris_transfer: null, paris_seen: false, paris_recheck: false});
  for (const row of before.backup_captures) Object.assign(row.kept, {weekly: null, discard_snapshot: false});
  assert.deepEqual(await rows(), before);
  assert.deepEqual((await pool.query('SELECT id FROM backup_points WHERE practice ORDER BY id')).rows.map(row => row.id), practice.sort());
  assert.deepEqual((await pool.query('SELECT cleanup_due,cleanup_allowed FROM backup_locations')).rows, [{cleanup_due: null, cleanup_allowed: null}]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM backup_captures WHERE unrecorded_at IS NOT NULL')).rows[0].n, 0);
  for (const error of ['no_checked_copy', 'storage_refused', 'operation_failed', null]) await pool.query('UPDATE backup_jobs SET last_error=$1', [error]);
  await assert.rejects(pool.query("UPDATE backup_jobs SET last_error='anything else'"), {constraint: 'backup_jobs_last_error_check'});
});
