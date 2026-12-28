import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import contract from '../aws/contracts/p1-roles-v1.json' with { type: 'json' };
import { isHostname } from '../../packages/remote-access/src/manifest.ts';

import { bindCountryRuntime } from './country-runtime.mjs';

const countryTemplate = readFileSync(new URL('./country.yaml', import.meta.url), 'utf8');
const countryProxy = readFileSync(new URL('./country-proxy.cfg', import.meta.url), 'utf8');
const remoteTemplate = readFileSync(new URL('./remote.yaml', import.meta.url), 'utf8');
const nodeMetricsTemplate = readFileSync(new URL('./node-metrics.yaml', import.meta.url), 'utf8');
const namespace = contract.namespaces.country;
const pinnedImage = /^([a-z0-9.-]+)(?::[0-9]+)?\/[a-z0-9]+(?:(?:[._/]|__|-+)[a-z0-9]+)*@sha256:[a-f0-9]{64}$/;
// The Spain release names real registry hosts. A bare namespace uses the default registry.
const registryHost = /^[a-z0-9]+(?:-+[a-z0-9]+)*(?:\.[a-z0-9]+(?:-+[a-z0-9]+)*)+$/;

function hasPinnedImage(image) {
  const match = typeof image === 'string' ? pinnedImage.exec(image) : null;
  return match !== null && registryHost.test(match[1]);
}

function countryWorkloads(images, gateway, paidMailCleanup) {
  const country = JSON.parse(countryTemplate);
  const [gatewayContainer] = gateway.spec.template.spec.containers;
  gatewayContainer.image = 'remote-gateway';
  // The infrastructure cell name is distinct from the gateway's runtime UUID.
  gatewayContainer.env = gatewayContainer.env.filter(setting => setting.name !== 'GATEWAY_CELL_ID');
  country.items.push(gateway);

  for (const deployment of country.items) {
    if (deployment.metadata.name === 'paid-mail-cleanup' && paidMailCleanup) deployment.spec.replicas = 1;
    deployment.metadata.namespace = namespace;
    const labels = { app: deployment.metadata.name };
    const selector = { matchLabels: labels };
    deployment.spec.selector = selector;
    const { template } = deployment.spec;
    template.metadata = { labels };
    template.spec.serviceAccountName = contract.service_accounts[template.spec.containers[0].image];
    template.spec.topologySpreadConstraints = [{
      maxSkew: 1, topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'DoNotSchedule',
      nodeTaintsPolicy: 'Honor', labelSelector: selector,
    }];
    for (const container of template.spec.containers) {
      container.image = images[container.image];
      container.imagePullPolicy = 'IfNotPresent';
    }
  }
  return country;
}

function countryIdentity(workloadRoles, workloads, remote) {
  const names = new Set(workloads.items.map(item => item.spec.template.spec.serviceAccountName));
  let accountId;
  const accounts = contract.roles.filter(role => names.has(contract.service_accounts[role])).map(role => {
    const arn = workloadRoles?.[role];
    const match = typeof arn === 'string' && /^arn:aws:iam::([0-9]{12}):role\/waitron-es-es-01-([a-z-]+)$/.exec(arn);
    if (!match || match[2] !== role || (accountId && match[1] !== accountId)) {
      throw new Error(`Invalid Spain workload role: ${role}`);
    }
    accountId = match[1];
    return { apiVersion: 'v1', kind: 'ServiceAccount', metadata: {
      name: contract.service_accounts[role], namespace, annotations: { 'eks.amazonaws.com/role-arn': arn },
    } };
  });
  const bindings = remote.filter(item => item.kind === 'Role' || item.kind === 'RoleBinding');
  for (const binding of bindings) {
    binding.metadata.namespace = namespace;
    for (const subject of binding.subjects ?? []) subject.namespace = namespace;
  }
  return { apiVersion: 'v1', kind: 'List', items: [
    { apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } }, ...accounts, ...bindings,
  ] };
}

function nodeMetrics(apiRole) {
  const manifest = JSON.parse(nodeMetricsTemplate);
  const account = manifest.items.find(item => item.kind === 'ServiceAccount');
  account.metadata.annotations = { 'eks.amazonaws.com/role-arn': apiRole.replace(/-api$/, '-node-metrics') };

  const cluster = 'waitron-es-01';
  const region = 'eu-south-2';
  const metric = 'cluster_failed_node_count';
  const config = manifest.items.find(item => item.kind === 'ConfigMap');
  config.data['collector.json'] = JSON.stringify({
    receivers: { awscontainerinsightreceiver: {
      cluster_name: cluster, region, collection_role: 'LEADER', collection_interval: '60s',
      leader_lock_name: 'node-metrics-leader', leader_lock_using_config_map_only: true, local_mode: true,
    } },
    processors: { filter: { metrics: { include: { match_type: 'strict', metric_names: [metric] } } } },
    exporters: { awsemf: {
      region, namespace: 'ContainerInsights', log_group_name: `/aws/containerinsights/${cluster}/performance`,
      log_stream_name: 'node-metrics', dimension_rollup_option: 'NoDimensionRollup',
      resource_to_telemetry_conversion: { enabled: true },
      metric_declarations: [{ dimensions: [['ClusterName']], metric_name_selectors: [`^${metric}$`] }],
    } },
    service: { pipelines: { metrics: {
      receivers: ['awscontainerinsightreceiver'], processors: ['filter'], exporters: ['awsemf'],
    } } },
  });
  return manifest;
}

function countryIngress(country, gateway, service, image) {
  const pod = gateway.spec.template.spec;
  // Only the local proxy can supply the client address to the gateway.
  pod.containers[0].env.push({name: 'GATEWAY_PROXY_SOURCE', value: '127.0.0.1'});
  pod.containers.push({
    name: 'proxy', image, imagePullPolicy: 'IfNotPresent',
    command: ['haproxy', '-W', '-db', '-f', '/run/country-proxy/country-proxy.cfg'],
    securityContext: {allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: {drop: ['ALL']}},
    resources: {limits: {memory: '128Mi'}},
    ports: [{name: 'https', containerPort: 8443}],
    readinessProbe: {tcpSocket: {port: 'https'}, periodSeconds: 2},
    volumeMounts: [
      {name: 'country-proxy', mountPath: '/run/country-proxy', readOnly: true},
      {name: 'practice-tls', mountPath: '/run/practice-tls', readOnly: true},
    ],
  });
  pod.volumes.push(
    {name: 'country-proxy', configMap: {name: 'country-proxy'}},
    {name: 'practice-tls', secret: {secretName: 'spain-practice-tls', defaultMode: 0o400, items: [{key: 'proxy.pem', path: 'proxy.pem'}]}},
  );
  service.metadata.namespace = namespace;
  service.spec.ports.find(port => port.name === 'staff-and-public').targetPort = 'https';
  country.items.push(service,
    {apiVersion: 'v1', kind: 'ConfigMap', metadata: {name: 'country-proxy', namespace}, data: {'country-proxy.cfg': countryProxy}},
    {apiVersion: 'v1', kind: 'Service', metadata: {name: 'account', namespace},
      spec: {selector: {app: 'account'}, ports: [{port: 3000, targetPort: 'api'}]}},
  );
}

function schemaJob(images) {
  const revision = createHash('sha256').update(JSON.stringify(images)).digest('hex').slice(0, 32);
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name: `schema-${revision}`, namespace },
    spec: {
      parallelism: 1, completions: 1, backoffLimit: 0,
      template: { spec: {
        restartPolicy: 'Never', automountServiceAccountToken: false,
        containers: [{
          name: 'migrate', image: images['registration-worker'], imagePullPolicy: 'IfNotPresent', workingDir: '/app',
          command: ['node', 'packages/registration/src/migrate-cli.ts'],
        }],
      } },
    },
  };
}

export function renderDeployment(infrastructure, release, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
      || Object.entries(options).some(([name, value]) => !['paidMailCleanup', 'liveBackups'].includes(name) || typeof value !== 'boolean')) {
    throw new Error('Invalid Spain deployment options');
  }
  const cells = Object.keys(infrastructure?.cells ?? {});
  if (infrastructure?.version !== 1 || infrastructure.scope !== 'country' || infrastructure.country !== 'es'
      || cells.length !== 1 || cells[0] !== 'es-01') {
    throw new Error('Select es-01 infrastructure with deploy/aws/handoff.mjs');
  }
  const { dns_name: gatewayHost, udp_ports: udpPorts } = infrastructure.cells['es-01']?.ingress ?? {};
  if (!isHostname(gatewayHost) || !Array.isArray(udpPorts) || !udpPorts.includes(51820)) {
    throw new Error('Invalid Spain gateway ingress');
  }

  const source = release?.images ?? {};
  if (release?.version !== 1 || Object.keys(release).length !== 2
      || Object.keys(source).length !== contract.roles.length
      || Object.entries(source).some(([role, image]) => !contract.roles.includes(role) || !hasPinnedImage(image))
      || source.api !== source.portal) {
    throw new Error('Invalid release images: use registry addresses and digests for all P1 roles, and the API image for the portal');
  }

  const images = Object.fromEntries(contract.roles.map(role => [role, source[role]]));
  const remote = JSON.parse(remoteTemplate).items;
  const gateway = remote.find(item => item.kind === 'Deployment');
  const country = countryWorkloads(images, gateway, options.paidMailCleanup === true);
  const schema = schemaJob(images);
  const identity = countryIdentity(infrastructure.workload_roles, country, remote);
  bindCountryRuntime(infrastructure.database, country, schema, `${gatewayHost}:51820`,
    options.liveBackups === true ? infrastructure.workload_roles.api : undefined);
  countryIngress(country, gateway, remote.find(item => item.kind === 'Service'), images['remote-gateway']);
  // Route publication and election own the records after their initial creation.
  const state = remote.filter(item => item.kind === 'Secret' || item.kind === 'Lease');
  for (const item of state) item.metadata.namespace = namespace;
  const files = [
    ['release.json', { version: 1, images }],
    ['identity.yaml', identity],
    ['remote-state.yaml', { apiVersion: 'v1', kind: 'List', items: state }],
    ['schema.yaml', schema],
    ['country.yaml', country],
    ['node-metrics.yaml', nodeMetrics(infrastructure.workload_roles.api)],
  ].map(([path, contents]) => ({ path, contents: `${JSON.stringify(contents, null, 2)}\n` }));
  const treeDigest = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { files, treeDigest };
}
