import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {RelayWorker,transaction} from '@waitron-cloud/registration';
import {HistoryCleanup,parseHistoryCleanupPolicy} from '../../registration/src/history-cleanup.ts';
import {dailyReport, dailyReportTotals, invoice, reportDetails} from '../../registration/test/fixtures/paid-relay.ts';
import {lockPaidMailPause} from '../../registration/src/paid-mail-pause.ts';
import {applySesFeedback} from '../../registration/src/ses-feedback-store.ts';
import {parseSesFeedback} from '../../registration/src/ses-feedback-event.ts';
import {config as feedbackConfig, keys} from '../../registration/test/fixtures/mail-attempt.ts';
import {feedbackEnvelope, feedbackEvent} from '../../registration/test/fixtures/ses-feedback.ts';
import {smtpConfig, tlsSmtp} from '../../registration/test/fixtures/ses-smtp.ts';
import {runVenueMailSigning} from '../../remote-access/src/venue-mail-signing.ts';
import {fakeVenueMailProviders} from '../../remote-access/test/fixtures/venue-mail-signing.ts';
import {paidPlan, relayFixture} from './fixtures/relay.ts';

type Summary = {ID: string; MessageID: string; Size: number};
type Mailbox = {Name: string; Address: string};
type Detail = {From: Mailbox; ReplyTo: Mailbox[]; Text: string; HTML: string; Attachments: {PartID: string; FileName: string; ContentType: string}[]};

test('the paid HTTP relay captures a maximum PDF and only the summary of a near-limit report in Mailpit', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const selector = randomUUID();
 const from = 'orders@cafe.example.test', replyTo = 'reservations@cafe.example.test', name = 'Cafe Norte';
 await f.db.pool.query('UPDATE venues SET display_name=$2,waitron_mail_from=$3,waitron_mail_reply_to=$4,waitron_mail_dns_token=$5 WHERE id=$1',
  [venue.venueId, name, from, replyTo, selector]);
 async function discoverSender(address: string) {
  const reply = await f.request('/api/installations/configuration', venue.proof('configuration', {servicesVersion: 2}));
  assert.equal(reply.status, 200, reply.text);
  const sender = reply.body.emailRelay.sender;
  assert.deepEqual(sender, {address, name, replyTo});
  return sender as {address: string; name: string; replyTo: string};
 }
 const beforeSigning = await discoverSender('relay@example.test');
 const legacy = await f.request('submit', venue.proof('email-submit'));
 assert.equal(legacy.status, 202, legacy.text);

 const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1048576 - 9, 'p')]);
 assert.equal(pdf.length, 1048576);
 const bill = invoice({...venue.body, messageId: randomUUID()}, pdf);
 const report = dailyReport({...venue.body, messageId: randomUUID()}, {
  ...reportDetails, openFloats: [...reportDetails.openFloats, ...Array<string>(18400).fill('&'.repeat(80))],
 });
 report.body.facts.salesUrl = 'https://manage.example.test/sales/daily-report/2026-11-29';
 const reportProof = venue.proof('email-submit', report.body);
 const malformed = dailyReport({...venue.body, messageId: randomUUID()}, {
  ...reportDetails, topSellers: [{...reportDetails.topSellers[0], quantity: 1.25}],
 });
 for (const invalid of [
  {...reportProof, report: report.detached.report.slice(1)},
  {...reportProof, report: '[' + report.detached.report.slice(1)},
  {...venue.proof('email-submit', malformed.body), ...malformed.detached},
 ]) {
  const refused = await f.request('submit', invalid);
  assert.equal(refused.status, 400, refused.text);
  assert.deepEqual(refused.body, {error: 'invalid_message'});
 }
 for (const {body, detached} of [bill, report]) {
  const envelope = {...venue.proof('email-submit', body), ...detached};
  if (body.class === 'daily_report') {
   const bytes = Buffer.byteLength(JSON.stringify(envelope));
   assert.ok(bytes > 1550000 && bytes <= 1572864, String(bytes));
  }
  const queued = await f.request('submit', envelope);
  assert.equal(queued.status, 202, queued.text);
  if (body.class === 'invoice') {
   const {bytes} = (await f.db.pool.query('SELECT bytes::int FROM relay_queue_bytes')).rows[0];
   assert.ok(bytes > 1000000 && bytes < 2000000, String(bytes));
  } else {
   const {bytes} = (await f.db.pool.query('SELECT octet_length(payload) AS bytes FROM relay_messages WHERE message_id=$1', [body.messageId])).rows[0];
   assert.ok(bytes > 0 && bytes <= 4096 + 28, String(bytes));
  }
 }
 const worker = new RelayWorker(f.db.pool, {
  mode: 'local-proof', grants: f.grants, payloadKeys: f.relay.payloadKeys,
  suppressionKeys: {activeKeyId: 's1', keys: {s1: randomBytes(32).toString('hex')}},
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT), freeAllowanceRequired: false,
 }, paidPlan.planMode, paidPlan.allowances);
 for (let i = 0; i < 3; i++) assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);

 const signing = fakeVenueMailProviders('cloud.example.test', ['cafe.example.test']);
 assert.equal(await runVenueMailSigning(f.db.pool, venue.venueId, {...signing.options, outbox: f.db.outbox}), 'verified');
 const afterSigning = await discoverSender(from);
 const {token, ...details} = venue.body;
 const reminder = {...details, messageId: randomUUID(), version: 2, class: 'attendance_question',
  facts: {businessDay: '2026-01-02', missing: 'both'}};
 const queued = await f.request('submit', venue.proof('email-submit', reminder));
 assert.equal(queued.status, 202, queued.text);
 assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);

 const inbox = process.env.MAILPIT_TEST_URL!;
 async function get(route: string) {
  const response = await fetch(inbox + '/api/v1/' + route, {signal: AbortSignal.timeout(15000)});
  assert.equal(response.status, 200, route);
  return response;
 }
 const list = await (await get('messages?limit=1000')).json() as {messages: Summary[]};
 async function capture(id: string) {
  const status = await f.request('status', venue.proof('email-status', {version: 1, messageId: id}));
  assert.equal(status.status, 200, status.text);
  assert.equal(status.body.state, 'accepted', status.text);
  const matches = list.messages.filter(mail => mail.MessageID.replace(/[<>]/g, '') === id + '@relay.example.test');
  assert.equal(matches.length, 1, id);
  const summary = matches[0]!;
  assert.ok(summary.Size > 0 && summary.Size < 16000000, String(summary.Size));
  const route = 'message/' + summary.ID;
  return {route, size: summary.Size, detail: await (await get(route)).json() as Detail};
 }
 const capturedBill = await capture(bill.body.messageId);
 assert.ok(capturedBill.size < 2000000, String(capturedBill.size));
 assert.deepEqual(capturedBill.detail.From, {Address: beforeSigning.address, Name: beforeSigning.name});
 assert.deepEqual(capturedBill.detail.ReplyTo.map(({Address}) => Address), [beforeSigning.replyTo]);
 assert.equal(capturedBill.detail.Attachments.length, 1);
 const [part] = capturedBill.detail.Attachments;
 assert.equal(part!.FileName, 'A-1.pdf');
 assert.equal(part!.ContentType, 'application/pdf');
 const download = await get(capturedBill.route + '/part/' + part!.PartID);
 assert.equal(download.headers.get('content-type'), 'application/pdf');
 const bytes = Buffer.from(await download.arrayBuffer());
 assert.equal(bytes.length, pdf.length);
 assert.equal(createHash('sha256').update(bytes).digest('hex'), bill.body.attachment.sha256);

 const {size: reportMailBytes, detail: capturedReport} = await capture(report.body.messageId);
 assert.ok(reportMailBytes < 4096, String(reportMailBytes));
 assert.equal(capturedReport.Attachments.length, 0);
 assert.match(capturedReport.HTML, /href="https:\/\/manage\.example\.test\/sales\/daily-report\/2026-11-29"/);
 assert.doesNotMatch(capturedReport.Text + capturedReport.HTML, /Drawer One|Ana Float|Patio/);
 const {detail: capturedReminder} = await capture(reminder.messageId);
 assert.deepEqual(capturedReminder.From, {Address: afterSigning.address, Name: afterSigning.name});
 assert.deepEqual(capturedReminder.ReplyTo.map(({Address}) => Address), [afterSigning.replyTo]);
 assert.match(capturedReminder.Text, /entrada.*salida/s);
 assert.equal((await capture(venue.body.messageId)).detail.Attachments.length, 0);
 assert.equal((await f.db.pool.query('SELECT count(payload)::int AS n FROM relay_messages')).rows[0].n, 0);
 assert.equal((await f.db.pool.query('SELECT bytes::text FROM relay_queue_bytes')).rows[0].bytes, '0');
});

test('signed report totals deliver once without a detached report', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const body = dailyReportTotals(venue.body);
 const envelope = venue.proof('email-submit', body);
 const first = await f.request('submit', envelope);
 assert.equal(first.status, 202, first.text);
 assert.equal(first.body.state, 'queued');
 const replay = await f.request('submit', envelope);
 assert.equal(replay.status, 200, replay.text);
 assert.deepEqual(replay.body, first.body);
 const debits = await f.db.pool.query("SELECT state FROM billing_allowance_reservations WHERE service='transactional_email'");
 assert.deepEqual(debits.rows, [{state: 'spent'}]);

 const worker = new RelayWorker(f.db.pool, {
  mode: 'local-proof', grants: f.grants, payloadKeys: f.relay.payloadKeys,
  suppressionKeys: {activeKeyId: 's1', keys: {s1: randomBytes(32).toString('hex')}},
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT),
 }, paidPlan.planMode, paidPlan.allowances);
 assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);
 const status = await f.request('status', venue.proof('email-status', {version: 1, messageId: body.messageId}));
 assert.equal(status.status, 200, status.text);
 assert.equal(status.body.state, 'accepted', status.text);
 const inbox = process.env.MAILPIT_TEST_URL + '/api/v1/';
 const list = await fetch(inbox + 'messages?limit=1000', {signal: AbortSignal.timeout(15000)});
 assert.equal(list.status, 200);
 const {messages} = await list.json() as {messages: Summary[]};
 const captured = messages.filter(mail => mail.MessageID.replace(/[<>]/g, '') === body.messageId + '@relay.example.test');
 assert.equal(captured.length, 1);
 const response = await fetch(inbox + 'message/' + captured[0]!.ID, {signal: AbortSignal.timeout(15000)});
 assert.equal(response.status, 200);
 const mail = await response.json() as Detail;
 assert.equal(mail.Attachments.length, 0);
 assert.match(mail.HTML, /href="https:\/\/manage\.example\.test\/sales\/daily-report\/2026-11-29"/);
 assert.equal((await f.db.pool.query('SELECT bytes::text FROM relay_queue_bytes')).rows[0].bytes, '0');
});

test('invalid signed report totals do not queue', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const body = dailyReportTotals(venue.body);
 const {body: uploaded, detached} = dailyReport(venue.body);
 const signTotals = (facts: object) => venue.proof('email-submit', {...body, facts});
 const {gross, ...missingGross} = body.facts.totals;
 const cases = [
  ['signed proof alone', venue.proof('email-submit', {...body, report: uploaded.report})],
  ['detached report alone', {...venue.proof('email-submit', body), ...detached}],
  ['missing total', signTotals({...body.facts, totals: missingGross})],
  ['wrong origin', signTotals({...body.facts, salesUrl: 'https://wrong.example.test/sales/daily-report/2026-11-29'})],
  ['wrong date', signTotals({...body.facts, salesUrl: 'https://manage.example.test/sales/daily-report/2026-11-28'})],
 ] as const;
 for (const [label, request] of cases) {
  const refused = await f.request('submit', request);
  assert.equal(refused.status, 400, label + ': ' + refused.text);
  assert.deepEqual(refused.body, {error: 'invalid_message'}, label);
 }
 assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_messages')).rows[0].count, '0');
 assert.equal((await f.db.pool.query("SELECT count(*) FROM billing_allowance_reservations WHERE service='transactional_email'")).rows[0].count, '0');
 assert.equal((await f.db.pool.query('SELECT count(*) FROM relay_bounds_counters')).rows[0].count, '0');
});

test('signed typed retry requires the paid capability and replays its cancelled reply without another debit', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const {body, detached} = invoice(venue.body);
 const retry = {...body, typedRetry: true};
 const submit = (value: object) => f.request('submit', {...venue.proof('email-submit', value), ...detached});
 const configuration = (explicit: boolean) => f.request('/api/installations/configuration',
  venue.proof('configuration', explicit ? {servicesVersion: 2, paidMailFailures: true} : {servicesVersion: 2}));
 assert.equal((await configuration(true)).body.emailRelay.paidFailures.typedRetry, undefined);
 assert.equal((await submit(retry)).status, 400);
 await f.restart({...f.relay, testInbox: true, typedRetry: {
  scope: {country: 'ES', providerAccountId: '123456789012', region: 'eu-north-1'},
  recipientKeys: {activeKeyId: 'v1', keys: {v1: '11'.repeat(32)}},
  legacyKeys: {activeKeyId: 's1', keys: {s1: '22'.repeat(32)}},
 }});
 assert.equal((await configuration(false)).body.emailRelay.paidFailures, undefined);
 const free = await f.request('submit', venue.proof('email-submit', {...venue.body, typedRetry: true}));
 assert.equal(free.status, 400, free.text);
 const enabled = await configuration(true);
 assert.equal(enabled.body.emailRelay.paidFailures.typedRetry, true, enabled.text);
 const first = await submit(retry);
 assert.equal(first.status, 202, first.text);
 const cancelled = await f.request('cancel', venue.proof('email-cancel', {version: 1, messageId: body.messageId}));
 assert.equal(cancelled.body.state, 'cancelled', cancelled.text);
 const replay = await submit(retry);
 assert.equal(replay.status, 200, replay.text);
 assert.deepEqual(replay.body, cancelled.body);
 const changed = await submit(body);
 assert.equal(changed.status, 409, changed.text);
 const debits = await f.db.pool.query("SELECT state FROM billing_allowance_reservations WHERE service='transactional_email'");
 assert.deepEqual(debits.rows, [{state: 'spent'}]);
 await f.db.pool.query('UPDATE venues SET waitron_mail_paid=false WHERE id=$1', [venue.venueId]);
 assert.equal((await configuration(true)).body.emailRelay.paidFailures.typedRetry, undefined);
});


test('signed typed retry exposes the refusal code and a cooldown in seconds', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const smtp = await tlsSmtp({distinctProviderIds: true});
 t.after(() => smtp.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const ses = {config: feedbackConfig(), recipientKeys: keys};
 const legacyKeys = {activeKeyId: 's1', keys: {s1: '22'.repeat(32)}};
 await f.restart({...f.relay, testInbox: true, typedRetry: {scope: ses.config.scope, recipientKeys: keys, legacyKeys}});
 const recipient = 'owner@example.test';
 const worker = new RelayWorker(f.db.pool, {
  mode: 'local-proof', grants: f.grants, payloadKeys: f.relay.payloadKeys, suppressionKeys: legacyKeys,
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT), ses, sesSmtp: {
   smtp: {...smtpConfig, port: smtp.port}, trust: {ca: smtp.cert}, allowPaid: true,
   scope: {venueId: venue.venueId, installationId: venue.installationId, recipient, from: smtpConfig.from},
  },
 }, paidPlan.planMode, paidPlan.allowances);
 const {body, detached} = invoice({...venue.body, recipient});
 const submit = (value: object) => f.request('submit', {...venue.proof('email-submit', value), ...detached});
 const retry = (address = recipient) => submit({...body, recipient: address, messageId: randomUUID(), typedRetry: true});
 async function bounce(delivery: number, subtype: string) {
  const event = feedbackEvent(), feedbackId = randomUUID();
  event.mail.messageId = `ses-message-${delivery}`;
  event.mail.tags['waitron-attempt'] = [smtp.captured[delivery - 1]!.raw.match(/waitron-attempt=([A-Za-z0-9_-]{43})/)![1]!];
  event.bounce.bounceSubType = subtype;
  event.bounce.feedbackId = feedbackId;
  assert.equal(await applySesFeedback(f.db.pool, ses.config, keys,
   parseSesFeedback(JSON.stringify({...feedbackEnvelope(event), MessageId: feedbackId}), ses.config)), 'applied');
 }

 assert.equal((await submit(body)).status, 202);
 assert.equal(await worker.runOnce(), true);
 await bounce(1, 'General');
 assert.equal((await retry()).status, 202);
 assert.equal(await worker.runOnce(), true);
 await bounce(2, 'General');
 const cooldown = await retry();
 assert.equal(cooldown.status, 429);
 assert.deepEqual(cooldown.body, {error: 'retry_cooldown'});
 assert.ok(Number(cooldown.headers['retry-after']) > 0 && Number(cooldown.headers['retry-after']) <= 2592000);

 await bounce(2, 'OnAccountSuppressionList');
 const provider = await retry();
 assert.equal(provider.status, 409);
 assert.deepEqual(provider.body, {error: 'provider_suppressed'});

 const legacy = 'legacy@example.test';
 await worker.suppress(legacy);
 const blocked = await retry(legacy);
 assert.equal(blocked.status, 409);
 assert.deepEqual(blocked.body, {error: 'retry_blocked'});
});


test('a pruned paid relay message stays sent and charged only once', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const {body, detached} = invoice(venue.body);
 const submit = () => f.request('submit', {...venue.proof('email-submit', body), ...detached});
 const worker = new RelayWorker(f.db.pool, {
  mode: 'local-proof', grants: f.grants, payloadKeys: f.relay.payloadKeys,
  suppressionKeys: {activeKeyId: 's1', keys: {s1: '22'.repeat(32)}},
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT), freeAllowanceRequired: false,
 }, paidPlan.planMode, paidPlan.allowances);
 assert.equal((await submit()).status, 202);
 assert.equal(await worker.runOnce(), true);
 await f.db.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '32 days' WHERE message_id=$1", [body.messageId]);
 const policy = parseHistoryCleanupPolicy({cutoffs: {paidRelayDeliveries: new Date().toISOString()}});
 const report = await new HistoryCleanup(f.db.pool).run(policy, {apply: true});
 assert.equal(report.categories.paidRelayDeliveries?.deleted, 1);
 for (const action of ['status', 'cancel'] as const) {
  const reply = await f.request(action, venue.proof(`email-${action}`, {version: 1, messageId: body.messageId}));
  assert.deepEqual(reply.body, {error: 'grant_unavailable'});
 }
 const replay = await submit();
 await worker.runOnce();
 assert.equal(await worker.runOnce(), false);
 assert.deepEqual((await f.db.pool.query("SELECT state FROM billing_allowance_reservations WHERE service='transactional_email'")).rows,
  [{state: 'spent'}]);
 const inbox = await fetch(process.env.MAILPIT_TEST_URL + '/api/v1/messages?limit=1000', {signal: AbortSignal.timeout(15000)});
 assert.equal(inbox.status, 200);
 const {messages} = await inbox.json() as {messages: Summary[]};
 assert.equal(messages.filter(mail => mail.MessageID.replace(/[<>]/g, '') === body.messageId + '@relay.example.test').length, 1);
 assert.deepEqual(replay.body, {error: 'relay_unavailable'});
});

test('two addressless paid complaints pause only that venue and leave signed resume available', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const smtp = await tlsSmtp({distinctProviderIds: true});
 t.after(() => smtp.close());
 const venue = await f.venue();
 const other = await f.venue();
 await f.enablePaid(venue);
 await f.enablePaid(other);
 const ses = {config: feedbackConfig(), recipientKeys: keys};
 const recipient = 'owner@example.test';
 const legacyKeys = {activeKeyId: 's1', keys: {s1: '22'.repeat(32)}};
 await f.restart({...f.relay, testInbox: true, typedRetry: {scope: ses.config.scope, recipientKeys: keys, legacyKeys}});
 const workerFor = (address: string) => new RelayWorker(f.db.pool, {
  mode: 'local-proof', grants: f.grants, payloadKeys: f.relay.payloadKeys,
  suppressionKeys: legacyKeys,
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT), ses, sesSmtp: {
   smtp: {...smtpConfig, port: smtp.port}, trust: {ca: smtp.cert}, allowPaid: true,
   scope: {venueId: venue.venueId, installationId: venue.installationId, recipient: address, from: smtpConfig.from},
  },
 }, paidPlan.planMode, paidPlan.allowances);
 const worker = workerFor(recipient);
 const send = (id: string, address = recipient, from = venue, typedRetry = false) => {
  const {body, detached} = invoice({...from.body, recipient: address, messageId: id});
  return f.request('submit', {...from.proof('email-submit', typedRetry ? {...body, typedRetry} : body), ...detached});
 };
 const configuration = (from = venue, resumePaidMail?: string) => f.request('/api/installations/configuration',
  from.proof('configuration', resumePaidMail ? {servicesVersion: 2, resumePaidMail} : {servicesVersion: 2}));
 const first = randomUUID(), second = randomUUID(), queued = randomUUID();
 for (const id of [first, second]) {
  assert.equal((await send(id)).status, 202);
  assert.equal(await worker.runOnce(), true);
 }
 assert.equal(smtp.captured.length, 2);
 assert.equal((await send(queued)).status, 202);
 await f.db.pool.query("UPDATE relay_messages SET available_at=clock_timestamp()+interval '1 hour' WHERE message_id=$1", [queued]);
 async function feedback(delivery: number, kind: 'complaint' | 'hard_bounce' = 'complaint', runTransaction?: typeof transaction) {
  const raw = feedbackEvent();
  raw.mail.tags['waitron-attempt'] = [smtp.captured[delivery - 1]!.raw.match(/waitron-attempt=([A-Za-z0-9_-]{43})/)![1]!];
  const id = randomUUID();
  const report = {...parseSesFeedback(JSON.stringify({...feedbackEnvelope(raw), MessageId: id}), ses.config),
   kind, recipient: kind === 'complaint' ? null : 'corrected@example.test', providerMessageId: 'ses-message-' + delivery, eventId: id};
  assert.equal(await applySesFeedback(f.db.pool, ses.config, keys, report, runTransaction,
   {paidMailComplaintMinimum: 1}), 'applied');
 }

 await feedback(1);
 assert.equal((await configuration()).body.emailRelay.paidPause, undefined);
 await feedback(1);
 assert.equal((await configuration()).body.emailRelay.paidPause, undefined);

 let entered!: (pid: number) => void, release!: () => void;
 const ready = new Promise<number>(resolve => { entered = resolve; });
 const commit = new Promise<void>(resolve => { release = resolve; });
 async function waitForLock(blocker: number) {
  const deadline = performance.now() + 3000;
  do {
   if ((await f.db.secondPool.query(`SELECT 1 FROM pg_stat_activity
    WHERE application_name=$1 AND wait_event_type='Lock' AND $2=ANY(pg_blocking_pids(pid))`, [f.db.schema, blocker])).rowCount) return true;
   await delay(10);
  } while (performance.now() < deadline);
  return false;
 }
 const trigger = feedback(2, 'complaint', (pool, apply) => transaction(pool, async client => {
  const result = await apply(client);
  entered((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  await commit;
  return result;
 }));
 const refused = randomUUID();
 let pending: ReturnType<typeof send> | undefined;
 try {
  const blocker = await Promise.race([ready, trigger.then(() => assert.fail('feedback committed before the submit'))]);
  pending = send(refused);
  assert.ok(await waitForLock(blocker), 'the signed submit must wait for the pause to commit');
 } finally {
  release();
  await Promise.allSettled([trigger, pending]);
 }
 await trigger;
 assert.ok(pending);
 const reply = await pending;
 assert.equal(reply.status, 403, reply.text);
 assert.deepEqual(reply.body, {error: 'paid_mail_paused'});
 assert.deepEqual((await f.db.pool.query('SELECT state FROM billing_allowance_reservations WHERE operation_id=$1', [refused])).rows, []);
 const paused = await configuration();
 assert.equal(paused.status, 200, paused.text);
 assert.ok(paused.body.emailRelay.paidPause, paused.text);
 const pauseId: string = paused.body.emailRelay.paidPause.pauseId;
 assert.deepEqual(paused.body.emailRelay.paidPause, {pauseId, operatorRequired: false});
 assert.equal((await configuration(other)).body.emailRelay.paidPause, undefined);
 const otherPaid = randomUUID(), free = {...venue.body, messageId: randomUUID(), recipient: 'free@example.test'};
 assert.equal((await send(otherPaid, 'other@example.test', other)).status, 202);
 assert.equal((await f.request('submit', venue.proof('email-submit', free))).status, 202);
 for (const [from, messageId] of [[other, otherPaid], [venue, free.messageId]] as const) {
  assert.equal(await worker.runOnce(), true);
  const delivered = await f.request('status', from.proof('email-status', {version: 1, messageId}));
  assert.equal(delivered.body.state, 'accepted', delivered.text);
 }
 const replay = await send(first);
 assert.equal(replay.status, 200, replay.text);
 assert.equal(replay.body.state, 'accepted');

 assert.equal((await configuration(other, pauseId)).status, 400);
 assert.equal((await configuration(venue, randomUUID())).status, 400);
 const start = Date.now(), expiresAt = start + 300;
 const short = f.issuer.issue({...venue.leaseInput, issuedAt: expiresAt - 3600000, expiresAt});
 const clock = t.mock.method(Date, 'now', () => start);
 const blocked = await f.db.pool.connect();
 let expired: ReturnType<typeof f.request> | undefined;
 try {
  await blocked.query('BEGIN');
  await lockPaidMailPause(blocked, venue.venueId);
  const blocker: number = (await blocked.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  expired = f.request('/api/installations/configuration',
   venue.proof('configuration', {servicesVersion: 2, resumePaidMail: pauseId}, {lease: JSON.stringify(short)}));
  assert.ok(await waitForLock(blocker), 'resume must wait for the existing pause transaction');
  clock.mock.mockImplementation(() => expiresAt + 1);
 } finally {
  await blocked.query('ROLLBACK');
  blocked.release();
  await Promise.allSettled([expired]);
  clock.mock.restore();
 }
 assert.ok(expired);
 assert.deepEqual((await expired).body, {error: 'invalid_proof'});
 assert.deepEqual((await configuration()).body.emailRelay.paidPause, {pauseId, operatorRequired: false});
 const resumeProof = venue.proof('configuration', {servicesVersion: 2, resumePaidMail: pauseId});
 const resume = () => f.request('/api/installations/configuration', resumeProof);
 const resumed = await resume();
 assert.equal(resumed.status, 200, resumed.text);
 assert.equal(resumed.body.emailRelay.paidPause, undefined);
 const {rows:resumeAudit}=await f.db.pool.query(`SELECT actor_kind,actor_id,subject_id,source_id FROM security_audit_events
  WHERE event_type='venue.paid_mail_resumed' AND venue_id=$1`,[venue.venueId]);
 assert.deepEqual(resumeAudit,[{actor_kind:'installation',actor_id:venue.installationId,subject_id:venue.venueId,source_id:pauseId}]);
 await f.db.pool.query("UPDATE relay_messages SET available_at=clock_timestamp() WHERE message_id=$1", [queued]);
 assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);
 const cancelled = await f.request('status', venue.proof('email-status', {version: 1, messageId: queued}));
 assert.equal(cancelled.body.state, 'cancelled');
 assert.equal(cancelled.body.reason, 'paid_mail_paused');
 assert.equal(smtp.captured.length, 2);
 assert.deepEqual((await f.db.pool.query('SELECT state FROM billing_allowance_reservations WHERE operation_id=$1', [queued])).rows,
  [{state: 'spent'}]);
 const after = workerFor('corrected@example.test');
 for (const id of [refused, randomUUID()]) {
  assert.equal((await send(id, 'corrected@example.test')).status, 202);
  assert.equal(await after.runOnce(), true);
 }
 assert.equal(smtp.captured.length, 4);
 const queuedAgain = randomUUID();
 assert.equal((await send(queuedAgain, 'corrected@example.test')).status, 202);
 await f.db.pool.query("UPDATE paid_mail_pauses SET paused_at=clock_timestamp()-interval '719 hours' WHERE venue_id=$1", [venue.venueId]);
 await feedback(3, 'hard_bounce');
 assert.equal((await configuration()).body.emailRelay.paidPause, undefined);
 await feedback(4, 'hard_bounce');
 const repeat = (await configuration()).body.emailRelay.paidPause;
 assert.equal(repeat.operatorRequired, true);
 assert.notEqual(repeat.pauseId, pauseId);
 assert.deepEqual((await resume()).body.emailRelay.paidPause, repeat);
 assert.equal((await configuration(venue, repeat.pauseId)).status, 403);
 const typed = randomUUID();
 assert.deepEqual((await send(typed, 'corrected@example.test', venue, true)).body, {error: 'paid_mail_paused'});
 assert.equal((await f.db.pool.query('SELECT 1 FROM paid_mail_retry_lifts WHERE venue_id=$1', [venue.venueId])).rowCount, 0);
 assert.equal((await f.db.pool.query('SELECT 1 FROM billing_allowance_reservations WHERE operation_id=$1', [typed])).rowCount, 0);
 assert.equal(await after.runOnce(), true);
 assert.equal(await after.runOnce(), false);
 assert.equal(smtp.captured.length, 4);
 const stillPaused = await f.request('status', venue.proof('email-status', {version: 1, messageId: queuedAgain}));
 assert.equal(stillPaused.body.reason, 'paid_mail_paused');
});
