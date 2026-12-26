import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {Pool} from 'pg';
import {EmailOutbox} from '../src/index.ts';
import {migrate} from '../src/migrate.ts';
import {transaction} from '../src/transaction.ts';
import {migrationRelease} from './fixtures/migration-release.ts';

if (!process.env.TEST_DATABASE_URL) throw new Error('Run through scripts/test-postgres.mjs');

const hash = (digit: string) => digit.repeat(64);

test('Release 128 keeps its links and emails when emailed codes arrive', async t => {
  const release = await migrationRelease(128);
  const schema = `email_codes_upgrade_${randomUUID().replaceAll('-', '')}`;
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
  const outbox = new EmailOutbox({activeKeyId: 'test', keys: {test: '07'.repeat(32)}});
  const email = 'owner@example.test', token = 'a'.repeat(43), expiresAt = '2030-01-01T00:30:00.000Z';
  await pool.query(`INSERT INTO signup_requests(token_hash,email,created_at,expires_at) VALUES($1,$2,'2030-01-01T00:00:00Z',$3)`, [hash('1'), email, expiresAt]);
  await transaction(pool, async client => {
    await outbox.enqueue(client, 'verification', {email, token, expiresAt});
    await outbox.enqueue(client, 'sign_in_check', {email, token, code: '000123', expiresAt});
    await outbox.enqueue(client, 'password_changed', {email});
  });
  const rows = async () => Object.fromEntries(await Promise.all(['signup_requests', 'email_outbox'].map(async table =>
    [table, (await pool.query(`SELECT to_jsonb(r) AS kept FROM ${table} r ORDER BY to_jsonb(r)::text`)).rows])));
  const before = await rows(), ledger = 'SELECT * FROM schema_migrations ORDER BY name';
  const applied = (await pool.query(ledger)).rows;
  assert.equal(applied.length, 128);

  await migrate(pool);

  assert.deepEqual((await pool.query(ledger)).rows.slice(0, 128), applied);
  assert.deepEqual(await rows(), {...before, email_outbox: before.email_outbox!.map(({kept}: {kept: object}) =>
    ({kept: {...kept, operator_alert_at: null}}))});
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM cloud_email_codes')).rows[0].n, 0);
  // Another kind still needs a token exactly when its email carries one.
  const queue = (kind: string, tokenHash: string | null) => pool.query(`INSERT INTO email_outbox(id,kind,token_hash,key_id,payload,expires_at)
    VALUES($1,$2,$3,'key',decode('00','hex'),$4)`, [randomUUID(), kind, tokenHash, expiresAt]);
  await queue('email_code', hash('2'));
  await assert.rejects(queue('email_code', null), {constraint: 'email_outbox_notice_token_check'});
  await assert.rejects(queue('unknown', hash('3')), {constraint: 'email_outbox_kind_check'});
});
