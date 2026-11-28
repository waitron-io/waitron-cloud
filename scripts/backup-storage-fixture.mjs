import { downloadStorageArchive } from "./fixtures/storage-archive-download.mjs";
import { createServer as httpsServer, Agent } from "node:https";
import { createServer as netServer } from "node:net";
import { createRequire } from "node:module";
import { once } from "node:events";
import { spawn, execFileSync, fork } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  open,
  rename,
  chmod,
  link,
  symlink,
  unlink,
  readlink,
  lstat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash, generateKeyPairSync, randomBytes, randomInt } from "node:crypto";
import { StorageAuthority } from "../packages/backups/src/storage.ts";
const require = createRequire(
  new URL("../packages/backups/package.json", import.meta.url),
);
const { S3Client, CreateBucketCommand, HeadBucketCommand, GetObjectCommand } = require("@aws-sdk/client-s3");
const {
  STSClient,
  AssumeRoleWithWebIdentityCommand,
} = require("@aws-sdk/client-sts");
const pins = {
  "darwin-arm64": [
    "darwin_arm64.tar.gz",
    "faa194e72a346755dc4404288b0561eb3c260351702901d8363024d5099bdd7d",
  ],
  "linux-arm64": [
    "linux_arm64.tar.gz",
    "557e92c38c5c7d180748eb8e2b2b45e426f8e5282a4caca8e098a90d09f03a07",
  ],
  "linux-x64": [
    "linux_amd64.tar.gz",
    "4a7d108384d044d95212d1342cdda9533fa55842c1c9b41f606ca3c8a9561124",
  ],
};

async function useCachedExecutable(executable, launchPath) {
  let entry;
  try { entry = await lstat(executable); }
  catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  if (!entry.isFile() || entry.uid !== process.getuid() || (entry.mode & 0o222) || !(entry.mode & 0o100))
    throw Error("Invalid cached SeaweedFS executable");
  await symlink(executable, launchPath);
  return true;
}

async function binary(root) {
  const pin = pins[process.platform + "-" + process.arch];
  if (!pin) throw Error("Unsupported SeaweedFS test platform");
  const cache = join(tmpdir(), "waitron-cloud-test-binaries");
  await mkdir(cache, { recursive: true, mode: 0o700 });
  const directory = await lstat(cache);
  if (!directory.isDirectory() || directory.uid !== process.getuid())
    throw Error("Invalid SeaweedFS cache directory");
  const launchPath = join(root, "weed");
  const archive = join(cache, "seaweed-4.48-" + pin[0]);
  let bytes, downloaded = false;
  try {
    bytes = await readFile(archive);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const url = "https://github.com/seaweedfs/seaweedfs/releases/download/4.48/" + pin[0];
    let phase = "headers", httpStatus = null;
    try {
      bytes = await downloadStorageArchive(url, {
        attempts: 1, inactivityMs: null,
        report(event) { phase = event.phase; httpStatus = event.status ?? null; },
        async validate(response) {
          if (!response.ok) {
            // Closing a refused response must preserve the original status error.
            try { await response.body?.cancel(); } catch {}
            throw Error("SeaweedFS download failed");
          }
        },
        consume: async response => Buffer.from(await response.arrayBuffer()),
      });
    } catch (cause) {
      const failure = new Error(`SeaweedFS download failed (${phase})`, { cause });
      // Redirect URLs may carry signed credentials; identify only the public request.
      failure.storageDownload = { phase, url, httpStatus };
      throw failure;
    }
    downloaded = true;
  }
  if (createHash("sha256").update(bytes).digest("hex") !== pin[1])
    throw Error("SeaweedFS archive digest mismatch");
  // Verified cache files are immutable inputs to concurrent extractors. Publish a
  // download by rename so another fixture never reads a partly written archive.
  if (downloaded) {
    const temporary = archive + "." + randomBytes(16).toString("hex");
    try {
      await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
      await rename(temporary, archive);
    } finally { await rm(temporary, { force: true }); }
  }
  if (directory.mode & 0o022) {
    // Another writer can replace cache entries, so extract only the verified bytes.
    execFileSync("tar", ["-xzf", "-", "-C", root], { input: bytes });
    return launchPath;
  }
  const executable = resolve(cache, "weed-" + pin[1]);
  if (await useCachedExecutable(executable, launchPath)) return launchPath;

  execFileSync("tar", ["-xzf", archive, "-C", root]);
  await chmod(launchPath, 0o555);
  try {
    // Competing publishers keep the first complete file and its identity.
    await link(launchPath, executable);
  } catch (error) {
    if (["EACCES", "EPERM", "EROFS"].includes(error.code)) return launchPath;
    if (error.code !== "EEXIST") throw error;
  }
  // The reaper can revoke this launch without removing another fixture's binary.
  await unlink(launchPath);
  if (!await useCachedExecutable(executable, launchPath)) throw Error("Cached SeaweedFS executable disappeared");
  return launchPath;
}
export async function startBackupStorage(options = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await startBackupStorageAttempt(options);
    } catch (error) {
      // A separate process cannot inherit these reservations. Retry only the
      // child's explicit port-handoff refusal, after its own cleanup completed.
      if (typeof error?.message !== "string") throw error;
      const refused = /Port allocation failed: port (\d+) .*is not available on 127\.0\.0\.1 and cannot be used/.exec(error.message);
      const bound = /listen tcp 127\.0\.0\.1:(\d+): bind: address already in use/.exec(error.message);
      const port = Number((refused ?? bound)?.[1]);
      const collision = error.message.startsWith("SeaweedFS exited: ") &&
        Object.values(error.storageStartup?.ports ?? {}).includes(port);
      if (attempt >= 1 || options.retryPortCollision === false || !collision) {
        if (collision) {
          try { console.error("Storage fixture port handoff failed:", error.storageStartup); } catch {}
        }
        throw error;
      }
      // A failed diagnostic sink must not cancel the already-qualified retry.
      try { console.error("Storage fixture port handoff failed; retrying once:", error); } catch {}
    }
  }
}
async function startBackupStorageAttempt(options) {
  const tokenDuration = options.tokenDuration ?? "15m";
  const tlsHostname = options.tlsHostname ?? "host.docker.internal";
  if (!/^\d+[smh]$/.test(tokenDuration))
    throw Error("Invalid local storage token duration");
  if (!/^[a-z0-9.-]+$/.test(tlsHostname)) throw Error("Invalid local storage TLS hostname");
  const root = await mkdtemp(join(tmpdir(), "cloud-backup-storage-"));
  let oidc, child, reaper, log, adminClient, allocatedPorts, readiness;
  let stopping;
  const managed = new Map();
  const portReservations = [];
  const portClaims = [];
  // TMPDIR can differ between test processes sharing the same network ports.
  // Atomic claims in a common directory survive the socket-to-child handoff.
  const portClaimsDirectory = join("/tmp", "waitron-cloud-storage-ports-" + process.getuid());
  function listenerFailure(error, listener, reservation = null) {
    // Fixed names and a bind attempt number identify binds without exposing keys
    // or configuration. A broken output sink must preserve the original refusal.
    try { console.error("storage_listener_failure=" + JSON.stringify({ listener, reservation })); } catch {}
    throw error;
  }
  async function releasePorts() {
    await Promise.all(portReservations.splice(0).map(server =>
      server.listening ? new Promise(resolve => server.close(resolve)) : undefined,
    ));
  }
  async function releasePortClaim(path) {
    try { if (await readlink(path) === root) await unlink(path); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  function stop() {
    // The caller and its teardown hook share the one notification to the reaper.
    return stopping ??= cleanup().catch(error => {
      // A failure handler can start another attempt.
      stopping = undefined;
      throw error;
    });
  }
  async function cleanup() {
    let claimCleanupFailure;
    await releasePorts();
    adminClient?.destroy();
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((r) => child.once("exit", r)),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await new Promise((r) => child.once("exit", r));
      }
    }
    await Promise.all(portClaims.splice(0).map(async path => {
      try { await releasePortClaim(path); }
      catch (error) { claimCleanupFailure ??= error; }
    }));
    if (oidc) await new Promise((r) => oidc.close(r));
    await log?.close();
    await rm(root, { recursive: true, force: true });
    if (reaper?.connected) {
      await new Promise((resolve, reject) => reaper.send("done", error => error ? reject(error) : resolve()));
    }
    if (claimCleanupFailure) throw claimCleanupFailure;
  }
  try {
    const bin = await binary(root);
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        join(root, "key.pem"),
        "-out",
        join(root, "cert.pem"),
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1,DNS:" + tlsHostname,
      ],
      { stdio: "ignore" },
    );
    const ca = await readFile(join(root, "cert.pem"), "utf8"),
      tlsKey = await readFile(join(root, "key.pem"));
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    let issuer, authority;
    const roles = Object.fromEntries(
      ["capture", "stream", "restore"].map((k) => [
        k,
        "arn:aws:iam::role/cloud-" + k,
      ]),
    );
    oidc = httpsServer({ key: tlsKey, cert: ca }, (req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify(
          req.url === "/jwks"
            ? authority.jwks()
            : {
                issuer,
                jwks_uri: issuer + "/jwks",
                id_token_signing_alg_values_supported: ["RS256"],
                subject_types_supported: ["public"],
                response_types_supported: ["id_token"],
              },
        ),
      );
    });
    await new Promise((resolve, reject) => {
      oidc.once("error", reject);
      oidc.listen(0, "127.0.0.1", () => {
        oidc.removeListener("error", reject);
        resolve();
      });
    }).catch(error => listenerFailure(error, "identity"));
    // The identity server keeps its assigned socket; publishing a released probe
    // port would let another listener take it before HTTPS binds.
    issuer = "https://127.0.0.1:" + oidc.address().port;
    authority = new StorageAuthority({
      issuer,
      audience: "cloud-storage",
      keyId: "local-test",
      privateKey: keys.privateKey,
      roles,
    });
    const resource = "arn:aws:s3:::${jwt:bucket}/${jwt:scope}";
    const policies = ["capture", "stream", "restore"].map((kind) => ({
      name: kind,
      document: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action:
              kind === "capture"
                ? ["s3:PutObject"]
                : kind === "restore"
                  ? ["s3:GetObject"]
                  : ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
            Resource: [resource + (kind === "stream" ? "*" : "")],
          },
          ...(kind === "stream"
            ? [
                {
                  Effect: "Allow",
                  Action: ["s3:ListBucket"],
                  Resource: ["arn:aws:s3:::${jwt:bucket}"],
                  Condition: { StringLike: { "s3:prefix": "${jwt:scope}*" } },
                },
              ]
            : []),
        ],
      },
    }));
    await writeFile(
      join(root, "sts.json"),
      JSON.stringify({
        sts: {
          tokenDuration,
          maxSessionLength: tokenDuration,
          issuer: "cloud-local-sts",
          signingKey: randomBytes(32).toString("base64"),
        },
        providers: [
          {
            name: "cloud",
            type: "oidc",
            enabled: true,
            config: {
              issuer,
              clientId: "cloud-storage",
              jwksUri: issuer + "/jwks",
              tlsCaCert: join(root, "cert.pem"),
              roleMapping: {
                rules: Object.entries(roles).map(([kind, role]) => ({
                  claim: "kind",
                  value: kind,
                  role,
                })),
              },
            },
          },
        ],
        policies,
        roles: Object.entries(roles).map(([kind, roleArn]) => ({
          roleName: "cloud-" + kind,
          roleArn,
          attachedPolicies: [kind],
          trustPolicy: {
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Principal: { Federated: "*" },
                Action: ["sts:AssumeRoleWithWebIdentity"],
                Condition: {
                  StringEquals: { "oidc:iss": issuer, "oidc:kind": kind },
                },
              },
            ],
          },
        })),
      }),
      { mode: 0o600 },
    );
    const admin = {
      accessKeyId: "local-" + randomBytes(8).toString("hex"),
      secretAccessKey: randomBytes(32).toString("base64url"),
    };
    const iamPath = join(root, "iam.json"),
      identities = [
        {
          name: "admin",
          credentials: [
            { accessKey: admin.accessKeyId, secretKey: admin.secretAccessKey },
          ],
          actions: ["Admin", "Read", "Write", "List", "Tagging"],
        },
      ];
    const writeIdentities = () =>
      writeFile(iamPath, JSON.stringify({ identities }), { mode: 0o600 });
    const reloadIdentities = async () => {
      await writeIdentities();
      child.kill("SIGHUP");
      await new Promise((resolve) => setTimeout(resolve, 250));
    };
    const newCredentials = (prefix) => ({
      accessKeyId: prefix + "-" + randomBytes(8).toString("hex"),
      secretAccessKey: randomBytes(32).toString("base64url"),
    });
    await writeIdentities();
    await mkdir(portClaimsDirectory, { recursive: true, mode: 0o700 });
    const claimDirectory = await lstat(portClaimsDirectory);
    if (!claimDirectory.isDirectory() || claimDirectory.uid !== process.getuid() || (claimDirectory.mode & 0o077) !== 0)
      throw Error("Storage port claim directory must be private and owned by this user");
    const ports = [];
    let bindAttempts = 0;
    // Claim before binding: a peer may already have handed this port to a child
    // that has not bound it yet. Hold all eight reservations through selection.
    for (let candidates = 0; ports.length < 8; candidates++) {
      if (candidates === 256) throw Error("Could not reserve unclaimed storage ports");
      // Keep service ports outside each platform's default automatic band so
      // automatic listeners cannot take them during the native process handoff.
      const [first, end] = process.platform === "darwin" ? [32768, 49152] : [61000, 65536];
      const port = randomInt(first, end) | 1;
      const claim = join(portClaimsDirectory, String(port));
      try { await symlink(root, claim); }
      catch (error) {
        if (error.code !== "EEXIST") throw error;
        continue;
      }
      portClaims.push(claim);
      const reservation = netServer(socket => socket.destroy());
      portReservations.push(reservation);
      bindAttempts++;
      try {
        await new Promise((resolve, reject) => {
          reservation.once("error", reject);
          reservation.listen(port, "127.0.0.1", resolve);
        });
      }
      catch (error) {
        let occupied = false;
        try { occupied = error?.code === "EADDRINUSE"; } catch {}
        if (!occupied) listenerFailure(error, "reservation", bindAttempts);
        portReservations.pop();
        await releasePortClaim(claim);
        portClaims.pop();
        continue;
      }
      ports.push(port);
    }
    const [s3, master, masterGrpc, volume, volumeGrpc, filer, filerGrpc, s3Grpc] =
      ports;
    allocatedPorts = { s3, master, masterGrpc, volume, volumeGrpc, filer, filerGrpc, s3Grpc };
    const endpoint = "https://127.0.0.1:" + s3;
    await mkdir(join(root, "data"));
    log = await open(join(root, "store.log"), "w");
    const args = [
      "mini",
      "-dir=" + join(root, "data"),
      "-ip=127.0.0.1",
      "-ip.bind=127.0.0.1",
      "-s3.port=" + s3,
      // An implicit S3 gRPC port is derived from HTTP, outside our reservations.
      "-s3.port.grpc=" + s3Grpc,
      "-s3.cert.file=" + join(root, "cert.pem"),
      "-s3.key.file=" + join(root, "key.pem"),
      "-s3.config=" + iamPath,
      "-s3.iam.config=" + join(root, "sts.json"),
      "-master.port=" + master,
      "-master.port.grpc=" + masterGrpc,
      "-volume.port=" + volume,
      "-volume.port.grpc=" + volumeGrpc,
      "-filer.port=" + filer,
      "-filer.port.grpc=" + filerGrpc,
      "-admin.ui=false",
      "-webdav=false",
      "-s3.port.iceberg=0",
      "-s3.port.lance=0",
    ];
    reaper = fork(new URL("./backup-storage-child.mjs", import.meta.url), [root], {
      detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: [], env: {},
    });
    await once(reaper, "spawn");
    reaper.unref();
    reaper.channel?.unref();
    await releasePorts();
    child = spawn(bin, args, {
      env: { PATH: process.env.PATH, HOME: root, TMPDIR: root },
      stdio: ["ignore", log.fd, log.fd],
    });
    // An asynchronous launch refusal emits an error instead of a spawn event.
    // Handle only launch errors so later process-control failures stay visible.
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("spawn", () => {
        child.removeListener("error", reject);
        resolve();
      });
    });
    const agent = () => new Agent({ ca });
    adminClient = new S3Client({
      endpoint,
      region: "local",
      credentials: admin,
      forcePathStyle: true,
      maxAttempts: 1,
      requestHandler: { httpsAgent: agent() },
    });
    let ready = false;
    for (let n = 0; n < 120; n++) {
      // Closed labels and counters identify the final request without retaining
      // credentials, SDK input or raw responses across readiness retries.
      readiness = {
        attempt: n + 1, request: "create-bucket",
        createRequests: (readiness?.createRequests ?? 0) + 1,
        headRequests: readiness?.headRequests ?? 0,
      };
      try {
        try {
          await adminClient.send(
            new CreateBucketCommand({ Bucket: "readiness-probe" }),
            { abortSignal: AbortSignal.timeout(1000) },
          );
        } catch (error) {
          if (error.name !== "BucketAlreadyOwnedByYou") throw error;
          // Creation may commit after its reply times out. Verify the owned
          // bucket is accessible before treating that retry as readiness.
          readiness.request = "head-bucket";
          readiness.headRequests++;
          await adminClient.send(
            new HeadBucketCommand({ Bucket: "readiness-probe" }),
            { abortSignal: AbortSignal.timeout(1000) },
          );
        }
        ready = true;
        break;
      } catch (error) {
        if (child.exitCode !== null)
          throw Error(
            "SeaweedFS exited: " +
              (await readFile(join(root, "store.log"), "utf8")),
          );
        if (n === 119) {
          // Test reporters may omit custom Error fields. A broken output sink
          // must still leave the original readiness refusal and cleanup intact.
          try { console.error("storage_readiness_failure=" + JSON.stringify(readiness)); } catch {}
          throw error;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!ready) throw Error("SeaweedFS not ready");
    const sameLocation = (a, b) =>
      a?.endpoint === b?.endpoint && a?.region === b?.region && a?.bucket === b?.bucket;
    const managedStreams = {
      async provision(input) {
        const prior = managed.get(input.venueId);
        if (prior) {
          if (!sameLocation(prior.location, input.location) || prior.prefix !== input.prefix)
            throw Error("managed stream scope changed");
          return prior.provision;
        }
        const writer = {
            accessKeyId: "managed-write-" + randomBytes(8).toString("hex"),
            secretAccessKey: randomBytes(32).toString("base64url"),
          },
          reader = {
            accessKeyId: "managed-read-" + randomBytes(8).toString("hex"),
            secretAccessKey: randomBytes(32).toString("base64url"),
          },
          scope = `${input.location.bucket}/${input.prefix}*`;
        identities.push(
          {
            name: `managed-writer-${input.venueId}`,
            credentials: [
              { accessKey: writer.accessKeyId, secretKey: writer.secretAccessKey },
            ],
            actions: [`Read:${scope}`, `Write:${scope}`, `List:${scope}`],
          },
          {
            name: `managed-reader-${input.venueId}`,
            credentials: [
              { accessKey: reader.accessKeyId, secretKey: reader.secretAccessKey },
            ],
            actions: [`Read:${scope}`, `List:${scope}`],
          },
        );
        await reloadIdentities();
        const provision = {
          writerReference: `managed:${input.venueId}:writer`,
          readerReference: `managed:${input.venueId}:reader`,
          writerCredentials: writer,
        };
        managed.set(input.venueId, {
          location: input.location,
          prefix: input.prefix,
          writer,
          reader,
          provision,
        });
        return provision;
      },
      async read(reference, location, key) {
        const item = [...managed.values()].find(
          (value) => value.provision.readerReference === reference,
        );
        if (!item || !sameLocation(item.location, location))
          throw Error("unknown managed reader");
        const client = new S3Client({
          endpoint: location.endpoint,
          region: location.region,
          credentials: item.reader,
          forcePathStyle: true,
          maxAttempts: 1,
          requestHandler: { httpsAgent: agent() },
        });
        try {
          const result = await client.send(
            new GetObjectCommand({ Bucket: location.bucket, Key: key }),
          );
          return Buffer.from(await result.Body.transformToByteArray());
        } finally {
          client.destroy();
        }
      },
      async reader(input) {
        const item = managed.get(input.venueId);
        if (
          !item ||
          item.provision.readerReference !== input.reference ||
          item.prefix !== input.prefix ||
          !sameLocation(item.location, input.location)
        )
          throw Error("unknown managed reader");
        // The AWS client decorates its input object with `$source`; the recovery boundary accepts
        // only these two fields, so return a fresh provider response.
        return {
          accessKeyId: item.reader.accessKeyId,
          secretAccessKey: item.reader.secretAccessKey,
        };
      },
    };
    async function assume(scope, role, now) {
      const client = new STSClient({
        endpoint,
        region: "local",
        requestHandler: { httpsAgent: agent() },
        maxAttempts: 1,
      });
      try {
        return await client.send(
          new AssumeRoleWithWebIdentityCommand({
            RoleArn: roles[role],
            RoleSessionName: "negative-control",
            WebIdentityToken: authority.token(scope, now),
            DurationSeconds: 900,
          }),
          { abortSignal: AbortSignal.timeout(5000) },
        );
      } finally {
        client.destroy();
      }
    }
    return {
      root,
      endpoint,
      ca,
      admin,
      authority,
      managedStreams,
      async reloadIdentityFile() {
        if (!child || child.exitCode !== null || child.signalCode !== null) throw Error("storage process unavailable");
        child.kill("SIGHUP");
      },
      agent,
      stop,
      async createCredentials(name, actions) {
        if (identities.some((identity) => identity.name === name))
          throw Error("storage identity already exists");
        const credentials = newCredentials(name);
        identities.push({
          name,
          credentials: [
            {
              accessKey: credentials.accessKeyId,
              secretKey: credentials.secretAccessKey,
            },
          ],
          actions: [...actions],
        });
        await reloadIdentities();
        return credentials;
      },
      async rotateCredentials(name) {
        const identity = identities.find((candidate) => candidate.name === name);
        if (!identity) throw Error("storage identity not found");
        const credentials = newCredentials(name);
        identity.credentials = [
          {
            accessKey: credentials.accessKeyId,
            secretKey: credentials.secretAccessKey,
          },
        ];
        await reloadIdentities();
        return credentials;
      },
      async bucket(name) {
        await adminClient.send(new CreateBucketCommand({ Bucket: name }));
        return { endpoint, bucket: name, region: "local" };
      },
      assumeOtherRole: (scope, role) => assume(scope, role, Date.now()),
      assumeExpired: (scope) => assume(scope, scope.kind, Date.now() - 120000),
    };
  } catch (error) {
    if (allocatedPorts && child) {
      let socketOwners;
      try {
        socketOwners = {
          source: "lsof",
          output: execFileSync("lsof", [
            "-nP", "-a", "-iTCP:" + Object.values(allocatedPorts).join(","),
            "-sTCP:LISTEN", "-Fpcn",
          ], { encoding: "utf8", timeout: 2000, maxBuffer: 65536, stdio: ["ignore", "pipe", "pipe"] }),
        };
      } catch (diagnosticError) {
        socketOwners = { source: "unavailable", reason: diagnosticError.code ?? "exit_" + diagnosticError.status };
      }
      // Observe listeners before owned-child cleanup. Never stop a competing owner.
      error.storageStartup = { ports: allocatedPorts, socketOwners, ...(readiness ? { readiness } : {}) };
    }
    try { await stop(); }
    catch {
      // Cleanup evidence must not replace the startup refusal or its diagnostics.
      try { console.error("storage_cleanup_failure"); } catch {}
    }
    throw error;
  }
}
