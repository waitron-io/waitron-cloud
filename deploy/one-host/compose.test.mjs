import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {guestMenuAuthority} from '../../packages/remote-access/src/config.ts';

const inputs = {
  CLOUD_IMAGE: 'waitron-cloud:sample',
  CLOUD_DB_PASSWORD: 'sample-password',
  CLOUD_HTTPS_BIND: '127.0.0.1:8443',
  CLOUD_HTTPS_HOST: 'account.example.test:8443',
  CLOUD_TLS_PEM: './sample.pem',
  CLOUD_PASSWORD_CORPUS: './sample-corpus',
  CLOUD_EMAIL_ACTIVE_KEY_ID: 'sample',
  CLOUD_EMAIL_KEYS: '{}',
  CLOUD_HTTP_RATE_KEY: '1'.repeat(64),
  CLOUD_FACTOR_ACTIVE_KEY_ID: 'sample',
  CLOUD_FACTOR_KEYS: '{}',
  CLOUD_PAIRING_ACTIVE_KEY_ID: 'sample',
  CLOUD_PAIRING_KEYS: '{}',
  CLOUD_INSTALLATION_ISSUER_KEY: 'sample-issuer',
};

function render(overrides = {}) {
  const args = ['compose', '--env-file', '/dev/null', '-f', 'deploy/one-host/compose.yaml', 'config', '--format', 'json'];
  const env = {...process.env};
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLOUD_') || key.startsWith('COMPOSE_')) delete env[key];
  }
  return spawnSync('docker', args, {encoding: 'utf8', env: {...env, ...inputs, ...overrides}});
}

function deployment() {
  const result = render({CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID: 'ambient-shell-value'});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('one-host publishes HTTPS and keeps the production account and database private', () => {
  const {services} = deployment();
  assert.deepEqual(Object.keys(services).sort(), ['account', 'migrate', 'postgres', 'proxy']);
  const {account, postgres, migrate, proxy} = services;
  assert.equal(account.environment.NODE_ENV, 'production');
  assert.equal(account.environment.CLOUD_HTTP_HOST, '0.0.0.0');
  assert.equal(account.environment.CLOUD_PORTAL_ASSETS_DIR, '/app/apps/portal/dist');
  assert.equal(account.networks.private.ipv4_address, guestMenuAuthority.host);
  assert.equal(account.environment.CLOUD_HTTP_TRUSTED_PROXY_IPS, proxy.networks.private.ipv4_address);
  assert.equal(proxy.environment.CLOUD_HTTPS_HOST, 'account.example.test:8443');
  assert.equal(account.environment.CLOUD_PORTAL_ORIGIN, 'https://account.example.test:8443');
  assert.deepEqual(proxy.ports.map(({host_ip, published, target}) => [host_ip, published, target]), [['127.0.0.1', '8443', 443]]);
  for (const service of [account, migrate, postgres]) assert.equal(service.ports, undefined);
  assert.ok(postgres.volumes.some(volume => volume.type === 'volume' && volume.target === '/var/lib/postgresql'));
  assert.equal(migrate.depends_on.postgres.condition, 'service_healthy');
  assert.equal(account.depends_on.migrate.condition, 'service_completed_successfully');
  assert.deepEqual(account.command, ['node', 'deploy/local-stack/schema-consumer.mjs', 'packages/account-http/src/server-cli.ts']);
});

test('one-host confines credentials and leaves the menu disabled', () => {
  const {services} = deployment();
  for (const [name, service] of Object.entries(services)) {
    const env = service.environment ?? {};
    assert.equal(env.CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID, undefined, name);
    assert.equal(env.CLOUD_SETUP_PAIRING_PUBLIC_KEY, undefined, name);
    assert.equal(env.CLOUD_SETUP_PAIRING_REDIRECT_URI, undefined, name);
    assert.equal(service.privileged, undefined, name);
    assert.ok(!(service.volumes ?? []).some(volume => volume.source === '/var/run/docker.sock'), name);
    for (const key of ['CLOUD_EMAIL_KEYS', 'CLOUD_FACTOR_KEYS', 'CLOUD_PAIRING_KEYS', 'CLOUD_HTTP_RATE_KEY', 'CLOUD_INSTALLATION_ISSUER_KEY']) {
      assert.equal(env[key], name === 'account' ? inputs[key] : undefined, `${name}: ${key}`);
    }
  }
  assert.equal(services.proxy.environment.DATABASE_URL, undefined);
  for (const [service, target] of [['account', '/run/one-host/password-corpus'], ['proxy', '/run/one-host/proxy.pem']]) {
    const mount = services[service].volumes.find(volume => volume.target === target);
    assert.equal(mount?.read_only, true);
    assert.equal(mount.bind.create_host_path ?? false, false);
  }
});

test('one-host opens demo signup at the account and proxy only for an explicit rehearsal', () => {
  for (const [overrides, expected] of [[{}, 'false'], [{CLOUD_DEMO_PAIRING: 'true'}, 'true']]) {
    const result = render(overrides);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const {services} = JSON.parse(result.stdout);
    assert.equal(services.account.environment.CLOUD_DEMO_PAIRING, expected);
    assert.equal(services.proxy.environment.CLOUD_DEMO_PAIRING, expected);
  }
});

test('one-host refuses to render without its required settings', () => {
  for (const key of Object.keys(inputs)) {
    const result = render({[key]: ''});
    assert.ifError(result.error);
    assert.notEqual(result.status, 0, key);
    assert.match(result.stderr, new RegExp(key));
  }
});
