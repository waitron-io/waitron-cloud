import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { scheduler } from 'node:timers/promises';
import { verificationInput } from '../packages/backups/src/verification-transport.ts';
import { readBackupVerificationResult } from '../packages/backups/src/verification-protocol.ts';

const [kubeconfig, cluster, captureImage, verifierImage, ...extra] = process.argv.slice(2);
assert(kubeconfig && /^d115-backup-[a-z0-9]+$/.test(cluster) && captureImage && verifierImage && !extra.length,
  'Use a fresh d115-backup-* kind cell and supply its kubeconfig, capture image and verifier image');
const worker = `${cluster}-worker`;
const cell = 'waitron-cloud-es';
const venue = 'hosted-venue-local';
const ns = 'd115-backup-verify';
const volume = `${cluster}-copy-${randomUUID()}`;
const state = '/var/lib/waitron/state';
const revision = 'cd3ae745c950964e2c6cf6fb8c4ef36ea619da59';
const legalName = 'Sandbox D115 local SL';
const docker = (args, input) => command('docker', args, input);
const k = (args, input) => command('kubectl', ['--kubeconfig', kubeconfig, '--request-timeout=330s', ...args], input);
const json = bytes => JSON.parse(bytes.toString());
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function command(file, args, input, expected = 0) {
  const result = spawnSync(file, args, { input, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: 128 * 1024 ** 2, timeout: 350_000 });
  if (result.error || result.status !== expected) {
    throw new Error(`${file}: ${result.error?.code ?? result.signal ?? `exit ${result.status}`} (expected ${expected})`);
  }
  return result.stdout;
}
const capture = String.raw`
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { openVenueDatabase } from '@waitron/db';
import { ALL_MODULES } from '@waitron/composition';
import { establishNodeSigningKey, loadKeyRing, sealingPublicKey } from '@waitron/credentials';
import { parseEnvFile } from './src/env-file.ts';
import { mintMasterKey } from './src/testing/master-key.ts';
import { HELD_MASTER_KEY } from './src/testing/recovery-key.ts';
import { createSealedStateRefresher } from './src/sealed-state.ts';
import { runCloudArchive } from './src/testing/cloud-archive.ts';
const [sourceNodeId, legalName] = process.argv.slice(2);
const stateDir = '/copy';
const store = await openVenueDatabase(stateDir + '/venue');
try {
  const { venue: db, node } = store;
  const trading = parseEnvFile(await readFile(stateDir + '/trading.env', 'utf8'));
  assert(trading.WAITRON_NODE_ID === sourceNodeId);
  assert(db.get('select legal_name from taxpayer').legal_name === legalName);
  await mintMasterKey(db, { bytes: HELD_MASTER_KEY });
  const ring = loadKeyRing(parseEnvFile(await readFile(stateDir + '/secrets.env', 'utf8')));
  await establishNodeSigningKey(db, node, ring, sourceNodeId);
  await writeFile(stateDir + '/backup.env', 'WAITRON_BACKUP_RECOVERY_KEY=synthetic-box-backup-key\n', { mode: 0o600 });
  const deps = { db, node, modules: ALL_MODULES, environment: 'preproduction', stateDir, venueDir: stateDir + '/venue' };
  const now = () => new Date();
  const refresher = createSealedStateRefresher({ ...deps, nodeId: sourceNodeId, resolvers: {}, now,
    readSealingKey: async () => sealingPublicKey(HELD_MASTER_KEY), log: () => {}, status: { failedSince: null, errorCode: null } });
  assert.equal(await refresher.refresh(), 'sealed');
  const secret = randomBytes(32).toString('base64url');
  await runCloudArchive({ ...deps, sourceNodeId }, secret, now(), AbortSignal.timeout(90_000), async (grant, file, metadata) => {
    assert(metadata.sourceNodeId === sourceNodeId);
    process.stdout.write(JSON.stringify({ id: grant.id, venueId: grant.venueId, installationId: grant.installationId,
      keyVersion: grant.keyVersion, secret, metadata, encrypted: (await readFile(file)).toString('base64') }));
  });
} finally { await store.close(); }
`;
const storage = String.raw`
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Agent } from 'node:https';
import { createRequire } from 'node:module';
import { buffer } from 'node:stream/consumers';
import { testStorageOptions } from './deploy/test-cloud/service-runtime.mjs';
import { openStorageAuthority } from './deploy/test-cloud/storage-authority.mjs';
import { BackupObjects } from './packages/backups/src/storage.ts';
const { S3Client, CreateBucketCommand } = createRequire(new URL('./packages/backups/package.json', import.meta.url))('@aws-sdk/client-s3');
const [venueId, id] = process.argv.slice(1);
const options = await testStorageOptions({ directory: '/run/local-stack', mode: 'existing' });
const bucket = 'd115-' + randomUUID();
const location = { endpoint: options.endpoint, region: options.region, bucket };
const admin = new S3Client({ ...location, credentials: options.admin, forcePathStyle: true, requestHandler: { httpsAgent: new Agent({ ca: options.ca }) } });
await admin.send(new CreateBucketCommand({ Bucket: bucket }), { abortSignal: AbortSignal.timeout(10_000) });
admin.destroy();
const authority = await openStorageAuthority({ ...options, policyMode: 'existing' });
async function scoped(venueId) {
  const input = { venueId, location, prefix: 'streams/' + venueId + '/' };
  const grants = await authority.provision(input);
  const reader = await authority.reader({ ...input, reference: grants.readerReference });
  return { ...input, read: new BackupObjects(location, reader, options.ca), write: new BackupObjects(location, grants.writerCredentials, options.ca) };
}
const a = await scoped(venueId), b = await scoped(randomUUID());
const known = Buffer.from('second synthetic venue');
const aKey = a.prefix + id, bKey = b.prefix + 'known', unused = b.prefix + 'unused';
await a.write.put(aKey, await buffer(process.stdin));
await b.write.put(bKey, known);
const denied = error => error.name === 'AccessDenied' && error.$metadata?.httpStatusCode === 403;
await assert.rejects(a.read.read(bKey), denied);
assert((await b.read.read(bKey)).equals(known));
await assert.rejects(a.write.put(unused, known), denied);
await b.write.put(unused, known);
console.error('Both cross-prefix requests returned 403 AccessDenied, with successful controls');
process.stdout.write(await a.read.read(aKey));
`;
const probe = `const s=require('node:net').connect(8333,process.argv[1]);
  s.setTimeout(3000);s.on('connect',()=>{s.destroy()});
  s.on('timeout',()=>{process.exitCode=2;s.destroy()});s.on('error',()=>{process.exitCode=3});`;

let namespaceCreated = false;
let volumeCreated = false;
let passed = false;
function cleanup() {
  try {
    if (volumeCreated) {
      docker(['volume', 'rm', volume]);
      volumeCreated = false;
    }
  } finally {
    if (namespaceCreated) {
      k(['delete', 'namespace', ns, '--timeout=90s']);
      namespaceCreated = false;
    }
  }
}
for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => { try { cleanup(); } finally { process.exit(exitCode); } });
}
try {
  const context = k(['config', 'current-context']).toString().trim();
  assert.equal(context, `kind-${cluster}`);
  assert.equal(docker(['inspect', '-f', '{{index .Config.Labels "io.x-k8s.kind.cluster"}}', worker]).toString().trim(), cluster);
  for (const [kind, name, container] of [['pod', 'cloud', 'storage'], ['deployment', 'account', 'account']]) {
    const spec = json(k(['-n', cell, 'get', kind, name, '-o', 'json'])).spec;
    assert.equal((spec.template?.spec ?? spec).containers.find(c => c.name === container).env.find(e => e.name === 'CLOUD_TEST_SERVICE_PLANS').value, '0');
  }
  const target = json(docker(['run', '--rm', '--network=none', '--entrypoint=cat', verifierImage, '/verifier/target.json']));
  assert.equal(target.runtime.revision, revision);
  const captureTarget = docker(['run', '--rm', '--network=none', '--entrypoint=node', captureImage, '--input-type=module', '-e',
    'import { currentBackupVerificationTarget } from "/waitron/apps/server/dist/backup-verification.js"; console.log(JSON.stringify(currentBackupVerificationTarget()));']);
  assert.deepEqual(json(captureTarget), target);
  const loadedImage = verifierImage.includes('/') ? verifierImage : `docker.io/library/${verifierImage}`;
  const imageId = json(docker(['exec', worker, 'crictl', 'inspecti', loadedImage])).status.id;
  assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
  assert.equal(json(k(['-n', venue, 'get', 'pod', 'venue-0', '-o', 'json'])).spec.containers[0].image, `waitron-local:${revision}`);
  const identity = k(['-n', venue, 'exec', 'venue-0', '--', 'node', '-e', String.raw`const fs=require('node:fs');
    const db=new (require('node:sqlite').DatabaseSync)('${state}/venue/venue.db',{readOnly:true});
    console.log(JSON.stringify({legalName:db.prepare('select legal_name from taxpayer').get().legal_name,
      nodeId:fs.readFileSync('${state}/trading.env','utf8').match(/^WAITRON_NODE_ID=(\S+)/m)?.[1]}));`]);
  const hosted = json(identity);
  assert(hosted.legalName === legalName && hosted.nodeId, 'Expected the synthetic hosted demo');
  const pv = json(k(['-n', venue, 'get', 'pvc', 'state-venue-0', '-o', 'json'])).spec.volumeName;
  const disk = json(k(['get', 'pv', pv, '-o', 'json'])).spec;
  assert.equal(disk.claimRef.namespace, venue);
  await scheduler.yield();
  k(['-n', venue, 'scale', 'statefulset/venue', '--replicas=0']);
  k(['-n', venue, 'wait', '--for=delete', 'pod/venue-0', '--timeout=90s']);
  console.log('Hosted demo stopped with its original claim');
  console.log(`Private copy volume ${volume}`);
  docker(['volume', 'create', volume]);
  volumeCreated = true;
  const copy = ['--rm', '-i', '--network=none', '--mount', `type=volume,src=${volume},dst=/copy`];
  docker(['run', ...copy, '--entrypoint=tar', captureImage, '-xpf', '-', '--numeric-owner', '-C', '/copy'],
    docker(['exec', worker, 'tar', '-cpf', '-', '-C', disk.hostPath?.path ?? disk.local.path, '.']));
  await scheduler.yield();
  const captured = json(docker(['run', ...copy, '--user=10001:10001', '-w', '/waitron/apps/server', '--entrypoint=node',
    captureImage, '--import', 'tsx', '--input-type=module', '-', hosted.nodeId, legalName], capture));
  docker(['volume', 'rm', volume]);
  volumeCreated = false;
  const { metadata, id, venueId, installationId, keyVersion, secret } = captured;
  const original = Buffer.from(captured.encrypted, 'base64');
  delete captured.encrypted;
  assert(original.length > 0 && original.length === metadata.size && hash(original) === metadata.digest);
  console.log(`Captured ${metadata.size} encrypted bytes as UID 10001 from ${hosted.legalName}`);
  await scheduler.yield();
  const archive = k(['-n', cell, 'exec', '-i', 'cloud', '-c', 'storage', '--', 'node', '--input-type=module', '-e', storage, venueId, id], original);
  original.fill(0);
  assert(archive.length === metadata.size && hash(archive) === metadata.digest, 'Stored archive differs from capture');
  console.log(`Retrieved ${archive.length} bytes from storage with matching SHA-256 ${metadata.digest}`);
  await scheduler.yield();

  const endpoint = json(k(['-n', cell, 'get', 'pod', 'cloud', '-o', 'json'])).status.podIP;
  k(['-n', cell, 'exec', 'venue-client', '--', 'node', '-e', probe, endpoint]);
  k(['create', 'namespace', ns]);
  namespaceCreated = true;
  k(['apply', '-f', '-'], JSON.stringify({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy',
    metadata: { namespace: ns, name: 'deny-all' }, spec: { podSelector: {}, policyTypes: ['Ingress', 'Egress'] } }));
  const backupKey = { version: keyVersion, reference: `cloud-backup:${venueId}:${keyVersion}` };
  for (const [name, status, reason] of [['restore', 'passed', 'none'], ['corrupt', 'invalid', 'archive_digest_mismatch']]) {
    k(['create', '-f', '-'], JSON.stringify({ apiVersion: 'v1', kind: 'Pod', metadata: { namespace: ns, name },
      spec: { nodeName: worker, runtimeClassName: 'runsc', restartPolicy: 'Never', automountServiceAccountToken: false,
        enableServiceLinks: false, securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000 },
        volumes: [{ name: 'scratch', emptyDir: { sizeLimit: '256Mi' } }],
        containers: [{ name: 'verifier', image: verifierImage, imagePullPolicy: 'Never', command: ['sleep', '900'],
          securityContext: { readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
          resources: { limits: { cpu: '1', memory: '1024Mi' } }, volumeMounts: [{ name: 'scratch', mountPath: '/scratch' }] }] } }));
    k(['-n', ns, 'wait', '--for=condition=Ready', `pod/${name}`, '--timeout=120s']);
    const imageRef = json(k(['-n', ns, 'get', 'pod', name, '-o', 'json'])).status.containerStatuses[0].imageID;
    assert.equal(json(docker(['exec', worker, 'crictl', 'inspecti', imageRef])).status.id, imageId);
    command('kubectl', ['--kubeconfig', kubeconfig, '-n', ns, 'exec', name, '--', 'node', '-e', probe, endpoint], undefined, 2);
    console.log(`${name} pod uses ${imageId} and times out reaching the live cell endpoint`);
    const deadline = Date.now() + 300_000;
    const request = { protocol: 'backup-data-restore/v1', captureId: id, pointId: id, venueId,
      sourceInstallationId: installationId, sourceNodeId: metadata.sourceNodeId, capturedAt: metadata.capturedAt,
      archive: { sha256: metadata.digest, bytes: metadata.size, manifestVersion: 1, environment: 'preproduction', modules: metadata.modules },
      backupKey, target, verifierImage: `${verifierImage.split('@')[0].replace(/:[^/:]+$/, '')}@${imageId}`,
      attempt: { jobId: randomUUID(), number: 1, claimId: randomUUID(), controllerScope: cluster,
        childToken: randomUUID(), deadline: new Date(deadline).toISOString() } };
    if (name === 'corrupt') archive[archive.length - 1] ^= 1;
    const chunks = await Array.fromAsync(verificationInput(request, { ...backupKey, secret }, Readable.from([archive])));
    const output = k(['-n', ns, 'exec', '-i', name, '--', 'env', `CLOUD_VERIFIER_WORK_CUTOFF=${deadline - 30_000}`,
      'node', '/verifier/container-entry.mjs', '--bound'], Buffer.concat(chunks));
    const result = readBackupVerificationResult(output.toString(), request);
    assert.deepEqual([result.status, result.reason, result.activation], [status, reason, 'not_attempted']);
    assert.deepEqual(result.measuredArchive, { sha256: hash(archive), bytes: metadata.size });
    console.log(`${name}: ${result.status}/${result.reason}, activation ${result.activation}, ${result.modules.length} module results`);
    k(['-n', ns, 'delete', 'pod', name, '--timeout=60s']);
  }
  k(['-n', cell, 'exec', 'venue-client', '--', 'node', '-e', probe, endpoint]);
  passed = true;
} finally {
  try {
    cleanup();
  } catch (error) {
    if (passed) throw error;
    console.error(`Cleanup failed: ${error.message}`);
  }
}
