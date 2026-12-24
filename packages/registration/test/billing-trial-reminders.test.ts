import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import {Pool} from 'pg';
import {addDays} from '../src/billing-calendar.ts';
import {HistoryCleanup} from '../src/history-cleanup.ts';
import {EmailOutbox} from '../src/email-outbox.ts';
import * as reminders from '../src/billing-trial-reminders.ts';
import {transaction} from '../src/transaction.ts';
import {savedTrial} from './fixtures/billing-trial-reminder.ts';
import {resetSchema} from './fixtures/reset-schema.ts';

if (!process.env.TEST_DATABASE_URL) throw new Error('Run with scripts/test-postgres.mjs');
const schema = `trial_reminders_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({connectionString:process.env.TEST_DATABASE_URL});
const pool = new Pool({connectionString:process.env.TEST_DATABASE_URL,options:`-c search_path=${schema}`});
const outbox = new EmailOutbox({activeKeyId:'test',keys:{test:'ab'.repeat(32)}});
before(async () => {await admin.query(`CREATE SCHEMA ${schema}`);});
beforeEach(() => resetSchema(pool));
after(async () => {await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end();});

test('the scan queues each due test trial once and cleanup retains that record through its due day', async () => {
  const week = await savedTrial(pool, 7);
  const last = await savedTrial(pool, 1);
  await savedTrial(pool, 6);
  await savedTrial(pool, 7, 'production');
  const lapsed = await savedTrial(pool, 7);
  await pool.query("UPDATE billing_trials SET state='lapsed' WHERE venue_id=$1", [lapsed.venueId]);
  const hidden = await savedTrial(pool, 7);
  await pool.query('INSERT INTO installations(id,venue_id,public_key,portal_removed_at) VALUES($1,$2,$3,clock_timestamp())',
    [randomUUID(),hidden.venueId,randomUUID()]);

  const queued = await Promise.all([reminders.queueBillingTrialReminders(pool,outbox), reminders.queueBillingTrialReminders(pool,outbox)]);
  assert.equal(queued[0] + queued[1], 2);
  const {rows} = await pool.query("SELECT * FROM email_outbox WHERE kind='billing_trial_reminder' ORDER BY expires_at,id");
  assert.deepEqual(new Set(rows.map(row => outbox.open(row))), new Set([week,last]));
  const weekRow = rows.find(row => outbox.open(row).email === week.email)!;
  // Another scanner may have selected this reminder before the first insert committed.
  assert.equal(await transaction(pool, client => outbox.enqueueBillingTrialReminder(client,weekRow.id,week)), false);
  const endOfDay = `${addDays(week.dueOn,1)}T00:00:00.000Z`;
  assert.ok(rows.every(row => row.expires_at.toISOString() === endOfDay));

  await pool.query("UPDATE email_outbox SET status='sent',payload=NULL,key_id=NULL,finished_at=created_at");
  const cleanup = new HistoryCleanup(pool);
  const run = async () => {
    const {now} = (await pool.query<{now:Date}>('SELECT clock_timestamp() AS now')).rows[0]!;
    return cleanup.run({cutoffs:{emailDeliveries:now.toISOString()},chunkSize:10},{apply:true});
  };
  assert.equal((await run()).categories.emailDeliveries?.deleted, 0);
  assert.equal(await reminders.queueBillingTrialReminders(pool,outbox), 0);
  await pool.query("UPDATE email_outbox SET expires_at=clock_timestamp()-interval '1 second'");
  assert.equal((await run()).categories.emailDeliveries?.deleted, 2);
});

test('already queued trials leave room for the second batch', async () => {
  for (let n=0; n<101; ++n) await savedTrial(pool);
  assert.equal(await reminders.queueBillingTrialReminders(pool,outbox), 100);
  assert.equal(await reminders.queueBillingTrialReminders(pool,outbox), 1);
  assert.equal(await reminders.queueBillingTrialReminders(pool,outbox), 0);
});
