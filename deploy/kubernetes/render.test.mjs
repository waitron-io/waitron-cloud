import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderDeployment } from './render.mjs';

const infrastructure = { version: 1, scope: 'country', country: 'es', cells: { 'es-01': {} } };
const runtime = `registry.example.test/waitron-cloud/runtime@sha256:${'a'.repeat(64)}`;
const verifier = `registry.example.test/waitron-cloud/backup-verifier@sha256:${'b'.repeat(64)}`;
const release = { version: 1, images: {
  api: runtime, portal: runtime, 'registration-worker': runtime, 'backup-worker': runtime,
  'backup-verifier': verifier, 'remote-gateway': runtime, 'remote-reconciler': runtime, 'monitor-worker': runtime,
} };

test('the Spain handoff yields a stable file with all pinned release images', () => {
  const result = renderDeployment(infrastructure, release);
  const reordered = Object.fromEntries(Object.entries(release.images).reverse());
  assert.deepEqual(result, renderDeployment(infrastructure, { ...release, images: reordered }));
  assert.deepEqual(result.files.map(file => file.path), ['release.json', 'schema.yaml', 'country.yaml']);
  assert.deepEqual(JSON.parse(result.files[0].contents), release);
  assert.match(result.treeDigest, /^[a-f0-9]{64}$/);
  const changed = { ...release, images: { ...release.images, 'backup-verifier': runtime } };
  assert.notEqual(renderDeployment(infrastructure, changed).treeDigest, result.treeDigest);
});

test('the renderer refuses non-Spain and unselected handoffs', () => {
  for (const change of [
    { version: 2 }, { scope: 'global' }, { country: 'de' },
    { cells: { 'es-02': {} } }, { cells: { 'es-01': {}, 'es-02': {} } },
  ]) {
    assert.throws(() => renderDeployment({ ...infrastructure, ...change }, release), /es-01 infrastructure/);
  }
});

test('the renderer refuses a release without an exact pinned image map', () => {
  const { 'backup-verifier': omitted, ...incomplete } = release.images;
  for (const images of [
    incomplete, { ...incomplete, replacement: omitted },
    { ...release.images, 'backup-verifier': [verifier] },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test/', '') },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test', 'localhost:5000') },
    { ...release.images, 'backup-verifier': verifier.replace('registry.example.test', 'reg-.example-') },
    { ...release.images, 'backup-verifier': 'registry.example.test/waitron-cloud/verifier:latest' },
    { ...release.images, 'backup-verifier': verifier.replace('/backup-verifier', '//backup-verifier') },
    { ...release.images, portal: verifier },
  ]) {
    assert.throws(() => renderDeployment(infrastructure, { version: 1, images }), /Invalid release images/);
  }
  assert.throws(() => renderDeployment(infrastructure, { ...release, version: 2 }), /Invalid release images/);
  assert.throws(() => renderDeployment(infrastructure, { ...release, config: 'unexpected' }), /Invalid release images/);
});

test('the Spain manifests start the existing commands with their release pins and place replicas across zones', () => {
  const distinctRelease = { ...release, images: Object.fromEntries(Object.entries(release.images)
    .map(([role, image]) => [role, role === 'portal' ? runtime : image.replace('/runtime@', `/${role === 'api' ? 'runtime' : role}@`)])) };
  const { files } = renderDeployment(infrastructure, distinctRelease);
  const country = files.find(file => file.path === 'country.yaml');
  assert.ok(country, 'the render must include country workloads');
  const { items } = JSON.parse(country.contents);
  assert.deepEqual(items.map(item => item.metadata.name), ['account', 'email', 'usage', 'monitor', 'probe', 'remote-worker', 'remote-gateway']);

  const expected = [
    [3, 'api', ['node', 'packages/account-http/src/server-cli.ts']],
    [2, 'registration-worker', ['node', 'packages/registration/src/email-worker-cli.ts']],
    [2, 'registration-worker', ['node', 'packages/registration/src/usage-reconcile-cli.ts', '--watch']],
    [2, 'monitor-worker', ['node', 'packages/registration/src/monitor-cli.ts']],
    [2, 'monitor-worker', ['node', 'packages/remote-access/src/probe-cli.ts']],
    [2, 'remote-reconciler', ['node', 'deploy/kubernetes/remote-worker.mjs']],
    [3, 'remote-gateway', ['sh', '-ec', 'mkdir -p /state/certs; cp /identity/default.pem /state/certs/; exec node deploy/kubernetes/gateway-supervisor.mjs']],
  ];
  for (const [index, deployment] of items.entries()) {
    const [replicas, role, command] = expected[index];
    const { template, selector } = deployment.spec;
    const [container] = template.spec.containers;
    assert.equal(deployment.kind, 'Deployment');
    assert.equal(deployment.spec.replicas, replicas);
    assert.equal(container.image, distinctRelease.images[role]);
    assert.equal(container.imagePullPolicy, 'IfNotPresent');
    assert.deepEqual(container.command, command);
    assert.deepEqual(selector.matchLabels, { app: deployment.metadata.name });
    assert.deepEqual(template.metadata.labels, selector.matchLabels);
    assert.deepEqual(template.spec.topologySpreadConstraints, [{
      maxSkew: 1, topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'DoNotSchedule',
      nodeTaintsPolicy: 'Honor', labelSelector: selector,
    }]);
  }
  const account = items[0].spec.template.spec;
  const remoteWorker = items[5].spec.template.spec;
  const gateway = items[6].spec.template.spec;
  assert.equal(account.automountServiceAccountToken, false);
  assert.deepEqual(account.containers[0].readinessProbe.exec.command, [
    'sh', '-ec', 'curl --fail --silent --header "Host: ${CLOUD_PORTAL_ORIGIN#https://}" http://127.0.0.1:3000/api/health/ready',
  ]);
  assert.deepEqual(remoteWorker.containers[0].readinessProbe, {
    exec: { command: ['test', '-f', '/tmp/remote-worker-ready'] }, periodSeconds: 2,
  });
  assert.deepEqual(gateway.containers[0].readinessProbe.exec.command, [
    'sh', '-ec', 'test -f /state/lease-active && node deploy/test-cloud/gateway-health.mjs',
  ]);
});

test('the gateway leaves its deployment cell UUID for service binding', () => {
  const { files } = renderDeployment(infrastructure, release);
  const { items } = JSON.parse(files.find(file => file.path === 'country.yaml').contents);
  const gateway = items.find(item => item.metadata.name === 'remote-gateway');
  const pod = gateway.spec.template.spec;
  assert.equal(pod.containers[0].env.some(setting => setting.name === 'GATEWAY_CELL_ID'), false);
  assert.equal(pod.volumes.find(volume => volume.name === 'identity')?.secret.secretName, 'remote-gateway-identity');
});

test('the Spain render supplies one separate, release-specific migration Job', () => {
  const renderSchema = input => {
    const { files } = renderDeployment(infrastructure, input);
    const schema = files.find(file => file.path === 'schema.yaml');
    assert.ok(schema, 'the render must include the schema gate');
    return JSON.parse(schema.contents);
  };
  const job = renderSchema(release);
  assert.equal(job.kind, 'Job');
  assert.equal(job.spec.parallelism, 1);
  assert.equal(job.spec.completions, 1);
  assert.equal(job.spec.backoffLimit, 0);
  assert.equal(job.spec.template.spec.restartPolicy, 'Never');
  assert.deepEqual(job.spec.template.spec.containers.map(({ image, command }) => ({ image, command })), [{
    image: runtime, command: ['node', 'packages/registration/src/migrate-cli.ts'],
  }]);
  const changed = renderSchema({ ...release, images: { ...release.images, 'registration-worker': verifier } });
  assert.notEqual(changed.metadata.name, job.metadata.name);
  assert.equal(changed.spec.template.spec.containers[0].image, verifier);
  const changedAccount = renderSchema({ ...release, images: { ...release.images, api: verifier, portal: verifier } });
  assert.notEqual(changedAccount.metadata.name, job.metadata.name);
});
