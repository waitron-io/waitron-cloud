import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { bufferObject } from "../src/object-transfer.ts";
import { workerObjects } from "../src/worker-config.ts";
import { CleanupObjects } from "../src/destroy.ts";
import {
  BackupObjects,
  RestoreRole,
  StorageAuthority,
  validateLocation,
  type StorageCredentials,
} from "../src/storage.ts";
import { amazon, arn, attempts, everythingRefused, storageKey, upload, withAwsSettings } from "./fixtures/amazon.ts";

const location = {
    endpoint: "https://storage.test",
    bucket: "venue-one",
    region: "local",
  },
  credentials = { accessKeyId: "access", secretAccessKey: "secret" };

async function fakeS3(
  send: (command: { constructor: { name: string }; input: Record<string, unknown> }, options?: { abortSignal?: AbortSignal }) => Promise<Record<string, unknown>>,
  run: () => Promise<void>,
) {
  const original = S3Client.prototype.send;
  S3Client.prototype.send = send as typeof original;
  try {
    await run();
  } finally {
    S3Client.prototype.send = original;
  }
}

test("storage tokens bind the server-selected bucket, object scope, audience and short lifetime", () => {
  const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const authority = new StorageAuthority({
    issuer: "https://cloud.test/storage",
    audience: "cloud-storage",
    keyId: "one",
    privateKey: keys.privateKey,
    roles: {
      capture: "arn:capture",
      stream: "arn:stream",
      restore: "arn:restore",
    },
  });
  const token = authority.token(
    { kind: "capture", bucket: "venue-a", scope: "incoming/point-a" },
    100000,
  );
  const [header, body, signature] = token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(header!, "base64url").toString()), {
    alg: "RS256",
    kid: "one",
    typ: "JWT",
  });
  const claims = JSON.parse(Buffer.from(body!, "base64url").toString());
  assert.deepEqual(claims, {
    iss: "https://cloud.test/storage",
    aud: "cloud-storage",
    sub: "capture:venue-a:incoming/point-a",
    iat: 100,
    exp: 160,
    bucket: "venue-a",
    scope: "incoming/point-a",
    kind: "capture",
  });
  assert(
    verify(
      "RSA-SHA256",
      Buffer.from(header + "." + body),
      keys.publicKey,
      Buffer.from(signature!, "base64url"),
    ),
  );
  assert.deepEqual(authority.jwks(), {
    keys: [
      {
        ...keys.publicKey.export({ format: "jwk" }),
        kid: "one",
        alg: "RS256",
        use: "sig",
      },
    ],
  });
});
test("storage locations and scopes refuse insecure and ambiguous destinations", () => {
  for (const endpoint of [
    "http://example.com",
    "https://u:p@example.com",
    "https://example.com/path",
    "https://example.com?x=1",
  ])
    assert.throws(
      () =>
        validateLocation({ endpoint, bucket: "venue-a", region: "eu-south-2" }),
      /backup.storage_configuration/,
    );
  assert.doesNotThrow(() =>
    validateLocation({
      endpoint: "https://127.0.0.1:8443",
      bucket: "venue-a",
      region: "local",
    }),
  );
  const privateKey = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey;
  const authority = new StorageAuthority({
    issuer: "https://cloud.test",
    audience: "storage",
    keyId: "one",
    privateKey,
    roles: { capture: "a", stream: "b", restore: "c" },
  });
  for (const scope of [
    "../snapshots/a",
    "incoming/*",
    "incoming/a/b",
    "snapshots/a",
    "incoming/a?x",
  ])
    assert.throws(
      () => authority.token({ kind: "capture", bucket: "venue-a", scope }),
      /backup.storage_scope/,
    );
  assert.throws(
    () =>
      authority.token({
        kind: "stream",
        bucket: "../other",
        scope: "streams/a/",
      }),
    /backup.storage_scope/,
  );
  assert.doesNotThrow(() =>
    authority.token({ kind: "stream", bucket: "venue-a", scope: "streams/a/" }),
  );
  assert.doesNotThrow(() =>
    authority.token({
      kind: "restore",
      bucket: "venue-a",
      scope: "snapshots/a",
    }),
  );
});

test("storage startup refuses an explicitly empty stage root", () => {
  assert.throws(() => workerObjects({
    CLOUD_BACKUP_ENDPOINT: location.endpoint,
    CLOUD_BACKUP_REGION: location.region,
    CLOUD_BACKUP_ACCESS_KEY: credentials.accessKeyId,
    CLOUD_BACKUP_SECRET_KEY: credentials.secretAccessKey,
    CLOUD_BACKUP_STAGE_ROOT: "",
  }), { message: "backup.storage_configuration" });
});

test("the configured worker disk holds both the download and its conditional retry comparison", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "cloud-storage-stage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const worker = workerObjects({
    CLOUD_BACKUP_ENDPOINT: location.endpoint,
    CLOUD_BACKUP_REGION: location.region,
    CLOUD_BACKUP_ACCESS_KEY: credentials.accessKeyId,
    CLOUD_BACKUP_SECRET_KEY: credentials.secretAccessKey,
    CLOUD_BACKUP_STAGE_ROOT: root,
  });
  t.after(() => worker.close());
  const objects = worker.objects(location), bytes = Buffer.from("encrypted test archive");
  await fakeS3(async (command) => {
    if (command.constructor.name === "PutObjectCommand") {
      await (command.input.Body as Readable).toArray();
      throw Object.assign(new Error("existing copy"), { $metadata: { httpStatusCode: 412 } });
    }
    const body = Readable.from((async function* () {
      if (command.input.Key === "snapshots/a") assert.equal((await readdir(root)).length, 2);
      yield bytes;
    })());
    return { ContentLength: bytes.length, Body: body };
  }, async () => {
    const source = await objects.stage("incoming/a");
    try {
      assert.equal((await readdir(root)).length, 1);
      assert.deepEqual(await objects.putStaged("snapshots/a", source), source.receipt);
      assert.equal((await readdir(root)).length, 1);
    } finally {
      await source.dispose();
    }
  });
  assert.deepEqual(await readdir(root), []);
});

test("staged uploads pass the exact length and reopen byte zero for a transient retry", async () => {
  const bytes = Buffer.from("replayable encrypted archive"),
    source = bufferObject(bytes);
  let opens = 0,
    attempts = 0;
  const replayable = {
    receipt: source.receipt,
    open() {
      opens++;
      return source.open();
    },
    dispose: source.dispose,
  };
  await fakeS3(async (command) => {
    assert.equal(command.constructor.name, "PutObjectCommand");
    assert.equal(command.input.ContentLength, bytes.length);
    assert.equal(command.input.IfNoneMatch, "*");
    const received: Buffer[] = [];
    for await (const chunk of command.input.Body as Readable)
      received.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(received), bytes);
    if (attempts++ === 0)
      throw Object.assign(new Error("temporary"), {
        $metadata: { httpStatusCode: 503 },
      });
    return { $metadata: { httpStatusCode: 200 }, ETag: "one" };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      assert.deepEqual(await objects.putStaged("snapshots/one", replayable), source.receipt);
    } finally {
      objects.close();
    }
  });
  assert.equal(attempts, 2);
  assert.equal(opens, 2);
});

test("a staged upload source failure aborts the provider request before the error escapes the stream", async () => {
  const bytes = Buffer.from("complete archive bytes"),
    expected = bufferObject(bytes).receipt,
    source = {
      receipt: expected,
      open() {
        return Readable.from(
          (async function* () {
            yield bytes.subarray(0, 4);
            throw new Error("fixture upload interrupted");
          })(),
        );
      },
      async dispose() {},
    };
  let requestAborted = false;
  await fakeS3(async (command, options) => {
    assert.equal(command.constructor.name, "PutObjectCommand");
    for await (const _chunk of command.input.Body as Readable) {
      // Consume the real request body so a late source failure reaches the adapter boundary.
    }
    requestAborted = options?.abortSignal?.aborted === true;
    if (requestAborted)
      throw Object.assign(new Error("provider request aborted"), {
        name: "AbortError",
      });
    return { $metadata: { httpStatusCode: 200 } };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await assert.rejects(
        objects.putStaged("snapshots/interrupted", source),
        /fixture upload interrupted/,
      );
    } finally {
      objects.close();
    }
  });
  assert.equal(requestAborted, true);
});

test("a provider success cannot hide a source failure after the final byte", async () => {
  const bytes = Buffer.from("complete archive bytes"),
    source = {
      receipt: bufferObject(bytes).receipt,
      open() {
        return Readable.from(
          (async function* () {
            yield bytes;
            throw new Error("fixture failed after the final byte");
          })(),
        );
      },
      async dispose() {},
    };
  await fakeS3(async (command, options) => {
    const received: Buffer[] = [];
    for await (const chunk of command.input.Body as Readable)
      received.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(received), bytes);
    assert.equal(options?.abortSignal?.aborted, true);
    return { $metadata: { httpStatusCode: 200 } };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await assert.rejects(
        objects.putStaged("snapshots/late-failure", source),
        /fixture failed after the final byte/,
      );
    } finally {
      objects.close();
    }
  });
});

test("staged downloads hash provider bytes and compose caller cancellation", async () => {
  const bytes = Buffer.from("downloaded encrypted archive");
  await fakeS3(async (command, options) => {
    assert.equal(command.constructor.name, "GetObjectCommand");
    assert(options?.abortSignal);
    return {
      $metadata: { httpStatusCode: 200 },
      Body: Readable.from([bytes]),
      ContentLength: bytes.length,
      ETag: "download",
    };
  }, async () => {
    const objects = new BackupObjects(location, credentials),
      staged = await objects.stage("snapshots/one");
    try {
      assert.deepEqual(staged.receipt, {
        digest: "484cf5cc4b1f6b60fb234c5105c8fc931b5ca9c9774218b5e8689cff7dd7cc6b",
        size: 28,
      });
    } finally {
      await staged.dispose();
      objects.close();
    }
  });

  const controller = new AbortController();
  controller.abort();
  await fakeS3(async (_command, options) => {
    assert.equal(options?.abortSignal?.aborted, true);
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await assert.rejects(
        objects.stage("snapshots/cancelled", undefined, { signal: controller.signal }),
        /^Error: backup.cancelled$/,
      );
    } finally {
      objects.close();
    }
  });
});

test("conditional conflicts stream and compare existing bytes", async () => {
  const same = Buffer.from("same encrypted bytes"),
    changed = Buffer.from("other encrypted byte"),
    source = bufferObject(same);
  let existing = same;
  await fakeS3(async (command) => {
    if (command.constructor.name === "PutObjectCommand")
      throw Object.assign(new Error("exists"), {
        $metadata: { httpStatusCode: 412 },
      });
    return {
      $metadata: { httpStatusCode: 200 },
      Body: Readable.from([existing]),
      ContentLength: existing.length,
      ETag: "existing",
    };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      assert.deepEqual(await objects.putStaged("snapshots/one", source, undefined, {created:()=>assert.fail("reused upload")}), source.receipt);
      existing = changed;
      await assert.rejects(
        objects.putStaged("snapshots/one", source),
        /^Error: backup.object_conflict$/,
      );
    } finally {
      objects.close();
    }
  });
});

test("conditional conflict checks stay inside the original operation deadline", async () => {
  const source = bufferObject(Buffer.from("same encrypted bytes")),
    signals: AbortSignal[] = [];
  await fakeS3(async (command, options) => {
    assert(options?.abortSignal);
    signals.push(options.abortSignal);
    if (command.constructor.name === "PutObjectCommand")
      throw Object.assign(new Error("exists"), {
        $metadata: { httpStatusCode: 412 },
      });
    return {
      $metadata: { httpStatusCode: 200 },
      Body: Readable.from([Buffer.from("same encrypted bytes")]),
      ContentLength: source.receipt.size,
      ETag: "existing",
    };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await objects.putStaged("snapshots/one", source);
    } finally {
      objects.close();
    }
  });
  assert.equal(signals.length, 2);
  assert.strictEqual(signals[1], signals[0]);
});

test("deletes retry one transient storage failure", async () => {
  let attempts = 0;
  await fakeS3(async (command) => {
    assert.equal(command.constructor.name, "DeleteObjectCommand");
    if (attempts++ === 0)
      throw Object.assign(new Error("temporary"), {
        $metadata: { httpStatusCode: 503 },
      });
    return { $metadata: { httpStatusCode: 204 } };
  }, async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await objects.remove("snapshots/one");
    } finally {
      objects.close();
    }
  });
  assert.equal(attempts, 2);
});

test("SSE-C staged writes still require provider encryption confirmation", async () => {
  const source = bufferObject(Buffer.from("encrypted archive")),
    streamKey = randomBytes(32).toString("base64");
  await fakeS3(async () => ({ $metadata: { httpStatusCode: 200 } }), async () => {
    const objects = new BackupObjects(location, credentials);
    try {
      await assert.rejects(
        objects.putStaged("streams/one/archive", source, streamKey),
        /^Error: backup.encryption_unconfirmed$/,
      );
    } finally {
      objects.close();
    }
  });
});

const bucket = "waitron-es-snapshot-test",
  one = "snapshots/one",
  serverKey = { accessKeyId: "SERVER", secretAccessKey: "secret" };
/** As the worker settings make it: the sign-in of the role the program runs under. */
const ownSignIn = () => new S3Client({ region: "eu-south-2" }).config.credentials;
async function onAmazon(
  t: { after(run: () => Promise<void>): void },
) {
  const fake = await amazon();
  t.after(() => fake.close());
  const rights = [
    { Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource: `arn:aws:s3:::${bucket}/*` },
    { Effect: "Allow", Action: ["s3:ListBucket"], Resource: `arn:aws:s3:::${bucket}*` },
    { Effect: "Allow", Action: ["kms:Decrypt", "kms:GenerateDataKey"], Resource: storageKey },
  ];
  fake.roles.set("server", { trust: { subject: "system:serviceaccount:cloud:api" }, rights });
  // As wide as the server's own, so that only the rule sent with each request can narrow the key.
  fake.roles.set("restore", { trust: { principal: arn("server") }, rights });
  fake.keys.set("SERVER", { role: "server", ends: Infinity });
  for (const key of [one, "snapshots/two"]) fake.files.set(`${bucket}/${key}`, Buffer.from(`copy ${key}`));
  const place = { endpoint: fake.endpoint, region: "eu-south-2", bucket };
  return {
    fake,
    place,
    ownRole: fake.signInAs("server", "system:serviceaccount:cloud:api"),
    restore: (credentials: StorageCredentials | undefined, settings: Record<string, string> = {}) =>
      withAwsSettings({ AWS_ENDPOINT_URL_STS: fake.endpoint, ...settings }, () =>
        new RestoreRole(arn("restore"), credentials ?? ownSignIn()).grant(place, { kind: "restore", bucket, scope: one }, fake.ca)),
  };
}
const onlyTheNamedFile = { ...everythingRefused, "read copy one": "yes" };

test("a restore key on Amazon lasts 15 minutes and reads the one file it names", async (t) => {
  const { fake, restore } = await onAmazon(t);
  const { credentials, expiresAt } = await restore(serverKey);
  assert.deepEqual(await attempts(fake, credentials, bucket), onlyTheNamedFile);
  assert(Math.abs(Date.parse(expiresAt) - Date.now() - 900_000) < 5000);
  assert.deepEqual(fake.asked.map(({ action, role, seconds }) => ({ action, role, seconds })), [{ action: "AssumeRole", role: "restore", seconds: 900 }]);
  const file = `arn:aws:s3:::${bucket}/${one}`;
  assert.deepEqual(JSON.parse(fake.asked[0]!.policy!).Statement, [
    { Effect: "Allow", Action: "s3:GetObject", Resource: file },
    { Effect: "Allow", Action: "kms:Decrypt", Resource: "*", Condition: { StringEquals: { "kms:EncryptionContext:aws:s3:arn": file } } },
  ]);
  // The same role without that rule reaches everything: the refusals above come from the rule.
  fake.keys.set("WIDE", { role: "restore", ends: Infinity });
  assert.equal((await attempts(fake, { accessKeyId: "WIDE", secretAccessKey: "s" }, bucket))["read copy two"], "yes");
});

test("a restore key on Amazon is for finished copies in the named place only", async () => {
  const role = new RestoreRole(arn("restore"), serverKey);
  for (const scope of [
    { kind: "capture", bucket: location.bucket, scope: "incoming/a" },
    { kind: "stream", bucket: location.bucket, scope: "streams/a/" },
    { kind: "restore", bucket: "venue-two", scope: one },
    { kind: "restore", bucket: location.bucket, scope: "snapshots/*" },
  ] as const)
    await assert.rejects(role.grant(location, scope), { message: "backup.storage_scope" });
});

test("a restore key passes with Amazon's clock 5 seconds ahead and is refused at 2 minutes", async (t) => {
  const { fake, restore } = await onAmazon(t);
  fake.ahead = 5000;
  await restore(serverKey);
  for (const wrong of [120_000, -901_000]) {
    fake.ahead = wrong;
    await assert.rejects(restore(serverKey), { message: "backup.storage_grant" });
  }
});

test("with no key in the settings the role the program runs under signs every request", async (t) => {
  const { fake, place, ownRole, restore } = await onAmazon(t);
  await withAwsSettings(ownRole, async () => {
    const own = ownSignIn();
    const objects = new BackupObjects(place, own, fake.ca);
    const cleanup = new CleanupObjects(place, "none", own, fake.ca);
    try {
      assert.equal((await objects.read(one)).toString(), `copy ${one}`);
      await cleanup.look(one).catch(() => {});
    } finally {
      objects.close();
      cleanup.close();
    }
  });
  assert.deepEqual(fake.asked.map(({ action, role }) => `${action} ${role}`), ["AssumeRoleWithWebIdentity server"]);
  assert(fake.calls.length > 1 && fake.calls.every((call) => call.startsWith("server ")));
  assert.deepEqual(await attempts(fake, (await restore(undefined, ownRole)).credentials, bucket), onlyTheNamedFile);
});

test("an upload link names its true end, and a key about to end is replaced first", async (t) => {
  const { fake, place, ownRole } = await onAmazon(t);
  const bytes = Buffer.from("hi");
  const seconds = (link: { expiresAt: string }) => (Date.parse(link.expiresAt) - Date.now()) / 1000;
  const signedWith = (link: { uploadUrl: string }) => new URL(link.uploadUrl).searchParams.get("X-Amz-Credential")!.split("/")[0];
  /** Storage whose role key, already fetched, lasts this long. */
  const holding = async (life: number) => {
    fake.life = life;
    fake.asked.length = 0;
    const credentials = ownSignIn();
    await credentials();
    const objects = new BackupObjects(place, credentials, fake.ca);
    t.after(async () => objects.close());
    return { sign: () => objects.signCaptureUpload("incoming/a") };
  };
  await withAwsSettings(ownRole, async () => {
    const whole = seconds(await (await holding(3600)).sign());
    assert(whole > 890 && whole <= 900);
    const { sign } = await holding(420);
    await sign();
    const short = await sign();
    assert(seconds(short) > 410 && seconds(short) <= 420);
    assert.equal(fake.asked.length, 1);
    assert.equal(await upload(short.uploadUrl, bytes, fake.ca), 200);
    const endKeys = () => { for (const key of fake.keys.values()) key.ends = Date.now() - 1; };
    // Storage judges the link when the upload begins, however long the bytes then take.
    fake.files.clear();
    fake.onArrival = endKeys;
    assert.equal(await upload(short.uploadUrl, bytes, fake.ca), 200);
    fake.onArrival = undefined;
    assert.equal(await upload(short.uploadUrl, bytes, fake.ca), 400);

    const ending = await holding(240);
    const old = [...fake.keys.keys()].at(-1);
    fake.life = 3600;
    const links = await Promise.all([ending.sign(), ending.sign(), ending.sign()]);
    for (const link of links) {
      assert(seconds(link) > 890 && seconds(link) <= 900);
      assert.notEqual(signedWith(link), old);
    }
    // The first key, the library's own replacement in the background, and one that all three links wait for.
    assert.equal(fake.asked.length, 3);

    const stranded = await holding(240);
    fake.roles.delete("server");
    await assert.rejects(stranded.sign(), { name: "AccessDenied" });
  });
});

test("a fixed key from the settings signs links without asking for another", async (t) => {
  const { fake, place } = await onAmazon(t);
  const objects = new BackupObjects(place, { ...serverKey, sessionToken: "token" }, fake.ca);
  t.after(async () => objects.close());
  await withAwsSettings({ AWS_ENDPOINT_URL_STS: fake.endpoint }, async () => {
    const { uploadUrl } = await objects.signCaptureUpload("incoming/a");
    assert.match(uploadUrl, /X-Amz-Credential=SERVER%2F/);
  });
  assert.deepEqual(fake.asked, []);
});

test("an ended key is refused a restore key", async (t) => {
  const { fake, restore } = await onAmazon(t);
  fake.keys.set("SERVER", { role: "server", ends: Date.now() - 1 });
  await assert.rejects(restore(serverKey), { name: "ExpiredToken" });
});

test("only daily snapshots request the automatic Paris copy at creation", async () => {
  const objects = new BackupObjects(location, credentials);
  const puts: unknown[] = [];
  try {
    await fakeS3(async ({ input }) => {
      await (input.Body as Readable).toArray();
      puts.push([input.Key, input.IfNoneMatch, input.Tagging]);
      return {};
    }, async () => {
      const file = bufferObject(Buffer.from("archive"));
      let created = false;
      await objects.putStaged("snapshots/daily", file, undefined, {created:()=>{created=true;}});
      assert(created);
      await objects.putStaged("snapshots/weekly", file, undefined, { weekly: true });
      await objects.putStaged("incoming/upload", file);
    });
    assert.deepEqual(puts, [
      ["snapshots/daily", "*", "schedule=daily"],
      ["snapshots/weekly", "*", undefined],
      ["incoming/upload", "*", undefined],
    ]);
  } finally {
    objects.close();
  }
});
