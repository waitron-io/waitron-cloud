import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after, before, beforeEach, test} from 'node:test';
import {Pool} from 'pg';
import {createLocalAccountMailer, EmailCodeStore, EmailWorker} from '../src/index.ts';
import type {AccountSignInCheck} from '../src/account-input.ts';
import {accountMail} from '../src/account-mail.ts';
import {migrate} from '../src/migrate.ts';
import {transaction} from '../src/transaction.ts';
import {captured} from './fixtures/captured-mail.ts';
import {testOutbox} from './fixtures/delivery.ts';
import {resetSchema} from './fixtures/reset-schema.ts';

if (!process.env.TEST_DATABASE_URL || !process.env.MAILPIT_TEST_URL || !process.env.MAILPIT_TEST_SMTP_PORT) throw new Error('Run through scripts/test-postgres.mjs');
const schema = `email_code_${randomUUID().replaceAll('-', '')}`;
const admin = new Pool({connectionString: process.env.TEST_DATABASE_URL});
const pool = new Pool({connectionString: process.env.TEST_DATABASE_URL, options: `-c search_path=${schema}`});
before(async () => { await admin.query(`CREATE SCHEMA ${schema}`); await migrate(pool); });
after(async () => { await pool.end(); await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); });
beforeEach(() => resetSchema(pool));

const origin = new URL('https://cloud.example.test'), token = 'a'.repeat(43);
const mailer = () => createLocalAccountMailer({port: Number(process.env.MAILPIT_TEST_SMTP_PORT)});
const ask = (email: string, locale: 'en' | 'es' = 'en') =>
  new EmailCodeStore(pool, testOutbox, '5c'.repeat(32)).request({email, locale, deliver: true}, async () => {});
const queued = async () => testOutbox.open((await pool.query('SELECT * FROM email_outbox')).rows[0]) as AccountSignInCheck;
const outcome = async () => (await pool.query('SELECT status,last_error FROM email_outbox')).rows;

test('the email says the code, its end with the zone, where it goes and who never asks for it', () => {
  const message = {email: 'owner@example.test', token, code: '081205', expiresAt: '2026-12-24T09:45:00.000Z'};
  assert.deepEqual(accountMail(origin, 'email_code', {...message, locale: 'es'}), {subject: 'Tu código de Waitron Cloud', text: [
    'Waitron Cloud', '', 'Código', '081205', 'Caduca el 24 dic 2026 10:45 CET.', '',
    'Introdúcelo en la página de Waitron Cloud donde lo has pedido.', '',
    'Nadie de Waitron te pedirá este código.', '', 'Si no lo has pedido, ignora este correo.',
  ].join('\n')});
  assert.deepEqual(accountMail(origin, 'email_code', message), {subject: 'Your Waitron Cloud code', text: [
    'Waitron Cloud', '', 'Code', '081205', 'Expires on 24 Dec 2026 at 10:45 CET.', '',
    'Enter it on the Waitron Cloud page where you asked for it.', '',
    'Nobody from Waitron will ask you for this code.', '', 'If you did not ask for it, ignore this email.',
  ].join('\n')});
  const summer = {...message, expiresAt: '2026-09-24T09:45:00.000Z'};
  assert.match(accountMail(origin, 'email_code', {...summer, locale: 'es'}).text, /Caduca el 24 sep 2026 11:45 CEST\./);
  assert.match(accountMail(origin, 'email_code', summer).text, /Expires on 24 Sep 2026 at 11:45 CEST\./);
  for (const broken of [{...message, code: '12345'}, {...message, expiresAt: 'soon'}, {email: message.email, token, expiresAt: message.expiresAt}])
    assert.throws(() => accountMail(origin, 'email_code', broken), /Invalid account email/);
});

for (const [locale, subject] of [['en', 'Your Waitron Cloud code'], ['es', 'Tu código de Waitron Cloud']] as const)
  test(`the email worker delivers the code as plain text in ${locale}, with no link and no token`, async () => {
    const email = `${locale}-${randomUUID()}@example.test`, reply = await ask(email, locale), {code} = await queued();
    await new EmailWorker(pool, testOutbox, mailer()).runOnce();
    assert.deepEqual(await outcome(), [{status: 'sent', last_error: null}]);
    const mail = await captured(process.env.MAILPIT_TEST_URL!, subject, email);
    assert.deepEqual(mail.Text.match(/^\d{6}\r?$/gm)?.map(line => line.trim()), [code]);
    assert.doesNotMatch(mail.Text, /https?:|\/\//);
    assert.equal(mail.Text.includes(reply.token), false);
  });

for (const [name, change] of [
  ['accepted', 'proved_at=clock_timestamp()'], ['used', 'consumed_at=clock_timestamp()'], ['out of tries', 'attempts=10'],
  ['past its end', "created_at=created_at-interval '31 minutes',expires_at=expires_at-interval '31 minutes'"],
] as const) test(`a waiting email is dropped once its code is ${name}`, async () => {
  await ask('owner@example.test');
  await pool.query(`UPDATE cloud_email_codes SET ${change}`);
  await new EmailWorker(pool, testOutbox, {...mailer(), async sendEmailCode() { assert.fail('sent a dead code'); }}).runOnce();
  assert.deepEqual(await outcome(), [{status: 'cancelled', last_error: null}]);
});

test('a worker that cannot word the email says so and sends nothing else', async () => {
  await ask('owner@example.test');
  const {sendEmailCode: _, ...older} = mailer();
  await new EmailWorker(pool, testOutbox, {...older, async sendPasswordChanged() { assert.fail('sent another email'); }}).runOnce();
  assert.deepEqual(await outcome(), [{status: 'failed', last_error: 'delivery_configuration'}]);
});

test('a code that ends while its resend waits to be admitted gives way to a new one', async () => {
  const store = new EmailCodeStore(pool, testOutbox, '5c'.repeat(32)), input = {email: 'owner@example.test', locale: 'en', deliver: true} as const;
  const first = await store.request(input, async () => {}), old = await queued();
  await pool.query('DELETE FROM email_outbox');
  await pool.query(`UPDATE cloud_email_codes SET created_at=now()-interval '29 minutes 57 seconds',
    sent_at=now()-interval '2 minutes',expires_at=now()+interval '3 seconds'`);
  await pool.query('CREATE TABLE admitted(fresh boolean NOT NULL)');
  try {
    const asked: boolean[] = [];
    const reply = await store.request({...input, token: first.token}, async (client, fresh) => {
      asked.push(fresh);
      await client.query('INSERT INTO admitted VALUES($1)', [fresh]);
      if (!fresh) await client.query('SELECT pg_sleep_until(expires_at) FROM cloud_email_codes');
    });
    assert.notEqual(reply.token, first.token);
    assert.ok(Date.parse(reply.expiresAt) > Date.now() + 29 * 60_000);
    assert.equal(reply.resendInSeconds, 60);
    assert.deepEqual(asked, [false, true]);
    assert.deepEqual((await pool.query('SELECT fresh FROM admitted')).rows, [{fresh: true}]);
    assert.equal((await pool.query('SELECT id FROM email_outbox')).rowCount, 1);
    const sent = await queued();
    assert.deepEqual([sent.token, sent.expiresAt], [reply.token, reply.expiresAt]);
    assert.notEqual(sent.code, old.code);
  } finally { await pool.query('DROP TABLE admitted'); }
});

test('the queue refuses a code email without a six-digit code', async () => {
  const message = {email: 'owner@example.test', token, expiresAt: new Date(Date.now() + 60_000).toISOString()};
  for (const broken of [message, {...message, code: '12345'}])
    await assert.rejects(transaction(pool, client => testOutbox.enqueue(client, 'email_code', broken)), /Invalid queued email/);
});

test('a waiting email is dropped once its code is entered', async () => {
  const {token: held} = await ask('owner@example.test'), {code} = await queued();
  assert.deepEqual(await new EmailCodeStore(pool, testOutbox, '5c'.repeat(32)).check(held, {live: async () => {}}, code), {email: 'owner@example.test', account: false});
  await new EmailWorker(pool, testOutbox, {...mailer(), async sendEmailCode() { assert.fail('sent a used code'); }}).runOnce();
  assert.deepEqual(await outcome(), [{status: 'cancelled', last_error: null}]);
});
