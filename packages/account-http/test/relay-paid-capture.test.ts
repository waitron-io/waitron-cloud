import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import test from 'node:test';
import {inspect} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {RelayWorker,transaction} from '@waitron-cloud/registration';
import {HistoryCleanup,parseHistoryCleanupPolicy} from '../../registration/src/history-cleanup.ts';
import {dailyReport, dailyReportTotals, invoice, invoiceLogo, reportDetails} from '../../registration/test/fixtures/paid-relay.ts';
import {RelayControl} from '../../registration/src/relay-control.ts';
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
type Detail = {From: Mailbox; ReplyTo: Mailbox[]; Text: string; HTML: string; Inline: {PartID: string}[]; Attachments: {PartID: string; FileName: string; ContentType: string}[]};

test('the paid HTTP relay captures a maximum PDF and refuses a near-limit report upload', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const selector = randomUUID();
 const from = 'orders@cafe.example.test', replyTo = 'reservations@cafe.example.test', name = 'Cafe Norte';
 await f.db.pool.query('UPDATE venues SET display_name=$2,waitron_mail_from=$3,waitron_mail_reply_to=$4,waitron_mail_dns_token=$5 WHERE id=$1',
  [venue.venueId, name, from, replyTo, selector]);
 const legacy = await f.request('submit', venue.proof('email-submit'));
 assert.equal(legacy.status, 202, legacy.text);

 const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1048576 - 9, 'p')]);
 assert.equal(pdf.length, 1048576);
 const bill = invoice({...venue.body, messageId: randomUUID()}, pdf);
 const report = dailyReport({...venue.body, messageId: randomUUID()}, {
  ...reportDetails, openFloats: [...reportDetails.openFloats, ...Array<string>(18400).fill('&'.repeat(80))],
 });
 const upload = {...venue.proof('email-submit', report.body), ...report.detached};
 const uploadBytes = Buffer.byteLength(JSON.stringify(upload));
 assert.ok(uploadBytes > 1550000 && uploadBytes <= 1572864, String(uploadBytes));
 const refused = await f.request('submit', upload);
 assert.equal(refused.status, 413, refused.text);
 assert.equal((await f.db.pool.query('SELECT count(*)::int AS n FROM relay_messages')).rows[0].n, 1);

 const {proof, logo} = invoiceLogo();
 const billQueued = await f.request('submit', {...venue.proof('email-submit', {...bill.body, logo: proof}), ...bill.detached, logo});
 assert.equal(billQueued.status, 202, billQueued.text);
 const {bytes: reservedBytes} = (await f.db.pool.query('SELECT bytes::int FROM relay_queue_bytes')).rows[0];
 assert.ok(reservedBytes > 1000000 && reservedBytes < 2000000, String(reservedBytes));
 const worker = new RelayWorker(f.db.pool, {
  mode: 'local-proof', payloadKeys: f.relay.payloadKeys,
  suppressionKeys: {activeKeyId: 's1', keys: {s1: randomBytes(32).toString('hex')}},
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT),
 }, paidPlan.planMode, paidPlan.allowances);
 for (let i = 0; i < 2; i++) assert.equal(await worker.runOnce(), true);
 assert.equal(await worker.runOnce(), false);

 const signing = fakeVenueMailProviders('cloud.example.test', ['cafe.example.test']);
 assert.equal(await runVenueMailSigning(f.db.pool, venue.venueId, {...signing.options, outbox: f.db.outbox}), 'verified');
 const {code, ...details} = venue.body;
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
 assert.deepEqual(capturedBill.detail.From, {Address: 'relay@example.test', Name: name});
 assert.deepEqual(capturedBill.detail.ReplyTo.map(({Address}) => Address), [replyTo]);
 assert.equal(capturedBill.detail.Attachments.length, 1);
 assert.equal(capturedBill.detail.Inline.length, 1);
 const image = await get(capturedBill.route + '/part/' + capturedBill.detail.Inline[0]!.PartID);
 assert.equal(createHash('sha256').update(Buffer.from(await image.arrayBuffer())).digest('hex'), proof.sha256);
 const [part] = capturedBill.detail.Attachments;
 assert.equal(part!.FileName, 'A-1.pdf');
 assert.equal(part!.ContentType, 'application/pdf');
 const download = await get(capturedBill.route + '/part/' + part!.PartID);
 assert.equal(download.headers.get('content-type'), 'application/pdf');
 const bytes = Buffer.from(await download.arrayBuffer());
 assert.equal(bytes.length, pdf.length);
 assert.equal(createHash('sha256').update(bytes).digest('hex'), bill.body.attachment.sha256);

 const {detail: capturedReminder} = await capture(reminder.messageId);
 assert.deepEqual(capturedReminder.From, {Address: from, Name: name});
 assert.deepEqual(capturedReminder.ReplyTo.map(({Address}) => Address), [replyTo]);
 assert.match(capturedReminder.Text, /entrada.*salida/s);
 assert.equal((await capture(venue.body.messageId)).detail.Attachments.length, 0);
 assert.equal((await f.db.pool.query('SELECT count(payload)::int AS n FROM relay_messages')).rows[0].n, 0);
 assert.equal((await f.db.pool.query('SELECT bytes::text FROM relay_queue_bytes')).rows[0].bytes, '0');
});

for (const [locale, stuckOrders, expected] of [
 ['es-ES', null, ''],
 ['es-ES', {numbers: [2, 4, 6, 8], more: 3}, 'El servidor no pudo cerrar los pedidos 2, 4, 6, 8 y 3 más'],
 ['en-GB', {numbers: [42], more: 0}, 'The box could not close order 42 at the end of the day.'],
] as const) test('signed report totals deliver once without a detached report ' + (expected || 'without missing bills'), async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const report = dailyReportTotals({...venue.body, locale});
 const body = stuckOrders ? {...report, facts: {...report.facts, stuckOrders}} : report;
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
  mode: 'local-proof', payloadKeys: f.relay.payloadKeys,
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
 for (const part of [mail.HTML, mail.Text]) {
  if (expected) assert.ok(part.includes(expected));
  else assert.doesNotMatch(part, /no pudo cerrar/);
 }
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
  ['complete old upload', {...venue.proof('email-submit', uploaded), ...detached}, 'invalid_input'],
  ['signed proof alone', venue.proof('email-submit', {...body, report: uploaded.report})],
  ['detached report alone', {...venue.proof('email-submit', body), ...detached}, 'invalid_input'],
  ...[null, {}, {numbers: [1]}, {numbers: [1], more: 0, note: 'extra'},
   {numbers: [1], more: 1}, {numbers: '1', more: 0},
   {numbers: [1, 2, 3, 4], more: -1}, {numbers: [1, 2, 3, 4], more: 0.1},
   ...[[], [0], [1.5], [1, 1], [2, 1], [1, 2, 3, 4, 5], [2 ** 53]].map(numbers => ({numbers, more: 0})),
  ].map(stuckOrders => [JSON.stringify(stuckOrders), signTotals({...body.facts, stuckOrders})] as const),
  ['missing total', signTotals({...body.facts, totals: missingGross})],
  ['wrong origin', signTotals({...body.facts, salesUrl: 'https://wrong.example.test/sales/daily-report/2026-11-29'})],
  ['wrong date', signTotals({...body.facts, salesUrl: 'https://manage.example.test/sales/daily-report/2026-11-28'})],
 ] as const;
 for (const [label, request, error = 'invalid_message'] of cases) {
  const refused = await f.request('submit', request);
  assert.equal(refused.status, 400, label + ': ' + refused.text);
  assert.deepEqual(refused.body, {error}, label);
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
 await new RelayControl(f.db.pool).stop();
 assert.equal((await configuration(true)).body.emailRelay.paidFailures.typedRetry, undefined);
});


test('the removed sending choice answers 404, and the reply address still saves', async t => {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 const account = (action: string, fields: Record<string, string>) => f.request('/api/account/venue-email/' + action,
  {installationId: venue.installationId, ...fields},
  {origin: f.origin, cookie: 'cloud_session=' + venue.session.token, 'x-csrf-token': venue.session.csrfToken});
 for (const paid of ['true', 'false']) {
  const removed = await account('paid-consent', {paid});
  assert.equal(removed.status, 404, removed.text);
  assert.deepEqual(removed.body, {error: 'not_found'});
 }
 const saved = await account('save', {replyTo: 'office@example.test'});
 assert.equal(saved.status, 200, saved.text);
 assert.deepEqual(saved.body, {replyTo: 'office@example.test'});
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
  mode: 'local-proof', payloadKeys: f.relay.payloadKeys, suppressionKeys: legacyKeys,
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
  mode: 'local-proof', payloadKeys: f.relay.payloadKeys,
  suppressionKeys: {activeKeyId: 's1', keys: {s1: '22'.repeat(32)}},
  smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT),
 }, paidPlan.planMode, paidPlan.allowances);
 assert.equal((await submit()).status, 202);
 assert.equal(await worker.runOnce(), true);
 await f.db.pool.query("UPDATE relay_messages SET expires_at=clock_timestamp()-interval '32 days' WHERE message_id=$1", [body.messageId]);
 const {now} = (await f.db.pool.query<{now: Date}>('SELECT clock_timestamp() AS now')).rows[0]!;
 const policy = parseHistoryCleanupPolicy({cutoffs: {paidRelayDeliveries: now.toISOString()}});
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
  mode: 'local-proof', payloadKeys: f.relay.payloadKeys,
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

const orderKey = 'order-key_1234.ABCD';
const publicName = 'cafe.example.test';
const orderUrl = `https://${publicName}/_order/o/${orderKey}`;

const ownAddress = 'https://manage.example.test', remoteAddress = 'https://staff-' + publicName;
const reportPath = '/sales/daily-report/2026-11-29';
const linkLines = {
 invitation: (origin: string) => `Enter it in Password at ${origin} or enter these six digits on your till.`,
 email_change: (origin: string) => `\n${origin}/profile\n`,
 daily_report: (origin: string) => `\n\nView full report:\n${origin}${reportPath}`,
 monthly_hours_reminder: (origin: string) => `\nOpen Hours\n${origin}/hours`,
 box_alert: (origin: string) => `\n\nOpen Backups: ${origin}/backup`,
};
type LinkKind = keyof typeof linkLines;
const linkKinds = Object.keys(linkLines) as LinkKind[];
const opens = (text: string, kind: LinkKind, origin: string) =>
 kind === 'daily_report' || kind === 'monthly_hours_reminder' || kind === 'box_alert' ? text.endsWith(linkLines[kind](origin)) : text.includes(linkLines[kind](origin));

async function collection(t: test.TestContext, bounds = {}) {
 const f = await relayFixture();
 t.after(() => f.close());
 const venue = await f.venue();
 await f.enablePaid(venue);
 await f.restart({...f.relay, testInbox: true, bounds: {...f.relay.bounds, ...bounds}});
 const cell = randomUUID();
 await f.db.pool.query(`INSERT INTO remote_cells(id,country,provider,environment,suffix,subnet,public_key,endpoint)
  VALUES($1,'ES','aws','test','cell.example.test',7,'fixture-key','gateway.example.test:51820')`, [cell]);
 async function place(target: typeof venue, name: string, address: string) {
  await f.db.pool.query(`INSERT INTO remote_placements(venue_id,installation_id,cell_id,address,peer_public_key,port)
   VALUES($1,$2,$3,$4::inet,$4::text,443)`, [target.venueId, target.installationId, cell, address]);
  await f.db.pool.query(`INSERT INTO remote_hostnames(hostname,venue_id,kind,assigned_hostname)
   VALUES($1,$2,'public',$1),('staff-'||$1,$2,'staff','staff-'||$1)`, [name, target.venueId]);
  await f.db.pool.query("INSERT INTO installation_services(installation_id,service,state,configuration) VALUES($1,'remote_access','ready',$2)",
   [target.installationId, {staffHostname: 'staff-' + name}]);
 }
 const {code, ...common} = {...venue.body, displayName: 'Café Norte'};
 function receipt(locale: string, link?: {orderUrl: unknown}) {
  const {body, detached} = invoice({...common, locale, messageId: randomUUID()});
  const facts = {invoiceNumber: 'A/1', invoiceType: 'F2', total: '12.34', duplicate: false, ...link};
  return {messageId: body.messageId, envelope: {...venue.proof('email-submit', {...body, facts}), ...detached}};
 }
 function ready(locale: string, facts: object = {orderNumber: 42}) {
  const messageId = randomUUID();
  return {messageId, envelope: venue.proof('email-submit',
   {...common, version: 2, class: 'collection_ready', locale, messageId, facts})};
 }
 // Without an origin, the message links to the permission's own address.
 function linked(kind: LinkKind, origin?: string) {
  const messageId = randomUUID(), base = {...common, locale: 'en', messageId}, at = origin ?? ownAddress;
  const v1 = {...base, code: '123456', ...(origin !== undefined && {dashboardOrigin: origin})};
  const report = dailyReportTotals(base);
  const body = {
   invitation: {...v1, class: 'invitation'},
   email_change: {...v1, class: 'email_change', codeExpiresAt: common.expiresAt},
   daily_report: {...report, facts: {...report.facts, salesUrl: at + reportPath}},
   monthly_hours_reminder: {...base, version: 2, class: 'monthly_hours_reminder',
    facts: {periodStart: '2026-01-01', scheduledCloseAt: '2026-02-01T00:00:00Z', count: 1, hoursUrl: at + '/hours'}},
   box_alert: {...base, version: 2, class: 'box_alert',
    facts: {code: 'backup.resumed', working: [{place: 'off_box', day: '2026-12-25'}], failing: [], backupsUrl: at + '/backup'}},
  }[kind];
  return {messageId, envelope: venue.proof('email-submit', body)};
 }
 const submit = async ({envelope}: {envelope: object}) => {
  const {status, body} = await f.request('submit', envelope);
  return status === 202 ? 202 : [status, body.error ?? body.state];
 };
 const charged = async () => (await f.db.pool.query(
  "SELECT count(*)::int AS n FROM billing_allowance_reservations WHERE service='transactional_email'")).rows[0].n;
 function booking(kind = 'booking_confirmed', locale = 'en', changes = {}, fields = {}) {
  const messageId = randomUUID();
  const facts = {businessDay: '2031-02-14', arrival: '2031-02-14T20:00:00Z', until: '2031-02-14T21:30:00Z',
   party: 3, guestName: 'Alex <Guest>', venueAddress: 'Main Street', venuePhone: '+34 123456789',
   area: 'Patio', holdMinutes: 15, changeUntil: '2031-02-13T17:00:00Z', ...changes};
  return {messageId, envelope: venue.proof('email-submit',
   {...common, version: 2, class: kind, locale, messageId, facts, ...fields})};
 }
 return {f, venue, place, receipt, ready, booking, linked, submit, charged, deliver: () => f.deliver(paidPlan.planMode)};
}

test('a receipt links to its collection order in both versions of the email, once', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const english = c.receipt('en', {orderUrl}), spanish = c.receipt('es', {orderUrl}), plain = c.receipt('en');
 for (const message of [english, spanish, plain]) assert.equal(await c.submit(message), 202);
 assert.deepEqual(await c.submit(english), [200, 'queued']);
 const mail = await c.deliver();
 assert.deepEqual(await c.submit(english), [200, 'accepted']);
 assert.equal(await c.charged(), 3);

 const unlinked = await mail(plain);
 assertPlainReceipt(unlinked, 'no order');
 for (const [message, subject, amount, action] of [
  [english, 'Simplified invoice A/1', '€12.34', 'View order'],
  [spanish, 'Factura simplificada A/1', '12,34 €', 'Ver pedido'],
 ] as const) {
  const {html, ...rest} = await mail(message);
  assert.deepEqual(rest, {subject, text: 'Café Norte\n' + subject + '\nTotal\n' + amount + '\n\n' + action + ':\n' + orderUrl, files: ['A-1.pdf']});
  assert.deepEqual(html.match(/href="[^"]*"/g), ['href="' + orderUrl + '"']);
  assert.ok(html.includes('>' + action + '</a>'));
  assert.ok(html.includes('>Café Norte</h2>') && html.includes('>' + subject + '</h3>') && html.includes('>' + amount + '</strong>'));
 }
});

function assertPlainReceipt({html, ...rest}: {html: string; subject: string; text: string; files: string[]}, label: string) {
 assert.deepEqual(rest, {subject: 'Simplified invoice A/1', text: 'Café Norte\nSimplified invoice A/1\nTotal\n€12.34', files: ['A-1.pdf']}, label);
 assert.match(html, />Café Norte<\/h2>.*>Simplified invoice A\/1<\/h3>.*>€12\.34<\/strong>/s, label);
 assert.doesNotMatch(html, /href|https?:|_order|View order/i, label);
}

test('a receipt keeps the printed order link after a custom domain is connected', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 await c.f.db.pool.query("UPDATE remote_hostnames SET hostname='custom.example.test' WHERE venue_id=$1 AND kind='public'", [c.venue.venueId]);
 const receipt = c.receipt('en', {orderUrl});
 assert.equal(await c.submit(receipt), 202);
 const mail = await (await c.deliver())(receipt);
 assert.ok(mail.text.includes(orderUrl));
 assert.ok(mail.html.includes('href="' + orderUrl + '"'));
});

test('a receipt links to the chosen address only while it belongs to this venue and is enabled', async t => {
 const c = await collection(t);
 await c.place(c.venue, 'printed.example.test', '10.77.7.2');
 await c.f.db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)', [c.venue.venueId, publicName]);
 const first = c.receipt('en', {orderUrl});
 assert.equal(await c.submit(first), 202);
 await c.f.db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Dispute' WHERE venue_id=$1", [c.venue.venueId]);
 const second = c.receipt('en', {orderUrl});
 assert.equal(await c.submit(second), 202);
 const delivered = await c.deliver();
 assert.ok((await delivered(first)).text.includes(orderUrl));
 assertPlainReceipt(await delivered(second), 'disabled name');
});

test('a receipt with a link outside the venue’s own order address arrives without it', async t => {
 const c = await collection(t);
 const unplaced = c.receipt('en', {orderUrl});
 assert.equal(await c.submit(unplaced), 202);
 await c.place(c.venue, 'old.example.test', '10.77.7.2');
 await c.f.db.pool.query("UPDATE remote_hostnames SET hostname=$1,assigned_hostname='generated.example.test' WHERE venue_id=$2 AND kind='public'", [publicName, c.venue.venueId]);
 await c.place(await c.f.venue(), 'other.example.test', '10.77.7.3');
 const bad = [
  ['another venue', orderUrl.replace('cafe', 'other')],
  ['staff name', orderUrl.replace('cafe', 'staff-old')],
  ['old name', orderUrl.replace('cafe', 'old')],
  ['http', orderUrl.replace('https', 'http')],
  ['port', orderUrl.replace('.test/', '.test:443/')],
  ['sign-in', orderUrl.replace('cafe', 'ana:secret@cafe')],
  ['query', orderUrl + '?next=1'],
  ['not text', {url: orderUrl}],
 ] as const;
 const receipts = [['no address', unplaced] as const,
  ...bad.map(([label, value]) => [label, c.receipt('en', {orderUrl: value})] as const)];
 for (const [label, message] of receipts.slice(1)) assert.equal(await c.submit(message), 202, label);
 assert.deepEqual(await c.submit(receipts[1]![1]), [200, 'queued']);
 const mail = await c.deliver();
 for (const [label, message] of receipts) {
  assertPlainReceipt(await mail(message), label);
 }
});

test('Ready names the order in the customer’s language and refuses anything else', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const sent = ([
  ['en', 'Your order 42 is ready'], ['es', 'Tu pedido 42 está listo'],
  ['ca', 'La teva comanda 42 està a punt'], ['gl', 'O teu pedido 42 está listo'],
 ] as const).map(([locale, subject]) => ({subject, message: c.ready(locale)}));
 for (const {subject, message} of sent) assert.equal(await c.submit(message), 202, subject);
 const refused = {
  language: c.ready('eu'), zero: c.ready('en', {orderNumber: 0}), link: c.ready('en', {orderNumber: 42, orderUrl}),
  'Catalan receipt': c.receipt('ca'),
 };
 for (const [label, message] of Object.entries(refused)) {
  assert.deepEqual(await c.submit(message), [400, 'invalid_message'], label);
 }
 assert.equal(await c.charged(), 4);
 const mail = await c.deliver();
 for (const {subject, message} of sent) {
  const {html, ...rest} = await mail(message);
  assert.deepEqual(rest, {subject, text: subject + '\nCafé Norte', files: []});
  assert.match(html, />Café Norte<\/h2>.*>42<\/strong>/s);
  assert.doesNotMatch(html, /href|https?:/i);
 }
});

test('Ready stops at half of the restaurant’s hourly limit and receipts use the rest', async t => {
 const c = await collection(t, {grantLimit: 4, epoch: new Date(Date.now() - 60000).toISOString()});
 assert.equal(await c.submit(c.receipt('en')), 202);
 assert.equal(await c.submit(c.ready('en')), 202);
 assert.deepEqual(await c.submit(c.ready('en')), [429, 'rate_limited']);
 for (let i = 0; i < 2; i++) assert.equal(await c.submit(c.receipt('en')), 202);
 assert.deepEqual(await c.submit(c.receipt('en')), [429, 'rate_limited']);
 assert.equal(await c.charged(), 4);
});

for (const limit of [1, 3]) test(`Ready rounds half of an hourly limit of ${limit} down`, async t => {
 const c = await collection(t, {grantLimit: limit, epoch: new Date(Date.now() - 60000).toISOString()});
 const half = Math.floor(limit / 2);
 for (let i = 0; i < half; i++) assert.equal(await c.submit(c.ready('en')), 202);
 assert.deepEqual(await c.submit(c.ready('en')), [429, 'rate_limited']);
 for (let i = half; i < limit; i++) assert.equal(await c.submit(c.receipt('en')), 202);
 assert.deepEqual(await c.submit(c.receipt('en')), [429, 'rate_limited']);
 assert.equal(await c.charged(), limit);
});

test('a link opens the remote Dashboard only when the box asks', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const sent = linkKinds.flatMap(kind => [undefined, remoteAddress].map(asked => ({kind, asked, message: c.linked(kind, asked)})));
 for (const {kind, asked, message} of sent) assert.equal(await c.submit(message), 202, kind + ' ' + asked);
 const mail = await c.deliver();
 for (const {kind, asked, message} of sent) {
  const {text, html} = await mail(message), other = asked ? ownAddress : remoteAddress;
  assert.ok(opens(text, kind, asked ?? ownAddress), kind + ' ' + text);
  assert.equal((text + html).includes(other), false, kind);
 }
});

test('a link follows the name the box was given', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const custom = 'https://panel.example.test';
 await c.f.db.pool.query("UPDATE remote_hostnames SET hostname='panel.example.test' WHERE venue_id=$1 AND kind='staff'", [c.venue.venueId]);
 for (const kind of ['invitation', 'daily_report'] as const) {
  assert.equal(await c.submit(c.linked(kind, remoteAddress)), 202, kind);
  assert.deepEqual(await c.submit(c.linked(kind, custom)), [400, 'invalid_message'], kind);
 }
 await c.f.db.pool.query("UPDATE remote_hostnames SET hostname=assigned_hostname WHERE venue_id=$1 AND kind='staff'", [c.venue.venueId]);
 await c.f.db.pool.query('UPDATE installation_services SET configuration=$2 WHERE installation_id=$1',
  [c.venue.installationId, {staffHostname: 'panel.example.test'}]);
 for (const kind of ['invitation', 'daily_report'] as const) {
  assert.equal(await c.submit(c.linked(kind, custom)), 202, kind);
  assert.deepEqual(await c.submit(c.linked(kind, remoteAddress)), [400, 'invalid_message'], kind);
 }
 // The permission's own address stays available, also when the box names it.
 assert.equal(await c.submit(c.linked('invitation', ownAddress)), 202);
});

test('a link to any other address is refused', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 await c.place(await c.f.venue(), 'other.example.test', '10.77.7.3');
 const refuse = async (address: string, kinds: readonly LinkKind[] = ['invitation', 'email_change', 'daily_report']) => {
  for (const kind of kinds) assert.deepEqual(await c.submit(c.linked(kind, address)), [400, 'invalid_message'], kind + ' ' + address);
 };
 await refuse('https://staff-other.example.test', linkKinds);
 for (const address of ['https://' + publicName, remoteAddress + ':8443', remoteAddress + '/x', 'https://ana@staff-' + publicName]) await refuse(address);
 await refuse('no address', ['email_change', 'daily_report']);
 await refuse(remoteAddress + '/', ['invitation']);
 // Only the invitation with a code and the change of address may name an address.
 const {code: _, ...rest} = JSON.parse(JSON.parse(Buffer.from(c.linked('invitation', remoteAddress).envelope.payload, 'base64url').toString()).at(-1));
 for (const body of [{...rest, token: randomBytes(32).toString('base64url')}, {...rest, class: 'password_reset', code: '123456'}])
  assert.deepEqual(await c.submit({envelope: c.venue.proof('email-submit', body)}), [400, 'invalid_message'], body.class);
 await c.f.db.pool.query("UPDATE installation_services SET state='unconfigured' WHERE installation_id=$1", [c.venue.installationId]);
 await refuse(remoteAddress);
 await c.f.db.pool.query("UPDATE installation_services SET state='ready',configuration='{}' WHERE installation_id=$1", [c.venue.installationId]);
 for (const name of ['undefined', 'null']) await refuse('https://' + name, ['invitation']);
 assert.equal(await c.charged(), 0);
 for (const table of ['relay_messages', 'relay_reservations'])
  assert.equal((await c.f.db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n, 0, table);
});

test('a queued email keeps the link it was accepted with', async t => {
 const c = await collection(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const sent = linkKinds.map(kind => ({kind, message: c.linked(kind, remoteAddress)}));
 for (const {kind, message} of sent) assert.equal(await c.submit(message), 202, kind);
 await c.f.db.pool.query('UPDATE installation_services SET configuration=$2 WHERE installation_id=$1',
  [c.venue.installationId, {staffHostname: 'panel.example.test'}]);
 const mail = await c.deliver();
 for (const {kind, message} of sent) assert.ok(opens((await mail(message)).text, kind, remoteAddress), kind);
});

function checkGuestLogs(t: test.TestContext) {
 const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map(method => t.mock.method(console, method, () => {}));
 t.after(() => {
  const entries = logs.flatMap(log => log.mock.calls.map(call => call.arguments));
  assert.doesNotMatch(inspect(entries, {depth: null, maxArrayLength: null, maxStringLength: null}), /Alex/);
 });
}

test('Booking sends the seven notices once in the signed language and drops the guest details', async t => {
 const c = await collection(t);
 checkGuestLogs(t);
 await c.place(c.venue, publicName, '10.77.7.2');
 const bookingUrl = 'https://' + publicName + '/_book/b/' + orderKey;
 const bookAgainUrl = 'https://' + publicName + '/_book/cafe';
 const messages = [
  ['booking_confirmed', 'en', 'Your table is booked'],
  ['booking_changed', 'es', 'Tu reserva ha cambiado'],
  ['booking_requested', 'ca-ES-valencia', 'Hem rebut la teua sol·licitud'],
  ['booking_declined', 'en', 'We can’t take your booking'],
  ['booking_missed', 'ca', 'No hem pogut confirmar la teva taula'],
  ['booking_cancelled', 'gl', 'A túa reserva cancelouse'],
  ['booking_reminder', 'en', 'See you tomorrow'],
 ].map(([kind, locale, subject]) => ({kind, locale, subject, message: c.booking(kind, locale,
  {bookingUrl, bookAgainUrl, ...(kind === 'booking_declined' && {message: 'Sorry <b>full</b>'})})}));
 for (const {message, kind} of messages) assert.equal(await c.submit(message), 202, kind);
 assert.deepEqual(await c.submit(messages[0]!.message), [200, 'queued']);
 assert.equal(await c.charged(), 7);
 const delivered = await c.deliver();
 for (const {kind, locale, subject, message} of messages) {
  const {html, text, subject: actual} = await delivered(message);
  assert.equal(actual, subject);
  if (kind === 'booking_confirmed' || kind === 'booking_changed' || kind === 'booking_requested' || kind === 'booking_reminder') {
   const url = bookingUrl + '?lang=' + locale;
   assert.ok(html.includes('href="' + url + '"'), url);
   assert.ok(text.includes(url), url);
  }
  if (kind === 'booking_confirmed') {
   assert.match(html, /Alex &lt;Guest&gt;/);
   for (const value of ['21:00', '22:30', '18:00', '15', 'Patio', bookingUrl]) assert.ok(text.includes(value), value);
  }
  if (kind === 'booking_declined') {
   assert.match(html, /Sorry &lt;b&gt;full&lt;\/b&gt;/);
   assert.ok(text.includes(bookAgainUrl));
   assert.doesNotMatch(html + text, /[?]lang=/);
  }
 }
 assert.equal((await c.f.db.pool.query('SELECT count(*)::int AS n FROM relay_messages WHERE payload IS NOT NULL')).rows[0].n, 0);
});

test('Booking checks each link on submission and removes a disabled address before delivery', async t => {
 const c = await collection(t);
 checkGuestLogs(t);
 await c.place(c.venue, 'printed.example.test', '10.77.7.2');
 await c.f.db.pool.query('INSERT INTO venue_names(venue_id,hostname) VALUES($1,$2)', [c.venue.venueId, publicName]);
 const bookingUrl = 'https://' + publicName + '/_book/b/' + orderKey;
 const bookAgainUrl = 'https://printed.example.test/_book/cafe';
 const foreign = c.booking('booking_confirmed', 'en', {bookingUrl: bookingUrl.replace(publicName, 'other.example.test')});
 const staff = c.booking('booking_declined', 'en', {bookAgainUrl: 'https://staff-printed.example.test/_book/cafe'});
 for (const message of [foreign, staff]) assert.equal(await c.submit(message), 202);
 assert.deepEqual(await c.submit(c.booking('booking_confirmed', 'en', {bookingUrl: bookingUrl + '?extra'})), [400, 'invalid_message']);
 assert.deepEqual(await c.submit(c.booking('booking_confirmed', 'en', {bookingUrl: bookingUrl + '?lang=en'})), [400, 'invalid_message']);
 const privateMail = c.booking('booking_requested', 'en', {bookingUrl, bookAgainUrl});
 const confirmation = c.booking('booking_confirmed', 'en', {bookingUrl, bookAgainUrl});
 const publicMail = c.booking('booking_cancelled', 'en', {bookingUrl, bookAgainUrl});
 for (const message of [privateMail, confirmation, publicMail]) assert.equal(await c.submit(message), 202);
 await c.f.db.pool.query("UPDATE venue_names SET disabled_at=now(),reason='Dispute' WHERE venue_id=$1", [c.venue.venueId]);
 await c.f.db.pool.query("UPDATE remote_hostnames SET hostname='other.example.test' WHERE venue_id=$1 AND kind='public'", [c.venue.venueId]);
 const delivered = await c.deliver();
 for (const message of [foreign, staff]) {
  const {html, text} = await delivered(message);
  assert.doesNotMatch(html + text, /other\.example|staff-printed/);
  if (message === foreign) assert.doesNotMatch(html + text, /You can change this booking until|18:00/);
 }
 const confirmed = await delivered(confirmation);
 assert.doesNotMatch(confirmed.html + confirmed.text, /You can change this booking until|18:00|_book\/b\//);
 const {html, text} = await delivered(privateMail);
 assert.ok(!html.includes(orderKey) && !text.includes(orderKey));
 assert.ok((await delivered(publicMail)).text.includes(bookAgainUrl));
});

test('Booking and collection share half the venue limit and leave room for receipts', async t => {
 const c = await collection(t, {grantLimit: 4, epoch: new Date(Date.now() - 60000).toISOString()});
 assert.equal(await c.submit(c.ready('en')), 202);
 assert.equal(await c.submit(c.booking()), 202);
 assert.deepEqual(await c.submit(c.booking()), [429, 'rate_limited']);
 assert.equal(await c.submit(c.receipt('en')), 202);
 assert.equal(await c.charged(), 3);
});

test('Booking shares the recipient limit even with a different message class', async t => {
 const c = await collection(t, {recipientLimit: 1, epoch: new Date(Date.now() - 60000).toISOString()});
 assert.equal(await c.submit(c.booking()), 202);
 assert.deepEqual(await c.submit(c.booking('booking_changed')), [429, 'rate_limited']);
});

test('Booking reminder uses the venue date at delivery after midnight', async t => {
 const c = await collection(t);
 const reminder = c.booking('booking_reminder');
 assert.equal(await c.submit(reminder), 202);
 t.mock.method(Date, 'now', () => Date.parse('2031-02-13T23:05:00Z'));
 const {subject, html, text} = await (await c.deliver())(reminder);
 assert.equal(subject, 'See you today');
 for (const part of [html, text]) assert.ok(part.includes(subject));
});

test('Booking reminders expire at arrival and cannot extend the signed day', async t => {
 const c = await collection(t);
 const reminder = (minutes: number, lifetime: number) => c.booking('booking_reminder', 'en',
  {arrival: new Date(Date.now() + minutes * 60000).toISOString(), until: undefined},
  {expiresAt: new Date(Date.now() + lifetime * 60000).toISOString()});
 const soon = reminder(10, 30);
 const result = await c.f.request('submit', soon.envelope);
 assert.equal(result.status, 202);
 const expiry = Date.parse(result.body.expiresAt);
 assert.ok(expiry <= Date.now() + 600000 && expiry > Date.now() + 540000);
 assert.deepEqual(await c.submit(reminder(-1, 30)), [400, 'invalid_message']);
 assert.deepEqual(await c.submit(reminder(1500, 1441)), [400, 'invalid_message']);
});

test('Booking refuses a blocked recipient without logging or retaining the guest name', async t => {
 const c = await collection(t);
 const worker = new RelayWorker(c.f.db.pool, {
  mode: 'local-proof', payloadKeys: c.f.relay.payloadKeys, smtpPort: Number(process.env.MAILPIT_TEST_SMTP_PORT),
  suppressionKeys: {activeKeyId: 's1', keys: {s1: randomBytes(32).toString('hex')}},
 }, paidPlan.planMode, paidPlan.allowances);
 checkGuestLogs(t);
 await worker.suppress(c.venue.body.recipient);
 const message = c.booking();
 assert.equal(await c.submit(message), 202);
 assert.equal(await worker.runOnce(), true);
 const {rows} = await c.f.db.pool.query('SELECT state,reason,payload,attempts FROM relay_messages WHERE message_id=$1', [message.messageId]);
 assert.deepEqual(rows, [{state: 'failed', reason: 'refused', payload: null, attempts: 0}]);
});
