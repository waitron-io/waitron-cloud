// Local targets: prebuild the existing Cloud and pinned Waitron images, then run
// TEST_CLOUD_INTEGRATION_IMAGE=sha256:… TEST_CLOUD_INTEGRATION_WAITRON_IMAGE=sha256:… node scripts/kubernetes-check.mjs
// The owner-started amazon-run.mjs invokes --amazon on its control plane after setup.
// --node-loss checks three control planes without venue images.
// --storage-loss uses the pinned private store and needs a Linux Docker host.
// --remote rehearses gateway handover on private Linux Kind; --stop-gateway-node selects machine loss.
// --outside-baseline rehearses the complete venue journey through the private tunnel.
// Add --task12 for the three 15-minute stops and interrupted backup recovery.
// --services rehearses production-mode signup, pairing and backup on private Linux Kind.
// --database-loss uses the local Cloud image to check PostgreSQL and migration startup.
// --worker-loss repeats journeys; --observer-worker-loss retains their clients through the fault.
// The loss checks need three owned nodes, 10 GiB RAM and 30 GiB disk. Use the approved shared Docker wrapper.
// Requires kind 0.31.0, kubectl 1.34.3 and Docker. Venue image builds also need Buildx.
// The database check needs curl and access to GitHub and ghcr.io for pinned dependencies.
import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {observeP1, p1SignupLimits, readP1Signals} from './p1-observer.mjs';
import {installFlux} from './kubernetes-git.mjs';
import {kindNodeImage, runKubernetesNodeLoss} from './kubernetes-node-loss.mjs';
import {runTestCloudClients, parseIntegrationJson, assertAmazonBinding} from './test-cloud-integration.mjs';
import {readRehearsalVerificationTarget} from '../deploy/test-cloud/test-fixtures/integration-verification-target.mjs';
export async function loadVerifierImage(image, kubeArgs, env, signal) {
  signal?.throwIfAborted();
  const exporter = spawn('docker', ['save', image], {env, signal, stdio: ['ignore', 'pipe', 'pipe']});
  const importer = spawn('kubectl', kubeArgs, {env, signal, stdio: ['pipe', 'pipe', 'pipe']});
  const children = [exporter, importer], exits = children.map(child => new Promise(resolve => {
    child.once('error', () => {}); child.once('close', resolve); child.stderr.resume();
  }));
  importer.stdout.resume();
  const timer = setTimeout(() => {for (const child of children) child.kill('SIGKILL');}, 180000);
  try {
    await pipeline(exporter.stdout, importer.stdin, {signal});
    assert.ok((await Promise.all(exits)).every(code => code === 0), 'kubernetes.verifier_image_load');
  } catch {throw Error('kubernetes.verifier_image_load');}
  finally {clearTimeout(timer); for (const child of children) child.kill('SIGKILL'); await Promise.all(exits);}
}

export function forwardKubernetesPod(kubeArgs, name, ports, env, forwards) {
  const child = spawn('kubectl', [...kubeArgs, 'port-forward', '--address', '127.0.0.1', 'pod/' + name,
    ...ports.map(port => ':' + port)], {env, stdio: ['ignore', 'pipe', 'pipe']});
  const closed = new Promise(resolve => child.once('close', resolve)); forwards.push({child, closed});
  return new Promise((resolve, reject) => {
    const found = {}, timer = setTimeout(() => reject(Error('kubernetes.forward_timeout')), 15000);
    child.once('error', () => {clearTimeout(timer); reject(Error('kubernetes.forward_failed'));});
    child.once('close', () => {clearTimeout(timer); reject(Error('kubernetes.forward_closed'));});
    child.stdout.on('data', part => {
      for (const match of String(part).matchAll(/127\.0\.0\.1:(\d+) -> (\d+)/g)) found[match[2]] = Number(match[1]);
      if (ports.every(port => found[port])) {clearTimeout(timer); resolve(found);}
    }); child.stderr.resume();
  });
}

export function createKubernetesVerifier({template, kube, pod, loadImage, classicImages = false, selectNode}) {
  const status = async () => (await pod('verifier')).status.containerStatuses.find(row => row.name === 'verifier').state;
  const exec = args => kube(['exec', '-i', 'pod/verifier', '-c', 'verifier', '--', ...args]);
  return {
    async start(pointId, {image, revision, holdOnNode}) {
      assert.ok(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(pointId) &&
        /^sha256:[a-f0-9]{64}$/.test(image) && /^[a-f0-9]{40}$/.test(revision), 'kubernetes.verifier_binding');
      const value = structuredClone(template), worker = value.spec.containers.find(row => row.name === 'verifier');
      if (classicImages) value.spec.containers.find(row => row.name === 'docker').args.push('--feature=containerd-snapshotter=false');
      if (value.spec.hostAliases) value.spec.hostAliases[0].ip = (await pod('cloud')).status.podIP;
      const environment = {CLOUD_INTEGRATION_POINT_ID: pointId, CLOUD_VERIFIER_IMAGE: image, CLOUD_INTEGRATION_WAITRON_REVISION: revision};
      for (const row of worker.env) if (Object.hasOwn(environment, row.name)) row.value = environment[row.name];
      await verifierDiagnostics(kube, pod);
      await kube(['delete', 'pod/verifier', '--ignore-not-found', '--wait=true', '--timeout=30s']);
      if (holdOnNode) {
        value.spec.nodeName = holdOnNode;
        worker.command[2] = 'export PATH=/run/backup-verifier:$PATH\n' + worker.command[2];
      } else if (selectNode) value.spec.nodeName = await selectNode();
      await kube(['apply', '-f', '-'], JSON.stringify(value));
      await kube(['wait', '--for=condition=Ready', 'pod/verifier', '--timeout=180s']);
      await loadImage(image);
      if (holdOnNode) {
        const wrapper = ['#!/bin/sh', 'if [ "$1" = start ] && [ "$2" = -ai ]; then',
          '  printf "%s" "$3" > /run/backup-verifier/worker-claim-held',
          '  while :; do sleep 1; done', 'fi', 'exec /usr/bin/docker "$@"', ''].join('\n');
        await exec(['node', '-e', 'require("node:fs").writeFileSync("/run/backup-verifier/docker",process.argv[1],{mode:0o700})', wrapper]);
      }
      await exec(['node', '-e', 'require("node:fs").writeFileSync("/run/backup-verifier/image-loaded","")']);
      return 'kube-verifier';
    },
    identity: async () => parseIntegrationJson(await exec(['cat', '/run/backup-verifier/verifier-controller/identity.json'])),
    placement: async () => (await pod('verifier')).spec.nodeName,
    heldChild: () => exec(['cat', '/run/backup-verifier/worker-claim-held']),
    docker: args => kube(['exec', '-i', 'pod/verifier', '-c', 'docker', '--', 'docker', ...args]),
    running: async () => Boolean((await status()).running),
    async stop() {
      await exec(['node', '-e', 'process.kill(1,"SIGTERM")']);
      await kube(['wait', '--for=jsonpath={.status.containerStatuses[?(@.name=="verifier")].state.terminated}', 'pod/verifier', '--timeout=15s']);
    },
    exitCode: async () => String((await status()).terminated?.exitCode),
  };
}

async function verifierDiagnostics(kube, pod) {
  try {
    const previous = await pod('verifier', true, true);
    if (!previous) return;
    const state = previous.status.containerStatuses.find(row => row.name === 'verifier').state;
    const reason = ['Completed', 'Error', 'OOMKilled', 'ContainerCannotRun', 'StartError'].includes(state.terminated?.reason) ? state.terminated.reason : 'OTHER';
    const exitCode = Number.isInteger(state.terminated?.exitCode) ? state.terminated.exitCode : null;
    process.stderr.write('Kubernetes verifier termination ' + JSON.stringify({reason, exitCode}) + '\n');
    process.stderr.write(await kube(['logs', 'pod/verifier', '-c', 'verifier', '--tail=100'], undefined, true) + '\n');
  } catch {process.stderr.write('Kubernetes verifier diagnostics unavailable\n');}
}

export async function loseKubernetesWorker({cluster, run, kube, manifest, onStopped}) {
  const stopped = cluster + '-worker2', replacement = cluster + '-worker';
  await run('docker', ['kill', stopped]);
  assert.equal(await run('docker', ['inspect', '--format', '{{.State.Running}}', stopped]), 'false', 'kubernetes.worker_still_running');
  onStopped?.();
  await kube(['taint', 'node', stopped, 'node.kubernetes.io/out-of-service=nodeshutdown:NoExecute']);
  await kube(['wait', '--for=delete', 'pod/' + manifest, '--timeout=180s']);
  await kube(['rollout', 'status', 'deployment/manifest', '--timeout=180s']);
  return {stopped, replacement};
}

export async function checkTask12Checkout(run, {head, tree}) {
  assert.equal(await run('git', ['status', '--porcelain']), '', 'Use a clean, committed Cloud checkout');
  for (const [key, ref, expected] of [['head', 'HEAD', head], ['tree', 'HEAD^{tree}', tree]]) {
    assert.match(expected ?? '', /^[a-f0-9]{40}$/, 'task12.source.' + key);
    assert.equal(await run('git', ['rev-parse', ref]), expected, 'task12.source.' + key);
  }
}

export function checkTask12Archive(checksum, expected) {
  assert.match(expected ?? '', /^[a-f0-9]{64}$/, 'task12.source.archiveSha256');
  assert.equal(checksum.split(/\s/, 1)[0], expected, 'task12.source.archiveSha256');
}

export function recordTask12Receipt(result, mode, source, runId, machines, resources) {
  const report = result[mode];
  const bindClaim = claim => ({...claim, runId, machineId: machines[claim.node], replacementMachineId: machines[claim.replacementNode]});
  for (const leg of report.serviceStops ?? []) {
    Object.assign(leg, {runId, machineId: machines[leg.stopped]});
    if (leg.workerClaim) leg.workerClaim = bindClaim(leg.workerClaim);
  }
  if (report.workerClaim) report.workerClaim = bindClaim(report.workerClaim);
  if (report.coldRestart) Object.assign(report.coldRestart, {runId, machineIds: Object.values(machines)});
  const failures = result.failures ?? [
    ...report.failures ?? [], ...(report.serviceStops ?? []).flatMap(leg => leg.failures ?? []),
    ...report.coldRestart?.failures ?? [],
  ];
  return {...result, source: {...source, runId, machines}, failures,
    cleanup: {created: [...report.cleanup?.created ?? [], ...resources],
      removed: [...report.cleanup?.removed ?? [], ...resources], remaining: report.cleanup?.remaining ?? []}};
}

export async function runKubernetesCheck(target = 'kind', {clients = runTestCloudClients, observer = observeP1, flux = installFlux, stopGatewayNode = false, task12 = false, stopServiceNodes = task12, prepareOutside} = {}) {
assert.ok(!stopGatewayNode || target === 'kind-remote', 'kubernetes.target');
assert.ok(!stopServiceNodes || target === 'kind-baseline', 'kubernetes.service_stop_target');
assert.ok(!task12 || stopServiceNodes, 'kubernetes.task12_requires_stops');
assert.ok(!prepareOutside || target === 'kind-remote', 'kubernetes.outside_network_target');
if (target === 'kind-node-loss') return runKubernetesNodeLoss();
if (target === 'kind-services' || target === 'kind-remote' || target === 'kind-baseline') {
  const baseline = target === 'kind-baseline', remote = target === 'kind-remote';
  const stage = baseline ? 'baseline' : remote ? 'remote' : 'services';
  const {TEST_CLOUD_INTEGRATION_IMAGE: image, TEST_CLOUD_INTEGRATION_WAITRON_IMAGE: waitronImage} = process.env;
  assert.match(image ?? '', /^sha256:[a-f0-9]{64}$/, stage + '.cloud_image_id');
  assert.match(waitronImage ?? '', /^sha256:[a-f0-9]{64}$/, stage + '.waitron_image_id');
  assert.equal(process.platform, 'linux', stage + '.requires_linux');
  let source;
  if (task12) {
    const {TEST_CLOUD_TASK12_HEAD: head, TEST_CLOUD_TASK12_TREE: tree, TEST_CLOUD_TASK12_ARCHIVE_SHA256: archiveSha256} = process.env;
    const command = promisify(execFile);
    const run = async (binary, args) => (await command(binary, args, {timeout: 30_000})).stdout.trim();
    await checkTask12Checkout(run, {head, tree});
    checkTask12Archive(await run('bash', ['-o', 'pipefail', '-c',
      'git -c tar.umask=0022 archive --format=tar "$1" | sha256sum', 'archive', head]), archiveSha256);
    source = {head, tree, archiveSha256, waitronImage};
  }
  const verificationTarget = await readRehearsalVerificationTarget();
  const {runKubernetesServices} = await import('./kubernetes-services.mjs');
  const prepare = baseline ? (await import('./kubernetes-outside.mjs')).prepareKindOutsideBaseline : prepareOutside;
  const holdMs = task12 ? 900_000 : undefined;
  const rehearse = context => runKubernetesServices({...context, image, waitronImage, verificationTarget, holdMs,
    ...(task12 && {workerClaim: true}),
    remote, stopGatewayNode, stopServiceNodes, restartAll: stopServiceNodes ? context.restartAll : undefined,
    baseline, prepareOutside: prepare});
  const result = await runKubernetesNodeLoss(remote ? {remote: rehearse} : {services: rehearse, outsideServices: baseline, holdMs});
  if (!source) return result;
  const machines = Object.fromEntries(result.nodes.map(({name, id}) => [name, id]));
  const resources = [...Object.values(machines), result.balancer].map(id => ({kind: 'container', id}));
  resources.push({kind: 'network', id: result.networkId});
  return recordTask12Receipt(result, 'services', source, result.cluster, machines, resources);
}
if (target === 'kind-storage-identity') {
  const {runStorageIdentity} = await import('./kubernetes-storage-identity.mjs');
  return runKubernetesNodeLoss({storage: runStorageIdentity});
}
if (target === 'kind-storage-loss') {
  const {runKubernetesStorage} = await import('./kubernetes-storage-proof.mjs');
  return runKubernetesNodeLoss({storage: runKubernetesStorage});
}
if (target === 'kind-database-loss') {
  const image = process.env.TEST_CLOUD_INTEGRATION_IMAGE;
  assert.match(image ?? '', /^sha256:[a-f0-9]{64}$/, 'database_loss.cloud_image_id');
  const {runKubernetesDatabase} = await import('./kubernetes-database.mjs');
  return runKubernetesNodeLoss({database: context => runKubernetesDatabase({...context, image})});
}
const amazon = typeof target === 'object' ? target : undefined;
if (amazon) assertAmazonBinding(amazon);
else assert.ok(['kind', 'kind-worker-loss', 'kind-worker-observer'].includes(target), 'kubernetes.target');
const workerLoss = target === 'kind-worker-loss', observerLoss = target === 'kind-worker-observer';
const threeNodes = workerLoss || observerLoss;
const cluster = amazon?.cluster ?? 'd620-' + randomUUID(), forwards = [];
const context = amazon?.context ?? 'kind-' + cluster;
const directory = await mkdtemp(join(tmpdir(), 'cloud-kubernetes-'));
const env = {...process.env, KUBECONFIG: amazon ? '/etc/kubernetes/admin.conf' : join(directory, 'kubeconfig')};
const tag = cluster + ':cloud', image = process.env.TEST_CLOUD_INTEGRATION_IMAGE;
let created = false, tagged = false, result;
const recentFailures = [];
let sharedVolume, observerSignals, managed, shutdownRequested = false;
const roleNodes = Object.fromEntries(['cloud', 'gateway', 'manifest', 'verifier'].map(role => [role,
  cluster + ((threeNodes || amazon) && ['manifest', 'verifier'].includes(role) ? role === 'manifest' && amazon?.phase !== 'after' ? '-worker2' : '-worker' : '-control-plane')]));
const stop = new AbortController(), shutdown = () => {shutdownRequested = true; stop.abort();};
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
async function run(binary, args, input, cleanup = false, requestSignal) {
  if (!cleanup) stop.signal.throwIfAborted();
  const started = performance.now(), processTimeoutMs = 180000;
  return new Promise((resolve, reject) => {
    const child = execFile(binary, args, {env, timeout: processTimeoutMs, maxBuffer: 2 * 1024 * 1024,
      ...(cleanup ? {} : {signal: AbortSignal.any([stop.signal, requestSignal].filter(Boolean))})}, (error, stdout, stderr) => {
        if (!error) return resolve(stdout.trim());
        const command = args[0] === '--context' ? args.slice(4) : args;
        // Only wait arguments are diagnostic selectors; other commands can carry private input.
        const wait = command[0] === 'wait' ? command.slice(1) : null;
        const failure = Error('kubernetes.command_failed:' + binary + ':' + command[0]);
        failure.diagnostic = {stage: binary + ':' + command[0],
          target: amazon ? 'amazon' : 'kind', phase: amazon?.phase ?? null, wait,
          exitCode: typeof error.code === 'number' ? error.code : null, signal: error.signal ?? null,
          exception: error.name, errorCode: typeof error.code === 'string' ? error.code : null,
          processTimeoutMs, elapsedMs: Math.round(performance.now() - started),
          stderr: stderr.slice(-8192), stderrTruncated: stderr.length > 8192};
        recentFailures.push(failure.diagnostic);
        if (recentFailures.length > 2) recentFailures.shift();
        reject(failure);
      });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
const kube = (args, input, cleanup = false, requestSignal) => run('kubectl', ['--context', context, '--namespace', 'default', ...args], input, cleanup, requestSignal);
const pod = async (role, cleanup = false, optional = false) => {
  const rows = JSON.parse(await kube(['get', 'pods', '-l', 'app=' + role, '-o', 'json'], undefined, cleanup)).items;
  if (optional && rows.length === 0) return;
  assert.equal(rows.length, 1, 'kubernetes.replica_count');
  assert.equal(rows[0].spec.nodeName, roleNodes[role], 'kubernetes.node_binding');
  return rows[0];
};
const exec = async (role, args, input, requestSignal) => kube(['exec', '-i', (await pod(role === 'account' ? 'cloud' : role)).metadata.name,
  '-c', role, '--', ...args], input, false, requestSignal);
async function forward(role, ports) {
  const name = (await pod(role)).metadata.name;
  return forwardKubernetesPod(['--context', context, '--namespace', 'default'], name, ports, env, forwards);
}
try {
  assert.match(image ?? '', /^sha256:[a-f0-9]{64}$/);
  assert.match(process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE ?? '', /^sha256:[a-f0-9]{64}$/);
  if (!amazon) assert.match(await run('kind', ['version']), /v0\.31\.0/);
  assert.equal(JSON.parse(await run('kubectl', ['version', '--client', '-o', 'json'])).clientVersion.gitVersion, 'v1.34.3');
  await run('docker', ['tag', image, tag]); tagged = !amazon;
  if (!amazon) {
  created = true;
  process.stderr.write('Creating owned local Kubernetes cluster\n');
  let shared;
  if (threeNodes) {
    sharedVolume = cluster + '-config';
    await run('docker', ['volume', 'create', '--label', 'cloud.campaign=D618', '--label', 'cloud.d618.run=' + cluster, sharedVolume]);
    process.stderr.write('Owned D618 shared volume ' + sharedVolume + '\n');
    shared = await run('docker', ['volume', 'inspect', '--format', '{{.Mountpoint}}', sharedVolume]);
  }
  const configuration = {kind: 'Cluster', apiVersion: 'kind.x-k8s.io/v1alpha4', nodes: ['control-plane', 'worker', 'worker'].map(role => ({role,
    extraMounts: [{hostPath: shared, containerPath: '/var/local/d620-config'}]}))};
  await run('kind', ['create', 'cluster', '--name', cluster, '--image', kindNodeImage, '--wait', '120s',
    ...(threeNodes ? ['--config', '-'] : [])], threeNodes ? JSON.stringify(configuration) : undefined);
  if (threeNodes) {
    await kube(['taint', 'node', cluster + '-control-plane', 'node-role.kubernetes.io/control-plane:NoSchedule-']);
    for (const node of [cluster + '-control-plane', cluster + '-worker', cluster + '-worker2']) {
      await run('docker', ['exec', node, 'sh', '-ec', 'cd /var/local/d620-config; chmod 700 .; umask 077; printf shared > mount-check; test "$(stat -c %a mount-check)" = 600; test "$(cat mount-check)" = shared; mv mount-check mount-renamed; rm mount-renamed']);
    }
  }
  await run('kind', ['load', 'docker-image', '--name', cluster, tag]);
  }
  const address = amazon?.address ?? JSON.parse(await run('docker', ['inspect', cluster + '-control-plane']))[0].NetworkSettings.Networks.kind.IPAddress;
  assert.match(address, /^(?:\d{1,3}\.){3}\d{1,3}$/);
  const manifest = JSON.parse((await readFile(new URL('../deploy/kubernetes/local-checks.yaml', import.meta.url), 'utf8')).replaceAll('CLOUD_IMAGE', tag));
  const verifierTemplate = manifest.items.find(item => item.metadata.name === 'verifier');
  if (threeNodes || amazon) for (const item of manifest.items.filter(row => ['Pod', 'Deployment'].includes(row.kind))) {
    const spec = item.kind === 'Pod' ? item.spec : item.spec.template.spec;
    if (item.kind === 'Pod') spec.nodeSelector = {'kubernetes.io/hostname': roleNodes[item.metadata.name]};
    else spec.affinity = {nodeAffinity: {
      requiredDuringSchedulingIgnoredDuringExecution: {nodeSelectorTerms: [{matchExpressions: [{key: 'kubernetes.io/hostname', operator: 'In', values: [cluster + '-worker', cluster + '-worker2']}]}]},
      preferredDuringSchedulingIgnoredDuringExecution: [{weight: 100, preference: {matchExpressions: [{key: 'kubernetes.io/hostname', operator: 'In', values: [cluster + '-worker2']}]}}],
    }};
  }
  const signupLimits = observerLoss || amazon?.observer ? p1SignupLimits(env.CLOUD_SIGNUP_LIMITS) : undefined;
  const signupSetting = signupLimits ? JSON.stringify(signupLimits) : env.CLOUD_SIGNUP_LIMITS;
  if (signupSetting !== undefined) {
    const account = manifest.items.find(item => item.metadata.name === 'cloud').spec.containers.find(container => container.name === 'account');
    account.env.push({name: 'CLOUD_SIGNUP_LIMITS', value: signupSetting});
  }
  if (observerLoss || amazon?.observer) {
    // The remote source archive runs without installed package dependencies.
    const emailLimit = {limit: 1000, windowSeconds: 300};
    const emailLoginPolicy = {loginLifetimeMs: 300000, pendingLifetimeMs: 300000, challengeAttempts: 10, enrolmentAttempts: 10,
      loginAccount: emailLimit, completeIp: emailLimit, completeAccount: emailLimit, completeChallenge: emailLimit, manageIp: emailLimit, manageAccount: emailLimit};
    const account = manifest.items.find(item => item.metadata.name === 'cloud').spec.containers.find(container => container.name === 'account');
    account.env.push({name: 'CLOUD_FACTOR_POLICY', value: JSON.stringify(emailLoginPolicy)});
  }
  manifest.items = manifest.items.filter(item => item !== verifierTemplate);
  const proxy = (await readFile(new URL('../deploy/test-cloud/proxy.cfg', import.meta.url), 'utf8'))
    .replace('bind :3000', 'bind :3443').replace('server account account:3000', 'server account 127.0.0.1:3000');
  manifest.items.push({apiVersion: 'v1', kind: 'ConfigMap', metadata: {name: 'proxy'}, data: {'proxy.cfg': proxy}});
  // Initial placement must reach the host that will stop, while affinity still permits replacement.
  if (threeNodes || amazon?.phase === 'before') await kube(['cordon', cluster + '-worker']);
  const deployment=manifest.items.find(item=>item.kind==='Deployment'&&item.metadata.name==='manifest');
  if(amazon?.observer)manifest.items=manifest.items.filter(item=>item!==deployment);
  await kube(['apply', '-f', '-'], JSON.stringify(manifest));
  if(amazon?.observer)managed=await flux({name:cluster,image:process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE,
    run,kube,deployment,signal:stop.signal});
  await kube(['wait', '--for=condition=Ready', 'pod/cloud', '--timeout=180s']);
  await kube(['rollout', 'status', 'deployment/manifest', '--timeout=120s']);
  await kube(['wait', '--for=condition=Ready', 'pod/gateway', '--timeout=120s']);
  await pod('manifest');
  if (threeNodes || amazon?.phase === 'before') await kube(['uncordon', cluster + '-worker']);
  const core = await pod('cloud');
  assert.ok(core.spec.containers.filter(row => row.name !== 'mailpit').every(row => row.image === tag), 'kubernetes.image_binding');
  const ports = await forward('cloud', [3443, 8025]), gatewayPorts = await forward('gateway', [443]);
  const ca = await exec('account', ['cat', '/run/local-stack/lan/ca.pem']);
  const remote = {gatewayIp: address, port: gatewayPorts[443], worker: async action => {
    if (action === 'time') return (await pod('manifest')).status.containerStatuses[0].state.running.startedAt;
    assert.ok(['stop', 'start'].includes(action));
    await kube(['scale', 'deployment/manifest', '--replicas=' + (action === 'stop' ? 0 : 1)]);
    if (action === 'stop') await kube(['wait', '--for=delete', 'pod', '-l', 'app=manifest', '--timeout=30s']);
    else await kube(['rollout', 'status', 'deployment/manifest', '--timeout=60s']);
  }};
  process.stderr.write('Running native signup, pairing and remote-access journey against Kubernetes\n');
  const verifier = createKubernetesVerifier({template: verifierTemplate, kube, pod, classicImages: Boolean(amazon),
    loadImage: id => loadVerifierImage(id, ['--context', context, '--namespace', 'default', 'exec', '-i',
      'pod/verifier', '-c', 'docker', '--', 'docker', 'load'], env, stop.signal)});
  let observe, loss, stoppedAt, offBeforeSecondMs;
  if (amazon?.observer) {
    observerSignals = readP1Signals(process.stdin);
    observerSignals.replacement.then(() => {roleNodes.manifest = cluster + '-worker';}).catch(() => {});
    observe = async (probes, checkBudget) => {
      try {return await observer({probes, signal: stop.signal,
        reconcile: managed.reconcile,
        ready: () => {checkBudget(); process.stdout.write('P1_READY\n');},
        stopped: () => observerSignals.stopped, replacement: () => observerSignals.replacement});}
      catch (error) {stop.abort(error); throw error;}
    };
  }
  if (observerLoss) observe = async (probes, checkBudget) => {
    const stopped = Promise.withResolvers(), replacement = Promise.withResolvers();
    stopped.promise.catch(() => {}); replacement.promise.catch(() => {});
    const manifest = (await pod('manifest')).metadata.name;
    let fault;
    try {return await observer({probes, signal: stop.signal,
      ready: () => {
        checkBudget();
        fault = loseKubernetesWorker({cluster, run, kube, manifest, onStopped: () => stopped.resolve()})
          .then(value => {loss = value; roleNodes.manifest = value.replacement; replacement.resolve();}, error => {stopped.reject(error); replacement.reject(error);});
      }, stopped: () => stopped.promise, replacement: () => replacement.promise});}
    catch (error) {stop.abort(error); throw error;}
    finally {await fault;}
  };
  const journeys = [];
  for (let journey = 0; journey < (workerLoss ? 2 : 1); journey++) {
  result = await clients({image, waitronImage: process.env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE, freeRemote: true, paidRemote: true, paidVerification: true,
    kubernetes: {cluster, namespace: 'default', account: 'kube-account', ca, network: amazon ? cluster : 'kind', proxyIp: address, ...(amazon ? {amazon} : {}),
      port: ports[3443], mailPort: ports[8025], exec, remote, verifier, signupRequestsPerHour: signupLimits?.requestsPerHour,
      ...(observe ? {observe} : {})}});
  journeys.push(result);
  if (workerLoss && journey === 0) {
    const manifest = (await pod('manifest')).metadata.name;
    loss = await loseKubernetesWorker({cluster, run, kube, manifest}); stoppedAt = Date.now();
    roleNodes.manifest = loss.replacement;
    await pod('manifest');
    process.stderr.write('Keeping owned manifest host off for 900 seconds before repeating both journeys\n');
    await delay(900000, undefined, {signal: stop.signal}); offBeforeSecondMs = Date.now() - stoppedAt;
  }
  }
  if (threeNodes) {
    const runningAfterSecond = await run('docker', ['inspect', '--format', '{{.State.Running}}', loss.stopped]);
    assert.equal(runningAfterSecond, 'false', 'kubernetes.worker_restarted');
    if (workerLoss) result = {journeys, workerLoss: {...loss, offBeforeSecondMs, runningAfterSecond: false}, kubernetes: {cluster, namespace: 'default'}};
    else result.workerLoss = {...loss, runningAfterSecond: false};
  }
} catch (error) {
  for (const diagnostic of recentFailures) if (diagnostic !== error.diagnostic) process.stderr.write('Earlier Kubernetes command failure ' + JSON.stringify(diagnostic) + '\n');
  if (error.diagnostic) {
    process.stderr.write('Kubernetes command failure ' + JSON.stringify(error.diagnostic) + '\n');
    delete error.diagnostic;
  }
  const probeFailure = !shutdownRequested && stop.signal.aborted && stop.signal.reason === error;
  if ((created || amazon) && (!stop.signal.aborted || probeFailure)) {
    for (const resource of ['pods', 'events', 'nodes']) {
      try {
        const output = await kube(['get', resource, '--request-timeout=5s', ...(resource === 'events' ? ['--sort-by=.lastTimestamp'] : ['-o', 'wide'])], undefined, probeFailure);
        process.stderr.write('Kubernetes failure ' + resource + ' ' + output.slice(-16384) + '\n');
      } catch {}
    }
    try {
      const value=JSON.parse(await kube(['get','pod/cloud','-o','json','--request-timeout=5s'],undefined,probeFailure));
      const storage=value.status?.containerStatuses?.find(row=>row.name==='storage');
      const state=value=>value?.terminated?{exitCode:value.terminated.exitCode,signal:value.terminated.signal??null,reason:['Completed','Error','OOMKilled','ContainerCannotRun','StartError'].includes(value.terminated.reason)?value.terminated.reason:'OTHER'}:value?.running?{running:true}:{waitingReason:value?.waiting?.reason==='CrashLoopBackOff'?'CrashLoopBackOff':'OTHER'};
      process.stderr.write('Kubernetes failure storage-state '+JSON.stringify({node:value.spec?.nodeName??null,restarts:storage?.restartCount??null,current:state(storage?.state),previous:state(storage?.lastState)})+'\n');
    } catch {}
    try {
      const source='const fs=require("node:fs/promises"),crypto=require("node:crypto"),p="/run/local-stack/storage-authority/.controller.lock";Promise.all([fs.stat(p),fs.readFile(p)]).then(([s,v])=>console.log(JSON.stringify({ageMs:Math.max(0,Date.now()-s.mtimeMs),ownerSha256:crypto.createHash("sha256").update(v).digest("hex")}))).catch(e=>console.log(JSON.stringify({errorCode:/^[A-Z0-9_]{1,64}$/.test(e.code??"")?e.code:null})));';
      const output=await kube(['exec','pod/cloud','-c','account','--request-timeout=5s','--','node','-e',source],undefined,probeFailure);
      process.stderr.write('Kubernetes failure storage-lease '+output.slice(-1024)+'\n');
    } catch {}
    for (const previous of [false, true]) {
      try {
        const output = await kube(['logs', 'pod/cloud', '-c', 'storage', '--tail=100', '--limit-bytes=16384', '--request-timeout=5s', ...(previous ? ['--previous'] : [])], undefined, probeFailure);
        process.stderr.write('Kubernetes failure storage-' + (previous ? 'previous' : 'current') + ' ' + output.slice(-16384) + '\n');
      } catch {}
    }
  }
  throw error;
} finally {
  observerSignals?.close();
  if (created || amazon) await verifierDiagnostics(kube, pod);
  for (const {child, closed} of forwards) {child.kill('SIGKILL'); await closed;}
  try {
    if(managed)await managed.close();
    if (created) {
      await run('kind', ['delete', 'cluster', '--name', cluster], undefined, true);
      assert.equal(await run('docker', ['ps', '-aq', '--filter', 'label=io.x-k8s.kind.cluster=' + cluster], undefined, true), '', 'kubernetes.node_remains');
      if (result) result.kubernetes.removed = true;
    }
  } finally {
    if (sharedVolume) {
      const owned = await run('docker', ['volume', 'ls', '--filter', 'label=cloud.d618.run=' + cluster, '--filter', 'name=' + sharedVolume, '--format', '{{.Name}}'], undefined, true);
      if (owned.split('\n').includes(sharedVolume)) await run('docker', ['volume', 'rm', sharedVolume], undefined, true);
      if (result) result.kubernetes.volumeRemoved = true;
    }
    if (tagged) await run('docker', ['image', 'rm', tag], undefined, true);
    await rm(directory, {recursive: true, force: true});
    process.removeListener('SIGINT', shutdown); process.removeListener('SIGTERM', shutdown);
  }
}
return result;
}

async function runKubernetesCli() {
  const [mode, file, ...extra] = process.argv.slice(2);
  const localTargets = new Map([['--worker-loss', 'kind-worker-loss'], ['--observer-worker-loss', 'kind-worker-observer'],
    ['--node-loss', 'kind-node-loss'], ['--database-loss', 'kind-database-loss'], ['--storage-loss', 'kind-storage-loss'],
    ['--storage-identity', 'kind-storage-identity'], ['--services', 'kind-services'], ['--remote', 'kind-remote'],
    ['--outside-baseline', 'kind-baseline']]);
  const stopGatewayNode = mode === '--remote' && file === '--stop-gateway-node';
  const task12 = mode === '--outside-baseline' && file === '--task12';
  const target = extra.length ? undefined : file !== undefined && !stopGatewayNode && !task12 ?
    mode === '--amazon' && JSON.parse(await readFile(file, 'utf8')) : mode === undefined ? 'kind' : localTargets.get(mode);
  assert.ok(target, 'kubernetes.target');
  try {process.stdout.write(JSON.stringify(await runKubernetesCheck(target, {stopGatewayNode, task12})) + '\n');}
  catch (error) {
    if (error.diagnostic) {process.stderr.write('Kubernetes command failure ' + JSON.stringify(error.diagnostic) + '\n'); delete error.diagnostic;}
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The services rehearsal imports the verifier from this module.
  runKubernetesCli().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
