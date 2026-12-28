import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { renderHostedVenue } from './render-hosted-venue.mjs';
import { renderDeployment } from './render.mjs';

import { infrastructure, readManifest, release, runtime, verifier, workloadRoles } from './render-fixture.mjs';

test('the local hosted venue keeps one isolated server on its own disk', () => {
  const template = JSON.parse(readFileSync(new URL('./hosted-venue-local.yaml', import.meta.url), 'utf8'));
  const local = renderHostedVenue('local');
  assert.deepEqual(local, template);
  const { items } = local;
  const workload = items.find(item => item.kind === 'StatefulSet');
  const runtimeClass = items.find(item => item.kind === 'RuntimeClass');
  const pod = workload.spec.template.spec;
  const service = items.find(item => item.kind === 'Service');
  const policy = items.find(item => item.kind === 'NetworkPolicy');
  assert.deepEqual(items.map(item => item.kind).sort(), ['Namespace', 'NetworkPolicy', 'RuntimeClass', 'Service', 'StatefulSet']);
  assert.ok([workload, service, policy].every(item => item.metadata.namespace === 'hosted-venue-local'));

  assert.equal(workload.spec.replicas, 1);
  assert.equal(pod.runtimeClassName, runtimeClass.metadata.name);
  assert.equal(runtimeClass.handler, 'runsc');
  assert.ok(!pod.hostNetwork && !pod.hostPID && !pod.hostIPC);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.deepEqual(pod.securityContext, { runAsNonRoot: true, runAsUser: 10001, runAsGroup: 10001, fsGroup: 10001 });
  assert.ok(!pod.volumes?.length && !pod.initContainers?.length);
  assert.equal(pod.containers.length, 1);
  const [container] = pod.containers;
  assert.deepEqual(container.securityContext, {
    allowPrivilegeEscalation: false,
    capabilities: { drop: ['ALL'], add: ['NET_BIND_SERVICE'] },
  });
  assert.equal(container.image, 'waitron-local:cd3ae745c950964e2c6cf6fb8c4ef36ea619da59');
  assert.equal(container.imagePullPolicy, 'Never');
  assert.deepEqual(container.resources?.limits, {
    cpu: '500m',
    memory: '768Mi',
  });
  assert.ok(!container.envFrom?.length);
  assert.deepEqual(container.env, [
    { name: 'WAITRON_ENV', value: 'preproduction' },
    { name: 'WAITRON_HTTP_PORT', value: '8443' },
    { name: 'WAITRON_HTTP_LANDING_PORT', value: '0' },
  ]);
  assert.deepEqual(container.ports, [{ name: 'https', containerPort: 8443 }]);
  assert.deepEqual(container.readinessProbe?.httpGet, { scheme: 'HTTPS', port: 'https', path: '/health' });
  const [claim] = workload.spec.volumeClaimTemplates;
  assert.equal(workload.spec.volumeClaimTemplates.length, 1);
  assert.deepEqual(claim.spec.accessModes, ['ReadWriteOnce']);
  assert.ok(container.volumeMounts.some(mount =>
    mount.name === claim.metadata.name && mount.mountPath === '/var/lib/waitron/state'));
  assert.equal(workload.spec.serviceName, service.metadata.name);
  assert.equal(service.spec.type, 'ClusterIP');
  assert.equal(service.spec.clusterIP, 'None');
  assert.deepEqual(service.spec.ports, [{ port: 8443, targetPort: 'https' }]);
  assert.ok(!service.spec.externalIPs?.length);
  assert.deepEqual(policy.spec.podSelector, {});
  assert.deepEqual([...policy.spec.policyTypes].sort(), ['Egress', 'Ingress']);
  assert.deepEqual(policy.spec.ingress, [{
    from: [{ namespaceSelector: { matchLabels: { 'kubernetes.io/metadata.name': 'waitron-cloud-es' } } }],
    ports: [{ port: 8443, protocol: 'TCP' }],
  }]);
  assert.deepEqual(policy.spec.egress, []);

  const annex = structuredClone(local);
  for (const item of annex.items) {
    if (item.kind === 'Namespace') item.metadata.name = 'hosted-venue-annex';
    if (item.metadata.namespace) item.metadata.namespace = 'hosted-venue-annex';
  }
  assert.equal(workload.metadata.name, 'venue');
  assert.equal(claim.metadata.name, 'state');
  assert.deepEqual(renderHostedVenue('annex'), annex);
  // Rendering another venue must leave an earlier manifest in its original namespace.
  assert.deepEqual(local, template);
  assert.deepEqual(renderHostedVenue('local'), template);

  for (const key of ['a', 'a-b', 'a'.repeat(50)]) {
    const namespace = renderHostedVenue(key).items.find(item => item.kind === 'Namespace');
    assert.equal(namespace.metadata.name, `hosted-venue-${key}`);
  }
});

test('the local hosted venue renderer refuses invalid venue keys without a manifest', () => {
  for (const key of [undefined, '', '-a', 'a-', 'A', 'a/b', 'a'.repeat(51)]) {
    assert.throws(() => renderHostedVenue(key), /venue key/i);
  }
  const renderer = fileURLToPath(new URL('./render-hosted-venue.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [renderer, 'a/b'], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /venue key/i);
});

const hourly = (...loads) => Array.from({ length: 168 }, (_, hour) => loads[hour] ?? 0);
const resident = (worker, ...loads) => ({ venueKey: `venue-${worker}`, worker, profile: hourly(...loads) });
const placement = { workers: ['worker-b', 'worker-a'], existing: [], profile: hourly(0, 2), capacity: 10, spareRoom: 2 };

for (const [criterion, existing, worker, profile = placement.profile] of [
  ['overlap ahead of peak', [resident('worker-a', 0, 1), resident('worker-b', 6)], 'worker-b'],
  ['peak after overlap', [resident('worker-a', 6), resident('worker-b', 4)], 'worker-b'],
  ['hostname after peak', [], 'worker-a'],
  ['exact hourly fit', [resident('worker-a', 0, 7), resident('worker-b', 0, 6)], 'worker-b'],
  ['hours shared with two residents count once', [
    resident('worker-a', 0, 1),
    { ...resident('worker-a', 0, 1), venueKey: 'second-a' },
    resident('worker-b', 0, 1, 0, 5),
  ], 'worker-a'],
  ['overlapping hours count equally across incoming loads', [
    resident('worker-a', 1), resident('worker-b', 0, 1, 1),
  ], 'worker-a', hourly(4, 1, 1)],
]) {
  test(`hosted venue placement uses ${criterion}`, () => {
    const expected = renderHostedVenue('new');
    expected.items.find(item => item.kind === 'StatefulSet').spec.template.spec.nodeSelector = { 'kubernetes.io/hostname': worker };
    assert.deepEqual(renderHostedVenue('new', { ...placement, existing, profile }), expected);
  });
}

test('hosted venue placement refuses invalid input and a repeat venue key', () => {
  for (const change of [
    { profile: [2] }, { profile: hourly(-1) }, { spareRoom: 11 },
    { workers: ['worker-a', 'worker-a'] }, { existing: [resident('unknown', 0, 1)] },
    { existing: [{ ...resident('worker-a', 0, 1), venueKey: 'new' }] },
    { existing: [resident('worker-a', 0, 1), resident('worker-a', 1)] },
    { existing: [{ ...resident('worker-a', 0, 1), venueKey: 'a/b' }] },
  ]) {
    assert.throws(() => renderHostedVenue('new', { ...placement, ...change }), /placement|already placed/i);
  }
});

test('hosted venue placement CLI emits a manifest only when a worker has room', t => {
  const dir = mkdtempSync(join(tmpdir(), 'venue-placement-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'placement.json');
  const renderer = fileURLToPath(new URL('./render-hosted-venue.mjs', import.meta.url));
  const render = input => {
    writeFileSync(file, JSON.stringify(input));
    return spawnSync(process.execPath, [renderer, 'new', file], { encoding: 'utf8' });
  };
  const fits = render(placement);
  assert.equal(fits.status, 0, fits.stderr);
  const workload = JSON.parse(fits.stdout).items.find(item => item.kind === 'StatefulSet');
  assert.deepEqual(workload.spec.template.spec.nodeSelector, { 'kubernetes.io/hostname': 'worker-a' });

  const full = render({ ...placement, existing: [resident('worker-a', 0, 7), resident('worker-b', 0, 7)] });
  assert.equal(full.status, 1, full.stderr);
  assert.equal(full.stdout, '');
  assert.match(full.stderr, /no worker has room/i);
});

test('the Spain handoff yields a stable file with all pinned release images', () => {
  const result = renderDeployment(infrastructure, release);
  const reordered = Object.fromEntries(Object.entries(release.images).reverse());
  assert.deepEqual(result, renderDeployment(infrastructure, { ...release, images: reordered }));
  assert.deepEqual(result.files.map(file => file.path), ['release.json', 'identity.yaml', 'remote-state.yaml', 'schema.yaml', 'country.yaml', 'node-metrics.yaml']);
  assert.deepEqual(JSON.parse(result.files[0].contents), release);
  assert.match(result.treeDigest, /^[a-f0-9]{64}$/);
  const changed = { ...release, images: { ...release.images, 'backup-verifier': runtime } };
  assert.notEqual(renderDeployment(infrastructure, changed).treeDigest, result.treeDigest);
});

test('the Spain collector sends only the failed-node count to the existing alarm dimension', () => {
  const { files } = renderDeployment(infrastructure, release);
  const { items } = readManifest(files, 'node-metrics.yaml');
  const account = items.find(item => item.kind === 'ServiceAccount');
  assert.equal(account.metadata.annotations['eks.amazonaws.com/role-arn'], 'arn:aws:iam::111122223333:role/waitron-es-es-01-node-metrics');
  const { template } = items.find(item => item.kind === 'Deployment').spec;
  assert.equal(template.spec.serviceAccountName, account.metadata.name);
  assert.equal(account.metadata.namespace, 'amazon-cloudwatch');
  assert.ok(template.spec.containers[0].args.includes('/etc/node-metrics/collector.json'));
  assert.match(template.spec.containers[0].image, /^public\.ecr\.aws\/cloudwatch-agent\/cloudwatch-agent@sha256:[a-f0-9]{64}$/);
  assert.ok(template.spec.volumes.every(volume => !volume.hostPath));
  const security = template.spec.containers[0].securityContext;
  assert.ok(!template.spec.hostNetwork && !template.spec.hostPID && !template.spec.hostIPC);
  assert.ok(!template.spec.initContainers?.length && template.spec.containers.length === 1 && !security.privileged);
  assert.equal(security.allowPrivilegeEscalation, false);
  const clusterRules = items.find(item => item.kind === 'ClusterRole').rules;
  assert.ok(clusterRules.some(rule =>
    rule.apiGroups.includes('') && rule.resources.includes('nodes/pods') && rule.verbs.includes('get')));
  assert.ok(clusterRules.every(rule => rule.verbs.every(verb => ['get', 'list', 'watch'].includes(verb))
    && rule.resources.every(resource => !['*', 'secrets', 'nodes/proxy'].includes(resource))));
  const config = JSON.parse(items.find(item => item.kind === 'ConfigMap').data['collector.json']);
  assert.equal(config.receivers.awscontainerinsightreceiver.cluster_name, 'waitron-es-01');
  assert.equal(config.receivers.awscontainerinsightreceiver.collection_role, 'LEADER');
  assert.deepEqual(config.processors.filter.metrics.include.metric_names, ['cluster_failed_node_count']);
  const lockRules = items.find(item => item.kind === 'Role').rules;
  assert.deepEqual(lockRules, [
    { apiGroups: [''], resources: ['configmaps'], verbs: ['create'] },
    { apiGroups: [''], resources: ['configmaps'], resourceNames: ['node-metrics-leader'], verbs: ['get', 'update'] },
    { apiGroups: [''], resources: ['events'], verbs: ['create', 'patch', 'update'] },
  ]);
  assert.deepEqual(config.service.pipelines, { metrics: {
    receivers: ['awscontainerinsightreceiver'], processors: ['filter'], exporters: ['awsemf'],
  } });
  assert.deepEqual(config.exporters.awsemf.metric_declarations, [
    { dimensions: [['ClusterName']], metric_name_selectors: ['^cluster_failed_node_count$'] },
  ]);
  assert.equal(config.exporters.awsemf.namespace, 'ContainerInsights');
  assert.equal(config.exporters.awsemf.log_group_name, '/aws/containerinsights/waitron-es-01/performance');
  assert.equal(config.exporters.awsemf.dimension_rollup_option, 'NoDimensionRollup');
  assert.equal(config.exporters.awsemf.resource_to_telemetry_conversion?.enabled, true);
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

test('Spain scales paid mail cleanup to one worker only when enabled', () => {
  for (const [options, replicas] of [[{ paidMailCleanup: false }, 0], [{ paidMailCleanup: true }, 1]]) {
    const { files } = renderDeployment(infrastructure, release, options);
    const cleanup = readManifest(files, 'country.yaml').items.find(item => item.metadata.name === 'paid-mail-cleanup');
    assert.ok(cleanup, 'the country manifest must include paid mail cleanup');
    assert.equal(cleanup.spec.replicas, replicas);
  }
  for (const options of [{ paidMailCleanup: 'false' }, { paidMailCleanUp: true }]) {
    assert.throws(() => renderDeployment(infrastructure, release, options), /Invalid Spain deployment options/);
  }
});

test('the Spain manifests start the existing commands with their release pins and place replicas across zones', () => {
  const distinctRelease = { ...release, images: Object.fromEntries(Object.entries(release.images)
    .map(([role, image]) => [role, role === 'portal' ? runtime : image.replace('/runtime@', `/${role === 'api' ? 'runtime' : role}@`)])) };
  const { files } = renderDeployment(infrastructure, distinctRelease);
  const country = files.find(file => file.path === 'country.yaml');
  assert.ok(country, 'the render must include country workloads');
  const { items } = JSON.parse(country.contents);
  assert.deepEqual(items.map(item => item.metadata.name), [
    'account', 'email', 'paid-mail-cleanup', 'usage', 'monitor', 'probe', 'remote-worker', 'remote-gateway', 'mailpit', 'mailpit', 'remote-gateway', 'country-proxy', 'account',
  ]);

  const expected = [
    [3, 'api', ['node', 'packages/account-http/src/server-cli.ts']],
    [2, 'registration-worker', ['node', 'packages/registration/src/email-worker-cli.ts']],
    [0, 'registration-worker', ['node', 'packages/registration/src/paid-mail-cleanup-cli.ts']],
    [2, 'registration-worker', ['node', 'packages/registration/src/usage-reconcile-cli.ts', '--watch']],
    [2, 'monitor-worker', ['node', 'packages/registration/src/monitor-cli.ts']],
    [2, 'monitor-worker', ['node', 'packages/remote-access/src/probe-cli.ts']],
    [2, 'remote-reconciler', ['node', 'deploy/kubernetes/remote-worker.mjs']],
    [3, 'remote-gateway', ['sh', '-ec', 'mkdir -p /state/certs; cp /identity/default.pem /state/certs/; exec node deploy/kubernetes/gateway-supervisor.mjs']],
  ];
  for (const [index, deployment] of items.slice(0, expected.length).entries()) {
    const [replicas, role, command] = expected[index];
    const { template, selector } = deployment.spec;
    const [container] = template.spec.containers;
    assert.equal(deployment.kind, 'Deployment');
    assert.equal(deployment.spec.replicas, replicas);
    assert.equal(container.image, distinctRelease.images[role]);
    assert.equal(container.imagePullPolicy, 'IfNotPresent');
    const wrapped = index < 6 ? ['node', 'deploy/local-stack/schema-consumer.mjs', ...command.slice(1)] : command;
    assert.deepEqual(container.command, wrapped);
    assert.deepEqual(selector.matchLabels, { app: deployment.metadata.name });
    assert.deepEqual(template.metadata.labels, selector.matchLabels);
    assert.deepEqual(template.spec.topologySpreadConstraints, [{
      maxSkew: 1, topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'DoNotSchedule',
      nodeTaintsPolicy: 'Honor', labelSelector: selector,
    }]);
  }
  const account = items[0].spec.template.spec;
  const remoteWorker = items[6].spec.template.spec;
  const gateway = items[7].spec.template.spec;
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
  const pods = [...read('country.yaml').items.filter(item => item.kind === 'Deployment' && item.metadata.name !== 'mailpit'), schema];
  assert.ok(pods.every(item => item.metadata.namespace === 'waitron-cloud-es'));
  assert.deepEqual(pods.map(item => item.spec.template.spec.serviceAccountName), [
    'api', 'registration-worker', 'registration-worker', 'registration-worker', 'monitor-worker', 'monitor-worker',
    'remote-reconciler', 'remote-gateway', undefined,
  ]);
  const tokens = pods.map(item => item.spec.template.spec.automountServiceAccountToken === false);
  assert.deepEqual(tokens, [true, true, true, true, true, true, false, false, true]);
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

test('the gateway mounts its identity Secret', () => {
  const { files } = renderDeployment(infrastructure, release);
  const { items } = JSON.parse(files.find(file => file.path === 'country.yaml').contents);
  const gateway = items.find(item => item.kind === 'Deployment' && item.metadata.name === 'remote-gateway');
  const pod = gateway.spec.template.spec;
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

test('only the opted-in Spain account service receives the live and scheduled backup roles and recovery keys', () => {
  for (const options of [{}, { liveBackups: false }, { liveBackups: true }]) {
    const { files } = renderDeployment(infrastructure, release, options);
    const { items } = readManifest(files, 'country.yaml');
    const recipients = [];
    for (const item of items) {
      for (const container of item.spec?.template?.spec?.containers ?? []) {
        const env = Object.fromEntries((container.env ?? []).map(entry => [entry.name, entry]));
        if (!Object.keys(env).some(name => /^CLOUD_(BACKUP|RECOVERY)_/.test(name))) continue;
        recipients.push(container.name);
        assert.equal(env.NODE_ENV.value, 'production');
        const screening = container.volumeMounts.find(volume => volume.name === 'password-screening');
        assert.ok(screening?.readOnly);
        assert.equal(env.CLOUD_COMPROMISED_PASSWORD_CORPUS.value, screening.mountPath + '/password-corpus');
        assert.deepEqual(item.spec.template.spec.volumes.find(volume => volume.name === screening.name).configMap,
          { name: 'spain-rehearsal', items: [{ key: 'password-corpus', path: 'password-corpus' }] });
        assert.equal(env.CLOUD_BACKUP_ENDPOINT.value, 'https://s3.eu-south-2.amazonaws.com');
        assert.equal(env.CLOUD_BACKUP_REGION.value, 'eu-south-2');
        assert.deepEqual(JSON.parse(env.CLOUD_BACKUP_AUTHORITY.value), {
          restoreRole: 'arn:aws:iam::111122223333:role/waitron-es-es-01-restore',
          streamRole: 'arn:aws:iam::111122223333:role/waitron-es-es-01-stream',
        });
        for (const [name, key] of [['BACKUP_MASTER_KEY', 'backup-master-key'],
          ['RECOVERY_ACTIVE_KEY_ID', 'recovery-active-key-id'], ['RECOVERY_KEYS', 'recovery-keys']]) {
          assert.deepEqual(env['CLOUD_' + name].valueFrom.secretKeyRef, { name: 'spain-account', key });
        }
        assert.equal(env.CLOUD_BACKUP_ACCESS_KEY, undefined);
        assert.equal(env.CLOUD_BACKUP_SECRET_KEY, undefined);
        assert.equal(env.CLOUD_BACKUP_SECOND_ENDPOINT, undefined);
      }
    }
    assert.deepEqual(recipients, options.liveBackups ? ['account'] : []);
  }
  assert.throws(() => renderDeployment(infrastructure, release, { liveBackups: 'false' }), /Invalid Spain deployment options/);
});
