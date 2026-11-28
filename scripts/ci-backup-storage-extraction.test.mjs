import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test, { before, after } from "node:test";
import { prepareStorageTarSeed } from "./fixtures/storage-tar-seed.mjs";

const execute = promisify(execFile);
const pins = {
  "darwin-arm64": ["darwin_arm64", "faa194e72a346755dc4404288b0561eb3c260351702901d8363024d5099bdd7d"],
  "linux-arm64": ["linux_arm64", "557e92c38c5c7d180748eb8e2b2b45e426f8e5282a4caca8e098a90d09f03a07"],
  "linux-x64": ["linux_amd64", "4a7d108384d044d95212d1342cdda9533fa55842c1c9b41f606ca3c8a9561124"],
};
let seedRoot, seed, archiveName, digest;

// The shared cache is read-only; every extraction and injected failure is private.
before(async () => {
  ({ seedRoot, seed, archiveName } = await prepareStorageTarSeed());
  [, digest] = pins[process.platform + "-" + process.arch];
}, { timeout: 45000 });
after(async () => { if (seedRoot) await rm(seedRoot, { recursive: true, force: true }); });

const probe = `
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { existsSync, statSync, readFileSync } from "node:fs";
import childProcess from "node:child_process";
import net from "node:net";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [mode, seed, archiveName] = process.argv.slice(1);
const bytes = await fs.readFile(seed);
const cache = join(tmpdir(), "waitron-cloud-test-binaries"), archive = join(cache, archiveName);
await fs.mkdir(cache, {mode: 0o700});
await fs.mkdir(join(tmpdir(), "unrelated-root"));
await fs.writeFile(join(cache, "neighbour"), "unrelated input");
const neighbourBefore = await fs.stat(join(cache, "neighbour"));
if (mode !== "cold-certificate-command") await fs.writeFile(archive, bytes, {mode: 0o444});
const archiveBefore = mode === "cold-certificate-command" ? null : await fs.stat(archive);
const original = Object.assign(new Error("controlled certificate setup refusal"), {
  code: mode === "certificate-read" ? "EACCES" : "CERT_REFUSED"
});
const allocate = fs.mkdtemp, read = fs.readFile, command = childProcess.execFileSync;
let root, allocations = 0, downloads = 0, extractions = 0, certificates = 0, certificateReads = 0;
fs.mkdtemp = async (...args) => { allocations++; root = await allocate(...args); return root; };
fs.readFile = async (path, ...args) => {
  if (root && path === join(root, "cert.pem")) {
    certificateReads++;
    assert.ok(readFileSync(path, "utf8").includes("-----BEGIN CERTIFICATE-----"), "real certificate generation must precede its read");
    assert.ok(readFileSync(join(root, "key.pem"), "utf8").includes("PRIVATE KEY-----"));
    throw original;
  }
  return read(path, ...args);
};
childProcess.execFileSync = (name, args, options) => {
  if (name === "tar") {
    extractions++;
    assert.deepEqual(args, ["-xzf", archive, "-C", root]);
    return command(name, args, options);
  }
  assert.equal(name, "openssl", "startup must stop during certificate setup");
  certificates++;
  assert.ok(existsSync(join(root, "weed")), "real extraction must create weed inside the owned root");
  const binary = statSync(join(root, "weed"));
  assert.ok(binary.isFile() && binary.size > 1000000 && (binary.mode & 0o111), "the extracted store must be a nonempty executable file");
  assert.equal(args[args.indexOf("-keyout") + 1], join(root, "key.pem"));
  assert.equal(args[args.indexOf("-out") + 1], join(root, "cert.pem"));
  if (mode !== "certificate-read") throw original;
  return command(name, args, options);
};
childProcess.spawn = () => assert.fail("certificate setup refusal must precede store startup");
net.createServer = https.createServer = () => assert.fail("certificate setup refusal must precede listener allocation");
syncBuiltinESMExports();
globalThis.fetch = async url => {
  downloads++;
  assert.equal(url, "https://github.com/seaweedfs/seaweedfs/releases/download/4.48/" + archiveName.slice("seaweed-4.48-".length));
  return new Response(bytes);
};
const { startBackupStorage } = await import("./scripts/backup-storage-fixture.mjs");
let failure;
try {
  const storage = await startBackupStorage();
  await storage.stop();
} catch (error) { failure = error; }
assert.equal(failure, original, "the certificate refusal must retain its error identity");
assert.equal(failure.storageDownload, undefined);
assert.equal(failure.storageStartup, undefined);
assert.equal(allocations, 1, "certificate refusals must not retry startup");
assert.equal(extractions, 1, "a cold executable cache must extract the verified archive");
assert.equal(certificates, 1);
assert.equal(certificateReads, mode === "certificate-read" ? 1 : 0);
assert.equal(downloads, mode === "cold-certificate-command" ? 1 : 0, "warm archives must be reused");
assert.ok(!existsSync(root), "failed certificate setup must remove the extracted root");
assert.deepEqual((await fs.readdir(tmpdir())).sort(), ["unrelated-root", "waitron-cloud-test-binaries"]);
assert.deepEqual((await fs.readdir(cache)).sort(), [archiveName, "neighbour", "weed-" + createHash("sha256").update(bytes).digest("hex")].sort());
const archiveAfter = await fs.stat(archive);
if (archiveBefore) {
  assert.equal(archiveAfter.ino, archiveBefore.ino, "failed startup must preserve the cached archive");
  assert.equal(archiveAfter.mtimeMs, archiveBefore.mtimeMs);
  assert.equal(archiveAfter.mode, archiveBefore.mode);
} else assert.equal(archiveAfter.mode & 0o777, 0o600);
const neighbourAfter = await fs.stat(join(cache, "neighbour"));
assert.equal(neighbourAfter.ino, neighbourBefore.ino);
assert.equal(neighbourAfter.mtimeMs, neighbourBefore.mtimeMs);
assert.equal(await fs.readFile(join(cache, "neighbour"), "utf8"), "unrelated input");
assert.deepEqual(await fs.readFile(archive), bytes);
console.log(JSON.stringify({digest: createHash("sha256").update(await fs.readFile(archive)).digest("hex")}));
`;

// Omitting extraction, using the wrong directory, discarding cache reuse or
// retaining the extracted root must fail these controls before a store starts.
for (const mode of ["warm-certificate-command", "cold-certificate-command", "certificate-read"]) {
  test(`real storage extraction survives ${mode} refusal with owned cleanup`, { timeout: 30000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), "cloud-storage-extraction-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const { stdout, stderr } = await execute(process.execPath,
      ["--input-type=module", "-e", probe, mode, seed, archiveName], {
        cwd: new URL("..", import.meta.url),
        env: { ...process.env, TMPDIR: directory, TMP: directory, TEMP: directory },
        timeout: 25000, maxBuffer: 1024 * 1024,
      });
    assert.equal(stderr, "");
    assert.deepEqual(JSON.parse(stdout), {digest});
  });
}
