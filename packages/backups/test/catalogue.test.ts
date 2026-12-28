import {copy} from './fixtures/backup-copy.ts';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buffer} from 'node:stream/consumers';
import {PassThrough} from 'node:stream';

import {admitPointFixture,verifyPointFixture,verificationOutput} from './fixtures/verification.ts';
import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import type {PoolClient} from "pg";
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { SignupStore, RegistrationStore } from "@waitron-cloud/registration";
import { database } from "../../account-http/test/fixtures.ts";
import { BackupKeyVault } from "../src/keys.ts";
import { BackupCatalogue, venuePoints } from "../src/catalogue.ts";
import { receipt } from "../src/storage.ts";
import {
  bufferObject,
  stageReadable,
  type ReplayableObject,
  type StageOptions,
} from "../src/object-transfer.ts";
let db: Awaited<ReturnType<typeof database>>,
  store: BackupCatalogue,
  other: BackupCatalogue;
let a: { installationId: string; venueId: string; organisationId:string; legalBusinessId:string }, b: typeof a;
const vault = new BackupKeyVault(randomBytes(32)),
  objects = new Map<string, Buffer>();
let failDelete = false,
  stages = 0,
  disposals = 0;
async function bytes(source: ReplayableObject) {
  const chunks: Buffer[] = [];
  for await (const chunk of source.open()) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks, source.receipt.size);
}
const storage = (location: { bucket: string }) => ({
  async copyMonthly(key: string) {
    const bytes = objects.get(location.bucket + "/" + key);
    if (!bytes) throw Error("backup.no_checked_copy");
    objects.set("paris/" + location.bucket + "/" + key, bytes);
    return receipt(bytes);
  },
  async stage(key: string) {
    const stored = objects.get(location.bucket + "/" + key);
    if (!stored) throw Error("NoSuchKey");
    const source = bufferObject(stored);
    let disposed = false;
    stages++;
    return {
      ...source,
      async dispose() {
        if (disposed) return;
        disposed = true;
        disposals++;
      },
    };
  },
  async putStaged(key: string, source: ReplayableObject) {
    const value = await bytes(source);
    const k = location.bucket + "/" + key,
      prior = objects.get(k);
    if (prior && receipt(prior).digest !== source.receipt.digest)
      throw Error("backup.object_conflict");
    objects.set(k, value);
    return source.receipt;
  },
  async read() {
    throw Error("legacy buffered read used");
  },
  async put() {
    throw Error("legacy buffered put used");
  },
  async remove(key: string) {
    if (failDelete) throw Error("store offline");
    objects.delete(location.bucket + "/" + key);
  },
});
before(async () => {
  db = await database();
  store = new BackupCatalogue(db.pool, vault, storage);
  other = new BackupCatalogue(db.secondPool, vault, storage);
});
after(async () => db?.close());
beforeEach(async () => {
  objects.clear();
  failDelete = false;
  stages = 0;
  disposals = 0;
  await resetSchema(db.pool);
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request("backup@example.test");
  const mail = db.outbox.open(
    (await db.pool.query("SELECT * FROM email_outbox")).rows[0],
  );
  assert("token" in mail);
  const owner = await signup.complete(mail.token, {
    password: "a long enough test password",
    organisationName: "Backup",
    legalBusinessName: "Backup SL",
    countryCode: "ES",
  });
  const registration = new RegistrationStore(db.pool),
    items = [];
  for (let i = 0; i < 2; i++) {
    const binding = {
      operationId: randomUUID(),
      installationKey: generateKeyPairSync("ed25519")
        .publicKey.export({ type: "spki", format: "der" })
        .toString("base64url"),
      venueId:'',
      environment: "test",
      organisationId: owner.organisationId,
      legalBusinessId: owner.legalBusinessId,
    };
    await registration.start(binding);
    await registration.approveCloud(binding, owner.accountId);
    await registration.approveLocal(binding, randomUUID());
    items.push(await registration.complete(binding));
  }
  a = items[0]!;
  b = items[1]!;
  await store.provision(a.installationId, {
    endpoint: "https://store.test",
    bucket: "venue-a",
    region: "local",
  });
  await store.provision(b.installationId, {
    endpoint: "https://store.test",
    bucket: "venue-b",
    region: "local",
  });
});
async function capture(
  target = a,
  days = 0,
  retention: "daily" | "monthly" = "daily",
) {
  const reservation = await store.reserveCapture(
      target.installationId,
      randomUUID(),
    ),
    bytes = Buffer.from("encrypted test archive " + reservation.id);
  objects.set(
    reservation.location.bucket + "/" + reservation.incomingKey,
    bytes,
  );
  const metadata = {
    ...receipt(bytes),
    capturedAt: new Date(Date.now() - days * 86400000).toISOString(),
    retention,
    sourceNodeId: randomUUID(),
    modules: { core: 1 },
  };
  const point = await store.publish(
    target.installationId,
    reservation.id,
    metadata,
  );
  if (days) await db.pool.query('UPDATE backup_captures SET created_at=$2,expired_at=$2,cleaned_at=$2 WHERE id=$1', [point.id, point.capturedAt]);
  return { reservation, bytes, metadata, point };
}
test("capture retries survive worker restart and key rotation without exposing another venue", async () => {
  const id = randomUUID(),
    [one, two] = await Promise.all([
      store.reserveCapture(a.installationId, id),
      other.reserveCapture(a.installationId, id),
    ]);
  assert.deepEqual(one, two);
  await store.rotate(a.installationId);
  assert.deepEqual(await other.reserveCapture(a.installationId, id), one);
  const fresh = await store.reserveCapture(a.installationId, randomUUID());
  assert.equal(fresh.keyVersion, 2);
  assert.notEqual(fresh.keys.recoveryKey, one.keys.recoveryKey);
  await assert.rejects(
    store.reserveCapture(b.installationId, id),
    /backup.conflict/,
  );
  const rows = await db.pool.query("SELECT sealed FROM backup_key_versions");
  assert(rows.rows.every((r) => !r.sealed.includes(one.keys.recoveryKey)));
  await db.pool.query(
    "UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1",
    [a.installationId],
  );
  await assert.rejects(
    store.reserveCapture(a.installationId, id),
    /backup.revoked/,
  );
});
test("publication verifies bytes, is immutable and starts unverified", async () => {
  const item = await capture();
  assert.equal(stages, 1);
  assert.equal(disposals, 1);
  assert.equal(item.point.verification, "pending");
  assert.equal(item.point.kind, "snapshot");
  assert.deepEqual(
    await other.publish(a.installationId, item.reservation.id, item.metadata),
    item.point,
  );
  await assert.rejects(
    store.publish(a.installationId, item.reservation.id, {
      ...item.metadata,
      size: item.metadata.size + 1,
    }),
    /backup.conflict/,
  );
  await assert.rejects(
    store.publish(a.installationId, item.reservation.id, {
      ...item.metadata,
      size: 512 * 1024 * 1024 + 1,
    }),
    /backup.invalid_metadata/,
  );
  await assert.rejects(
    store.publish(b.installationId, item.reservation.id, item.metadata),
    /backup.unavailable/,
  );
  const pending = await store.reserveCapture(a.installationId, randomUUID());
  objects.set("venue-a/" + pending.incomingKey, Buffer.from("wrong"));
  await assert.rejects(
    store.publish(a.installationId, pending.id, item.metadata),
    /backup.object_mismatch/,
  );
  assert.equal(
    (await db.pool.query("SELECT count(*) FROM backup_points")).rows[0].count,
    "1",
  );
});
test("successful restore verification protects a point; altered storage fails verification", async () => {
  const old = await capture(a, 50);
  let observed = false;
  await verifyPointFixture(db.pool,store,old.point.id,async (source,key,request) => {
      assert.deepEqual(await bytes(source), old.bytes);
      assert.equal(key.secret, old.reservation.keys.recoveryKey);
      assert.equal(request.archive.sha256, source.receipt.digest);
      observed = true;return verificationOutput(request);
    },
  );
  assert(observed);
  assert.equal(stages, disposals);
  await store.rotate(a.installationId);
  await verifyPointFixture(db.pool,store,old.point.id,async (_source,key,request)=>{assert.equal(key.secret,old.reservation.keys.recoveryKey);return verificationOutput(request);});
  const bad = await capture(a, 40);
  assert.equal(await verifyPointFixture(db.pool,store,bad.point.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid')),'failed');
  assert.equal(stages, disposals);
  assert.equal(await store.cleanupOne(a.venueId), bad.point.id);
  assert.equal(await store.cleanupOne(a.venueId), null);
  objects.set("venue-a/" + old.point.objectKey, Buffer.from("altered"));
  assert.equal(await verifyPointFixture(db.pool,store,old.point.id,async(source,_k,r)=>{const output=verificationOutput(r,'invalid','archive_size_mismatch');output.result.measuredArchive={sha256:source.receipt.digest,bytes:source.receipt.size};return output;}),'failed');
  const checks = await db.pool.query(
    "SELECT outcome FROM backup_verifications WHERE point_id=$1 ORDER BY checked_at",
    [old.point.id],
  );
  assert.deepEqual(
    checks.rows.map((r) => r.outcome),
    ["verified", "verified", "failed"],
  );
  assert.equal(
    await store.cleanupOne(a.venueId),
    null,
    "a failed recheck must not remove protection from the last successfully verified snapshot",
  );
});
test("verification disposes a stage completed as shutdown arrives without recording failure",async()=>{
 const item=await capture(),controller=new AbortController();let disposed=0;
 const cancelling=new BackupCatalogue(db.pool,vault,()=>({
  async stage(){
   const source=bufferObject(item.bytes);controller.abort();
   return {...source,async dispose(){disposed++;}};
  },
  async putStaged(){throw Error('unused');},
  async remove(){throw Error('unused');},
 }));
 assert.equal(await verifyPointFixture(db.pool,cancelling,item.point.id,async()=>assert.fail('restore must not start'),controller.signal),'unavailable');
 assert.equal(disposed,1);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications WHERE point_id=$1',[item.point.id])).rows[0].count,'0');
 assert.equal((await db.pool.query('SELECT verification FROM backup_points WHERE id=$1',[item.point.id])).rows[0].verification,'pending');
});
test("practice retention outlasts ordinary expiry and ends at the switch deadline", async () => {
  const { point, reservation, bytes } = await capture(a, 70);
  const day = 86400000, now = Date.now(), deadline = new Date(now + 30 * day);
  await db.pool.query("UPDATE backup_points SET deleting=true,practice=true,keep_until=$2 WHERE id=$1", [point.id, deadline]);
  await db.pool.query("UPDATE backup_captures SET expired_at=clock_timestamp(),cleaned_at=NULL WHERE id=$1", [point.id]);
  const key = reservation.location.bucket + "/" + point.objectKey;
  const incoming = reservation.location.bucket + "/" + reservation.incomingKey;
  objects.set(incoming, bytes);
  assert.equal(await store.cleanupOne(a.venueId, new Date(now + 29 * day)), null);
  assert.equal(await store.cleanupCapture(a.venueId), point.id);
  assert.equal(objects.has(incoming), false);
  assert.deepEqual(objects.get(key), bytes);
  assert.equal(await store.cleanupOne(a.venueId, deadline), point.id);
  assert.equal(objects.has(key), false);
  assert.equal(await store.cleanupCapture(a.venueId), null);
});
test("cleanup is resumable, serialised and keeps the last verified snapshot and monthly retention", async () => {
  const older = await capture(a, 70),
    protectedPoint = await capture(a, 60),
    monthly = await capture(a, 60, "monthly");
  for (const item of [older, protectedPoint])
    await verifyPointFixture(db.pool,store,item.point.id);
  failDelete = true;
  await assert.rejects(store.cleanupOne(a.venueId), /store offline/);
  assert.equal(
    (
      await db.pool.query("SELECT deleting FROM backup_points WHERE id=$1", [
        older.point.id,
      ])
    ).rows[0].deleting,
    true,
  );
  failDelete = false;
  const results = await Promise.all([
    store.cleanupOne(a.venueId),
    other.cleanupOne(a.venueId),
  ]);
  assert(results.includes(older.point.id));
  assert(objects.has("venue-a/" + protectedPoint.point.objectKey));
  assert(objects.has("venue-a/" + monthly.point.objectKey));
  assert.equal(await store.cleanupOne(a.venueId), null);
});

test("verification releases the venue while restoring and refuses a point deleted during the restore", async () => {
  const item = await capture(a, 50);
  await verifyPointFixture(db.pool, store, (await capture(a, 40)).point.id);
  let entered!: () => void, release!: () => void;
  const begun = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  const verification = verifyPointFixture(db.pool,store,item.point.id,async(_s,_k,r) => {
    entered();
    await gate;return verificationOutput(r);
  });
  const result = verification.then(
    verdict => verdict,
    (e) => e,
  );
  await begun;
  try {
    const capture = other.reserveCapture(a.installationId, randomUUID());
    assert.equal(
      await Promise.race([
        capture.then(() => true),
        new Promise((r) => setTimeout(() => r(false), 1000)),
      ]),
      true,
      "restore must not hold the venue lock",
    );
    assert.equal(await other.cleanupOne(a.venueId), item.point.id);
  } finally {
    release();
    await result;
  }
  assert.equal(await result,'stale');
  assert.equal(stages, disposals);
  assert.equal(
    (
      await db.pool.query(
        "SELECT count(*) FROM backup_verifications WHERE point_id=$1",
        [item.point.id],
      )
    ).rows[0].count,
    "0",
  );
});

test("key-vault failure does not change archive verification status", async () => {
  const item = await capture();
  const wrong = new BackupCatalogue(
    db.pool,
    new BackupKeyVault(randomBytes(32)),
    storage,
  );
  assert.equal(await verifyPointFixture(db.pool,wrong,item.point.id,async()=>assert.fail('restore must not run')),'unavailable');
  assert.equal((await db.pool.query('SELECT reason FROM backup_verification_attempts WHERE point_id=$1',[item.point.id])).rows[0].reason,'secret_unavailable');
  assert.equal(
    (
      await db.pool.query(
        "SELECT verification FROM backup_points WHERE id=$1",
        [item.point.id],
      )
    ).rows[0].verification,
    "pending",
  );
  assert.equal(
    (await db.pool.query("SELECT count(*) FROM backup_verifications")).rows[0]
      .count,
    "0",
  );
});

async function weeklyService() {
  await db.pool.query(`UPDATE installation_services SET configuration=configuration||'{"schedule":"weekly"}'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [a.installationId]);
}

test('interrupted weekly removal puts the previous file back if the replacement fails', async () => {
  await weeklyService();
  const old = await capture(a, 9), next = await capture(a, 2);
  await verifyPointFixture(db.pool, store, old.point.id);
  await verifyPointFixture(db.pool, store, next.point.id);
  failDelete = true;
  await assert.rejects(store.cleanupOne(a.venueId), /store offline/);
  failDelete = false;
  await verifyPointFixture(db.pool, store, next.point.id, async (_s, _k, r) => verificationOutput(r, 'invalid', 'archive_invalid'));
  await assert.rejects(store.cleanupOne(a.venueId), /no_checked_copy/);
  assert.deepEqual((await db.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1', [old.point.id])).rows,
    [{deleting: false, deleted_at: null}]);
});

test('leaving weekly after an interrupted removal brings the unexpired file back', async () => {
  await weeklyService();
  const old = await capture(a, 9);
  await verifyPointFixture(db.pool, store, old.point.id);
  await verifyPointFixture(db.pool, store, (await capture(a, 2)).point.id);
  failDelete = true;
  await assert.rejects(store.cleanupOne(a.venueId), /store offline/);
  failDelete = false;
  await db.pool.query(`UPDATE installation_services SET configuration=configuration-'schedule'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [a.installationId]);
  assert.equal(await store.cleanupOne(a.venueId), null);
  assert.deepEqual((await db.pool.query('SELECT deleting,deleted_at FROM backup_points WHERE id=$1', [old.point.id])).rows,
    [{deleting: false, deleted_at: null}]);
});

test('a slow box clock does not expire the arriving weekly backup before its check', async () => {
  await weeklyService();
  const old = await capture(a, 7);
  await verifyPointFixture(db.pool, store, old.point.id);
  const next = await capture(a, 8);
  await db.pool.query('UPDATE backup_captures SET created_at=clock_timestamp() WHERE id=$1', [next.point.id]);
  assert.equal(await store.cleanupOne(a.venueId), null);
  await verifyPointFixture(db.pool, store, next.point.id);
  assert.equal(await store.cleanupOne(a.venueId), old.point.id);
});

test('returning to daily lets the last weekly file expire on its ordinary date', async () => {
  await weeklyService();
  const old = await capture(a, 31);
  await db.pool.query(`UPDATE installation_services SET configuration=configuration-'schedule'
    WHERE installation_id=$1 AND service='retained_snapshots'`, [a.installationId]);
  await verifyPointFixture(db.pool, store, (await capture()).point.id);
  assert.equal(await store.cleanupOne(a.venueId), old.point.id);
});

test('only a newer checked weekly copy releases the previous one after recovery closes', async () => {
  const historical = await capture(a, 21);
  await verifyPointFixture(db.pool, store, historical.point.id);
  await weeklyService();
  const old = await capture(a, 14, 'monthly');
  await verifyPointFixture(db.pool, store, old.point.id);
  const missing = await store.reserveCapture(a.installationId, randomUUID());
  await assert.rejects(store.publish(a.installationId, missing.id, old.metadata), /NoSuchKey/);
  assert.equal(await store.cleanupOne(a.venueId), null);
  const next = await capture(a, 7);
  assert.equal(await store.cleanupOne(a.venueId), null);
  assert.equal(await verifyPointFixture(db.pool, store, next.point.id,
    async (_s, _k, r) => verificationOutput(r, 'invalid', 'archive_invalid')), 'failed');
  assert.equal(await store.cleanupOne(a.venueId), null);
  assert(objects.has('venue-a/' + old.point.objectKey));
  const account = (await db.pool.query('SELECT id FROM cloud_accounts')).rows[0].id;
  await db.pool.query(`INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode)
    VALUES($1,$2,$3,$4,'held-by-owner','failure')`, [randomUUID(), a.venueId, old.point.id, account]);
  await verifyPointFixture(db.pool, store, next.point.id);
  assert.equal(await store.cleanupOne(a.venueId), null);
  await db.pool.query("UPDATE backup_recoveries SET status='closed'");
  await db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-interval '9 days' WHERE point_id=$1", [next.point.id]);
  assert.equal(await store.cleanupOne(a.venueId), null);
  await verifyPointFixture(db.pool, store, next.point.id);
  assert.equal(await store.cleanupOne(a.venueId), old.point.id);
  assert.equal(await store.cleanupOne(a.venueId), null);
  assert(objects.has('venue-a/' + historical.point.objectKey));
  assert(objects.has('venue-a/' + next.point.objectKey));
});

test('a daily fallback cannot release the last weekly file when the replacement is missing', async () => {
  const daily = await capture(a, 40);
  await verifyPointFixture(db.pool, store, daily.point.id);
  await weeklyService();
  const old = await capture(a, 10), next = await capture(a, 3);
  await verifyPointFixture(db.pool, store, old.point.id);
  await db.pool.query("UPDATE backup_verifications SET checked_at=clock_timestamp()-interval '10 days' WHERE point_id=$1", [old.point.id]);
  await verifyPointFixture(db.pool, store, next.point.id);
  objects.delete('venue-a/' + next.point.objectKey);
  const cleanup = new BackupCatalogue(db.pool, vault, location => ({
    ...storage(location),
    async look(key) {
      const file = objects.get(location.bucket + '/' + key);
      return {main: file ? [{id: key, marker: false, latest: true, size: file.length}] : [], second: null};
    },
  }));
  await assert.rejects(cleanup.cleanupOne(a.venueId), /no_checked_copy/);
  assert(objects.has('venue-a/' + old.point.objectKey));
});

test("retention preserves every snapshot when no verification has succeeded", async () => {
  const old = await capture(a, 60),
    latest = await capture(a, 50);
  await assert.rejects(store.cleanupOne(a.venueId), /no_checked_copy/);
  await assert.rejects(store.cleanupOne(a.venueId), /no_checked_copy/);
  for (const item of [old, latest]) assert(objects.has("venue-a/" + item.point.objectKey));
});

test("publication removes incoming data and retries interrupted removal after commit", async () => {
  const item = await capture();
  assert.equal(objects.has("venue-a/" + item.reservation.incomingKey), false);
  const pending = await store.reserveCapture(a.installationId, randomUUID());
  objects.set("venue-a/" + pending.incomingKey, item.bytes);
  failDelete = true;
  await assert.rejects(
    store.publish(a.installationId, pending.id, item.metadata),
    /store offline/,
  );
  assert.equal(
    (
      await db.pool.query("SELECT count(*) FROM backup_points WHERE id=$1", [
        pending.id,
      ])
    ).rows[0].count,
    "1",
  );
  failDelete = false;
  assert.equal(
    (await store.publish(a.installationId, pending.id, item.metadata)).id,
    pending.id,
  );
  assert.equal(objects.has("venue-a/" + pending.incomingKey), false);
});

test("two restaurants share one storage place and never read, replace or clean up each other's copies", async () => {
  await db.pool.query("DELETE FROM backup_key_versions WHERE venue_id=$1", [b.venueId]);
  await db.pool.query("DELETE FROM backup_locations WHERE venue_id=$1", [b.venueId]);
  const shared = {endpoint: "https://store.test", bucket: "venue-a", region: "local"};
  await store.provision(b.installationId, shared);
  await store.provision(b.installationId, shared);
  await assert.rejects(store.provision(b.installationId, {...shared, bucket: "venue-b"}), /^Error: backup.conflict$/);

  const expired = await capture(a, 60), theirs = await capture(b, 60), kept = await capture(a, 50), theirKept = await capture(b, 50);
  const items = [expired, theirs, kept, theirKept], stored = (item: typeof expired) => objects.get("venue-a/" + item.point.objectKey);
  for (const item of items) {
    assert.deepEqual(item.reservation.location, shared);
    assert.deepEqual(stored(item), item.bytes);
  }
  assert.equal(new Set(items.map(item => item.point.objectKey)).size, 4);
  assert.notEqual(theirs.reservation.keys.recoveryKey, expired.reservation.keys.recoveryKey);
  await assert.rejects(store.reserveCapture(b.installationId, expired.point.id), /^Error: backup.conflict$/);
  await assert.rejects(store.publish(b.installationId, expired.point.id, expired.metadata), /^Error: backup.unavailable$/);
  for (const [venue, own] of [[a, [kept, expired]], [b, [theirKept, theirs]]] as const) {
    const client = await db.pool.connect();
    try { assert.deepEqual((await venuePoints(client, venue.venueId)).map(point => point.id), own.map(item => item.point.id)); }
    finally { client.release(); }
  }

  const read: unknown[] = [];
  await verifyPointFixture(db.pool, store, kept.point.id, async (source, key, request) => {
    read.push(await bytes(source as ReplayableObject), key.secret);
    return verificationOutput(request);
  });
  assert.deepEqual(read, [kept.bytes, kept.reservation.keys.recoveryKey]);
  await assert.rejects(store.cleanupOne(b.venueId), /no_checked_copy/);
  assert.equal(await store.cleanupOne(a.venueId), expired.point.id);
  assert.equal(await store.cleanupOne(a.venueId), null);
  assert.equal(stored(expired), undefined);
  for (const item of [theirs, kept, theirKept]) assert.deepEqual(stored(item), item.bytes);
  await verifyPointFixture(db.pool, store, theirKept.point.id);
  assert.equal(await store.cleanupOne(b.venueId), theirs.point.id);
  for (const item of [kept, theirKept]) assert.deepEqual(stored(item), item.bytes);
});

test("test-only storage refuses verification and retention after a venue becomes production", async () => {
  const item = await capture();
  await db.pool.query(
    "UPDATE venues SET environment='production' WHERE id=$1",
    [a.venueId],
  );
  assert.equal(await verifyPointFixture(db.pool,store,item.point.id,async()=>assert.fail('production must not verify')),'stale');
  assert.equal((await db.pool.query('SELECT count(*) FROM backup_verification_attempts WHERE point_id=$1',[item.point.id])).rows[0].count,'0');
  assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications WHERE point_id=$1',[item.point.id])).rows[0].count,'0');
  await assert.rejects(
    store.cleanupOne(a.venueId),
    /backup.local_integration_only/,
  );
});
for(const change of ['expire','remove'] as const)test('publication final check refuses capture '+change+' in the same transaction',async()=>{
 const reservation=await store.reserveCapture(a.installationId,randomUUID()),bytes=Buffer.from('archive');objects.set('venue-a/'+reservation.incomingKey,bytes);let checks=0;
 await assert.rejects(store.publish(a.installationId,reservation.id,{...receipt(bytes),capturedAt:new Date().toISOString(),retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}},async client=>{
  if(++checks===2)await client.query(change==='expire'?'UPDATE backup_captures SET expired_at=clock_timestamp() WHERE id=$1':'DELETE FROM backup_captures WHERE id=$1',[reservation.id]);
 }),change==='expire'?/^Error: backup.capture_expired$/:/^Error: backup.unavailable$/);
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_points')).rows[0].count,'0');
 assert.equal(stages,disposals);
});

test('reprovisioning compares location values independently of property order and preserves ownership',async()=>{
 const keysBefore=(await db.pool.query('SELECT sealed FROM backup_key_versions WHERE venue_id=$1',[a.venueId])).rows;
 await store.provision(a.installationId,{region:'local',bucket:'venue-a',endpoint:'https://store.test'});
 assert.deepEqual((await db.pool.query('SELECT sealed FROM backup_key_versions WHERE venue_id=$1',[a.venueId])).rows,keysBefore);
 for(const value of [{region:'elsewhere',bucket:'venue-a',endpoint:'https://store.test'},{region:'local',bucket:'another-bucket',endpoint:'https://store.test'},{region:'local',bucket:'venue-a',endpoint:'https://other.test'}])await assert.rejects(store.provision(a.installationId,value),/^Error: backup.conflict$/);
 await assert.rejects(store.provision(b.installationId,{region:'local',bucket:'venue-a',endpoint:'https://store.test'}),/^Error: backup.conflict$/);
});

test('legacy_rows_never_drive_default_or_healthy: catalogue reports current qualification only',async()=>{
 const {venuePoints}=await import('../src/catalogue.ts');
 const points=async()=>{const c=await db.pool.connect();try{return await venuePoints(c,a.venueId);}finally{c.release();}};
 const {configureRecoveryVerification}=await import('./fixtures/verification.ts');
 const old=await capture();
 await db.pool.query("UPDATE backup_points SET verification='verified' WHERE id=$1",[old.point.id]);
 assert.equal((await points())[0]?.verification,'pending');
 await configureRecoveryVerification(db.pool);await verifyPointFixture(db.pool,store,old.point.id);
 assert.equal((await points())[0]?.verification,'verified');
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 assert.equal((await points())[0]?.verification,'pending');
});

test('last_historical_success_survives_refused_or_failed_recheck and newer failures',async()=>{
 const {configureRecoveryVerification}=await import('./fixtures/verification.ts');
 const fallback=await capture(a,60),newer=await capture(a,50);
 await configureRecoveryVerification(db.pool);await verifyPointFixture(db.pool,store,fallback.point.id);
 await verifyPointFixture(db.pool,store,fallback.point.id,async()=>{throw Error('temporary refusal');});
 await assert.rejects(store.cleanupOne(a.venueId),/no_checked_copy/);
 await verifyPointFixture(db.pool,store,fallback.point.id,async(_s,_k,r)=>verificationOutput(r,'invalid','archive_invalid'));
 await db.pool.query('UPDATE backup_verification_policy SET revision=revision+1');
 await assert.rejects(store.cleanupOne(a.venueId),/no_checked_copy/);
 for(const item of [fallback,newer])assert(objects.has('venue-a/'+item.point.objectKey));
 assert.equal((await db.pool.query("SELECT count(*) FROM backup_verifications WHERE point_id=$1 AND outcome='verified'",[fallback.point.id])).rows[0].count,'1');
});

async function acknowledgedBlocker(holder:number){
 const until=Date.now()+5000;
 do{
  const row=(await db.pool.query('SELECT pid FROM pg_stat_activity WHERE application_name=$1 AND $2::integer=ANY(pg_blocking_pids(pid))',[db.schema,holder])).rows[0];
  if(row)return row.pid as number;
  await new Promise(resolve=>setImmediate(resolve));
 }while(Date.now()<until);
 assert.fail('retention/admission did not acknowledge the exact held database lock');
}
test('active_recovery_holds_survive: target change and new recovery commit before waiting retention',async()=>{
 const old=await capture(a,60),fallback=await capture(a,50);
 await verifyPointFixture(db.pool,store,fallback.point.id);
 const holder=await db.secondPool.connect();let work:Promise<string|null>|undefined;
 try{
  await holder.query('BEGIN');await holder.query('SELECT id FROM backup_verification_policy FOR UPDATE');
  const pid=(await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  work=store.cleanupOne(a.venueId);await acknowledgedBlocker(pid);
  await holder.query('UPDATE backup_verification_policy SET revision=revision+1');
  const account=(await holder.query('SELECT id FROM cloud_accounts')).rows[0].id;
  await holder.query("INSERT INTO backup_recoveries(id,venue_id,point_id,account_id,target_public_key,mode) VALUES($1,$2,$3,$4,'held-by-owner','failure')",[randomUUID(),a.venueId,old.point.id,account]);
  await holder.query('COMMIT');assert.equal(await work,null);
  assert(objects.has('venue-a/'+old.point.objectKey));assert(objects.has('venue-a/'+fallback.point.objectKey));
  await db.pool.query("UPDATE backup_recoveries SET status='closed'");
  assert.equal(await store.cleanupOne(a.venueId),old.point.id);assert.equal(await store.cleanupOne(a.venueId),null);
 }finally{await holder.query('ROLLBACK');await work?.catch(()=>{});holder.release();}
});
test('retention wins an acknowledged venue lock race against result admission',async()=>{
 const old=await capture(a,60);await verifyPointFixture(db.pool,store,(await capture(a,50)).point.id);
 let verifierEntered!:()=>void,releaseVerifier!:()=>void,cleanupEntered!:(pid:number)=>void,releaseCleanup!:()=>void;
 const verified=new Promise<void>(r=>{verifierEntered=r;}),verifyGate=new Promise<void>(r=>{releaseVerifier=r;});
 const cleaning=new Promise<number>(r=>{cleanupEntered=r;}),cleanupGate=new Promise<void>(r=>{releaseCleanup=r;});
 const verification=verifyPointFixture(db.pool,store,old.point.id,async(_s,_k,r)=>{verifierEntered();await verifyGate;return verificationOutput(r);});
 let cleanup:Promise<string|null>|undefined;
 try{
  await verified;
  cleanup=other.cleanupOne(a.venueId,new Date(),async c=>{const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;cleanupEntered(pid);await cleanupGate;});
  const pid=await cleaning;releaseVerifier();await acknowledgedBlocker(pid);releaseCleanup();
  assert.equal(await cleanup,old.point.id);assert.equal(await verification,'stale');
  assert.equal((await db.pool.query('SELECT count(*) FROM backup_verifications WHERE point_id=$1',[old.point.id])).rows[0].count,'0');
  assert(!objects.has('venue-a/'+old.point.objectKey));
 }finally{releaseVerifier();releaseCleanup();await Promise.allSettled([verification,...cleanup?[cleanup]:[]]);}
});

test('retained storage follows a retired installation chain with a fresh key and unchanged recovery history', async () => {
  await weeklyService();
  const captured = await capture();
  const location = {endpoint:'https://store.test',bucket:'venue-a',region:'local'};
  const oldKeys = (await store.reserveCapture(a.installationId, randomUUID())).keys;
  const versions = (await db.pool.query('SELECT * FROM backup_key_versions WHERE venue_id=$1 ORDER BY version', [a.venueId])).rows;
  const registration = new RegistrationStore(db.pool);
  let current = a;
  const owner = (await db.pool.query('SELECT account_id FROM organisation_memberships WHERE organisation_id=$1 AND is_owner', [a.organisationId])).rows[0];
  assert.ok(owner);
  for(let n=0;n<2;n++) {
    await db.pool.query('UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1', [current.installationId]);
    const input = {operationId:randomUUID(),installationKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'der'}).toString('base64url'),
      venueId:a.venueId,environment:'test',organisationId:a.organisationId,legalBusinessId:a.legalBusinessId};
    await registration.start(input); await registration.approveCloud(input,owner.account_id); await registration.approveLocal(input,randomUUID());
    current = await registration.complete(input);
  }
  await assert.rejects(store.provision(current.installationId,{...location,bucket:'another-bucket'}), /backup.conflict/);
  await store.provision(current.installationId, location);
  assert.equal((await db.pool.query("SELECT configuration FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'", [current.installationId])).rows[0].configuration.schedule, 'weekly');
  const reservation = await store.reserveCapture(current.installationId, randomUUID());
  assert.equal(reservation.keyVersion, 2); assert.notEqual(reservation.keys.recoveryKey, oldKeys.recoveryKey);
  assert.deepEqual((await db.pool.query('SELECT * FROM backup_key_versions WHERE venue_id=$1 AND version=1', [a.venueId])).rows, versions);
  assert.deepEqual((await db.pool.query('SELECT id,installation_id,key_version FROM backup_points WHERE venue_id=$1', [a.venueId])).rows,
    [{id:captured.point.id,installation_id:a.installationId,key_version:1}]);
  assert.deepEqual((await db.pool.query('SELECT installation_id,active_key_version FROM backup_locations WHERE venue_id=$1', [a.venueId])).rows,
    [{installation_id:current.installationId,active_key_version:2}]);
  const revision = (await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1', [current.installationId])).rows[0].configuration_revision;
  await other.provision(current.installationId, location);
  assert.equal((await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1', [current.installationId])).rows[0].configuration_revision, revision);
  assert.equal((await db.pool.query('SELECT count(*) FROM backup_key_versions WHERE venue_id=$1', [a.venueId])).rows[0].count, '2');
  assert.equal((await db.pool.query("SELECT state FROM installation_services WHERE installation_id=$1 AND service='retained_snapshots'", [current.installationId])).rows[0].state, 'provisioning');
  await assert.rejects(store.reserveCapture(a.installationId, randomUUID()), /backup.revoked/);
});

test('encrypted exports share the range slot and recheck permission before release',async t=>{
  const stageRoot=await mkdtemp(join(tmpdir(),'owner-export-'));
  t.after(()=>rm(stageRoot,{recursive:true}));
  const options={stageRoot,enabled:true};
  const downloads=new BackupCatalogue(db.pool,vault,storage,'existing',options);
  const ranges=new BackupCatalogue(db.pool,vault,storage,'test-free-paid',options);
  const r=await store.reserveCapture(a.installationId,randomUUID());
  const {source}=copy(undefined,true,r.keys.recoveryKey);
  objects.set(r.location.bucket+'/'+r.incomingKey,source);
  const point=await store.publish(a.installationId,r.id,{...receipt(source),capturedAt:new Date().toISOString(),
    retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
  const signal=new AbortController().signal, allow=async()=>{};
  let releases=0;
  const download=(fence=allow)=>downloads.exportSnapshot(a.venueId,point.id,fence,signal,async()=>{releases++});
  await assert.rejects(downloads.exitArchiveKey(a.venueId,point.id,allow),/local_integration_only/);
  await assert.rejects(ranges.exitArchiveKey(a.venueId,point.id,allow),/unverified/);
  const verified=await capture();
  await admitPointFixture(db.pool,verified.point.id);
  const owner={session:randomUUID(),venueId:a.venueId,pointId:verified.point.id};
  const range=await ranges.startExitRange(owner,allow,signal);
  try {await assert.rejects(download(),/exit_busy/)}
  finally {await ranges.releaseExitRange(owner,range.attemptId)}
  await db.pool.query("UPDATE venues SET environment='production' WHERE id=$1",[a.venueId]);
  await assert.rejects(ranges.exitArchiveKey(a.venueId,verified.point.id,allow),/local_integration_only/);
  await assert.rejects(download(async()=>{
    const files=await readdir(stageRoot,{recursive:true});
    if(files.some(name=>name.endsWith('/export')))throw Error('revoked');
  }),/revoked/);
  assert.equal(releases,0);
  assert.deepEqual(await readdir(stageRoot),[]);
  const before=stages;
  const setSize=(size:number)=>db.pool.query('UPDATE backup_points SET size=$2 WHERE id=$1',[point.id,size]);
  await setSize(512*1024**2+1);
  await assert.rejects(download(),/download_too_large/);
  assert.equal(stages,before);
  await setSize(512*1024**2);
  await assert.rejects(download(),/backup.unavailable/);
  assert.equal(stages,before+1);
  await setSize(source.length);
  await assert.rejects(downloads.exportSnapshot(a.venueId,point.id,async client=>{
    if((await readdir(stageRoot,{recursive:true})).some(name=>name.endsWith('/export')))
      await client.query('UPDATE backup_points SET size=size+1 WHERE id=$1',[point.id]);
  },signal,async()=>{releases++}),/backup.unavailable/);
  assert.equal(releases,0);
  const connection=new AbortController();
  await assert.rejects(downloads.exportSnapshot(a.venueId,point.id,allow,connection.signal,async()=>{
    db.pool.once('release',()=>connection.abort());
  }),{name:'AbortError'});
  assert.deepEqual(await readdir(stageRoot),[]);
  const result=await download();
  try {
    assert.equal(releases,1);
    await assert.rejects(download(),/exit_busy/);
    const bytes=await buffer(result.open());
    assert.equal(bytes.length,result.size);
    assert.equal(bytes.subarray(0,5).toString(),'WBK1\x02');
  } finally {await result.dispose()}
  assert.deepEqual(await readdir(stageRoot),[]);
});

test('an owner download may take three minutes to fetch, while its database checks and the other downloads keep their limits',async t=>{
  const stageRoot=await mkdtemp(join(tmpdir(),'slow-export-'));
  t.after(()=>rm(stageRoot,{recursive:true}));
  let fetching:PassThrough|undefined;
  const slow=()=>({
    stage(_key:string,_streamKey?:string,options?:StageOptions){
      fetching=new PassThrough();
      return stageReadable(fetching,source.length,options);
    },
    async putStaged(){assert.fail('unexpected write')},
    async remove(){assert.fail('unexpected delete')},
  });
  const options={stageRoot,enabled:true};
  const downloads=new BackupCatalogue(db.pool,vault,slow,'existing',options);
  const ranges=new BackupCatalogue(db.pool,vault,slow,'test-free-paid',options);
  const r=await store.reserveCapture(a.installationId,randomUUID());
  const {source}=copy(undefined,true,r.keys.recoveryKey);
  objects.set(r.location.bucket+'/'+r.incomingKey,source);
  const point=await store.publish(a.installationId,r.id,{...receipt(source),capturedAt:new Date().toISOString(),
    retention:'daily',sourceNodeId:randomUUID(),modules:{core:1}});
  await admitPointFixture(db.pool,point.id);
  const signal=new AbortController().signal, owner={session:randomUUID(),venueId:a.venueId,pointId:point.id};
  const allow=async()=>{};
  let limits:number[]=[], checkTakes=0;
  const fence=async(client:PoolClient)=>{
    const ms=checkTakes;
    checkTakes=0;
    if(ms)t.mock.timers.tick(ms);
    limits.push(Number((await client.query("SELECT setting FROM pg_settings WHERE name='transaction_timeout'")).rows[0].setting));
  };
  // The installed Node types do not list AbortSignal.timeout yet.
  t.mock.timers.enable({apis:['Date','AbortSignal.timeout'] as 'Date'[],now:Date.now()});
  const begin=async<T>(start:()=>Promise<T>)=>{
    fetching=undefined;
    limits=[];
    const work=start();
    work.catch(()=>{});
    await t.waitFor(()=>assert.ok(fetching),{timeout:5000});
    return {work};
  };
  for(const {ms,check,start,release} of [
    {ms:180_000,check:10_000,start:()=>downloads.exportSnapshot(a.venueId,point.id,fence,signal,allow),
      release:(result:unknown)=>(result as {dispose():Promise<void>}).dispose()},
    {ms:25_000,check:25_000,start:()=>ranges.startExitRange(owner,fence,signal),
      release:(result:unknown)=>ranges.releaseExitRange(owner,(result as {attemptId:string}).attemptId)},
    {ms:10_000,check:10_000,start:()=>ranges.exitArchive(a.venueId,point.id,fence,signal),
      release:(result:unknown)=>(result as {dispose():Promise<void>}).dispose()},
  ]){
    const stuck=await begin<unknown>(start);
    t.mock.timers.tick(ms);
    await assert.rejects(stuck.work,/^Error: backup.cancelled$/,`${ms}`);
    assert.deepEqual(await readdir(stageRoot),[],'a stuck fetch frees the one download slot');
    const slow=await begin<unknown>(start);
    assert.equal(limits.at(-1),check);
    t.mock.timers.tick(ms-5_000);
    fetching!.end(source);
    const result=await slow.work;
    assert.equal(limits.at(-1),ms===180_000?check:5_000,'only the owner download gives its last check a limit of its own');
    await release(result);
    assert.deepEqual(await readdir(stageRoot),[]);
  }
  const exporting=()=>downloads.exportSnapshot(a.venueId,point.id,fence,signal,allow);
  checkTakes=6_000;
  const late=await begin(exporting);
  t.mock.timers.tick(175_000);
  checkTakes=6_000;
  fetching!.end(source);
  await (await late.work).dispose();
  const slowCheck=await begin(exporting);
  checkTakes=10_000;
  fetching!.end(source);
  await assert.rejects(slowCheck.work,/^Error: backup.cancelled$/,'a check waits ten seconds at most');
  assert.deepEqual(await readdir(stageRoot),[]);
});

test('only an authorised download for this venue stages its approved Paris file',async()=>{
 const mine=await capture(),otherVenue=await capture(b);
 await admitPointFixture(db.pool,mine.point.id);
 await db.pool.query("UPDATE backup_locations SET endpoint='https://s3.eu-south-2.amazonaws.com',region='eu-south-2',bucket='waitron-es-snapshot-333333333333-eu-south-2' WHERE venue_id=$1",[a.venueId]);
 await db.pool.query('UPDATE backup_points SET weekly=true,paris_only=true,paris_month=current_date WHERE id=$1',[mine.point.id]);
 const reads:string[]=[];
 const downloads=new BackupCatalogue(db.pool,vault,storage,'test-free-paid',undefined,false,async(place,key)=>{
  reads.push(place.bucket+'/'+key);
  return bufferObject(mine.bytes);
 });
 const signal=new AbortController().signal,allow=async()=>{};
 await assert.rejects(downloads.exitArchive(a.venueId,otherVenue.point.id,allow,signal),/unavailable/);
 await assert.rejects(downloads.exitArchive(a.venueId,mine.point.id,async()=>{throw Error('refused');},signal),/refused/);
 assert.deepEqual(reads,[]);
 const file=await downloads.exitArchive(a.venueId,mine.point.id,allow,signal);
 try{assert.deepEqual(await bytes(file),mine.bytes);}finally{await file.dispose();}
 assert.deepEqual(reads,['waitron-es-snapshot-333333333333-eu-west-3/'+mine.point.objectKey]);
});
