import assert from 'node:assert/strict';
import {randomBytes, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Pool} from 'pg';
import {createSession} from '@waitron-cloud/identity';
import {migrate} from '../src/migrate.ts';
import {PasskeyStore} from '../src/passkeys.ts';
import {transaction} from '../src/transaction.ts';
import {migrationRelease} from './fixtures/migration-release.ts';

if (!process.env.TEST_DATABASE_URL) throw new Error('Run through scripts/test-postgres.mjs');

test('Release 117 passkeys survive the upgrade without provider names', async t => {
  const release = await migrationRelease(117);
  const schema = `passkey_upgrade_${randomUUID().replaceAll('-', '')}`;
  const connectionString = process.env.TEST_DATABASE_URL;
  const admin = new Pool({connectionString});
  const pool = new Pool({connectionString, options: `-c search_path=${schema}`});
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
    await release.close();
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await release.migrate(pool);
  const accountId = randomUUID(), id = randomUUID();
  await pool.query('INSERT INTO cloud_accounts (id) VALUES ($1)', [accountId]);
  await pool.query('INSERT INTO cloud_passkey_users (account_id, user_handle) VALUES ($1, $2)', [accountId, randomBytes(32)]);
  await pool.query(`INSERT INTO cloud_passkeys (id, account_id, credential_id, public_key, counter, transports,
    device_type, backed_up, created_at, last_used_at)
    VALUES ($1, $2, 'existing-key', $3, 5, ARRAY['internal'], 'multiDevice', true,
    '2026-10-25T10:00:00Z', '2026-12-01T11:00:00Z')`, [id, accountId, Buffer.from([1, 2, 3])]);
  const ledger = 'SELECT * FROM schema_migrations ORDER BY name';
  const before = (await pool.query(ledger)).rows;
  assert.equal(before.length, 117);
  const [original] = (await pool.query('SELECT to_jsonb(p) AS key FROM cloud_passkeys p')).rows;

  await migrate(pool);

  const after = (await pool.query(ledger)).rows;
  assert.deepEqual(after.slice(0, 117), before);
  assert.deepEqual(after.slice(117).map(row => row.name), ['118_passkey_aaguid.sql','119_operator_search_history.sql','120_private_bug_status.sql','121_menu_blocks.sql','122_contact_messages.sql','123_pairing_replacement.sql','124_pairing_other_business.sql','125_backup_stopped_notice.sql','126_backup_downloads.sql','127_collection_ready_mail.sql','128_practice_backup_keep.sql','129_email_codes.sql','130_backup_cleanup.sql','131_operator_alert_time.sql','134_backup_deletion.sql','135_connection_sends_email.sql','137_cloud_listening.sql','138_venue_mail_choice_gone.sql','139_shared_backup_places.sql','140_replacement_chart.sql','141_live_recovery.sql','142_venue_names.sql','143_weekly_backups.sql','144_release_removed_address.sql','145_source_go_live.sql','146_monthly_backups.sql','147_pending_monthly_copy.sql','148_booking_mail.sql','149_billing_choices.sql','150_first_bills.sql','151_sign_in_device.sql','152_venue_invoice_letters.sql','153_business_added_at.sql','154_go_live_groups.sql','155_one_business.sql']);
  const [retained] = (await pool.query("SELECT to_jsonb(p) - 'aaguid' AS key, aaguid FROM cloud_passkeys p")).rows;
  assert.deepEqual(retained, {...original, aaguid: null});
  const {token} = await transaction(pool, client => createSession(client, accountId));
  const store = new PasskeyStore(pool, {rpName: 'Waitron Cloud', rpId: 'cloud.example.test', origin: 'https://cloud.example.test'});
  assert.deepEqual(await store.list(token), [{id, createdAt: '2026-10-25T10:00:00.000Z',
    lastUsedAt: '2026-12-01T11:00:00.000Z', providerName: null}]);
});
