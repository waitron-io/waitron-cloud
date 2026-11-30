import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readManifest, renderSpain } from './render-fixture.mjs';

test('the Spain render routes load-balancer traffic and health to ready gateway pods', () => {
  const { items } = readManifest(renderSpain().files, 'country.yaml');
  const service = items.find(item => item.kind === 'Service' && item.metadata.name === 'remote-gateway');
  assert.ok(service, 'country.yaml must expose the remote gateway');
  const gateway = items.find(item => item.kind === 'Deployment' && item.metadata.name === 'remote-gateway');
  assert.equal(service.metadata.namespace, 'waitron-cloud-es');
  assert.deepEqual(service.spec.selector, gateway.spec.template.metadata.labels);
  assert.equal(service.spec.type, 'NodePort');
  assert.equal(service.spec.externalTrafficPolicy, 'Cluster');
  assert.notEqual(service.spec.publishNotReadyAddresses, true, 'only ready gateway pods may receive traffic');
  assert.deepEqual(service.spec.ports.map(({ nodePort, protocol = 'TCP', targetPort }) => [nodePort, protocol, targetPort]), [
    [30443, 'TCP', 443],
    [31820, 'UDP', 51820],
    [30999, 'TCP', 443],
  ]);
});
