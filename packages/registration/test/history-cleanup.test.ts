import {resetSchema} from './fixtures/reset-schema.ts';
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {after, before, beforeEach, test} from 'node:test';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {HistoryCleanup, parseHistoryCleanupPolicy} from '../src/history-cleanup.ts';
import {UsageReconciler} from '../src/usage-metering.ts';
import {migrate} from '../src/migrate.ts';
import {bindProviderId} from '../src/mail-attempts.ts';
import {readPaidRelayFailures} from '../src/relay-grants.ts';
import {lockMailScope} from '../src/recipient-suppression.ts';
import {applySesFeedback} from '../src/ses-feedback-store.ts';
import {lockPaidMailPause,resumePaidMail} from '../src/paid-mail-pause.ts';
import {parseSesFeedback} from '../src/ses-feedback-event.ts';
import {transaction} from '../src/transaction.ts';
import {config as feedbackConfig, keys} from './fixtures/mail-attempt.ts';
import {feedbackEnvelope, feedbackEvent} from './fixtures/ses-feedback.ts';
import {seedRelayProviderHistory as seedPaidHistory} from './fixtures/paid-history.ts';
import {EmailWorker} from '../src/email-outbox.ts';
import {createLocalAccountMailer} from '../src/local-mailer.ts';
import {captured} from './fixtures/captured-mail.ts';
import {testOutbox as outbox} from './fixtures/delivery.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Run through scripts/test-postgres.mjs');
const schema = `history_${randomUUID().replaceAll('-', '')}`;
const options = `-c search_path=${schema} -c statement_timeout=10000`;
const admin = new Pool({connectionString: url});
const pool = new Pool({connectionString: url, options, application_name: `${schema}_cleanup`});
const otherPool = new Pool({connectionString: url, options, application_name: `${schema}_worker`});
const racePool = new Pool({connectionString: url, options: `${options} -c lock_timeout=150`, application_name: `${schema}_race`});
const cleanup = new HistoryCleanup(pool);
const execute = promisify(execFile);
const accountId = randomUUID(), organisationId = randomUUID(), businessId = randomUUID();
const venueId = randomUUID(), installationId = randomUUID();
const old = '2020-01-01T00:00:00.000Z', cutoff = '2025-01-01T00:00:00.000Z';
const older = '2019-12-31T23:55:00.000Z';
const future = '2030-01-01T00:00:00.000Z';
const hash = (character: string) => character.repeat(64);

before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`);
  await migrate(pool);
});
after(async () => {
  await Promise.all([pool.end(), otherPool.end(), racePool.end()]);
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
});
beforeEach(async () => {
  await resetSchema(pool);
  await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [accountId]);
  await pool.query('INSERT INTO organisations(id) VALUES($1)', [organisationId]);
  await pool.query('INSERT INTO legal_businesses(id,organisation_id) VALUES($1,$2)', [businessId, organisationId]);
  await pool.query('INSERT INTO organisation_memberships(account_id,organisation_id,can_register_venues,is_owner) VALUES($1,$2,true,true)', [accountId, organisationId]);
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",
    [venueId, organisationId, businessId]);
  await pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)', [installationId, venueId, `key:${installationId}`]);
  await pool.query("INSERT INTO installation_services(installation_id,service) VALUES($1,'remote_access'),($1,'continuous_backup'),($1,'retained_snapshots')", [installationId]);
});

async function count(table: string) {
  return Number((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
}

function cliDatabaseUrl() {
  const databaseUrl = new URL(url!);
  databaseUrl.searchParams.set('options', `-c search_path=${schema} -c statement_timeout=10000`);
  return databaseUrl.href;
}

test('pairing cleanup includes expired setup attempts in its existing batch budget', async () => {
  const legacy = randomUUID(), expired = randomUUID(), recent = randomUUID();
  await pool.query(`INSERT INTO pairing_requests(id,public_key,environment,code_hash,expires_at)
    VALUES($1,'legacy-key','test',$2,$3)`, [legacy, hash('a'), old]);
  await pool.query(`INSERT INTO setup_pairing_attempts(id,public_key,redirect_uri,state,code_challenge,expires_at)
    VALUES($1,'setup-key','https://box.example.test/cloud/pairing/callback','state','challenge',$3),
          ($2,'setup-key','https://box.example.test/cloud/pairing/callback','state','challenge',$4)`,
  [expired, recent, older, future]);
  const policy = parseHistoryCleanupPolicy({cutoffs: {pairingRequests: cutoff}, chunkSize: 1});
  assert.deepEqual((await cleanup.run(policy, {apply: false})).categories.pairingRequests,
    {cutoff, eligible: 2, blocked: 0, deleted: 0, hasMore: true});
  assert.equal((await cleanup.run(policy, {apply: true})).categories.pairingRequests?.deleted, 1);
  assert.equal((await cleanup.run(policy, {apply: true})).categories.pairingRequests?.hasMore, false);
  assert.deepEqual((await pool.query('SELECT id FROM setup_pairing_attempts')).rows, [{id: recent}]);
});

test('history cleanup policy accepts only explicit timezone-bearing category cutoffs', () => {
  const policy = parseHistoryCleanupPolicy({
    cutoffs: {
      sessions: '2026-01-02T03:04:05.000Z',
      backupTombstones: '2025-12-01T00:00:00+01:00',
    },
    chunkSize: 37,
  });
  assert.deepEqual(policy, {
    cutoffs: {
      sessions: '2026-01-02T03:04:05.000Z',
      backupTombstones: '2025-11-30T23:00:00.000Z',
    },
    chunkSize: 37,
  });
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(Object.isFrozen(policy.cutoffs), true);
  assert.equal('signupRequests' in policy.cutoffs, false);
});

test('history cleanup policy rejects ambiguous, unknown and unbounded input', () => {
  for (const value of [
    null, [], {}, {cutoffs: null}, {cutoffs: {}, extra: true},
    {cutoffs: {unknown: '2026-01-01T00:00:00Z'}},
    {cutoffs: {sessions: 1}},
    {cutoffs: {sessions: '2026-01-01'}},
    {cutoffs: {sessions: '2026-01-01T00:00:00'}},
    {cutoffs: {sessions: 'not-a-date'}},
    {cutoffs: {}, chunkSize: 0},
    {cutoffs: {}, chunkSize: 1001},
    {cutoffs: {}, chunkSize: 1.5},
  ]) assert.throws(() => parseHistoryCleanupPolicy(value), /Invalid history cleanup policy/);
});

test('a future cutoff is refused before it can delete live authority or fresh replay results', async () => {
  await pool.query(`INSERT INTO cloud_sessions(token_hash,csrf_hash,account_id,created_at,last_seen_at,absolute_expires_at)
    VALUES($1,$2,$3,clock_timestamp(),clock_timestamp(),clock_timestamp()+interval '12 hours')`,
  [hash('9'), hash('0'), accountId]);
  await pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result)
    VALUES($1,$2,'fresh-result','{}')`, [installationId, randomUUID()]);
  const policy = parseHistoryCleanupPolicy({cutoffs: {sessions: future, registrationOperations: future}});
  await assert.rejects(cleanup.run(policy, {apply: true}), /Invalid history cleanup policy/);
  assert.equal(await count('cloud_sessions'), 1);
  assert.equal(await count('installation_operations'), 1);
});

test('one run removes an expired WebAuthn ceremony before its ended session', async () => {
  const tokenHash = hash('7');
  await pool.query(`INSERT INTO cloud_sessions(token_hash,csrf_hash,account_id,created_at,last_seen_at,absolute_expires_at,ended_at)
    VALUES($1,$2,$3,$4,$4,$4,$4)`, [tokenHash, hash('6'), accountId, old]);
  await pool.query(`INSERT INTO cloud_webauthn_ceremonies(id,kind,challenge,account_id,session_token_hash,created_at,expires_at,consumed_at)
    VALUES($1,'registration','expired-session-challenge',$2,$3,$4,$5,$5)`,
  [randomUUID(), accountId, tokenHash, older, old]);

  const report = await cleanup.run(parseHistoryCleanupPolicy({cutoffs: {
    sessions: cutoff, webauthnCeremonies: cutoff,
  }}), {apply: true});

  assert.equal(report.categories.webauthnCeremonies?.deleted, 1);
  assert.equal(report.categories.sessions?.deleted, 1);
  assert.equal(await count('cloud_webauthn_ceremonies'), 0);
  assert.equal(await count('cloud_sessions'), 0);
});

test('dry run and apply bound identity, registration, delivery and operation history', async () => {
  await pool.query(`INSERT INTO cloud_sessions(token_hash,csrf_hash,account_id,created_at,last_seen_at,absolute_expires_at,ended_at)
    VALUES($1,$2,$3,$4,$4,$4,$4),($5,$6,$3,$4,$4,$4,$4),($7,$8,$3,$9,$9,$9,NULL)`,
  [hash('a'), hash('b'), accountId, old, hash('c'), hash('d'), hash('e'), hash('f'), future]);
  await pool.query(`INSERT INTO cloud_webauthn_ceremonies(id,kind,challenge,account_id,session_token_hash,created_at,expires_at)
    VALUES($1,'registration','live_challenge',$2,$3,$4,$5)`,
  [randomUUID(), accountId, hash('c'), future, '2030-01-01T00:05:00.000Z']);
  await pool.query(`INSERT INTO cloud_webauthn_ceremonies(id,kind,challenge,created_at,expires_at,consumed_at)
    VALUES($1,'authentication','old_challenge',$2,$3,$3)`, [randomUUID(), old, '2020-01-01T00:05:00.000Z']);

  await pool.query(`INSERT INTO signup_requests(token_hash,email,created_at,expires_at)
    VALUES($1,'remove@example.test',$3,$4),($2,'blocked@example.test',$3,$4),($5,'recent@example.test',$6,$7)`,
  [hash('1'), hash('2'), older, old, hash('3'), '2029-12-31T23:55:00.000Z', future]);
  await pool.query(`INSERT INTO email_outbox(id,kind,token_hash,key_id,payload,status,created_at,expires_at,available_at)
    VALUES($1,'verification',$2,'key',decode('00','hex'),'pending',$3,$4,$3)`, [randomUUID(), hash('2'), old, future]);
  await pool.query(`INSERT INTO password_reset_requests(token_hash,email,created_at,expires_at,consumed_at)
    VALUES($1,'reset@example.test',$2,$3,$3),($4,'recent-reset@example.test',$5,$6,NULL)`,
  [hash('4'), older, old, hash('5'), '2029-12-31T23:55:00.000Z', future]);

  await pool.query(`INSERT INTO pairing_requests(id,public_key,requested_venue_id,environment,code_hash,expires_at)
    VALUES($1,'pair-old',$2,'test',$3,$4),($5,'pair-recent',$6,'test',$7,$8)`,
  [randomUUID(), randomUUID(), hash('6'), old, randomUUID(), randomUUID(), hash('7'), future]);
  await pool.query(`INSERT INTO connection_requests(operation_id,installation_key,requested_venue_id,environment,organisation_id,legal_business_id,created_at,expires_at)
    VALUES($1,'connection-old',$2,'test',$3,$4,$5,$5),($6,'connection-recent',$7,'test',$3,$4,$8,$8)`,
  [randomUUID(), randomUUID(), organisationId, businessId, old, randomUUID(), randomUUID(), future]);
  await pool.query(`INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at)
    VALUES($1,$2,'old-digest','{}',$3),($1,$4,'recent-digest','{}',$5)`,
  [installationId, randomUUID(), old, randomUUID(), future]);

  const genericOutbox = randomUUID(), alertOutbox = randomUUID(), openOutbox = randomUUID();
  const incidentId = randomUUID(), openIncidentId = randomUUID();
  await pool.query(`INSERT INTO email_outbox(id,kind,status,created_at,expires_at,available_at,finished_at)
    VALUES($1,'password_changed','sent',$4,$4,$4,$4),($2,'service_alert','sent',$4,$4,$4,$4),
      ($3,'service_alert','sent',$4,$4,$4,$4)`, [genericOutbox, alertOutbox, openOutbox, old]);
  await pool.query(`INSERT INTO venue_incidents(id,venue_id,kind,status,revision,opened_at,changed_at)
    VALUES($1,$2,'disconnected','recovered',2,$3,$3),($4,$2,'snapshot_stale','open',1,$3,$3)`,
  [incidentId, venueId, old, openIncidentId]);
  await pool.query(`INSERT INTO service_alert_deliveries(outbox_id,incident_id,revision,state,account_id)
    VALUES($1,$3,2,'recovered',$5),($2,$4,1,'open',$5)`,
  [alertOutbox, openOutbox, incidentId, openIncidentId, accountId]);

  await new UsageReconciler(pool).runOnce(100);

  const policy = parseHistoryCleanupPolicy({cutoffs: {
    sessions: cutoff, signupRequests: cutoff, passwordResetRequests: cutoff, webauthnCeremonies: cutoff,
    pairingRequests: cutoff, registrationOperations: cutoff, emailDeliveries: cutoff,
  }, chunkSize: 100});
  const beforeCounts = {
    sessions: await count('cloud_sessions'), signup: await count('signup_requests'), reset: await count('password_reset_requests'),
    ceremonies: await count('cloud_webauthn_ceremonies'), pairing: await count('pairing_requests'),
    connections: await count('connection_requests'), operations: await count('installation_operations'),
    outbox: await count('email_outbox'), deliveries: await count('service_alert_deliveries'), incidents: await count('venue_incidents'),
  };
  const dry = await cleanup.run(policy, {apply: false});
  assert.deepEqual({sessions: dry.categories.sessions, signup: dry.categories.signupRequests,
    reset: dry.categories.passwordResetRequests, ceremonies: dry.categories.webauthnCeremonies,
    pairing: dry.categories.pairingRequests, operations: dry.categories.registrationOperations,
    delivery: dry.categories.emailDeliveries}, {
    sessions: {cutoff, eligible: 1, blocked: 1, deleted: 0, hasMore: true},
    signup: {cutoff, eligible: 1, blocked: 1, deleted: 0, hasMore: true},
    reset: {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true},
    ceremonies: {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true},
    pairing: {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true},
    operations: {cutoff, eligible: 2, blocked: 0, deleted: 0, hasMore: true},
    delivery: {cutoff, eligible: 2, blocked: 1, deleted: 0, hasMore: true},
  });
  assert.deepEqual({
    sessions: await count('cloud_sessions'), signup: await count('signup_requests'), reset: await count('password_reset_requests'),
    ceremonies: await count('cloud_webauthn_ceremonies'), pairing: await count('pairing_requests'),
    connections: await count('connection_requests'), operations: await count('installation_operations'),
    outbox: await count('email_outbox'), deliveries: await count('service_alert_deliveries'), incidents: await count('venue_incidents'),
  }, beforeCounts);

  const applied = await cleanup.run(policy, {apply: true});
  assert.equal(applied.categories.sessions?.deleted, 1);
  assert.equal(applied.categories.registrationOperations?.deleted, 2);
  assert.equal(applied.categories.emailDeliveries?.deleted, 2);
  assert.deepEqual({sessions: await count('cloud_sessions'), signup: await count('signup_requests'),
    reset: await count('password_reset_requests'), ceremonies: await count('cloud_webauthn_ceremonies'),
    pairing: await count('pairing_requests'), connections: await count('connection_requests'),
    operations: await count('installation_operations'), outbox: await count('email_outbox'),
    deliveries: await count('service_alert_deliveries'), incidents: await count('venue_incidents')},
  {sessions: 2, signup: 2, reset: 1, ceremonies: 1, pairing: 1, connections: 1,
    operations: 1, outbox: 2, deliveries: 1, incidents: 2});
});

test('backup cleanup preserves work and references while chunks resume across workers', async () => {
  await pool.query(`INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region)
    VALUES($1,$2,'https://storage.example.test','history-bucket','test')`, [venueId, installationId]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venueId]);
  const pointA = '00000000-0000-4000-8000-000000000011';
  const protectedPoint = '00000000-0000-4000-8000-000000000012';
  const recoveredPoint = '00000000-0000-4000-8000-000000000013';
  const blockedPoint = '00000000-0000-4000-8000-000000000014';
  const node = randomUUID();
  for (const [id, deleted] of [[pointA, true], [protectedPoint, false], [recoveredPoint, true], [blockedPoint, true]] as const) {
    await pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,expired_at,cleaned_at)
      VALUES($1,$2,$3,1,$4,$5,$5)`, [id, venueId, installationId, old, deleted ? old : null]);
    await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification,deleting,deleted_at)
      VALUES($1,$2,$3,1,'snapshot',$4,$5,1,$6,'daily',$7,'{}','verified',$8,$9)`,
    [id, venueId, installationId, `snapshots/${id}`, id.slice(-1).repeat(64), old, node, deleted, deleted ? old : null]);
  }
  await pool.query(`INSERT INTO backup_verifications(id,point_id,digest,verifier,outcome,checked_at)
    VALUES($1,$2,$3,'history-test','verified',$4),($5,$6,$7,'history-test','verified',$4)`,
  [randomUUID(), pointA, '1'.repeat(64), old, randomUUID(), recoveredPoint, '3'.repeat(64)]);

  const oldRecovery = randomUUID(), blockedRecovery = randomUUID(), activeRecovery = randomUUID();
  await pool.query(`INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode,status,created_at,expires_at)
    VALUES($1,$2,$3,$4,'recovery-complete','failure','closed',$5,$5),
      ($6,$2,$7,$4,'recovery-blocked','failure','closed',$5,$5),
      ($8,$2,$9,$4,'recovery-active','failure','pending',$10,$10)`,
  [oldRecovery, venueId, recoveredPoint, accountId, old, blockedRecovery, blockedPoint, activeRecovery, protectedPoint, future]);
  await pool.query(`INSERT INTO backup_recovery_requests(id,public_key,code_hash,expires_at,account_id,operation_id)
    VALUES($1,'recovery-complete',$2,$3,$4,$1)`, [oldRecovery, hash('8'), old, accountId]);
  await pool.query(`INSERT INTO installation_replacements(id,venue_id,old_installation_id,public_key,peer_public_key,node_id,created_at,completed_at,result)
    VALUES($1,$2,$3,'replacement-complete','peer-complete',$4,$5,$5,'{}'),
      ($6,$2,$3,'replacement-incomplete','peer-incomplete',$7,$5,NULL,NULL)`,
  [oldRecovery, venueId, installationId, randomUUID(), old,
    blockedRecovery, randomUUID()]);

  const lockedJob = '00000000-0000-4000-8000-000000000021';
  const freeJob = '00000000-0000-4000-8000-000000000022';
  await pool.query(`INSERT INTO backup_jobs(id,kind,venue_id,target_id,status,available_at,last_success_at)
    VALUES($1,'verify',$3,$4,'completed',$5,$5),($2,'verify',$3,$6,'completed',$5,$5),
      ($7,'incoming',$3,$3,'pending',$5,NULL),($8,'retention',$3,$3,'failed',$5,NULL)`,
  [lockedJob, freeJob, venueId, randomUUID(), old, randomUUID(), randomUUID(), randomUUID()]);
  await new UsageReconciler(pool).runOnce(100);
  const policy = parseHistoryCleanupPolicy({cutoffs: {
    backupJobs: cutoff, recoveryHistory: cutoff, backupTombstones: cutoff,
  }, chunkSize: 1});
  const dry = await cleanup.run(policy, {apply: false});
  assert.deepEqual(dry.categories.backupJobs, {cutoff, eligible: 2, blocked: 0, deleted: 0, hasMore: true});
  assert.deepEqual(dry.categories.recoveryHistory, {cutoff, eligible: 1, blocked: 1, deleted: 0, hasMore: true});
  assert.deepEqual(dry.categories.backupTombstones, {cutoff, eligible: 1, blocked: 2, deleted: 0, hasMore: true});

  const lock = await otherPool.connect();
  await lock.query('BEGIN');
  await lock.query('SELECT id FROM backup_jobs WHERE id=$1 FOR UPDATE', [lockedJob]);
  try {
    const first = await cleanup.run(policy, {apply: true});
    assert.equal(first.categories.backupJobs?.deleted, 1, 'the unlocked completed job is the first chunk');
    assert.equal(first.categories.recoveryHistory?.deleted, 1);
    assert.equal(first.categories.backupTombstones?.deleted, 1);
    assert.equal((await pool.query('SELECT count(*) FROM backup_jobs WHERE id=$1', [lockedJob])).rows[0].count, '1');
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }

  const restarted = new HistoryCleanup(pool);
  const second = await restarted.run(policy, {apply: true});
  assert.equal(second.categories.backupJobs?.deleted, 1);
  assert.equal(second.categories.recoveryHistory?.deleted, 0);
  assert.equal(second.categories.backupTombstones?.deleted, 1);
  assert.equal(await count('backup_recovery_requests'), 0);
  assert.equal((await pool.query('SELECT count(*) FROM installation_replacements WHERE id=$1', [oldRecovery])).rows[0].count, '0');
  assert.equal((await pool.query('SELECT count(*) FROM backup_recoveries WHERE id=$1', [oldRecovery])).rows[0].count, '0');
  assert.equal((await pool.query('SELECT count(*) FROM backup_recoveries WHERE id IN($1,$2)', [blockedRecovery, activeRecovery])).rows[0].count, '2');
  assert.equal((await pool.query('SELECT count(*) FROM backup_points WHERE id=ANY($1::uuid[])', [[pointA, recoveredPoint]])).rows[0].count, '0');
  assert.equal((await pool.query('SELECT count(*) FROM backup_captures WHERE id=ANY($1::uuid[])', [[pointA, recoveredPoint]])).rows[0].count, '0');
  assert.equal((await pool.query('SELECT count(*) FROM backup_points WHERE id=ANY($1::uuid[])', [[protectedPoint, blockedPoint]])).rows[0].count, '2');
  assert.equal((await pool.query("SELECT count(*) FROM backup_jobs WHERE status IN('pending','running','failed')")).rows[0].count, '2');
});

test('cleanup preserves every metered source until reconciliation records it',async()=>{
 await pool.query(`INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region)
  VALUES($1,$2,'https://storage.example.test','usage-guard','test')`,[venueId,installationId]);
 await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')",[venueId]);
 const pointId=randomUUID(),recoveryId=randomUUID(),operationId=randomUUID(),outboxId=randomUUID(),incidentId=randomUUID();
 await pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,expired_at,cleaned_at)
  VALUES($1,$2,$3,1,$4,$4,$4)`,[pointId,venueId,installationId,old]);
 await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification,deleting,deleted_at)
  VALUES($1,$2,$3,1,'snapshot',$4,$5,17,$6,'daily',$7,'{}','verified',true,$6)`,
 [pointId,venueId,installationId,`snapshots/${pointId}`,'d'.repeat(64),old,randomUUID()]);
 await pool.query(`INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode,status,created_at,expires_at,restored_at)
  VALUES($1,$2,$3,$4,$5,'failure','closed',$6,$6,$6)`,[recoveryId,venueId,pointId,accountId,`usage-guard-${recoveryId}`,old]);
 await pool.query("INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at) VALUES($1,$2,'usage-guard','{}',$3)",[installationId,operationId,old]);
 await pool.query(`INSERT INTO email_outbox(id,kind,status,created_at,expires_at,available_at,finished_at)
  VALUES($1,'service_alert','sent',$2,$2,$2,$2)`,[outboxId,old]);
 await pool.query(`INSERT INTO venue_incidents(id,venue_id,kind,status,revision,opened_at,changed_at)
  VALUES($1,$2,'disconnected','recovered',2,$3,$3)`,[incidentId,venueId,old]);
 await pool.query("INSERT INTO service_alert_deliveries(outbox_id,incident_id,revision,state,account_id) VALUES($1,$2,2,'recovered',$3)",[outboxId,incidentId,accountId]);
 const policy=parseHistoryCleanupPolicy({cutoffs:{registrationOperations:cutoff,emailDeliveries:cutoff,recoveryHistory:cutoff,backupTombstones:cutoff},chunkSize:100});
 const blocked=await cleanup.run(policy,{apply:true});
 assert.deepEqual(blocked.categories.registrationOperations,{cutoff,eligible:0,blocked:1,deleted:0,hasMore:false});
 assert.deepEqual(blocked.categories.emailDeliveries,{cutoff,eligible:0,blocked:1,deleted:0,hasMore:false});
 assert.deepEqual(blocked.categories.recoveryHistory,{cutoff,eligible:0,blocked:1,deleted:0,hasMore:false});
 assert.deepEqual(blocked.categories.backupTombstones,{cutoff,eligible:0,blocked:1,deleted:0,hasMore:false});
 assert.equal(await count('usage_events'),0);
 const reconciliation=await new UsageReconciler(pool).runOnce(100);
 assert.ok(Object.values(reconciliation.sources).every(source=>source.caughtUp));
 assert.equal(await count('usage_events'),6);
 const cleaned=await cleanup.run(policy,{apply:true});
 assert.equal(cleaned.categories.registrationOperations?.deleted,1);
 assert.equal(cleaned.categories.emailDeliveries?.deleted,1);
 assert.equal(cleaned.categories.recoveryHistory?.deleted,1);
 assert.equal(cleaned.categories.backupTombstones?.deleted,1);
 assert.equal(await count('usage_events'),6);
});

test('cleanup keeps every operation for 15 minutes, whatever the cut-off',async()=>{
 const [young,aged,unmetered]=[randomUUID(),randomUUID(),randomUUID()];
 for(const [operationId,minutes] of [[young,14],[aged,16]] as const)
  await pool.query("INSERT INTO installation_operations(installation_id,operation_id,digest,result,created_at) VALUES($1,$2,'digest','{}',clock_timestamp()-$3*interval '1 minute')",[installationId,operationId,minutes]);
 await new UsageReconciler(pool).runOnce(100);
 assert.equal(await count('usage_events'),2);
 await pool.query("INSERT INTO installation_operations(installation_id,operation_id,digest,result) VALUES($1,$2,'digest','{}')",[installationId,unmetered]);
 const cutoff=(await pool.query('SELECT clock_timestamp() AS now')).rows[0].now.toISOString();
 const {categories}=await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{registrationOperations:cutoff}}),{apply:true});
 assert.deepEqual(categories.registrationOperations,{cutoff,eligible:1,blocked:0,deleted:1,hasMore:false});
 assert.deepEqual((await pool.query('SELECT operation_id FROM installation_operations')).rows.map(row=>row.operation_id).sort(),[young,unmetered].sort());
});

test('history cleanup CLI defaults to dry-run and fails closed without exposing policy contents', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-history-policy-'));
  const policyPath = join(directory, 'policy.json');
  const malformedPath = join(directory, 'private-policy.json');
  const secret = 'private-retention-decision';
  const run = (args: string[]) => execute(process.execPath, ['src/history-cleanup-cli.ts', ...args], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {...process.env, DATABASE_URL: cliDatabaseUrl()},
    encoding: 'utf8',
    timeout: 10000,
  });
  try {
    await writeFile(policyPath, JSON.stringify({cutoffs: {emailDeliveries: cutoff}, chunkSize: 1}));
    await writeFile(malformedPath, `{not-json:${secret}}`);
    await pool.query(`INSERT INTO email_outbox(id,kind,status,created_at,expires_at,available_at,finished_at)
      VALUES($1,'password_changed','sent',$2,$2,$2,$2)`, [randomUUID(), old]);
    const dry = await run(['--policy', policyPath]);
    const dryReport = JSON.parse(dry.stdout);
    assert.equal(dry.stderr, '');
    assert.equal(dryReport.schemaVersion, 1);
    assert.equal(dryReport.mode, 'dry-run');
    assert.equal(dryReport.categories.emailDeliveries.deleted, 0);
    assert.equal(await count('email_outbox'), 1);

    const applied = await run(['--policy', policyPath, '--apply']);
    assert.equal(JSON.parse(applied.stdout).categories.emailDeliveries.deleted, 1);
    assert.equal(await count('email_outbox'), 0);

    for (const args of [['--policy', malformedPath], ['--policy', join(directory, 'missing.json')]]) {
      await assert.rejects(run(args), error => {
        assert.equal(typeof error, 'object');
        const result = error as {stdout: string; stderr: string};
        assert.equal(result.stdout, '');
        assert.equal(result.stderr, 'History cleanup failed; check database, migrations and policy\n');
        assert.ok(!result.stderr.includes(secret));
        return true;
      });
    }

    const migration = await pool.query("DELETE FROM schema_migrations WHERE name='021_history_cleanup.sql' RETURNING *");
    try {
      await assert.rejects(run(['--policy', policyPath]), (error: unknown) => {
        const result = error as {stdout: string; stderr: string};
        assert.equal(result.stdout, '');
        assert.equal(result.stderr, 'History cleanup failed; check database, migrations and policy\n');
        return true;
      });
    } finally {
      await pool.query('INSERT INTO schema_migrations(name,digest,applied_at) VALUES($1,$2,$3)',
        [migration.rows[0].name, migration.rows[0].digest, migration.rows[0].applied_at]);
    }
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('email cleanup skips a terminal delivery whose dependent row is worker-locked', async () => {
  const outboxId = randomUUID(), incidentId = randomUUID();
  await pool.query(`INSERT INTO email_outbox(id,kind,status,created_at,expires_at,available_at,finished_at)
    VALUES($1,'service_alert','sent',$2,$2,$2,$2)`, [outboxId, old]);
  await pool.query(`INSERT INTO venue_incidents(id,venue_id,kind,status,revision,opened_at,changed_at)
    VALUES($1,$2,'disconnected','recovered',2,$3,$3)`, [incidentId, venueId, old]);
  await pool.query(`INSERT INTO service_alert_deliveries(outbox_id,incident_id,revision,state,account_id)
    VALUES($1,$2,2,'recovered',$3)`, [outboxId, incidentId, accountId]);
  await new UsageReconciler(pool).runOnce(100);
  const worker = await otherPool.connect();
  await worker.query('BEGIN');
  await worker.query('SELECT outbox_id FROM service_alert_deliveries WHERE outbox_id=$1 FOR UPDATE', [outboxId]);
  try {
    const report = await new HistoryCleanup(racePool).run(
      parseHistoryCleanupPolicy({cutoffs: {emailDeliveries: cutoff}, chunkSize: 1}), {apply: true});
    assert.deepEqual(report.categories.emailDeliveries,
      {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true});
    assert.equal(await count('email_outbox'), 1);
    assert.equal(await count('service_alert_deliveries'), 1);
  } finally {
    await worker.query('ROLLBACK');
    worker.release();
  }
});

test('recovery cleanup skips a closed operation whose replacement row is worker-locked', async () => {
  await pool.query(`INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region)
    VALUES($1,$2,'https://storage.example.test','locked-recovery','test')`, [venueId, installationId]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venueId]);
  const pointId = randomUUID(), recoveryId = randomUUID();
  await pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at)
    VALUES($1,$2,$3,1,$4)`, [pointId, venueId, installationId, old]);
  await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification)
    VALUES($1,$2,$3,1,'snapshot',$4,$5,1,$6,'daily',$7,'{}','verified')`,
  [pointId, venueId, installationId, `snapshots/${pointId}`, 'a'.repeat(64), old, randomUUID()]);
  await pool.query(`INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode,status,created_at,expires_at)
    VALUES($1,$2,$3,$4,'locked-recovery-key','failure','closed',$5,$5)`,
  [recoveryId, venueId, pointId, accountId, old]);
  await pool.query(`INSERT INTO installation_replacements(id,venue_id,old_installation_id,public_key,peer_public_key,node_id,created_at,completed_at,result)
    VALUES($1,$2,$3,'locked-replacement','locked-peer',$4,$5,$5,'{}')`,
  [recoveryId, venueId, installationId, randomUUID(), old]);
  const worker = await otherPool.connect();
  await worker.query('BEGIN');
  await worker.query('SELECT id FROM installation_replacements WHERE id=$1 FOR UPDATE', [recoveryId]);
  try {
    const report = await new HistoryCleanup(racePool).run(
      parseHistoryCleanupPolicy({cutoffs: {recoveryHistory: cutoff}, chunkSize: 1}), {apply: true});
    assert.deepEqual(report.categories.recoveryHistory,
      {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true});
    assert.equal(await count('backup_recoveries'), 1);
    assert.equal(await count('installation_replacements'), 1);
  } finally {
    await worker.query('ROLLBACK');
    worker.release();
  }
});

test('tombstone cleanup skips a point whose verification row is worker-locked', async () => {
  await pool.query(`INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region)
    VALUES($1,$2,'https://storage.example.test','locked-tombstone','test')`, [venueId, installationId]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venueId]);
  const pointId = randomUUID(), verificationId = randomUUID();
  await pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,expired_at,cleaned_at)
    VALUES($1,$2,$3,1,$4,$4,$4)`, [pointId, venueId, installationId, old]);
  await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification,deleting,deleted_at)
    VALUES($1,$2,$3,1,'snapshot',$4,$5,1,$6,'daily',$7,'{}','verified',true,$6)`,
  [pointId, venueId, installationId, `snapshots/${pointId}`, 'b'.repeat(64), old, randomUUID()]);
  await pool.query(`INSERT INTO backup_verifications(id,point_id,digest,verifier,outcome,checked_at)
    VALUES($1,$2,$3,'locked-verifier','verified',$4)`, [verificationId, pointId, 'b'.repeat(64), old]);
  await new UsageReconciler(pool).runOnce(100);
  const worker = await otherPool.connect();
  await worker.query('BEGIN');
  await worker.query('SELECT id FROM backup_verifications WHERE id=$1 FOR UPDATE', [verificationId]);
  try {
    const report = await new HistoryCleanup(racePool).run(
      parseHistoryCleanupPolicy({cutoffs: {backupTombstones: cutoff}, chunkSize: 1}), {apply: true});
    assert.deepEqual(report.categories.backupTombstones,
      {cutoff, eligible: 1, blocked: 0, deleted: 0, hasMore: true});
    assert.equal(await count('backup_points'), 1);
    assert.equal(await count('backup_captures'), 1);
    assert.equal(await count('backup_verifications'), 1);
  } finally {
    await worker.query('ROLLBACK');
    worker.release();
  }
});

test('tombstone cleanup cannot remove a completed job unless its category is enabled', async () => {
  await pool.query(`INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region)
    VALUES($1,$2,'https://storage.example.test','job-bound-tombstone','test')`, [venueId, installationId]);
  await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')", [venueId]);
  const pointId = randomUUID();
  await pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,expired_at,cleaned_at)
    VALUES($1,$2,$3,1,$4,$4,$4)`, [pointId, venueId, installationId, old]);
  await pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification,deleting,deleted_at)
    VALUES($1,$2,$3,1,'snapshot',$4,$5,1,$6,'daily',$7,'{}','verified',true,$6)`,
  [pointId, venueId, installationId, `snapshots/${pointId}`, 'c'.repeat(64), old, randomUUID()]);
  await pool.query(`INSERT INTO backup_jobs(kind,venue_id,target_id,status,available_at,last_success_at)
    VALUES('verify',$1,$2,'completed',$3,$3)`, [venueId, pointId, old]);
  await new UsageReconciler(pool).runOnce(100);

  const tombstonesOnly = await cleanup.run(
    parseHistoryCleanupPolicy({cutoffs: {backupTombstones: cutoff}}), {apply: true});
  assert.deepEqual(tombstonesOnly.categories.backupTombstones,
    {cutoff, eligible: 0, blocked: 1, deleted: 0, hasMore: false});
  assert.equal(await count('backup_jobs'), 1);
  assert.equal(await count('backup_points'), 1);

  const authorised = await cleanup.run(
    parseHistoryCleanupPolicy({cutoffs: {backupJobs: cutoff, backupTombstones: cutoff}}), {apply: true});
  assert.equal(authorised.categories.backupJobs?.deleted, 1);
  assert.equal(authorised.categories.backupTombstones?.deleted, 1);
  assert.equal(await count('backup_jobs'), 0);
  assert.equal(await count('backup_points'), 0);
});

async function evidencePoint(){
 const {admitPointFixture}=await import('../../backups/test/fixtures/verification.ts');
 await pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test','evidence-history','local')",[venueId,installationId]);
 await pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'sealed')",[venueId]);
 const id=randomUUID();
 await pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,cleaned_at) VALUES($1,$2,$3,1,$4,$4)',[id,venueId,installationId,old]);
 await pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,17,$5,'daily',$6,'{\"core\":1}')",[id,venueId,installationId,'d'.repeat(64),old,randomUUID()]);
 const attempt=await admitPointFixture(pool,id);
 await pool.query('UPDATE backup_points SET deleting=true,deleted_at=$2 WHERE id=$1',[id,old]);
 await pool.query("UPDATE backup_jobs SET status='completed',last_success_at=$2 WHERE id=$1",[attempt.request.attempt.jobId,old]);
 return {id,attempt:attempt.id,job:attempt.request.attempt.jobId};
}
async function evidenceCounts(id:string){
 return (await pool.query(`SELECT (SELECT count(*) FROM backup_points WHERE id=$1)::integer AS points,
 (SELECT count(*) FROM backup_captures WHERE id=$1)::integer AS captures,
 (SELECT count(*) FROM backup_verifications WHERE point_id=$1)::integer AS history,
 (SELECT count(*) FROM backup_verification_attempts WHERE point_id=$1)::integer AS evidence,
 (SELECT count(*) FROM backup_jobs WHERE target_id=$1)::integer AS jobs`,[id])).rows[0];
}
const allEvidence={points:1,captures:1,history:1,evidence:1,jobs:1};
test('history cleanup retains evidence and its job until tombstone and metering policies permit deletion',async()=>{
 const f=await evidencePoint();
 const jobs=await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff}}),{apply:true});
 assert.equal(jobs.categories.backupJobs?.deleted,0);assert.equal(jobs.categories.backupJobs?.blocked,1);
 assert.deepEqual(await evidenceCounts(f.id),allEvidence);
 const both=parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff,backupTombstones:cutoff}});
 await cleanup.run(both,{apply:true});assert.deepEqual(await evidenceCounts(f.id),allEvidence);
 await new UsageReconciler(pool).runOnce(100);
 const withoutJobs=await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{backupTombstones:cutoff}}),{apply:true});
 assert.equal(withoutJobs.categories.backupTombstones?.deleted,0);assert.deepEqual(await evidenceCounts(f.id),allEvidence);
 const final=await cleanup.run(both,{apply:true});assert.equal(final.categories.backupTombstones?.deleted,1);
 assert.deepEqual(await evidenceCounts(f.id),{points:0,captures:0,history:0,evidence:0,jobs:0});
 assert.equal((await pool.query("SELECT count(*)::integer AS n FROM usage_events WHERE source_reference=$1",[f.id])).rows[0].n,3);
});
for(const locked of ['backup_verification_attempts','backup_jobs','backup_verifications'] as const)test('history cleanup skips the whole evidence graph while '+locked+' is locked',async()=>{
 const f=await evidencePoint();await new UsageReconciler(pool).runOnce(100);
 const c=await pool.connect();await c.query('BEGIN');
 await c.query(`SELECT id FROM ${locked} WHERE ${locked==='backup_jobs'?'target_id':'point_id'}=$1 FOR UPDATE`,[f.id]);
 try{
  await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff,backupTombstones:cutoff}}),{apply:true});
  assert.deepEqual(await evidenceCounts(f.id),allEvidence);
  assert.equal((await pool.query('SELECT current_evidence_id,last_attempt_id FROM backup_points WHERE id=$1',[f.id])).rows[0].current_evidence_id,f.attempt);
 }finally{await c.query('ROLLBACK');c.release();}
 const cleaned=await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff,backupTombstones:cutoff}}),{apply:true});
 assert.equal(cleaned.categories.backupTombstones?.deleted,1);
});
test('active_recovery_holds_survive: history evidence and job are kept until closed recovery history is authorised',async()=>{
 const f=await evidencePoint();await new UsageReconciler(pool).runOnce(100);
 await pool.query(`INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode,verification_attempt_id,verification_target)
 VALUES($1,$2,$3,$4,'history-v2-key','failure',$5,(SELECT target FROM backup_verification_policy WHERE id=1))`,[randomUUID(),venueId,f.id,accountId,f.attempt]);
 const both=parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff,backupTombstones:cutoff}});
 await cleanup.run(both,{apply:true});assert.deepEqual(await evidenceCounts(f.id),allEvidence);
 await pool.query("UPDATE backup_recoveries SET status='closed',expires_at=$1",[old]);
 await cleanup.run(both,{apply:true});assert.deepEqual(await evidenceCounts(f.id),allEvidence);
 await cleanup.run(parseHistoryCleanupPolicy({cutoffs:{backupJobs:cutoff,recoveryHistory:cutoff,backupTombstones:cutoff}}),{apply:true});
 assert.deepEqual(await evidenceCounts(f.id),{points:0,captures:0,history:0,evidence:0,jobs:0});
});


test('mailbox cleanup deletes expired and used code rows but keeps a pending email and a live code',async()=>{
  const boundary=(await pool.query("SELECT clock_timestamp()-interval '30 seconds' AS cutoff")).rows[0].cutoff.toISOString();
  await pool.query(`INSERT INTO cloud_sign_in_checks(token_hash,account_id,email_hash,password_fingerprint,code_hash,created_at,expires_at,attempt_limit,consumed_at)
    VALUES($1,$5,$1,$6,$6,statement_timestamp()-interval '6 minutes',statement_timestamp()-interval '1 minute',5,NULL),
    ($2,$5,$2,$6,$6,statement_timestamp()-interval '4 minutes',statement_timestamp()+interval '1 minute',5,statement_timestamp()-interval '2 minutes'),
    ($3,$5,$3,$6,$6,statement_timestamp()-interval '6 minutes',statement_timestamp()-interval '1 minute',5,NULL),
    ($4,$5,$4,$6,$6,statement_timestamp(),statement_timestamp()+interval '5 minutes',5,NULL)`,[hash('a'),hash('b'),hash('c'),hash('d'),accountId,hash('e')]);
  await pool.query(`INSERT INTO email_outbox(id,kind,token_hash,key_id,payload,expires_at)
    VALUES($1,'sign_in_check',$2,'key',decode('00','hex'),clock_timestamp()+interval '1 minute')`,[randomUUID(),hash('c')]);
  const policy=parseHistoryCleanupPolicy({cutoffs:{signInChecks:boundary},chunkSize:10});
  const preview=await cleanup.run(policy,{apply:false});assert.equal(preview.categories.signInChecks?.eligible,2);assert.equal(preview.categories.signInChecks?.blocked,1);
  assert.equal(await count('cloud_sign_in_checks'),4);
  const result=await cleanup.run(policy,{apply:true});assert.equal(result.categories.signInChecks?.deleted,2);
  assert.deepEqual((await pool.query('SELECT token_hash FROM cloud_sign_in_checks ORDER BY token_hash')).rows,[{token_hash:hash('c')},{token_hash:hash('d')}]);
  await pool.query("UPDATE email_outbox SET status='cancelled',payload=NULL,key_id=NULL,finished_at=clock_timestamp()");
  assert.equal((await cleanup.run(policy,{apply:true})).categories.signInChecks?.deleted,1);
  assert.deepEqual((await pool.query('SELECT token_hash FROM cloud_sign_in_checks')).rows,[{token_hash:hash('d')}]);
});

test('emailed code cleanup deletes expired and used rows but keeps a pending email and a live code', async () => {
  const boundary = (await pool.query("SELECT clock_timestamp()-interval '30 seconds' AS cutoff")).rows[0].cutoff.toISOString();
  const add = (token: string, startedMinutesAgo: number, consumedMinutesAgo: number | null) => pool.query(`INSERT INTO cloud_email_codes(token_hash,email,code_hash,created_at,sent_at,expires_at,consumed_at)
    SELECT $1,'owner@example.test',$2,start,start,start+interval '30 minutes',statement_timestamp()-$4*interval '1 minute'
    FROM (SELECT statement_timestamp()-$3*interval '1 minute' AS start) s`, [hash(token), hash('e'), startedMinutesAgo, consumedMinutesAgo]);
  await add('a', 31, null); await add('b', 5, 2); await add('c', 31, null); await add('d', 0, null);
  await pool.query(`INSERT INTO email_outbox(id,kind,token_hash,key_id,payload,expires_at)
    VALUES($1,'email_code',$2,'key',decode('00','hex'),clock_timestamp()+interval '1 minute')`, [randomUUID(), hash('c')]);
  const policy = parseHistoryCleanupPolicy({cutoffs: {emailCodes: boundary}, chunkSize: 10});
  const left = async () => (await pool.query('SELECT token_hash FROM cloud_email_codes ORDER BY token_hash')).rows.map(row => row.token_hash);
  const preview = await cleanup.run(policy, {apply: false});
  assert.deepEqual([preview.categories.emailCodes?.eligible, preview.categories.emailCodes?.blocked], [2, 1]);
  assert.equal((await left()).length, 4);
  await cleanup.run(policy, {apply: true});
  assert.deepEqual(await left(), [hash('c'), hash('d')]);
  await pool.query("UPDATE email_outbox SET status='cancelled',payload=NULL,key_id=NULL,finished_at=clock_timestamp()");
  await cleanup.run(policy, {apply: true});
  assert.deepEqual(await left(), [hash('d')]);
});


const seedRelayProviderHistory = (scope = {venueId, installationId}) =>
  seedPaidHistory(pool, {accountId, organisationId, businessId, ...scope}, old, future);

const runPaidCleanup = (asOf: string, apply: boolean) => cleanup.run(
  parseHistoryCleanupPolicy({cutoffs: {paidRelayDeliveries: asOf}, chunkSize: 1}), {apply});

test('paid pause rate counts only bound sends at that venue in the last seven days', async () => {
  const other = {venueId: randomUUID(), installationId: randomUUID()};
  await pool.query("INSERT INTO venues(id,organisation_id,legal_business_id,environment) VALUES($1,$2,$3,'test')",
    [other.venueId, organisationId, businessId]);
  await pool.query('INSERT INTO installations(id,venue_id,public_key) VALUES($1,$2,$3)',
    [other.installationId, other.venueId, `key:${other.installationId}`]);
  const now = '2026-03-06T12:00:00.000Z';
  await pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required,resumed_at)
    VALUES($1,$2,$3::timestamptz-interval '721 hours','hard_bounce',false,$3::timestamptz-interval '170 hours')`,
  [other.venueId, randomUUID(), now]);

  // Fix the date only for the feedback transaction so the crossed month is exercised year-round.
  await pool.query(`CREATE FUNCTION statement_timestamp() RETURNS timestamptz LANGUAGE sql STABLE
    RETURN TIMESTAMPTZ '${now}';
    CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE RETURN TIMESTAMPTZ '${now}'`);
  const atMonthBoundary: typeof transaction = (db, apply) => transaction(db, async client => {
    await client.query("SELECT set_config('search_path',current_schema()||',pg_catalog',true)");
    return apply(client);
  });
  const seed = await seedRelayProviderHistory(), seedOther = await seedRelayProviderHistory(other);
  const recent = '2026-03-01T04:00:00.000Z';
  const older = '2026-02-26T12:00:00.000Z';
  const tag = () => randomBytes(32).toString('base64url');
  async function boundSends(create: typeof seed, sends: number, previousMonth?: string) {
    const deliveries = [];
    for (let i = 0; i < sends; i++) {
      const delivery = await create(true, recent, tag(), i === 1 ? previousMonth : undefined);
      await transaction(pool, client => bindProviderId(client, delivery.tag, delivery.message));
      deliveries.push(delivery);
    }
    return deliveries;
  }
  async function bounce(delivery: Awaited<ReturnType<typeof seed>>) {
    const {config, event} = delivery.feedback;
    const id = randomUUID();
    assert.equal(await applySesFeedback(pool, config, keys, {
      ...event, recipient: 'owner@example.test', kind: 'hard_bounce', snsId: id, eventId: id,
      eventTime: now,
    }, atMonthBoundary, {paidMailComplaintMinimum: 2}), 'applied');
  }
  const pauses = async () => (await pool.query(`SELECT venue_id,reason,operator_required FROM paid_mail_pauses
    WHERE resumed_at IS NULL`)).rows;

  // The second send was charged in February and went to the provider after midnight on 1 March.
  const first = await boundSends(seed, 100, '2026-02-01'), second = await boundSends(seedOther, 101);
  await seed(true, recent, tag()); // Unbound: a queue admission alone is not a provider send.
  await bounce(await seed(true, older, tag()));
  await bounce(await seed(true, older, tag()));
  await bounce(await seed(false, recent, tag()));
  await bounce(first[0]!);
  assert.equal(await count('mail_suppressions'), 4);
  assert.deepEqual(await pauses(), []);

  await bounce(first[1]!);
  const paused = {venue_id: venueId, reason: 'hard_bounce', operator_required: false};
  assert.deepEqual(await pauses(), [paused]); // Exactly 2 of 100 at the first venue.
  await bounce(second[0]!);
  await bounce(second[1]!);
  assert.deepEqual(await pauses(), [paused]); // 2 of 101 at the other venue, even at the same address.
  await bounce(second[2]!);
  assert.deepEqual(new Set(await pauses()), new Set([
    paused, {venue_id: other.venueId, reason: 'hard_bounce', operator_required: false},
  ])); // The other venue's previous pause began more than 30 days ago.
});

test('paid pause rejects invalid notice configuration before processing feedback', async () => {
  const config = feedbackConfig();
  const event = parseSesFeedback(JSON.stringify(feedbackEnvelope(feedbackEvent())), config);
  for (const paidMailNotices of [
    {outbox, operatorAccountId: 'invalid-operator'},
    {outbox: null as unknown as typeof outbox, operatorAccountId: randomUUID()},
  ]) {
    await assert.rejects(applySesFeedback(pool, config, keys, event, transaction, {
      paidMailComplaintMinimum: 1, paidMailNotices,
    }), {message: 'mail_configuration_unavailable'});
  }
});

test('paid pause owner notice reaches Mailpit without an operator setting', async () => {
  const pauseId = randomUUID(), email = `owner-${randomUUID()}@example.test`;
  await pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
    VALUES($1,$2,'synthetic',clock_timestamp())`, [accountId, email]);
  await pool.query(`INSERT INTO paid_mail_pauses(venue_id,pause_id,paused_at,reason,operator_required)
    VALUES($1,$2,clock_timestamp(),'complaint',false)`, [venueId, pauseId]);
  const queueNotice = () => transaction(pool, client => outbox.enqueue(client, 'paid_mail_pause', {email, accountId,
    organisationId, venueId, pauseId, operator: false, operatorRequired: false, venueName: null}));
  await queueNotice();
  const worker = new EmailWorker(pool, outbox, createLocalAccountMailer({port: Number(process.env.MAILPIT_TEST_SMTP_PORT)}));
  while (await worker.runOnce()) {}
  const notice = await captured(process.env.MAILPIT_TEST_URL!, 'Paid mail was paused', email);
  assert.match(notice.Text, new RegExp('Venue ID: ' + venueId));

  const staleNotice = await queueNotice();
  await pool.query('UPDATE paid_mail_pauses SET pause_id=$2 WHERE venue_id=$1', [venueId, randomUUID()]);
  while (await worker.runOnce()) {}
  assert.equal((await pool.query('SELECT status FROM email_outbox WHERE id=$1', [staleNotice])).rows[0].status, 'cancelled');
});

test('a paid pause queues both Mailpit notices in the same transaction as the feedback', async () => {
  const operator = randomUUID();
  const ownerEmail = `owner-${accountId}@example.test`, operatorEmail = `operator-${operator}@example.test`;
  await pool.query('INSERT INTO cloud_accounts(id) VALUES($1)', [operator]);
  await pool.query(`INSERT INTO cloud_credentials(account_id,email,password_hash,email_verified_at)
    VALUES($1,$3,'synthetic',clock_timestamp()),($2,$4,'synthetic',clock_timestamp())`,
  [accountId, operator, ownerEmail, operatorEmail]);
  await pool.query("INSERT INTO account_alert_preferences(account_id,locale) VALUES($1,'es')", [accountId]);
  const seed = await seedRelayProviderHistory();
  const first = await seed(true, new Date().toISOString());
  const second = await seed(true, new Date().toISOString(), randomBytes(32).toString('base64url'));
  const policy = {paidMailComplaintMinimum: 2, paidMailNotices: {outbox, operatorAccountId: operator}};
  function complaint({config, event}: typeof first.feedback) {
    const report = {...event, kind: 'complaint' as const, snsId: randomUUID(), eventId: randomUUID()};
    return () => applySesFeedback(pool, config, keys, report, transaction, policy);
  }
  assert.equal(await complaint(first.feedback)(), 'applied');
  const reply = complaint(second.feedback);

  await pool.query("ALTER TABLE email_outbox ADD CONSTRAINT refuse_pause_notice CHECK(kind<>'paid_mail_pause')");
  try {
    await assert.rejects(reply(), {code: '23514'});
    assert.equal(await count('paid_mail_pauses'), 0);
    assert.equal(await count('mail_feedback_events'), 1);
  } finally {
    await pool.query('ALTER TABLE email_outbox DROP CONSTRAINT refuse_pause_notice');
  }
  assert.equal(await reply(), 'applied');
  assert.equal(await reply(), 'duplicate');
  assert.equal(await count('paid_mail_pauses'), 1);
  assert.equal(await count('email_outbox'), 2);
  const {rows:[{pause_id: pauseId}]} = await pool.query('SELECT pause_id FROM paid_mail_pauses');
  await transaction(pool, async client => {
    await lockPaidMailPause(client, venueId);
    assert.equal(await resumePaidMail(client, venueId, pauseId,
      {organisationId, id: installationId, kind: 'installation'}), true);
  });
  const worker = new EmailWorker(pool, outbox, createLocalAccountMailer({port: Number(process.env.MAILPIT_TEST_SMTP_PORT)}),
    {paidMailPauseOperatorId: operator});
  while (await worker.runOnce()) {}
  const inbox = process.env.MAILPIT_TEST_URL!;
  const owner = await captured(inbox, 'Se pausó el correo de pago', ownerEmail);
  const alert = await captured(inbox, 'Waitron Cloud: paid venue mail was paused', operatorEmail);
  assert.match(owner.Text, /Revisa los envíos fallidos en Waitron/);
  assert.match(alert.Text, new RegExp('/operator/venues#venue=' + venueId));
  assert.deepEqual((await pool.query('SELECT status FROM email_outbox ORDER BY status')).rows,
    [{status: 'sent'}, {status: 'sent'}]);

  const queueNotice = (recipient: {email: string; accountId: string; operator: boolean}) =>
    transaction(pool, client => outbox.enqueue(client, 'paid_mail_pause', {...recipient,
      organisationId, venueId, pauseId, operatorRequired: false, venueName: null}));
  const readStatus = async (id: string) => (await pool.query('SELECT status FROM email_outbox WHERE id=$1', [id])).rows[0].status;
  const ownerNotice = {email: ownerEmail, accountId, operator: false};
  const forFormerOperator = await queueNotice({email: operatorEmail, accountId: operator, operator: true});
  const forFormerOwner = await queueNotice(ownerNotice);
  await pool.query('DELETE FROM organisation_memberships WHERE account_id=$1', [accountId]);
  const replacementWorker = new EmailWorker(pool, outbox, createLocalAccountMailer({port: Number(process.env.MAILPIT_TEST_SMTP_PORT)}),
    {paidMailPauseOperatorId: randomUUID()});
  while (await replacementWorker.runOnce()) {}
  assert.equal(await readStatus(forFormerOperator), 'cancelled');
  assert.equal(await readStatus(forFormerOwner), 'cancelled');
});

test('paid complaint expiry keeps a free block on the same address', async () => {
  const seed = await seedRelayProviderHistory();
  const paid = await seed(true, '2024-02-29T11:00:00.000Z');
  const free = await seed(false, '2024-02-28T11:00:00.000Z');
  await free.queue('2024-02-28T15:00:00.000Z');
  for (const [delivery, eventTime, kind] of [
    [paid, '2024-02-29T12:00:00.000Z', 'complaint'],
    [paid, '2024-03-01T12:00:00.000Z', 'provider_suppressed'],
    [free, '2024-02-28T12:00:00.000Z', 'complaint'],
  ] as const) {
    const {config, event} = delivery.feedback;
    assert.equal(await applySesFeedback(pool, config, keys, {...event, kind, eventTime, snsId: randomUUID(), eventId: randomUUID()}), 'applied');
  }
  const blocks = async () => (await pool.query(`SELECT e.attempt_tag,s.reason FROM mail_suppressions s
    JOIN mail_feedback_events e ON e.id=s.event_id ORDER BY e.attempt_tag,s.reason`)).rows;
  await runPaidCleanup('2025-02-28T11:59:59.999Z', true);
  assert.equal((await blocks()).length, 3);
  const preview = await runPaidCleanup('2025-02-28T12:00:00.000Z', false);
  assert.equal(preview.categories.paidRelayDeliveries?.eligible, 1);
  assert.equal((await blocks()).length, 3);
  assert.equal((await runPaidCleanup('2025-02-28T12:00:00.000Z', true)).categories.paidRelayDeliveries?.deleted, 1);
  assert.deepEqual(await blocks(), [{attempt_tag: paid.tag, reason: 'provider_suppressed'}, {attempt_tag: free.tag, reason: 'complaint'}]);
  assert.equal((await runPaidCleanup('2025-03-01T12:00:00.000Z', true)).categories.paidRelayDeliveries?.deleted, 1);
  assert.deepEqual(await blocks(), [{attempt_tag: free.tag, reason: 'complaint'}]);
  assert.deepEqual((await pool.query('SELECT message_id FROM relay_messages')).rows, [{message_id: free.message}]);
  assert.equal((await pool.query('SELECT revision FROM mail_suppression_revisions')).rows[0].revision, 5);
});

test('paid cleanup uses each feedback record’s own arrival and retains its live links', async () => {
  const seed = await seedRelayProviderHistory();
  const {tag, message, queue} = await seed(true, '2024-01-01T12:00:00.000Z');
  await queue();
  await assert.rejects(transaction(pool, async client => {
    await lockMailScope(client, feedbackConfig().scope);
    await client.query('DELETE FROM mail_attempts WHERE attempt_tag=$1', [tag]);
  }), /mail_binding_immutable/);
  const retryMessage = randomUUID();
  await pool.query(`INSERT INTO relay_reservations
    (installation_id,message_id,grant_id,grant_revision,account_id,policy_version,period_start,period_end,binding,paid)
    SELECT installation_id,$2,grant_id,grant_revision,account_id,policy_version,period_start,period_end,'retry',true
    FROM relay_reservations WHERE message_id=$1`, [message, retryMessage]);
  await pool.query(`INSERT INTO paid_mail_retry_lifts
    SELECT $1,country,provider_account_id,region,key_id,digest,$2,$3,'2024-01-03T12:00:00Z'::timestamptz
    FROM mail_attempt_recipients WHERE attempt_tag=$4`, [venueId, installationId, retryMessage, tag]);
  await pool.query(`INSERT INTO mail_feedback_events
    (id,attempt_tag,country,provider_account_id,region,recipient_identity,event_identity,kind,event_time,recorded_at)
    VALUES ($1,$3,'ES','123456789012','eu-north-1',$4,'first','delivery','2024-01-01T12:10:00Z','2024-01-01T12:10:00Z'),
           ($2,$3,'ES','123456789012','eu-north-1',$4,'late','temporary','2024-01-02T12:10:00Z','2024-01-25T12:10:00Z')`,
  [randomUUID(), randomUUID(), tag, hash('a')]);
  assert.deepEqual((await runPaidCleanup('2024-02-04T12:00:00.000Z', false)).categories.paidRelayDeliveries,
    {cutoff: '2024-02-04T12:00:00.000Z', eligible: 2, blocked: 2, deleted: 0, hasMore: true});
  assert.equal(await count('mail_feedback_events'), 2);
  assert.equal((await runPaidCleanup('2024-02-04T12:00:00.000Z', true)).categories.paidRelayDeliveries?.hasMore, true);
  assert.equal((await runPaidCleanup('2024-02-04T12:00:00.000Z', true)).categories.paidRelayDeliveries?.hasMore, false);
  assert.equal(await count('relay_messages'), 0);
  assert.deepEqual((await pool.query('SELECT event_identity FROM mail_feedback_events')).rows, [{event_identity: 'late'}]);
  await assert.rejects(transaction(pool, async client => {
    await lockMailScope(client, feedbackConfig().scope);
    await client.query('DELETE FROM mail_attempt_recipients WHERE attempt_tag=$1', [tag]);
  }), /mail_binding_immutable/);
  await assert.rejects(pool.query('DELETE FROM mail_feedback_events WHERE attempt_tag=$1', [tag]), /mail_binding_immutable/);
  assert.equal(await count('mail_attempt_recipients'), 1);
  assert.equal(await count('paid_mail_retry_lifts'), 1);
  const cutoff = '2024-02-25T12:10:00.000Z';
  for (const hasMore of [true, true, true, false]) {
    const report = (await runPaidCleanup(cutoff, true)).categories.paidRelayDeliveries;
    assert.equal(report?.deleted, 1);
    assert.equal(report?.hasMore, hasMore);
  }
  for (const table of ['mail_feedback_events', 'mail_attempts', 'mail_attempt_recipients', 'mail_queue_scopes', 'paid_mail_retry_lifts'])
    assert.equal(await count(table), 0, table);
  assert.equal(await count('relay_reservations'), 2);
  assert.equal(await count('billing_allowance_reservations'), 1);
});


test('country paid mail cleanup prunes old history on startup and stops cleanly', async () => {
  const seed = await seedRelayProviderHistory();
  const now = (await pool.query<{now: Date}>('SELECT clock_timestamp() AS now')).rows[0]!.now;
  const expired = await seed(true, old);
  const recent = await seed(true, now.toISOString(), randomBytes(32).toString('base64url'));
  const child = spawn(process.execPath, ['deploy/local-stack/schema-consumer.mjs',
    'packages/registration/src/paid-mail-cleanup-cli.ts'], {
    cwd: new URL('../../../', import.meta.url), env: {...process.env, DATABASE_URL: cliDatabaseUrl()},
    stdio: ['ignore', 'ignore', 'pipe'], detached: true,
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = once(child, 'close');
  const watchdog = setTimeout(() => { if (child.pid) process.kill(-child.pid, 'SIGKILL'); }, 15_000).unref();
  try {
    const deadline = performance.now() + 8_000;
    while (true) {
      const {rows} = await pool.query('SELECT attempt_tag FROM mail_attempts ORDER BY attempt_tag');
      if (!rows.some(row => row.attempt_tag === expired.tag)) {
        assert.deepEqual(rows, [{attempt_tag: recent.tag}]);
        break;
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        await closed;
        assert.fail(`Paid cleanup exited before pruning history: ${stderr.trim()}`);
      }
      assert.ok(performance.now() < deadline, 'paid cleanup did not prune old history on startup');
      await delay(25);
    }
    child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null], stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    try { await closed; } finally { clearTimeout(watchdog); }
  }
});

test('paid cleanup leaves a recent listed failure and its block intact', async () => {
  const seed = await seedRelayProviderHistory();
  const {message, queue, feedback: {config, event}} = await seed(true, '2024-01-01T12:00:00.000Z');
  await queue();
  const {rows: [clock]} = await pool.query("SELECT clock_timestamp() AS now,clock_timestamp()-interval '1 day' AS failed_at");
  const eventTime = clock.failed_at.toISOString();
  assert.equal(await applySesFeedback(pool, config, keys, {...event, kind: 'complaint', eventTime}), 'applied');
  assert.equal((await runPaidCleanup(clock.now.toISOString(), true)).categories.paidRelayDeliveries?.deleted, 0);
  assert.deepEqual(await transaction(pool, client => readPaidRelayFailures(client, venueId)), {
    entries: [{messageId: message, class: 'invoice', failedAt: eventTime, reason: 'complaint'}], olderCount: 0,
  });
  assert.equal(await count('mail_suppressions'), 1);
});


test('paid retention refuses direct deletion of recent and free provider records', async () => {
  const seed = await seedRelayProviderHistory();
  const now = (await pool.query('SELECT clock_timestamp() AS now')).rows[0].now.toISOString();
  const paid = await seed(true, now);
  const free = await seed(false, '2024-01-01T12:00:00.000Z');
  const deleteWithinScope = (sql: string, value: string) => transaction(pool, async client => {
    await lockMailScope(client, feedbackConfig().scope);
    return client.query(sql, [value]);
  });
  const deleteAttempt = 'DELETE FROM mail_attempts WHERE attempt_tag=$1';
  const eligible = await seed(true, '2024-02-01T12:00:00.000Z', 'C'.repeat(42) + 'A');
  assert.equal((await deleteWithinScope(deleteAttempt, eligible.tag)).rowCount, 1);
  for (const [delivery, receivedAt] of [[paid, now], [free, old]] as const) {
    await assert.rejects(deleteWithinScope(deleteAttempt, delivery.tag), /mail_binding_immutable/);
    const eventId = randomUUID();
    await pool.query(`INSERT INTO mail_feedback_events
      (id,attempt_tag,country,provider_account_id,region,recipient_identity,event_identity,kind,event_time,recorded_at)
      VALUES ($1,$2,'ES','123456789012','eu-north-1',$3,'delivery','delivery',$4,$4)`,
    [eventId, delivery.tag, hash('a'), receivedAt]);
    await assert.rejects(deleteWithinScope('DELETE FROM mail_feedback_events WHERE id=$1', eventId), /mail_binding_immutable/);
  }
});
