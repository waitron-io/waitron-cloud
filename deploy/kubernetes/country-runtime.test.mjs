import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderSpain, readManifest, infrastructure } from './render-fixture.mjs';

const files = renderSpain().files;
const country = readManifest(files, 'country.yaml').items;
const schema = readManifest(files, 'schema.yaml');
const pod = name => country.find(item => item.kind === 'Deployment' && item.metadata.name === name).spec.template.spec;
const env = container => Object.fromEntries((container.env ?? []).map(({name, value, valueFrom}) => [name, valueFrom ?? value]));
const secret = (name, key) => ({secretKeyRef: {name, key}});
const config = key => ({configMapKeyRef: {name: 'spain-rehearsal', key}});

test('the migrator and each database consumer connect to the selected writer with hostname and CA verification', () => {
  const consumers = ['account', 'email', 'usage', 'monitor', 'probe', 'remote-worker'];
  for (const {containers: [container], volumes} of [
    ...consumers.map(pod), schema.spec.template.spec,
  ]) {
    const settings = env(container);
    assert.equal(settings.DATABASE_URL,
      'postgresql://$(RDS_LOGIN)@db.eu-south-2.rds.amazonaws.com:5432/cloud_es?sslmode=verify-full&sslrootcert=/run/rds/ca.pem');
    assert.deepEqual(settings.RDS_LOGIN, secret('spain-rds', 'login'));
    assert.ok(Object.keys(settings).indexOf('RDS_LOGIN') < Object.keys(settings).indexOf('DATABASE_URL'));
    assert.deepEqual(volumes.find(volume => volume.name === 'rds-ca').configMap, {name: 'spain-rds-ca'});
    assert.deepEqual(container.volumeMounts.find(mount => mount.name === 'rds-ca'),
      {name: 'rds-ca', mountPath: '/run/rds', readOnly: true});
  }
  assert.equal(env(pod('remote-gateway').containers[0]).DATABASE_URL, undefined);
});

test('database consumers pass through the existing schema gate before their commands run', () => {
  for (const name of ['account', 'email', 'usage', 'monitor', 'probe']) {
    assert.equal(pod(name).containers[0].command[1], 'deploy/local-stack/schema-consumer.mjs');
  }
  assert.equal(pod('remote-worker').containers[0].command[1], 'deploy/kubernetes/remote-worker.mjs');
  assert.equal(schema.spec.template.spec.containers[0].command[1], 'packages/registration/src/migrate-cli.ts');
});

test('account keys are referenced by name and both remote processes select the same cell', () => {
  const account = env(pod('account').containers[0]);
  assert.deepEqual(account.CLOUD_PORTAL_ORIGIN, config('portal-origin'));
  assert.deepEqual(account.CLOUD_HTTP_RATE_KEY, secret('spain-account', 'rate-key'));
  assert.deepEqual(account.CLOUD_INSTALLATION_ISSUER_KEY, secret('spain-account', 'installation-issuer'));
  for (const name of ['account', 'email', 'monitor']) {
    assert.deepEqual(env(pod(name).containers[0]).CLOUD_EMAIL_KEYS, secret('spain-email', 'keys'));
  }
  const worker = pod('remote-worker');
  assert.deepEqual(env(worker.containers[0]).CLOUD_STOCKHOLM_REMOTE_CELL, config('cell-id'));
  assert.deepEqual(env(pod('remote-gateway').containers[0]).GATEWAY_CELL_ID, config('cell-id'));
  assert.deepEqual(worker.volumes.find(volume => volume.name === 'remote-worker').secret,
    {secretName: 'spain-remote-worker', defaultMode: 0o600});
});

test('mail goes only to a private, authenticated Mailpit inbox', () => {
  const email = env(pod('email').containers[0]);
  assert.equal(email.CLOUD_MAIL_TRANSPORT, 'smtp');
  assert.equal(email.CLOUD_SMTP_HOST, 'mailpit.waitron-cloud-es.svc.cluster.local');
  assert.equal(email.CLOUD_SMTP_PORT, '1025');
  assert.deepEqual(email.CLOUD_SMTP_PASSWORD, secret('spain-mailpit', 'password'));
  assert.equal(email.NODE_EXTRA_CA_CERTS, '/run/mailpit/ca.pem');
  assert.deepEqual(pod('email').volumes.find(volume => volume.name === 'mailpit').secret,
    {secretName: 'spain-mailpit', items: [{key: 'ca.pem', path: 'ca.pem'}]});
  const service = country.find(item => item.kind === 'Service' && item.metadata.name === 'mailpit');
  assert.equal(service.spec.type, 'ClusterIP');
  assert.deepEqual(service.spec.ports.map(port => port.port), [1025]);
  const mailpit = env(pod('mailpit').containers[0]);
  assert.equal(mailpit.MP_SMTP_REQUIRE_TLS, 'true');
  assert.equal(mailpit.MP_SMTP_AUTH_FILE, '/run/mailpit/auth');
  assert.equal(mailpit.MP_UI_BIND_ADDR, '127.0.0.1:8025');
  assert.equal(mailpit.MP_SMTP_RELAY_HOST, undefined);
});

test('a handoff must supply a database address and cannot inject URL settings', () => {
  assert.throws(() => renderSpain({...infrastructure, database: undefined}), /Invalid Spain database/);
  const database = {...infrastructure.database, endpoint: 'db.example.test?sslmode=disable'};
  assert.throws(() => renderSpain({...infrastructure, database}), /Invalid Spain database/);
});
