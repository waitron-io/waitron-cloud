import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import contract from '../aws/contracts/p1-roles-v1.json' with { type: 'json' };

const countryTemplate = readFileSync(new URL('./country.yaml', import.meta.url), 'utf8');
const remoteTemplate = readFileSync(new URL('./remote.yaml', import.meta.url), 'utf8');
const pinnedImage = /^([a-z0-9.-]+)(?::[0-9]+)?\/[a-z0-9]+(?:(?:[._/]|__|-+)[a-z0-9]+)*@sha256:[a-f0-9]{64}$/;
// The Spain release names real registry hosts. A bare namespace uses the default registry.
const registryHost = /^[a-z0-9]+(?:-+[a-z0-9]+)*(?:\.[a-z0-9]+(?:-+[a-z0-9]+)*)+$/;

function hasPinnedImage(image) {
  const match = typeof image === 'string' ? pinnedImage.exec(image) : null;
  return match !== null && registryHost.test(match[1]);
}

function countryWorkloads(images) {
  const country = JSON.parse(countryTemplate);
  const gateway = JSON.parse(remoteTemplate).items.find(item => item.kind === 'Deployment');
  const [gatewayContainer] = gateway.spec.template.spec.containers;
  gatewayContainer.image = 'remote-gateway';
  // The infrastructure cell name is distinct from the gateway's runtime UUID.
  gatewayContainer.env = gatewayContainer.env.filter(setting => setting.name !== 'GATEWAY_CELL_ID');
  country.items.push(gateway);

  for (const deployment of country.items) {
    const labels = { app: deployment.metadata.name };
    const selector = { matchLabels: labels };
    deployment.spec.selector = selector;
    const { template } = deployment.spec;
    template.metadata = { labels };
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

function schemaJob(images) {
  const revision = createHash('sha256').update(JSON.stringify(images)).digest('hex').slice(0, 32);
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name: `schema-${revision}` },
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

export function renderDeployment(infrastructure, release) {
  const cells = Object.keys(infrastructure?.cells ?? {});
  if (infrastructure?.version !== 1 || infrastructure.scope !== 'country' || infrastructure.country !== 'es'
      || cells.length !== 1 || cells[0] !== 'es-01') {
    throw new Error('Select es-01 infrastructure with deploy/aws/handoff.mjs');
  }

  const source = release?.images ?? {};
  if (release?.version !== 1 || Object.keys(release).length !== 2
      || Object.keys(source).length !== contract.roles.length
      || Object.entries(source).some(([role, image]) => !contract.roles.includes(role) || !hasPinnedImage(image))
      || source.api !== source.portal) {
    throw new Error('Invalid release images: use registry addresses and digests for all P1 roles, and the API image for the portal');
  }

  const images = Object.fromEntries(contract.roles.map(role => [role, source[role]]));
  const files = [
    ['release.json', { version: 1, images }],
    ['schema.yaml', schemaJob(images)],
    ['country.yaml', countryWorkloads(images)],
  ].map(([path, contents]) => ({ path, contents: `${JSON.stringify(contents, null, 2)}\n` }));
  const treeDigest = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { files, treeDigest };
}
