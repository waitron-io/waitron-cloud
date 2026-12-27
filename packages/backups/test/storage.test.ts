import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, verify } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { Agent, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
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
import { amazon, arn, storageKey, withAwsSettings } from "./fixtures/amazon.ts";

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
      assert.deepEqual(await objects.putStaged("snapshots/one", source), source.receipt);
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
  const token = join(fake.dir, "token");
  await writeFile(token, `h.${Buffer.from(JSON.stringify({ sub: "system:serviceaccount:cloud:api" })).toString("base64url")}.s`);
  const place = { endpoint: fake.endpoint, region: "eu-south-2", bucket };
  return {
    fake,
    place,
    ownRole: { AWS_ROLE_ARN: arn("server"), AWS_WEB_IDENTITY_TOKEN_FILE: token, AWS_ENDPOINT_URL_STS: fake.endpoint },
    restore: (credentials: StorageCredentials | undefined, settings: Record<string, string> = {}) =>
      withAwsSettings({ AWS_ENDPOINT_URL_STS: fake.endpoint, ...settings }, () =>
        new RestoreRole(arn("restore"), credentials).grant(place, { kind: "restore", bucket, scope: one }, fake.ca)),
    async tries(credentials: StorageCredentials) {
      const client = new S3Client({ ...place, credentials, forcePathStyle: true, maxAttempts: 1, requestHandler: { httpsAgent: new Agent({ ca: fake.ca }) } });
      const answer = (work: Promise<unknown>) => work.then(() => "yes", (error: Error) => error.name);
      try {
        return {
          named: await answer(client.send(new GetObjectCommand({ Bucket: bucket, Key: one }))),
          another: await answer(client.send(new GetObjectCommand({ Bucket: bucket, Key: "snapshots/two" }))),
          store: await answer(client.send(new PutObjectCommand({ Bucket: bucket, Key: "snapshots/new", Body: "x" }))),
          remove: await answer(client.send(new DeleteObjectCommand({ Bucket: bucket, Key: "snapshots/two" }))),
          list: await answer(client.send(new ListObjectsV2Command({ Bucket: bucket }))),
        };
      } finally {
        client.destroy();
      }
    },
  };
}
const onlyTheNamedFile = { named: "yes", another: "AccessDenied", store: "AccessDenied", remove: "AccessDenied", list: "AccessDenied" };

test("a restore key on Amazon lasts 15 minutes and reads the one file it names", async (t) => {
  const { fake, restore, tries } = await onAmazon(t);
  const { credentials, expiresAt } = await restore(serverKey);
  assert.deepEqual(await tries(credentials), onlyTheNamedFile);
  assert(Math.abs(Date.parse(expiresAt) - Date.now() - 900_000) < 5000);
  assert.deepEqual(fake.asked.map(({ action, role, seconds }) => ({ action, role, seconds })), [{ action: "AssumeRole", role: "restore", seconds: 900 }]);
  const file = `arn:aws:s3:::${bucket}/${one}`;
  assert.deepEqual(JSON.parse(fake.asked[0]!.policy!).Statement, [
    { Effect: "Allow", Action: "s3:GetObject", Resource: file },
    { Effect: "Allow", Action: "kms:Decrypt", Resource: "*", Condition: { StringEquals: { "kms:EncryptionContext:aws:s3:arn": file } } },
  ]);
  // The same role without that rule reaches everything: the refusals above come from the rule.
  fake.keys.set("WIDE", { role: "restore", ends: Infinity });
  assert.equal((await tries({ accessKeyId: "WIDE", secretAccessKey: "s" })).another, "yes");
});

test("a restore key on Amazon is for finished copies in the named place only", async () => {
  const role = new RestoreRole(arn("restore"), serverKey);
  await assert.rejects(role.grant(location, { kind: "capture", bucket: location.bucket, scope: "incoming/a" }), { message: "backup.invalid_metadata" });
  for (const scope of [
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
  const { fake, place, ownRole, restore, tries } = await onAmazon(t);
  await withAwsSettings(ownRole, async () => {
    const objects = new BackupObjects(place, undefined, fake.ca);
    const cleanup = new CleanupObjects(place, "none", undefined, fake.ca);
    try {
      assert.equal((await objects.read(one)).toString(), `copy ${one}`);
      await cleanup.look(one).catch(() => {});
    } finally {
      objects.close();
      cleanup.close();
    }
  });
  assert.deepEqual(fake.asked.map(({ action, role }) => `${action} ${role}`), Array(2).fill("AssumeRoleWithWebIdentity server"));
  assert(fake.calls.length > 1 && fake.calls.every((call) => call.startsWith("server ")));
  assert.deepEqual(await tries((await restore(undefined, ownRole)).credentials), onlyTheNamedFile);
});

test("an upload link names its true end, and a key about to end is replaced first", async (t) => {
  const { fake, place, ownRole } = await onAmazon(t);
  const send = (url: string) => new Promise<number>((resolve, reject) => {
    const upload = request(url, { method: "PUT", ca: fake.ca, headers: { "if-none-match": "*", "content-length": 2 } }, (response) => {
      response.resume();
      resolve(response.statusCode!);
    });
    upload.on("error", reject);
    upload.end("hi");
  });
  const link = async (life: number, count = 1) => {
    fake.life = life;
    fake.asked.length = 0;
    const objects = new BackupObjects(place, undefined, fake.ca);
    try {
      let signed;
      for (let n = 0; n < count; n++) {
        signed = await objects.signCaptureUpload("incoming/a");
        // The library replaces a key that is about to end in the background.
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return { ...signed!, seconds: (Date.parse(signed!.expiresAt) - Date.now()) / 1000 };
    } finally {
      objects.close();
    }
  };
  await withAwsSettings(ownRole, async () => {
    const whole = await link(3600);
    assert(whole.seconds > 890 && whole.seconds <= 900);
    const short = await link(420, 3);
    assert(short.seconds > 410 && short.seconds <= 420);
    assert.equal(fake.asked.length, 1);
    assert.equal(await send(short.uploadUrl), 200);
    for (const key of fake.keys.values()) key.ends = Date.now() - 1;
    assert.equal(await send(short.uploadUrl), 400);
    await link(240, 3);
    assert.equal(fake.asked.length, 3);
  });
});
