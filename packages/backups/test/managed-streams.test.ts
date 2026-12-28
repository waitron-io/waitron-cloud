import {resetSchema} from '../../registration/test/fixtures/reset-schema.ts';
import assert from "node:assert/strict";
import {
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { RegistrationStore, SignupStore, OrganisationPlanStore } from "@waitron-cloud/registration";
import { database } from "../../account-http/test/fixtures.ts";
import { BackupCatalogue } from "../src/catalogue.ts";
import { BackupKeyVault } from "../src/keys.ts";
import {
  ManagedStreams,
  type ManagedStreamAuthority,
  type ManagedStreamProvision,
} from "../src/managed-streams.ts";

let db: Awaited<ReturnType<typeof database>>;
const vault = new BackupKeyVault(randomBytes(32));
const objects = new Map<string, Buffer>();
const provisions = new Map<string, ManagedStreamProvision>();
let provisionWait: (() => Promise<void>) | undefined;
let readWait: (() => Promise<void>) | undefined;
let provisionFailure: Error | undefined;

const authority: ManagedStreamAuthority = {
  async provision(input) {
    await provisionWait?.();
    if (provisionFailure) throw provisionFailure;
    let result = provisions.get(input.venueId);
    if (!result) {
      result = {
        writerReference: `writer:${input.venueId}`,
        readerReference: `reader:${input.venueId}`,
        writerCredentials: {
          accessKeyId: `write-${input.venueId}`,
          secretAccessKey: randomBytes(24).toString("base64url"),
        },
      };
      provisions.set(input.venueId, result);
    }
    return result;
  },
  async read(reference, location, key) {
    await readWait?.();
    const bytes = objects.get(`${reference}:${location.bucket}:${key}`);
    if (!bytes) throw new Error("NoSuchKey");
    return bytes;
  },
};

before(async () => {
  db = await database();
});
after(async () => db?.close());
beforeEach(async () => {
  objects.clear();
  provisions.clear();
  provisionWait = undefined;
  readWait = undefined;
  provisionFailure = undefined;
  await resetSchema(db.pool);
});

async function installed(label: string) {
  const signup = new SignupStore(db.pool, db.outbox);
  await signup.request(`${label.toLowerCase().replaceAll(/[^a-z0-9]/g, "-")}-${randomUUID()}@example.test`);
  const mail = db.outbox.open(
    (await db.pool.query("SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 1"))
      .rows[0],
  );
  assert("token" in mail);
  const owner = await signup.complete(mail.token, {
    password: "a long enough stream test password",
    organisationName: label,
    legalBusinessName: `${label} SL`,
    countryCode: "ES",
  });
  const registration = new RegistrationStore(db.pool);
  const binding = {
    operationId: randomUUID(),
    installationKey: generateKeyPairSync("ed25519")
      .publicKey.export({ type: "spki", format: "der" })
      .toString("base64url"),
    venueId: '',
    environment: "test",
    organisationId: owner.organisationId,
    legalBusinessId: owner.legalBusinessId,
  } as const;
  await registration.start(binding);
  await registration.approveCloud(binding, owner.accountId);
  await registration.approveLocal(binding, randomUUID());
  const result = await registration.complete(binding);
  const catalogue = new BackupCatalogue(db.pool, vault, () => ({
    async read() {
      throw new Error("unused");
    },
    async put() {
      throw new Error("unused");
    },
    async remove() {},
  }));
  await catalogue.provision(result.installationId, {
    endpoint: "https://store.test",
    bucket: `stream-${result.venueId}`,
    region: "local",
  });
  const revision = Number(
    (
      await db.pool.query("SELECT configuration_revision FROM installations WHERE id=$1", [
        result.installationId,
      ])
    ).rows[0].configuration_revision,
  );
  return { ...result, revision };
}

function signer() {
  const pair = generateKeyPairSync("ed25519");
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  };
}

function input(_item: Awaited<ReturnType<typeof installed>>, publicKey: string) {
  return {
    sourceNodeId: randomUUID(),
    pointerSignerPublicKey: publicKey,
  };
}

function pointer(
  streamId: string,
  nodeId: string,
  key: KeyObject,
  writtenAt = "2026-09-25T18:00:00.000Z",
) {
  const body = {
    streamId,
    term: 2,
    nodeId,
    generation: `gen-2-${nodeId}-20260925T175500Z`,
    writtenAt,
  };
  const message = `{"pointer":{"generation":"${body.generation}","nodeId":"${body.nodeId}","streamId":"${body.streamId}","term":2,"writtenAt":"${body.writtenAt}"},"purpose":"waitron.stream.pointer.v1"}`;
  return Buffer.from(
    JSON.stringify({
      body,
      signature: sign(null, Buffer.from(message), key).toString("base64"),
    }),
  );
}

function storePointer(
  configured: Awaited<ReturnType<ManagedStreams["configure"]>>,
  bytes: Buffer,
) {
  objects.set(
    `reader:${configured.venueId}:${configured.bucket.bucket}:${configured.bucket.prefix}current.json`,
    bytes,
  );
}

test('test-plan observe refuses after downgrade during a valid signed pointer read',async()=>{
 const item=await installed('Observe plan'),plans=new OrganisationPlanStore(db.pool),key=signer();
 await plans.set(item.organisationId,'paid');
 const revision=Number((await db.pool.query('SELECT configuration_revision FROM installations WHERE id=$1',[item.installationId])).rows[0].configuration_revision);
 const stream=new ManagedStreams(db.pool,vault,authority,'test-free-paid'),desired=input(item,key.publicKey);
 const configured=await stream.configure(item.installationId,revision,desired);
 storePointer(configured,pointer(item.venueId,desired.sourceNodeId,key.privateKey));
 readWait=async()=>{await plans.set(item.organisationId,'free');};
 await assert.rejects(stream.observe(item.installationId,configured.configurationRevision),/permission_denied/);
 assert.equal((await db.pool.query('SELECT generation FROM backup_managed_streams WHERE venue_id=$1',[item.venueId])).rows[0].generation,null);
});

test("configuration retries preserve one venue-scoped authority and reject changed or crossed bindings", async () => {
  const a = await installed("Stream A"),
    b = await installed("Stream B"),
    aSigner = signer(),
    bSigner = signer(),
    streams = new ManagedStreams(db.pool, new BackupKeyVault(randomBytes(32)), authority),
    aInput = input(a, aSigner.publicKey),
    bInput = input(b, bSigner.publicKey);
  const configured = await streams.configure(a.installationId, a.revision, aInput);
  assert.deepEqual(await streams.configure(a.installationId, a.revision, aInput), configured);
  assert.equal(configured.streamId,a.venueId);
  assert.equal(configured.bucket.prefix, `streams/${a.venueId}/`);
  assert.equal(configured.bucket.accessKeyId, `write-${a.venueId}`);
  assert.equal(configured.configurationRevision, a.revision + 1);
  assert(!("readerReference" in configured));
  assert.equal("recoveryKey" in configured, false);
  assert(!JSON.stringify(configured).includes(`writer:${a.venueId}`));
  assert(!JSON.stringify(configured).includes(`reader:${a.venueId}`));
  assert(!JSON.stringify(await db.pool.query("SELECT * FROM backup_managed_streams")).includes(configured.bucket.secretAccessKey));
  await assert.rejects(
    streams.configure(a.installationId, a.revision, { ...aInput, sourceNodeId: bInput.sourceNodeId }),
    /backup.conflict/,
  );
  await db.pool.query("UPDATE backup_managed_streams SET installation_id=$2 WHERE venue_id=$1", [a.venueId, b.installationId]);
  provisionFailure = new Error("unexpected provider call");
  await assert.rejects(streams.configure(a.installationId, a.revision, aInput), /backup.conflict/);
  provisionFailure = undefined;
  await db.pool.query("UPDATE backup_managed_streams SET installation_id=$2 WHERE venue_id=$1", [a.venueId, a.installationId]);
  const other = await streams.configure(b.installationId, b.revision, bInput);
  assert.notEqual(other.bucket.prefix, configured.bucket.prefix);
  assert.notEqual(other.bucket.accessKeyId, configured.bucket.accessKeyId);
});

test("configuration refuses extra fields, invalid UUIDs and noncanonical signers before provider access", async () => {
  const item = await installed("Invalid"),
    streams = new ManagedStreams(db.pool, vault, authority),
    valid = input(item, signer().publicKey);
  let providerCalls = 0;
  provisionWait = async () => {
    providerCalls++;
  };
  for (const changed of [
    { ...valid, localVenueId: item.venueId },
    { ...valid, sourceNodeId: "not-a-uuid" },
    { ...valid, pointerSignerPublicKey: "not-a-key" },
    { ...valid, pointerSignerPublicKey: valid.pointerSignerPublicKey.replace(/=$/, "") },
  ]) {
    await assert.rejects(
      streams.configure(item.installationId, item.revision, changed),
      /backup.invalid_stream_configuration/,
    );
  }
  assert.equal(providerCalls, 0);
});

test("provider failure and revocation during provisioning leave no stream binding or secret", async () => {
  const first = await installed("Provider fails"),
    streams = new ManagedStreams(db.pool, vault, authority);
  provisionFailure = new Error("provider offline");
  await assert.rejects(
    streams.configure(first.installationId, first.revision, input(first, signer().publicKey)),
    /provider offline/,
  );
  assert.equal((await db.pool.query("SELECT count(*) FROM backup_managed_streams")).rows[0].count, "0");

  const second = await installed("Revoked while waiting"),
    secondInput = input(second, signer().publicKey);
  provisionFailure = undefined;
  provisionWait = async () => {
    await db.secondPool.query("UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1", [
      second.installationId,
    ]);
  };
  await assert.rejects(
    streams.configure(second.installationId, second.revision, secondInput),
    /backup.revoked/,
  );
  assert.equal((await db.pool.query("SELECT count(*) FROM backup_managed_streams")).rows[0].count, "0");
});

test("concurrent configuration workers converge on the same binding", async () => {
  const item = await installed("Concurrent"),
    desired = input(item, signer().publicKey),
    first = new ManagedStreams(db.pool, vault, authority),
    second = new ManagedStreams(db.secondPool, vault, authority);
  const results = await Promise.all([
    first.configure(item.installationId, item.revision, desired),
    second.configure(item.installationId, item.revision, desired),
  ]);
  assert.deepEqual(results[0], results[1]);
  assert.equal((await db.pool.query("SELECT count(*) FROM backup_managed_streams")).rows[0].count, "1");
  assert.equal(
    (await db.pool.query("SELECT configuration_revision FROM installations WHERE id=$1", [item.installationId]))
      .rows[0].configuration_revision,
    item.revision + 1,
  );
});

test("observation accepts only the registered venue, node and signer and never moves backwards", async () => {
  const item = await installed("Observe"),
    correct = signer(),
    wrong = signer(),
    streams = new ManagedStreams(db.pool, vault, authority),
    desired = input(item, correct.publicKey),
    configured = await streams.configure(item.installationId, item.revision, desired);
  storePointer(configured, pointer(item.venueId, desired.sourceNodeId, wrong.privateKey));
  await assert.rejects(
    streams.observe(item.installationId, configured.configurationRevision),
    /backup.invalid_stream_pointer/,
  );
  assert.equal((await streams.recovery(item.venueId, configured.configurationRevision))?.recoverableAt, null);

  storePointer(configured, pointer(item.venueId, desired.sourceNodeId, correct.privateKey));
  const observed = await streams.observe(item.installationId, configured.configurationRevision);
  assert.equal(observed.recoverableAt, "2026-09-25T18:00:00.000Z");
  assert.equal(observed.sourceNodeId, desired.sourceNodeId);

  storePointer(
    configured,
    pointer(item.venueId, desired.sourceNodeId, correct.privateKey, "2026-09-25T17:00:00.000Z"),
  );
  assert.deepEqual(await streams.observe(item.installationId, configured.configurationRevision), observed);
  const future = new Date(Date.now() + 120_000).toISOString();
  storePointer(configured, pointer(item.venueId, desired.sourceNodeId, correct.privateKey, future));
  await assert.rejects(
    streams.observe(item.installationId, configured.configurationRevision),
    /backup.invalid_stream_pointer/,
  );
  assert.equal((await streams.recovery(item.venueId, configured.configurationRevision))?.recoverableAt, observed.recoverableAt);

  const crossed = pointer(randomUUID(), desired.sourceNodeId, correct.privateKey);
  storePointer(configured, crossed);
  await assert.rejects(
    streams.observe(item.installationId, configured.configurationRevision),
    /backup.invalid_stream_pointer/,
  );
});

test("observation accepts signed recovery fields only for the registered signer and numbered key", async () => {
  const item = await installed("Recovery"),
    key = signer(),
    streams = new ManagedStreams(db.pool, vault, authority),
    desired = input(item, key.publicKey),
    configured = await streams.configure(item.installationId, item.revision, desired);
  const recovery = { keyNumber: 1, masterKeyId: "0123456789abcdef", signerPublicKey: key.publicKey };
  const observe = (fields: typeof recovery) => {
    const body = {
      generation: `gen-2-${desired.sourceNodeId}-20260925T175500Z`,
      nodeId: desired.sourceNodeId,
      recovery: fields,
      streamId: item.venueId,
      term: 2,
      writtenAt: "2026-09-25T18:00:00.000Z",
    };
    const message = JSON.stringify({ pointer: body, purpose: "waitron.stream.pointer.v1" });
    const signature = sign(null, Buffer.from(message), key.privateKey).toString("base64");
    storePointer(configured, Buffer.from(JSON.stringify({ body, signature })));
    return streams.observe(item.installationId, configured.configurationRevision);
  };
  assert.equal((await observe(recovery)).recoverableAt, "2026-09-25T18:00:00.000Z");
  for (const change of [{ signerPublicKey: signer().publicKey }, { keyNumber: 0 },
    { keyNumber: 4294967296 }, { keyNumber: 1.5 }, { masterKeyId: "bad" }]) {
    await assert.rejects(observe({ ...recovery, ...change }), /backup.invalid_stream_pointer/);
  }
});

test("a late observation cannot commit after revocation or configuration replacement", async () => {
  for (const change of ["revoked", "revision"] as const) {
    const item = await installed(`Late ${change}`),
      key = signer(),
      streams = new ManagedStreams(db.pool, vault, authority),
      desired = input(item, key.publicKey),
      configured = await streams.configure(item.installationId, item.revision, desired);
    storePointer(configured, pointer(item.venueId, desired.sourceNodeId, key.privateKey));
    readWait = async () => {
      if (change === "revoked") {
        await db.secondPool.query("UPDATE installations SET revoked_at=clock_timestamp() WHERE id=$1", [
          item.installationId,
        ]);
      } else {
        await db.secondPool.query(
          "UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1",
          [item.installationId],
        );
      }
    };
    await assert.rejects(
      streams.observe(item.installationId, configured.configurationRevision),
      new RegExp(change === "revoked" ? "backup.revoked" : "backup.conflict"),
    );
    assert.equal((await streams.recovery(item.venueId, configured.configurationRevision))?.recoverableAt, null);
    readWait = undefined;
  }
});

test('fresh signed stream health and ready configuration cannot qualify an archive snapshot',async()=>{
 const item=await installed('Separate stream health'),key=signer(),desired=input(item,key.publicKey);
 const stream=new ManagedStreams(db.pool,vault,authority),configured=await stream.configure(item.installationId,item.revision,desired);
 storePointer(configured,pointer(item.venueId,desired.sourceNodeId,key.privateKey,new Date().toISOString()));
 await stream.observe(item.installationId,configured.configurationRevision);
 const point=randomUUID();
 await db.pool.query('INSERT INTO backup_captures(id,venue_id,installation_id,key_version) VALUES($1,$2,$3,1)',[point,item.venueId,item.installationId]);
 await db.pool.query("INSERT INTO backup_points(id,venue_id,installation_id,key_version,kind,object_key,digest,size,captured_at,retention,source_node_id,modules,verification) VALUES($1,$2,$3,1,'snapshot',$1::uuid::text,$4,100,clock_timestamp(),'daily',$5,'{\"core\":1}','verified')",[point,item.venueId,item.installationId,'a'.repeat(64),desired.sourceNodeId]);
 const {transaction}=await import('@waitron-cloud/registration');
 const recovered=await stream.recovery(item.venueId,configured.configurationRevision);
 assert.equal(recovered?.sourceNodeId,desired.sourceNodeId);
 const {venuePoints}=await import('../src/catalogue.ts');
 assert.equal((await transaction(db.pool,c=>venuePoints(c,item.venueId)))[0]?.verification,'pending');
 assert.equal((await db.pool.query('SELECT count(*) FROM backup_verification_attempts WHERE point_id=$1',[point])).rows[0].count,'0');
});

test("renewal returns fresh temporary credentials for the same live copy and checks revocation", async () => {
  const item = await installed("Temporary"), key = signer(), desired = input(item, key.publicKey);
  const bucket = "waitron-es-stream-333333333333-eu-south-2";
  await db.pool.query("UPDATE backup_locations SET bucket=$2,region='eu-south-2',endpoint='https://s3.eu-south-2.amazonaws.com' WHERE venue_id=$1",
    [item.venueId, bucket.replace("-stream-", "-snapshot-")]);
  let calls = 0;
  const streams = new ManagedStreams(db.pool, vault, {
    ...authority,
    async provision(request) {
      assert.equal(request.location.bucket, bucket);
      const issued = await authority.provision(request);
      return {...issued, writerCredentials: {...issued.writerCredentials,
        sessionToken: "session-" + ++calls, expiresAt: new Date(Date.now()+900000).toISOString()}};
    },
  });
  const first = await streams.configure(item.installationId, item.revision, desired);
  assert.equal(first.bucket.bucket, bucket);
  assert.equal(first.bucket.sessionToken, "session-1");
  assert.ok(Date.parse(first.bucket.expiresAt!) > Date.now());
  const renewed = await streams.configure(item.installationId, item.revision, desired);
  assert.equal(renewed.bucket.sessionToken, "session-2");
  assert.equal(renewed.configurationRevision, first.configurationRevision);
  storePointer(renewed, pointer(item.venueId, desired.sourceNodeId, key.privateKey));
  assert.equal((await streams.observe(item.installationId, renewed.configurationRevision)).location.bucket, bucket);
  await db.pool.query("UPDATE installations SET configuration_revision=configuration_revision+1 WHERE id=$1", [item.installationId]);
  await assert.rejects(streams.configure(item.installationId, item.revision, desired), /backup.conflict/);
  assert.equal(calls, 2, "stale configuration must not issue another session");
  await db.pool.query("UPDATE installations SET revoked_at=now() WHERE id=$1", [item.installationId]);
  await assert.rejects(streams.configure(item.installationId, item.revision, desired), /backup.revoked/);
  assert.equal(calls, 2);
});
