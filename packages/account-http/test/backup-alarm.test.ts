import assert from 'node:assert/strict';
import {generateKeyPairSync, randomUUID} from 'node:crypto';
import {after, before, beforeEach, mock, test} from 'node:test';
import {createLeaseIssuer, transaction} from '@waitron-cloud/registration';
import {setVerificationPolicy} from '../../backups/src/verification-admission.ts';
import {admitPointFixture, fixtureImage, fixtureTarget} from '../../backups/test/fixtures/verification.ts';
import {validBackupAlarmNotice} from '../../registration/src/account-input.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import {connectedVenue} from '../../translation/test/fixtures.ts';
import {warnAboutBackups} from '../src/backup-alarm.ts';
import {AccountRateLimiter} from '../src/rate-limit.ts';
import {database} from './fixtures.ts';

type Venue = {venueId: string; installationId: string; accountId: string};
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
