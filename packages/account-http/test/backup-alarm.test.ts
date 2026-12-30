import assert from 'node:assert/strict';
import {generateKeyPairSync, randomUUID} from 'node:crypto';
import {after, before, beforeEach, mock, test} from 'node:test';
import {createLeaseIssuer, transaction} from '@waitron-cloud/registration';
import {setVerificationPolicy} from '../../backups/src/verification-admission.ts';
import {admitPointFixture, fixtureImage, fixtureTarget} from '../../backups/test/fixtures/verification.ts';
import {validBackupAlarmNotice} from '../../registration/src/account-input.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {connectedVenue} from '../../translation/test/fixtures.ts';
import {warnAboutBackups, warnAboutStoppedBackups} from '../src/backup-alarm.ts';
import {AccountRateLimiter} from '../src/rate-limit.ts';
import {database} from './fixtures.ts';

type Venue = {venueId: string; installationId: string; accountId: string; organisationId: string};
type Copy = {hours?: number; capturedHours?: number; size?: number; result?: 'verified' | 'failed' | 'unavailable'};
const warnAt = 256 * 1024 * 1024;
const issuer = createLeaseIssuer(generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'));
let db: Awaited<ReturnType<typeof database>>, operator: string;
before(async () => {db = await database();});
after(async () => {await db?.close();});
beforeEach(async () => {
  mock.method(console, 'warn', () => {});
  await resetSchema(db.pool);
  operator = (await connectedVenue(db, issuer, 'http://localhost')).accountId;
});
async function venueWithPlace(): Promise<Venue> {
  const venue = await connectedVenue(db, issuer, 'http://localhost');
  await db.pool.query("INSERT INTO backup_locations(venue_id,installation_id,endpoint,bucket,region) VALUES($1,$2,'https://store.test',$3,'local')",
    [venue.venueId, venue.installationId, 'place-' + randomUUID()]);
  await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,1,'synthetic')", [venue.venueId]);
  return venue;
}
/** Results go through the real checker admission, so these rows look as a finished check leaves them. */
async function copy(venue: Venue, {hours = 1, capturedHours = hours, size = 100, result}: Copy = {}) {
  const id = randomUUID(), ago = (hours: number) => new Date(Date.now() - hours * 3600_000);
  await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at) VALUES($1,$2,$3,1,$4)',
    [id, venue.venueId, venue.installationId, ago(hours)]);
  await db.pool.query(`INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules)
    VALUES($1,$2,$3,1,'snapshot','snapshots/'||$1::uuid::text,repeat('a',64),$4,$5,'daily',$6,'{"core":1}')`,
  [id, venue.venueId, venue.installationId, size, ago(capturedHours), randomUUID()]);
  if (result === 'verified') await admitPointFixture(db.pool, id);
  if (result === 'failed') await admitPointFixture(db.pool, id, 'invalid', 'archive_invalid');
  if (result === 'unavailable') await admitPointFixture(db.pool, id, 'unavailable', 'unexpected');
  return id;
}
const pass = (account: string | undefined = operator, pool = db.pool) =>
  warnAboutBackups(pool, new AccountRateLimiter(pool, db.rateKey), db.outbox, account);
const changeChecker = (image: string, releaseReady: boolean) =>
  transaction(db.pool, client => setVerificationPolicy(client, fixtureTarget, image, releaseReady));
async function emails() {
  const {rows} = await db.pool.query("SELECT * FROM email_outbox WHERE kind='operator_notice' ORDER BY created_at");
  return rows.map(row => {
    const message = db.outbox.open(row);
    assert.ok(validBackupAlarmNotice(message));
    return message.venues;
  });
}

for (const [reason, copies] of [
  // An unchecked newer copy has no result, so it does not hide the refusal.
  ['refused', [{hours: 9, result: 'verified'}, {hours: 5, result: 'failed'}, {hours: 1}]],
  ['unchecked', [{hours: 49, result: 'verified'}, {hours: 25}]],
  ['unchecked', [{hours: 25, result: 'unavailable'}]],
  ['large', [{hours: 1, size: warnAt + 1, result: 'verified'}]],
] satisfies [string, Copy[]][]) test(`a ${reason} copy sends one email a day while it lasts: ${JSON.stringify(copies)}`, async () => {
  const venue = await venueWithPlace();
  for (const item of copies) await copy(venue, item);
  const expected = [{venueId: venue.venueId, reasons: [reason]}];
  await pass();
  assert.deepEqual(await emails(), [expected]);
  await db.pool.query("UPDATE account_rate_limits SET expires_at=expires_at-interval '23 hours 59 minutes'");
  await pass();
  assert.equal((await emails()).length, 1);
  await db.pool.query("UPDATE account_rate_limits SET expires_at=expires_at-interval '1 minute'");
  await pass();
  assert.deepEqual(await emails(), [expected, expected]);
});

test('healthy venues, copies being deleted and venues without backups send nothing', async () => {
  await connectedVenue(db, issuer, 'http://localhost');
  await venueWithPlace();
  const recovered = await venueWithPlace();
  await copy(recovered, {hours: 50, size: warnAt + 1});
  await copy(recovered, {hours: 49, result: 'failed'});
  await copy(recovered, {hours: 25, result: 'verified'});
  await copy(recovered, {hours: 23, size: warnAt});
  const deleting = await venueWithPlace();
  const old = await copy(deleting, {hours: 48}), refused = await copy(deleting, {size: warnAt + 1, result: 'failed'});
  await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=ANY($1)', [[old, refused]]);
  const checking = await venueWithPlace(), good = await copy(checking, {hours: 170, result: 'verified'});
  // This box was offline, so its copy reached Cloud long after it was made.
  await copy(checking, {hours: 1, capturedHours: 100});
  // Changing the checker sends every copy back to be checked again.
  await changeChecker('local.waitron-verifier@sha256:' + '4'.repeat(64), true);
  // The recheck of a good copy is running.
  await db.pool.query(`UPDATE backup_jobs SET status='running',claim_id=gen_random_uuid(),available_at=clock_timestamp()-interval '5 minutes',
    lease_until=clock_timestamp()+interval '5 minutes' WHERE target_id=$1`, [good]);
  await pass();
  assert.deepEqual(await emails(), []);
  assert.equal((await db.pool.query('SELECT 1 FROM account_rate_limits')).rowCount, 0);
});

test('a passed copy nobody rechecks after a checker change is unchecked until a newer copy passes', async () => {
  const venue = await venueWithPlace(), old = await copy(venue, {hours: 49, result: 'verified'});
  const recheckDue = (hours: number) =>
    db.pool.query("UPDATE backup_jobs SET available_at=clock_timestamp()-$2*interval '1 hour' WHERE target_id=$1", [old, hours]);
  await changeChecker('local.waitron-verifier@sha256:' + '4'.repeat(64), true);
  await pass();
  await recheckDue(23);
  await pass();
  assert.deepEqual(await emails(), []);
  await recheckDue(25);
  await pass();
  const expected = [{venueId: venue.venueId, reasons: ['unchecked']}];
  assert.deepEqual(await emails(), [expected]);
  await db.pool.query('DELETE FROM account_rate_limits');
  await copy(venue, {hours: 1, result: 'verified'});
  // Admitting the newer copy saved the policy again, which made the old copy's recheck due now.
  await recheckDue(25);
  await pass();
  assert.deepEqual(await emails(), [expected]);
});

test('a checker that is not release ready leaves passed copies over a day old unchecked', async () => {
  const venue = await venueWithPlace(), recent = await venueWithPlace();
  await copy(venue, {hours: 25, result: 'verified'});
  await copy(recent, {hours: 23, result: 'verified'});
  await changeChecker(fixtureImage, false);
  await pass();
  assert.deepEqual(await emails(), [[{venueId: venue.venueId, reasons: ['unchecked']}]]);
});

test('a removed box ends its venue\'s warning and a replacement brings it back', async () => {
  const venue = await venueWithPlace();
  await copy(venue, {result: 'failed'});
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [venue.installationId]);
  await pass();
  assert.deepEqual(await emails(), []);
  const next = (await connectedVenue(db, issuer, 'http://localhost')).installationId;
  await db.pool.query('UPDATE installations SET superseded_by=$2 WHERE id=$1', [venue.installationId, next]);
  await db.pool.query('UPDATE installations SET venue_id=$2 WHERE id=$1', [next, venue.venueId]);
  await pass();
  assert.deepEqual(await emails(), [[{venueId: venue.venueId, reasons: ['refused']}]]);
});

async function cleanupJob(venue: Venue, hours: number, error: string | null, kind = 'retention') {
  await db.pool.query(`INSERT INTO backup_jobs(kind,venue_id,target_id,last_error,last_success_at) VALUES($1,$2,$2,$3,clock_timestamp()-$4*interval '1 hour')
    ON CONFLICT(kind,target_id) DO UPDATE SET last_error=EXCLUDED.last_error,last_success_at=EXCLUDED.last_success_at`, [kind, venue.venueId, error, hours]);
}

test('the daily email says why clean-up has not finished for a day, also after the box was removed', async () => {
  const venue = await venueWithPlace(), recent = await venueWithPlace();
  await copy(venue, {result: 'failed'});
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [venue.installationId]);
  await cleanupJob(recent, 23, 'storage_refused');
  await cleanupJob(venue, 23, 'copy_on_its_way');
  await pass();
  assert.deepEqual(await emails(), []);
  const expected = [];
  for (const [error, reason] of [['copy_on_its_way', 'copy_on_its_way'], ['attempts_exhausted', 'operation_failed'], [null, 'cleanup_not_run']] as const) {
    await cleanupJob(venue, 25, error);
    await cleanupJob(venue, 25, error, 'incoming');
    await db.pool.query('DELETE FROM account_rate_limits');
    await pass();
    expected.push([{venueId: venue.venueId, reasons: [reason]}]);
    assert.deepEqual(await emails(), expected);
  }
  await cleanupJob(venue, 1, null);
  await cleanupJob(venue, 1, null, 'incoming');
  await db.pool.query('UPDATE backup_jobs SET last_success_at=NULL WHERE venue_id=$1', [venue.venueId]);
  await db.pool.query('DELETE FROM account_rate_limits');
  await pass();
  assert.equal((await emails()).length, 3, 'a job a venue has just been given is not late');
});

test('a clean-up job that is missing or never finished is named only when it has something to look after', async () => {
  const [missing, never, uploads, empty] = [await venueWithPlace(), await venueWithPlace(), await venueWithPlace(), await venueWithPlace()];
  for (const venue of [missing, never, uploads]) await copy(venue, {result: 'verified'});
  const cleaned = (venue: Venue) => db.pool.query('UPDATE backup_captures SET cleaned_at=clock_timestamp() WHERE venue_id=$1', [venue.venueId]);
  await cleaned(missing);
  await cleaned(never);
  await db.pool.query('UPDATE backup_points SET deleting=true,deleted_at=clock_timestamp() WHERE venue_id=$1', [uploads.venueId]);
  for (const venue of [never, empty]) await cleanupJob(venue, 25, 'storage_refused');
  await db.pool.query('UPDATE backup_jobs SET last_success_at=NULL');
  await pass();
  assert.deepEqual(await emails(), [], 'new venues');
  await db.pool.query("UPDATE backup_key_versions SET created_at=clock_timestamp()-interval '25 hours'");
  await pass();
  assert.deepEqual(new Map((await emails())[0]!.map(venue => [venue.venueId, venue.reasons])),
    new Map([[missing.venueId, ['cleanup_not_run']], [never.venueId, ['storage_refused']], [uploads.venueId, ['cleanup_not_run']]]));
});

test('too many days due and files without a record are named at once, and each day until settled', async () => {
  const venue = await venueWithPlace(), files: string[] = [];
  await db.pool.query('UPDATE backup_locations SET cleanup_due=11 WHERE venue_id=$1', [venue.venueId]);
  await cleanupJob(venue, 25, 'too_many_due');
  for (let i = 0; i < 6; i++) {
    files.push(randomUUID());
    await db.pool.query(`INSERT INTO backup_captures(id,venue_id,installation_id,key_version,created_at,unrecorded_at)
      VALUES($1,$2,$3,1,clock_timestamp()-$4*interval '1 day',clock_timestamp())`, [files[i], venue.venueId, venue.installationId, 9 - i]);
  }
  const expected = [{venueId: venue.venueId, reasons: ['too_many_due', 'unrecorded'], dueDays: 11, files: files.slice(0, 5)}];
  await pass();
  await db.pool.query('DELETE FROM account_rate_limits');
  await pass();
  assert.deepEqual(await emails(), [expected, expected]);
  await db.pool.query('UPDATE backup_captures SET unrecorded_at=NULL,cleaned_at=clock_timestamp()');
  await db.pool.query('UPDATE backup_locations SET cleanup_due=NULL,cleanup_allowed=11');
  await db.pool.query('DELETE FROM account_rate_limits');
  await pass();
  assert.equal((await emails()).length, 2);
});

test('two servers checking at once queue one email naming practice and real venues', async () => {
  const practice = await venueWithPlace(), real = await venueWithPlace();
  await copy(practice, {result: 'failed'});
  await copy(real, {hours: 30, size: warnAt + 1});
  await db.pool.query("UPDATE venues SET venue_kind='preparation' WHERE id=$1", [practice.venueId]);
  await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1", [real.venueId]);
  await Promise.all([pass(), pass(operator, db.secondPool)]);
  const [venues, ...others] = await emails();
  assert.deepEqual(others, []);
  assert.deepEqual(venues, [{venueId: practice.venueId, reasons: ['refused']}, {venueId: real.venueId, reasons: ['unchecked', 'large']}]
    .sort((a, b) => a.venueId < b.venueId ? -1 : 1));
});

test('without an operator account the log says it once a day and naming one sends the email at once', async t => {
  const venue = await venueWithPlace();
  await copy(venue, {result: 'failed'});
  const log = t.mock.method(console, 'warn', () => {});
  await pass('');
  await pass('');
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [['Cloud backup problems', `${venue.venueId} refused`]]);
  assert.deepEqual(await emails(), []);
  await pass();
  assert.equal((await emails()).length, 1);
});

const stoppedPass = (account: string | undefined = operator, pool = db.pool) =>
  warnAboutStoppedBackups(pool, new AccountRateLimiter(pool, db.rateKey), db.outbox, account);
/** Each number is how many hours ago the box renewed its Cloud key. Connecting has just renewed it once. */
async function renewed(venue: Venue, ...hours: number[]) {
  for (const ago of hours) await db.pool.query(`INSERT INTO security_audit_events(occurred_at,organisation_id,venue_id,event_type,actor_kind,actor_id,subject_kind,subject_id,source_id)
    VALUES(clock_timestamp()-$4*interval '1 hour',$1,$2,'installation.credentials_renewed','installation',$3,'installation',$3,gen_random_uuid())`,
  [venue.organisationId, venue.venueId, venue.installationId, ago]);
}
async function keyMade(venue: Venue, hours: number) {
  await db.pool.query("UPDATE backup_key_versions SET created_at=clock_timestamp()-$2*interval '1 hour' WHERE venue_id=$1", [venue.venueId, hours]);
}
/** The box stays connected, and its saved key renewals cannot be changed; everything else gets older. */
async function hoursPass(hours: number) {
  for (const change of ['backup_captures SET created_at=created_at', 'backup_key_versions SET created_at=created_at',
    'backup_locations SET stopped_told_at=stopped_told_at', 'account_rate_limits SET expires_at=expires_at'])
    await db.pool.query(`UPDATE ${change}-$1*interval '1 hour'`, [hours]);
}
const configureBackups = (installationId: string) => db.pool.query(
  "UPDATE installation_services SET state='provisioning' WHERE installation_id=$1 AND service='retained_snapshots'", [installationId]);
async function connectedPlace(keyHours = 1000) {
  const venue = await venueWithPlace();
  await configureBackups(venue.installationId);
  await keyMade(venue, keyHours);
  return venue;
}
const ordered = (id: string, gone: boolean) => db.pool.query(
  'UPDATE backup_points SET deleting=true,ordered_at=clock_timestamp(),deleted_at=CASE WHEN $2 THEN clock_timestamp() END WHERE id=$1', [id, gone]);
const line = (venue: Venue, reason: 'stopped' | 'arrived') => [{venueId: venue.venueId, reasons: [reason]}];
const told = async (venue: Venue) =>
  (await db.pool.query('SELECT stopped_told_at AS at FROM backup_locations WHERE venue_id=$1', [venue.venueId])).rows[0].at !== null;

for (const result of [undefined, 'failed'] as const) test(`a slow clock cannot hide a weekly file: ${result ?? 'unchecked'}`, async () => {
  const venue = await venueWithPlace();
  const prior = await copy(venue, {hours: 170, result: 'verified'});
  const incoming = await copy(venue, {hours: 25, capturedHours: 190, result});
  await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=ANY($1)', [[prior, incoming]]);
  await pass();
  assert.deepEqual(await emails(), [[{venueId: venue.venueId, reasons: [result ? 'refused' : 'unchecked']}]]);
});

test('a missed weekly delivery does not repeat as unchecked, but an unchecked file still warns after a day', async () => {
  const late = await venueWithPlace(), waiting = await venueWithPlace();
  const passed = await copy(late, {hours: 217, result: 'verified'});
  const pending = await copy(waiting, {hours: 25});
  await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=ANY($1)', [[passed, pending]]);
  await monthCopied(passed, passed);
  await db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-interval '9 days' WHERE point_id=$1", [passed]);
  await db.pool.query("UPDATE backup_jobs SET status='completed',available_at=clock_timestamp()-interval '2 days' WHERE target_id=$1", [passed]);
  await pass();
  assert.deepEqual(await emails(), [[{venueId: waiting.venueId, reasons: ['unchecked']}]]);
});

/** A weekly file that passed its check, whose month has no second copy. */
async function weeklyPassed(venue: Venue, passedHours: number) {
  const id = await copy(venue, {hours: passedHours + 1, result: 'verified'});
  await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=$1', [id]);
  await db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-$2*interval '1 hour' WHERE point_id=$1", [id, passedHours]);
  return id;
}
const monthCopied = (id: string, month: string) => db.pool.query(
  "UPDATE backup_points SET paris_month=(SELECT date_trunc('month',created_at AT TIME ZONE 'UTC') FROM backup_captures WHERE id=$2) WHERE id=$1", [id, month]);

test('a month that has not reached the second place is named while the clean-up reports success, also after the box was removed', async () => {
  const venue = await venueWithPlace(), removed = await venueWithPlace();
  for (const late of [venue, removed]) {
    await weeklyPassed(late, 23.1);
    await cleanupJob(late, 0, null);
  }
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [removed.installationId]);
  await pass();
  assert.deepEqual(new Map((await emails())[0]?.map(({venueId, reasons}) => [venueId, reasons])),
    new Map([venue, removed].map(({venueId}) => [venueId, ['month_not_copied']])));
});

const settledMonths: [string, (id: string, venue: Venue) => Promise<unknown>][] = [
  ['a daily backup', id => db.pool.query('UPDATE backup_points SET weekly=false WHERE id=$1', [id])],
  ['a practice file', id => db.pool.query('UPDATE backup_points SET practice=true WHERE id=$1', [id])],
  ['a pass under 23 hours old', id => db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-interval '22 hours 54 minutes' WHERE point_id=$1", [id])],
  ['a month already copied', id => monthCopied(id, id)],
  ['a month whose second copy was since deleted', async (id, venue) => {
    const gone = await copy(venue, {result: 'verified'});
    await monthCopied(gone, id);
    await ordered(gone, true);
  }],
  ['a file being deleted', id => db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1', [id])],
  ['a file ordered deleted', id => ordered(id, false)],
  ['a deleted file', id => ordered(id, true)],
  ['a file that a later check refused', async (id, venue) => {
    await admitPointFixture(db.pool, id, 'invalid', 'archive_invalid');
    // A newer daily pass keeps the refusal itself out of the email.
    await copy(venue, {result: 'verified'});
  }],
];
for (const [name, settle] of settledMonths) test(`no late month is reported for ${name}`, async () => {
  const venue = await venueWithPlace();
  await settle(await weeklyPassed(venue, 30), venue);
  await pass();
  assert.deepEqual(await emails(), []);
});

/** A weekly file from an earlier month whose check gave up, and a newer one that passed. */
async function gaveUp(venue: Venue) {
  await configureBackups(venue.installationId);
  await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [venue.installationId]);
  const id = await copy(venue, {hours: 35 * 24, result: 'unavailable'}), next = await copy(venue, {result: 'verified'});
  await db.pool.query('UPDATE backup_points SET weekly=true WHERE id=ANY($1)', [[id, next]]);
  // One try without a result leaves the check waiting; the eighth stops it.
  await db.pool.query("UPDATE backup_jobs SET status='failed' WHERE target_id=$1", [id]);
  return {id, next};
}

test('a kept weekly file whose check gave up is named after a newer one passed, also after the box was removed', async () => {
  const venue = await venueWithPlace(), removed = await venueWithPlace();
  for (const each of [venue, removed]) await gaveUp(each);
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [removed.installationId]);
  await pass();
  assert.deepEqual(new Map((await emails())[0]?.map(({venueId, reasons}) => [venueId, reasons])),
    new Map([venue, removed].map(({venueId}) => [venueId, ['check_gave_up']])));
});

const settledChecks: [string, (files: {id: string; next: string}, venue: Venue) => Promise<unknown>][] = [
  ['it passes', ({id}) => admitPointFixture(db.pool, id)],
  ['it fails', ({id}) => admitPointFixture(db.pool, id, 'invalid', 'archive_invalid')],
  ['its check starts again', ({id}) => db.pool.query("UPDATE backup_jobs SET status='pending' WHERE target_id=$1", [id])],
  ['its month is safe', ({id, next}) => monthCopied(next, id)],
  ['its twelve months end', ({id}) => db.pool.query("WITH p AS(UPDATE backup_points SET captured_at=captured_at-interval '12 months' WHERE id=$1) UPDATE backup_captures SET created_at=created_at-interval '12 months' WHERE id=$1", [id])],
  ['the restaurant is back on daily', (_files, venue) => db.pool.query("UPDATE installation_services SET configuration=configuration-'schedule' WHERE installation_id=$1", [venue.installationId])],
  ['it is being deleted', ({id}) => db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1', [id])],
  ['it is deleted', ({id}) => ordered(id, true)],
];
for (const [name, settle] of settledChecks) test(`a check that gave up is no longer named once ${name}`, async () => {
  const venue = await venueWithPlace();
  await settle(await gaveUp(venue), venue);
  await pass();
  assert.deepEqual(await emails(), []);
});

test('a late month is judged by its own restaurant\'s copies and its own check', async () => {
  const copied = await venueWithPlace(), late = await venueWithPlace(), recent = await venueWithPlace();
  const copiedId = await weeklyPassed(copied, 30);
  const uncopied = [await weeklyPassed(late, 30), await weeklyPassed(recent, 22)];
  // One upload time keeps all three in the same month, whatever day this runs.
  await db.pool.query('UPDATE backup_captures SET created_at=(SELECT created_at FROM backup_captures WHERE id=$1) WHERE id=ANY($2)', [copiedId, uncopied]);
  await monthCopied(copiedId, copiedId);
  await pass();
  assert.deepEqual(await emails(), [[{venueId: late.venueId, reasons: ['month_not_copied']}]]);
});

test('the first email about a stuck month names the month, and there is one email a day', async () => {
  const venue = await venueWithPlace(), id = await weeklyPassed(venue, 22.9);
  // The clean-up last succeeded two minutes before the file passed its check.
  const age = async (hours: number) => {
    await db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-$2*interval '1 hour' WHERE point_id=$1", [id, hours]);
    await cleanupJob(venue, hours + 2 / 60, 'copy_on_its_way');
    await cleanupJob(venue, 0, null, 'incoming');
    await pass();
  };
  await age(22.9);
  assert.deepEqual(await emails(), []);
  await age(23.1);
  const first = [{venueId: venue.venueId, reasons: ['month_not_copied']}];
  assert.deepEqual(await emails(), [first]);
  await age(24.1);
  assert.deepEqual(await emails(), [first]);
  await hoursPass(24);
  await age(47.1);
  await age(47.2);
  assert.deepEqual(await emails(), [first, [{venueId: venue.venueId, reasons: ['month_not_copied', 'copy_on_its_way']}]]);
});

test('a six-day-old copy triggers no stopped email after the plan ends but does on daily service', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 144, result: 'verified'});
  await renewed(venue, 25);
  await db.pool.query(`UPDATE installation_services SET state='unconfigured',configuration='{}'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [venue.installationId]);
  await stoppedPass();
  assert.deepEqual(await emails(), []);
  assert.equal(await told(venue), false);
  await configureBackups(venue.installationId);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
});

test('a weekly box warns the operator once after nine days and once on arrival', async () => {
  const venue = await connectedPlace();
  await db.pool.query(`UPDATE installation_services SET configuration='{"schedule":"weekly"}'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [venue.installationId]);
  await copy(venue, {hours: 215, result: 'verified'});
  await renewed(venue, 24.5);
  await stoppedPass();
  assert.deepEqual(await emails(), []);
  await hoursPass(2);
  await stoppedPass();
  await stoppedPass();
  const stopped = [{venueId: venue.venueId, reasons: ['weekly_stopped']}];
  assert.deepEqual(await emails(), [stopped]);
  await copy(venue);
  await stoppedPass();
  await stoppedPass();
  assert.deepEqual(await emails(), [stopped, line(venue, 'arrived')]);
});

test('no copy for three days sends one email, none for 40 more days, and one when a copy arrives', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 73});
  await renewed(venue, 24.5);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
  for (let day = 0; day < 40; day++) {
    await hoursPass(24);
    await stoppedPass();
  }
  assert.equal((await emails()).length, 1);
  await copy(venue);
  await stoppedPass();
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped'), line(venue, 'arrived')]);
  await hoursPass(73);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped'), line(venue, 'arrived'), line(venue, 'stopped')]);
});

test('a copy that is over three days old by the next pass is still reported, and so is the box stopping again', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100});
  await renewed(venue, 24.5);
  await stoppedPass();
  await copy(venue);
  await hoursPass(73);
  const expected = [line(venue, 'stopped'), line(venue, 'arrived'), line(venue, 'stopped')];
  for (const sent of [2, 3, 3]) {
    await stoppedPass();
    assert.deepEqual(await emails(), expected.slice(0, sent));
  }
});

test('a copy whose upload began before the email and finished after it is an arrival', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100});
  await renewed(venue, 24.5);
  await stoppedPass();
  await copy(venue, {hours: 20});
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped'), line(venue, 'arrived')]);
});

test('a venue that never sent a copy counts from when it got its place', async () => {
  const recent = await connectedPlace(71), venue = await connectedPlace(73);
  await renewed(recent, 24.5);
  await renewed(venue, 24.5);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
  assert.equal(await told(recent), false);
});

for (const toldBefore of [false, true]) test(`a new box starts the three days again, ${toldBefore ? 'and is told again' : 'before anybody was told'}`, async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 200});
  // Going live marks every practice copy for deletion, so a late one is not an arrival.
  const practice = await copy(venue, {hours: 50});
  await db.pool.query('UPDATE backup_points SET deleting=true WHERE id=$1', [practice]);
  const sent = [];
  if (toldBefore) {
    await renewed(venue, 100);
    await stoppedPass();
    sent.push(line(venue, 'stopped'));
    await hoursPass(1);
  }
  const {installationId} = await connectedVenue(db, issuer, 'http://localhost');
  await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp(),superseded_by=$2 WHERE id=$1', [venue.installationId, installationId]);
  await db.pool.query('UPDATE installations SET venue_id=$2 WHERE id=$1', [installationId, venue.venueId]);
  await db.pool.query("INSERT INTO backup_key_versions(venue_id,version,sealed) VALUES($1,2,'synthetic')", [venue.venueId]);
  await db.pool.query('UPDATE backup_locations SET installation_id=$2,active_key_version=2 WHERE venue_id=$1', [venue.venueId, installationId]);
  await configureBackups(installationId);
  await renewed({...venue, installationId}, 24.5);
  await hoursPass(71);
  await stoppedPass();
  assert.deepEqual(await emails(), sent);
  await hoursPass(2);
  await stoppedPass();
  await stoppedPass();
  assert.deepEqual(await emails(), [...sent, line(venue, 'stopped')]);
  await copy({...venue, installationId});
  await stoppedPass();
  assert.deepEqual(await emails(), [...sent, line(venue, 'stopped'), line(venue, 'arrived')]);
});

for (const [name, hours, renewals, change] of [
  ['with a copy 71 hours old', 71, [24.5, 30]],
  ['whose box is off', 100, [30], "last_contact_at=clock_timestamp()-interval '16 minutes'"],
  ['whose box is just back after a week', 170, [169, 1]],
  ['whose box is just back after closing the day after its last copy', 170, [147, 1]],
  ['whose box was removed', 100, [30], 'revoked_at=clock_timestamp()'],
] satisfies [string, number, number[], string?][]) test(`a venue ${name} sends nothing`, async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours});
  await renewed(venue, ...renewals);
  if (change) await db.pool.query(`UPDATE installations SET ${change} WHERE id=$1`, [venue.installationId]);
  await stoppedPass();
  assert.deepEqual(await emails(), []);
  assert.equal(await told(venue), false);
});

for (const [name, renewals] of [
  ['back for a day without sending', [169, 24.5, 12]],
  ['switched off every night', [98, 90, 75, 66, 51, 42, 27, 18, 3]],
] satisfies [string, number[]][]) test(`a box ${name} is told`, async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: name.startsWith('back') ? 170 : 100});
  await renewed(venue, ...renewals);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
});

for (const [reason, newest] of [
  ['refused', {hours: 5, result: 'failed'}],
  ['unchecked', {hours: 25}],
] satisfies [string, Copy][]) test(`new ${reason} copies send the daily email only`, async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100, result: 'verified'});
  await copy(venue, newest);
  for (const kind of ['retention', 'incoming']) await cleanupJob(venue, 1, null, kind);
  await renewed(venue, 30);
  await stoppedPass();
  await pass();
  assert.deepEqual(await emails(), [[{venueId: venue.venueId, reasons: [reason]}]]);
});

test('two servers send one email, and a failed save sends it on the next pass', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100});
  await renewed(venue, 30);
  for (const [table, check] of [['email_outbox', "kind<>'operator_notice'"], ['backup_locations', 'stopped_told_at IS NULL']]) {
    await db.pool.query(`ALTER TABLE ${table} ADD CONSTRAINT refuse_save CHECK(${check})`);
    await assert.rejects(stoppedPass(), /refuse_save/);
    await db.pool.query(`ALTER TABLE ${table} DROP CONSTRAINT refuse_save`);
    assert.deepEqual(await emails(), []);
    assert.equal(await told(venue), false);
  }
  const blocker = await db.pool.connect();
  let settled = 0, waiting = 0, passes: Promise<void>[] = [];
  try {
    // Holds one server between reading the venue and saving, until the other has finished or waits too.
    await blocker.query('BEGIN; LOCK TABLE email_outbox IN SHARE MODE');
    passes = [stoppedPass(), stoppedPass(operator, db.secondPool)].map(pass => pass.finally(() => {settled++;}));
    for (const deadline = Date.now() + 10_000; settled + waiting < 2 && Date.now() < deadline;) {
      waiting = (await blocker.query(`SELECT count(*)::integer AS n FROM pg_locks WHERE relation='email_outbox'::regclass AND NOT granted`)).rows[0].n;
    }
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await Promise.all(passes);
  }
  assert.equal(waiting, 1);
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
});

test('a server that read the venues before another saved sends neither email again', async t => {
  const venue = await connectedPlace(), blocker = await db.pool.connect();
  /** The second server reads the venues, then waits before locking any until the first has finished. */
  async function overlap(expected: ReturnType<typeof line>[]) {
    const client = await db.secondPool.connect(), query = client.query.bind(client) as (text: string, values?: unknown[]) => unknown;
    const held = t.mock.method(client, 'query', (text: string, values?: unknown[]) =>
      query(text.replace('ORDER BY 1 FOR', 'ORDER BY 1,(SELECT pg_advisory_xact_lock_shared(767)::text) FOR'), values));
    let second: Promise<void> | undefined, waiting = 0;
    try {
      await blocker.query('SELECT pg_advisory_lock(767)');
      second = stoppedPass(operator, {connect: async () => client} as unknown as typeof db.pool);
      for (const deadline = Date.now() + 10_000; !waiting && Date.now() < deadline;) {
        waiting = (await blocker.query("SELECT count(*)::integer AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted")).rows[0].n;
      }
      assert.equal(waiting, 1);
      await stoppedPass();
      assert.deepEqual(await emails(), expected);
    } finally {
      await blocker.query('SELECT pg_advisory_unlock(767)');
      await second;
      held.mock.restore();
    }
    assert.deepEqual(await emails(), expected);
  }
  try {
    await copy(venue, {hours: 100});
    await renewed(venue, 30);
    await overlap([line(venue, 'stopped')]);
    await copy(venue);
    await overlap([line(venue, 'stopped'), line(venue, 'arrived')]);
    assert.equal(await told(venue), false);
  } finally {
    blocker.release();
  }
});

test('without an operator a stopped box is logged once a day, and naming one sends the email', async t => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100});
  await renewed(venue, 30);
  const log = t.mock.method(console, 'warn', () => {}), entry = ['Cloud backup problems', `${venue.venueId} stopped`];
  await stoppedPass('');
  await stoppedPass('');
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [entry]);
  await hoursPass(24);
  await stoppedPass('');
  assert.deepEqual(log.mock.calls.map(call => call.arguments), [entry, entry]);
  assert.equal(await told(venue), false);
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped')]);
});

for (const [name, older, newest, before, afterwards] of [
  ['a refused copy under a good one', 'failed', 'verified', [], []],
  ['an unchecked copy under a good one', undefined, 'verified', [], []],
  ['a good copy under the refused one', 'verified', 'failed', ['refused'], []],
  ['two refused copies', 'failed', 'failed', ['refused'], ['refused']],
  ['a refused copy under one not checked yet', 'failed', undefined, ['refused'], ['refused']],
  ['an unchecked copy under a refused one', undefined, 'failed', ['refused', 'unchecked'], ['unchecked']],
] satisfies [string, Copy['result'], Copy['result'], string[], string[]][]) test(`the daily email after its owner deletes the newest of ${name}`, async () => {
  for (const state of ['kept', 'being deleted', 'gone', 'expired']) {
    await resetSchema(db.pool);
    operator = (await connectedVenue(db, issuer, 'http://localhost')).accountId;
    const venue = await venueWithPlace();
    await copy(venue, {hours: 30, result: older});
    const id = await copy(venue, {hours: 6, result: newest});
    if (state === 'expired') await db.pool.query('UPDATE backup_points SET deleting=true,deleted_at=clock_timestamp() WHERE id=$1', [id]);
    else if (state !== 'kept') await ordered(id, state === 'gone');
    await pass();
    // Without an order, what is left speaks for itself.
    const expected = state === 'kept' ? before : state === 'expired' ? older === 'failed' ? ['refused'] : older ? [] : ['unchecked'] : afterwards;
    assert.deepEqual(await emails(), expected.length ? [[{venueId: venue.venueId, reasons: expected}]] : [], state);
  }
});

for (const [name, older, newest, before, afterwards, unordered, result = 'verified'] of [
  ['a small copy above a large one', warnAt + 1, 100, [], [], ['large']],
  ['a small refused copy above a large one', warnAt + 1, 100, ['refused'], [], ['large'], 'failed'],
  ['two large copies', warnAt + 1, warnAt + 1, ['large'], ['large'], ['large']],
  ['a large copy above a small one', 100, warnAt + 1, ['large'], [], []],
  ['a large copy with no other', undefined, warnAt + 1, ['large'], [], []],
] satisfies [string, number | undefined, number, string[], string[], string[], Copy['result']?][]) test(`the email about size after its owner deletes the newest of ${name}`, async () => {
  const expected = [];
  for (const [state, reasons] of [['kept', before], ['being deleted', afterwards], ['gone', afterwards], ['expired', unordered]] as const) {
    const venue = await venueWithPlace();
    if (older) await copy(venue, {hours: 30, size: older, result: 'verified'});
    const id = await copy(venue, {hours: 6, size: newest, result});
    if (state === 'expired') await db.pool.query('UPDATE backup_points SET deleting=true,deleted_at=clock_timestamp() WHERE id=$1', [id]);
    else if (state !== 'kept') await ordered(id, state === 'gone');
    if (reasons.length) expected.push({venueId: venue.venueId, reasons});
  }
  await pass();
  const byVenue = (a: {venueId: string}, b: {venueId: string}) => a.venueId < b.venueId ? -1 : 1;
  assert.deepEqual(await emails(), expected.length ? [expected.sort(byVenue)] : []);
});

for (const result of ['verified', 'failed', undefined] as const) test(`deleting the only copy, ${result ?? 'not checked'}, is not a box that stopped; three days without another is`, async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 200});
  const id = await copy(venue, {hours: 6, result});
  await db.pool.query('UPDATE backup_points SET deleting=true WHERE id<>$1', [id]);
  await ordered(id, true);
  for (const [hours, sent] of [[0, []], [54, []], [20, [line(venue, 'stopped')]]] as const) {
    await hoursPass(hours);
    await renewed(venue, 24.5);
    await stoppedPass();
    assert.deepEqual(await emails(), sent, String(hours));
  }
});

test('a copy that arrives after the email and is deleted at once is still an arrival', async () => {
  const venue = await connectedPlace();
  await copy(venue, {hours: 100});
  await renewed(venue, 24.5);
  await stoppedPass();
  await ordered(await copy(venue), true);
  await stoppedPass();
  await stoppedPass();
  assert.deepEqual(await emails(), [line(venue, 'stopped'), line(venue, 'arrived')]);
});
