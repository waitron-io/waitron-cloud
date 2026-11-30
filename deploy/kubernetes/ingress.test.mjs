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
    [30443, 'TCP', 'https'],
    [31820, 'UDP', 51820],
    [30999, 'TCP', 443],
  ]);
});

test('the Spain proxy uses the practice certificate for the account hostname', () => {
  const { items } = readManifest(renderSpain().files, 'country.yaml');
  const config = items.find(item => item.kind === 'ConfigMap' && item.metadata.name === 'country-proxy');
  assert.ok(config, 'country.yaml must include the country proxy configuration');
  const cfg = config.data['country-proxy.cfg'];
  assert.match(cfg, /acl practice_sni req\.ssl_sni -m str d667-practice\.waitron\.io\n[\s\S]*use_backend account_tls if practice_sni\n/);
  assert.match(cfg, /bind 127\.0\.0\.1:3443 accept-proxy ssl crt \/run\/practice-tls\/proxy\.pem strict-sni/);
  const gateway = items.find(item => item.kind === 'Deployment' && item.metadata.name === 'remote-gateway');
  const pod = gateway.spec.template.spec;
  const proxy = pod.containers.find(container => container.name === 'proxy');
  assert.ok(proxy.volumeMounts.some(mount => mount.name === 'practice-tls' && mount.mountPath === '/run/practice-tls' && mount.readOnly));
  assert.equal(pod.volumes.find(volume => volume.name === 'practice-tls').secret.secretName, 'spain-practice-tls');
});
