import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderDeployment } from './render.mjs';

const rehearsalRoles = ['api', 'registration-worker', 'monitor-worker', 'remote-reconciler', 'remote-gateway'];
const workloadRoles = Object.fromEntries(rehearsalRoles.map(role => [role, `arn:aws:iam::111122223333:role/waitron-es-es-01-${role}`]));
const infrastructure = { version: 1, scope: 'country', country: 'es', cells: { 'es-01': {} }, workload_roles: workloadRoles };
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
  assert.deepEqual(result.files.map(file => file.path), ['release.json', 'identity.yaml', 'remote-state.yaml', 'schema.yaml', 'country.yaml']);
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

test('the Spain render binds the running pods to their selected cell roles', () => {
  const { files } = renderDeployment(infrastructure, release);
  const read = path => readManifest(files, path);
  const { items } = read('identity.yaml');
  assert.deepEqual(items.filter(item => item.kind === 'Namespace').map(item => item.metadata.name), ['waitron-cloud-es']);
  const accounts = items.filter(item => item.kind === 'ServiceAccount');
  assert.deepEqual(Object.fromEntries(accounts.map(({ metadata }) => [metadata.name, metadata.annotations['eks.amazonaws.com/role-arn']])), workloadRoles);
  assert.ok(items.filter(item => item.kind !== 'Namespace').every(item => item.metadata.namespace === 'waitron-cloud-es'));
  const schema = read('schema.yaml');
  const pods = [...read('country.yaml').items, schema];
  assert.ok(pods.every(item => item.metadata.namespace === 'waitron-cloud-es'));
  assert.deepEqual(pods.map(item => item.spec.template.spec.serviceAccountName), [
    'api', 'registration-worker', 'registration-worker', 'monitor-worker', 'monitor-worker',
    'remote-reconciler', 'remote-gateway', undefined,
  ]);
  const tokens = pods.map(item => item.spec.template.spec.automountServiceAccountToken === false);
  assert.deepEqual(tokens, [true, true, true, true, true, false, false, true]);
});

test('the Spain render refuses missing or misassigned running workload roles', () => {
  const { 'remote-reconciler': reconciler, ...withoutReconciler } = workloadRoles;
  for (const workload_roles of [withoutReconciler, { ...workloadRoles, 'remote-reconciler': reconciler.replace('es-01', 'es-02') },
    { ...workloadRoles, 'remote-reconciler': reconciler.replace('111122223333', '444455556666') },
    { ...workloadRoles, 'remote-reconciler': workloadRoles.api }]) {
    assert.throws(() => renderDeployment({ ...infrastructure, workload_roles }, release), /Spain workload role/);
  }
});

test('the Spain gateway and reconciler receive access to just their own named records', () => {
  const { files } = renderDeployment(infrastructure, release);
  const { items } = readManifest(files, 'identity.yaml');
  assert.deepEqual([...new Set(items.map(item => item.kind))], ['Namespace', 'ServiceAccount', 'Role', 'RoleBinding']);
  const state = readManifest(files, 'remote-state.yaml').items;
  assert.deepEqual(state.map(item => item.metadata.namespace), ['waitron-cloud-es', 'waitron-cloud-es']);
  assert.equal(items.filter(item => item.kind === 'Role').length, 2);
  assert.equal(items.filter(item => item.kind === 'RoleBinding').length, 2);
  for (const [name, apiGroup, resource, kind, record] of [
    ['remote-reconciler', '', 'secrets', 'Secret', 'remote-routes'],
    ['remote-gateway', 'coordination.k8s.io', 'leases', 'Lease', 'remote-gateway'],
  ]) {
    const role = items.find(item => item.kind === 'Role' && item.metadata.name === name);
    assert.deepEqual(role.rules, [{ apiGroups: [apiGroup], resources: [resource], resourceNames: [record], verbs: ['get', 'update'] }]);
    const binding = items.find(item => item.kind === 'RoleBinding' && item.metadata.name === name);
    assert.deepEqual(binding.roleRef, { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name });
    assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', name, namespace: 'waitron-cloud-es' }]);
    assert.ok(state.some(item => item.kind === kind && item.metadata.name === record));
  }
});

function readManifest(files, path) {
  const file = files.find(file => file.path === path);
  assert.ok(file, `the render must include ${path}`);
  return JSON.parse(file.contents);
}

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
