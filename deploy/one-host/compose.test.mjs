import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {database} from '../../packages/account-http/test/fixtures.ts';
import {accountHttpConfig, factorConfigFromEnv} from '../../packages/account-http/src/config.ts';
import {CloudActions} from '../../packages/registration/src/cloud-actions.ts';
import {guestMenuAuthority} from '../../packages/remote-access/src/config.ts';

const inputs = {
  CLOUD_IMAGE: 'waitron-cloud:sample',
  CLOUD_DB_PASSWORD: 'sample-password',
  CLOUD_HTTPS_BIND: '127.0.0.1:8443',
  CLOUD_HTTPS_HOST: 'account.example.test:8443',
  CLOUD_TLS_DIR: './sample-tls',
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

function render(overrides = {}, {envFile = '/dev/null', profiles = []} = {}) {
  const args = ['compose', ...profiles.flatMap(profile => ['--profile', profile]), '--env-file', envFile, '-f', 'deploy/one-host/compose.yaml', 'config', '--format', 'json'];
  const env = {...process.env};
  for (const key of Object.keys(env)) {
    if (key.startsWith('CLOUD_') || key.startsWith('COMPOSE_')) delete env[key];
  }
  return spawnSync('docker', args, {encoding: 'utf8', env: {...env, ...inputs, ...overrides}});
}

function deployment(overrides = {}, options) {
  const result = render({CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID: 'ambient-shell-value', ...overrides}, options);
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

test('one-host confines credentials and never passes the pilot menu setting', () => {
  const {services} = deployment({}, {profiles: ['email', 'menu']});
  for (const [name, service] of Object.entries(services)) {
    const env = service.environment ?? {};
    assert.equal(env.CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID, undefined, name);
    assert.equal(env.CLOUD_SETUP_PAIRING_PUBLIC_KEY, undefined, name);
    assert.equal(env.CLOUD_SETUP_PAIRING_REDIRECT_URI, undefined, name);
    assert.equal(service.privileged, undefined, name);
    assert.ok(!(service.volumes ?? []).some(volume => volume.source === '/var/run/docker.sock'), name);
    for (const key of ['CLOUD_EMAIL_KEYS', 'CLOUD_FACTOR_KEYS', 'CLOUD_PAIRING_KEYS', 'CLOUD_HTTP_RATE_KEY', 'CLOUD_INSTALLATION_ISSUER_KEY']) {
      const holders = key === 'CLOUD_EMAIL_KEYS' ? ['account', 'email-worker', 'monitor-worker'] : ['account'];
      assert.equal(env[key], holders.includes(name) ? inputs[key] : undefined, `${name}: ${key}`);
    }
  }
  assert.equal(services.proxy.environment.DATABASE_URL, undefined);
  for (const [service, target] of [['account', '/run/one-host/password-corpus'], ['proxy', '/run/one-host']]) {
    const mount = services[service].volumes.find(volume => volume.target === target);
    assert.equal(mount?.read_only, true);
    assert.equal(mount.bind.create_host_path ?? false, false);
  }
});

test('one-host keeps the backup copies being moved on a disk volume, and names the folder only when backups are on', () => {
  const settings = {CLOUD_BACKUP_MASTER_KEY: 'a'.repeat(64), CLOUD_BACKUP_AUTHORITY: '{}',
    CLOUD_BACKUP_ENDPOINT: 'https://storage.example.test', CLOUD_BACKUP_REGION: 'local',
    CLOUD_BACKUP_ACCESS_KEY: 'sample', CLOUD_BACKUP_SECRET_KEY: 'sample-secret'};
  const {services, volumes} = deployment(settings);
  const {account} = services;
  for (const [key, value] of Object.entries(settings)) {
    assert.equal(account.environment[key], value, key);
    assert.deepEqual(Object.keys(services).filter(name => services[name].environment?.[key]), ['account']);
  }
  const stage = account.environment.CLOUD_BACKUP_STAGE_ROOT;
  const mount = account.volumes.find(({target}) => stage.startsWith(`${target}/`));
  assert.equal(mount?.type, 'volume');
  // A driver option could still put the volume in memory.
  assert.equal(volumes[mount.source].driver_opts, undefined);
  for (const path of account.tmpfs) assert.ok(!`${stage}/`.startsWith(`${path.split(':')[0]}/`), path);
  assert.equal(deployment().services.account.environment.CLOUD_BACKUP_STAGE_ROOT, '');
});

test('the one-host account server starts without backup settings', {skip: !process.env.TEST_DATABASE_URL}, async t => {
  const db = await database();
  t.after(() => db.close());
  const directory = mkdtempSync(join(tmpdir(), 'one-host-start-'));
  t.after(() => rmSync(directory, {recursive: true}));
  const corpus = join(directory, 'corpus');
  writeFileSync(corpus, `${'0'.repeat(64)}\n`);
  const keys = JSON.stringify({sample: 'a'.repeat(64)});
  const {environment} = deployment({CLOUD_EMAIL_KEYS: keys, CLOUD_FACTOR_KEYS: keys, CLOUD_PAIRING_KEYS: keys,
    CLOUD_INSTALLATION_ISSUER_KEY: generateKeyPairSync('ed25519').privateKey.export({type: 'pkcs8', format: 'der'}).toString('base64url'),
  }).services.account;
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-c search_path=${db.schema}`);
  // Only what the container supplies differs: the database, the mounted file, the built portal and the port.
  const env = {...environment, PATH: process.env.PATH, DATABASE_URL: url.href, CLOUD_COMPROMISED_PASSWORD_CORPUS: corpus,
    CLOUD_PORTAL_ASSETS_DIR: '', CLOUD_HTTP_HOST: '127.0.0.1', CLOUD_HTTP_PORT: '0'};
  for (const key of Object.keys(env)) if (env[key] === null) delete env[key];
  const child = spawn(process.execPath, ['packages/account-http/src/server-cli.ts'], {env, stdio: ['ignore', 'pipe', 'pipe']});
  const exited = once(child, 'exit');
  t.after(async () => {child.kill('SIGKILL'); await exited;});
  let log = '';
  child.stderr.on('data', chunk => {log += chunk;});
  const started = await Promise.race([once(child.stdout, 'data').then(([chunk]) => String(chunk)), exited.then(() => log)]);
  assert.match(started, /"status":"listening"/);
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

test('one-host lets a preparation venue go live only when the setting is on', () => {
  for (const [overrides, expected] of [[{}, 'false'], [{CLOUD_PREPARATION_GO_LIVE: 'true'}, 'true']]) {
    assert.equal(deployment(overrides).services.account.environment.CLOUD_PREPARATION_GO_LIVE, expected);
  }
});

test('one-host lets Cloud move to another box only when the setting is on', () => {
  for (const [overrides, expected] of [[{}, 'false'], [{CLOUD_BOX_MOVES: 'true'}, 'true']]) {
    assert.equal(deployment(overrides).services.account.environment.CLOUD_BOX_MOVES, expected);
  }
});

test('one-host runs the email worker only when its profile is on', () => {
  const smtp = {CLOUD_SMTP_HOST: 'relay.example.test', CLOUD_SMTP_PORT: '2465', CLOUD_SMTP_USER: 'sample-user',
    CLOUD_SMTP_PASSWORD: 'sample-smtp-password', CLOUD_MAIL_FROM: 'accounts@example.test'};
  const {services} = deployment(smtp, {profiles: ['email']});
  assert.deepEqual(Object.keys(services).sort(), ['account', 'email-worker', 'migrate', 'monitor-worker', 'postgres', 'proxy']);
  const {'email-worker': worker, account} = services;
  const monitor = services['monitor-worker'];
  assert.deepEqual(monitor.command, ['node', 'deploy/local-stack/schema-consumer.mjs', 'packages/registration/src/monitor-cli.ts']);
  assert.equal(monitor.depends_on.migrate.condition, 'service_completed_successfully');
  assert.equal(monitor.ports, undefined);
  assert.deepEqual(Object.keys(monitor.networks), ['private']);
  const alerts = {CLOUD_SKIP_TEST_ALERTS: '1', CLOUD_SILENT_BOX_ALERTS: '1'};
  assert.deepEqual(monitor.environment, {...alerts, NODE_ENV: 'production',
    DATABASE_URL: account.environment.DATABASE_URL, CLOUD_PORTAL_ORIGIN: account.environment.CLOUD_PORTAL_ORIGIN,
    CLOUD_EMAIL_ACTIVE_KEY_ID: inputs.CLOUD_EMAIL_ACTIVE_KEY_ID, CLOUD_EMAIL_KEYS: inputs.CLOUD_EMAIL_KEYS});
  const stopped = deployment({CLOUD_SILENT_BOX_ALERTS: '0'}, {profiles: ['email']});
  for (const name of ['monitor-worker', 'email-worker']) {
    assert.equal(stopped.services[name].environment.CLOUD_SILENT_BOX_ALERTS, '0');
    assert.equal(stopped.services[name].environment.CLOUD_SKIP_TEST_ALERTS, '1');
  }
  assert.deepEqual(worker.command, ['node', 'packages/registration/src/email-worker-cli.ts']);
  assert.deepEqual(worker.environment, {...alerts, ...smtp, NODE_ENV: 'production', CLOUD_MAIL_TRANSPORT: 'smtp',
    DATABASE_URL: account.environment.DATABASE_URL, CLOUD_PORTAL_ORIGIN: account.environment.CLOUD_PORTAL_ORIGIN,
    CLOUD_EMAIL_ACTIVE_KEY_ID: inputs.CLOUD_EMAIL_ACTIVE_KEY_ID, CLOUD_EMAIL_KEYS: inputs.CLOUD_EMAIL_KEYS,
    NODE_EXTRA_CA_CERTS: '/run/one-host/relay-ca.pem', CLOUD_MAIL_PROVIDER: 'generic',
    CLOUD_SES_FEEDBACK_CONFIG_FILE: '/run/one-host/ses-settings.json', CLOUD_MAIL_RECIPIENT_KEYS: '',
    CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID: '', CLOUD_OPERATOR_ACCOUNT_ID: ''});
  for (const [overrides, source] of [[{}, '/dev/null'], [{CLOUD_SMTP_CA_FILE: ''}, '/dev/null'], [{CLOUD_SMTP_CA_FILE: '/sample/relay-ca.pem'}, '/sample/relay-ca.pem']]) {
    const {volumes} = deployment(overrides, {profiles: ['email']}).services['email-worker'];
    assert.deepEqual(volumes.map(({type, source, target, read_only}) => ({type, source, target, read_only})),
      [{type: 'bind', source, target: '/run/one-host/relay-ca.pem', read_only: true},
        {type: 'bind', source: '/dev/null', target: '/run/one-host/ses-settings.json', read_only: true}]);
    for (const {bind} of volumes) assert.equal(bind.create_host_path ?? false, false);
  }
  assert.equal(worker.ports, undefined);
  assert.equal(worker.read_only, true);
  assert.equal(worker.restart, 'unless-stopped');
  assert.equal(worker.depends_on.migrate.condition, 'service_completed_successfully');
  for (const [name, service] of Object.entries(services)) {
    if (name !== 'email-worker') assert.equal(service.environment.CLOUD_SMTP_PASSWORD, undefined, name);
  }
  assert.equal(deployment({}, {profiles: ['email']}).services['email-worker'].environment.CLOUD_SMTP_PORT, '465');
});

test('one-host passes the Amazon settings to the email worker only', () => {
  const recipientKeys = '{"sample":"sample-recipient-key"}';
  const {services} = deployment({CLOUD_MAIL_PROVIDER: 'ses', CLOUD_SES_SETTINGS_FILE: '/sample/ses-paris.json',
    CLOUD_MAIL_RECIPIENT_KEYS: recipientKeys, CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID: 'sample-recipient'}, {profiles: ['email', 'menu']});
  const {environment, volumes} = services['email-worker'];
  assert.equal(environment.CLOUD_MAIL_PROVIDER, 'ses');
  assert.equal(environment.CLOUD_MAIL_RECIPIENT_KEYS, recipientKeys);
  assert.equal(environment.CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID, 'sample-recipient');
  const mount = volumes.find(({target}) => target === environment.CLOUD_SES_FEEDBACK_CONFIG_FILE);
  assert.equal(mount?.source, '/sample/ses-paris.json');
  assert.equal(mount.read_only, true);
  for (const [name, service] of Object.entries(services)) {
    if (name !== 'email-worker') assert.doesNotMatch(JSON.stringify(service), /CLOUD_MAIL_|CLOUD_SES_|ses-paris|sample-recipient/, name);
  }
});

test('one-host gives the invited address to the account and only a flag to the proxy', () => {
  for (const [overrides, flag] of [[{}, ''], [{CLOUD_SIGNUP_EMAIL: ''}, ''], [{CLOUD_SIGNUP_EMAIL: 'owner@example.test'}, 'true']]) {
    const {services} = deployment(overrides, {profiles: ['email']});
    // Compose renders an unset bare key as null and leaves it out of the container.
    assert.equal(services.account.environment.CLOUD_SIGNUP_EMAIL ?? undefined, overrides.CLOUD_SIGNUP_EMAIL);
    assert.equal(services.proxy.environment.CLOUD_INVITED_SIGNUP, flag);
    for (const [name, service] of Object.entries(services)) {
      if (name === 'account') continue;
      assert.equal('CLOUD_SIGNUP_EMAIL' in service.environment, false, name);
      assert.doesNotMatch(JSON.stringify(service), /owner@example\.test/, name);
    }
  }
});

test('one-host gives only the account service the contact and company details, sharing the operator id with the email worker, and starts without them', () => {
  const company = {CLOUD_COMPANY_NAME: 'Synthetic SL', CLOUD_COMPANY_ADDRESS: '1 Synthetic Street', CLOUD_COMPANY_TAX_NUMBER: 'B00000000', CLOUD_COMPANY_REGISTER_ENTRY: 'Synthetic register'};
  const settings = {...company, CLOUD_CONTACT_EMAIL: 'contact@example.test', CLOUD_OPERATOR_ACCOUNT_ID: '11111111-1111-4111-8111-111111111111'};
  for (const [overrides, options] of [[{}], [{}, {envFile: 'deploy/one-host/.env.example'}], [settings]]) {
    const {services} = deployment(overrides, {...options, profiles: ['email', 'menu']});
    const {environment} = services.account;
    for (const key of Object.keys(settings)) assert.equal(environment[key], overrides[key] ?? '', key);
    // The account's own readers, which refuse a malformed value at start. Compose renders the unset bare sign-up key as null.
    const config = accountHttpConfig({...environment, CLOUD_SIGNUP_EMAIL: environment.CLOUD_SIGNUP_EMAIL ?? undefined});
    assert.equal(config.contactEmail, overrides.CLOUD_CONTACT_EMAIL);
    assert.equal(config.company?.name, overrides.CLOUD_COMPANY_NAME);
    assert.doesNotThrow(() => new CloudActions(undefined, environment.CLOUD_OPERATOR_ACCOUNT_ID));
    for (const [name, service] of Object.entries(services)) {
      if (name === 'email-worker') {
        const {CLOUD_OPERATOR_ACCOUNT_ID, ...rest} = service.environment;
        assert.equal(CLOUD_OPERATOR_ACCOUNT_ID, overrides.CLOUD_OPERATOR_ACCOUNT_ID ?? '');
        assert.doesNotMatch(JSON.stringify({...service, environment: rest}), /CLOUD_CONTACT_|CLOUD_COMPANY_|CLOUD_OPERATOR_|contact@example\.test|11111111-1111/);
      } else if (name !== 'account') assert.doesNotMatch(JSON.stringify(service), /CLOUD_CONTACT_|CLOUD_COMPANY_|CLOUD_OPERATOR_|contact@example\.test|11111111-1111/, name);
    }
  }
});

test('the one-host sample settings keep sign-up closed and carry the Spain sign-in policy', t => {
  const sample = 'deploy/one-host/.env.example';
  const {account, proxy} = deployment({}, {envFile: sample}).services;
  assert.equal(account.environment.CLOUD_SIGNUP_EMAIL ?? undefined, undefined);
  assert.equal(proxy.environment.CLOUD_INVITED_SIGNUP, '');
  const perAccount = {limit: 30, windowSeconds: 900}, perAddress = {limit: 30, windowSeconds: 60};
  assert.deepEqual({...factorConfigFromEnv(account.environment).policy}, {
    loginLifetimeMs: 300000, pendingLifetimeMs: 900000, challengeAttempts: 10, enrolmentAttempts: 10,
    loginAccount: perAccount, completeIp: perAddress, completeAccount: perAccount,
    completeChallenge: {limit: 10, windowSeconds: 300}, manageIp: perAddress, manageAccount: perAccount,
  });
  const directory = mkdtempSync(join(tmpdir(), 'one-host-env-'));
  t.after(() => rmSync(directory, {recursive: true}));
  const envFile = join(directory, '.env');
  writeFileSync(envFile, `${readFileSync(sample, 'utf8')}\nCLOUD_SIGNUP_EMAIL=owner@example.test\n`);
  const invited = deployment({}, {envFile}).services;
  assert.equal(invited.account.environment.CLOUD_SIGNUP_EMAIL, 'owner@example.test');
  assert.equal(invited.proxy.environment.CLOUD_INVITED_SIGNUP, 'true');
});

test('one-host refuses to render without its required settings', () => {
  for (const key of Object.keys(inputs)) {
    const result = render({[key]: ''});
    assert.ifError(result.error);
    assert.notEqual(result.status, 0, key);
    assert.match(result.stderr, new RegExp(key));
  }
});

test('one-host adds the menu gateway and worker only when the menu is on', t => {
  const remote = mkdtempSync(join(tmpdir(), 'one-host-menu-'));
  t.after(() => rmSync(remote, {recursive: true}));
  writeFileSync(join(remote, 'worker.env'), 'AWS_SECRET_ACCESS_KEY=sample-aws-key\nCLOUD_DNS_SUFFIX=menus.example.test\n');
  const settings = {CLOUD_REMOTE_DIR: remote, CLOUD_GATEWAY_CELL: 'production', CLOUD_GATEWAY_SUBNET: '7',
    CLOUD_GATEWAY_CELL_ID: '11111111-1111-4111-8111-111111111111', CLOUD_GATEWAY_UDP_BIND: '192.0.2.10:51820',
    CLOUD_CUSTOMER_MENU_CELLS: '11111111-1111-4111-8111-111111111111'};
  assert.deepEqual(Object.keys(deployment(settings).services).sort(), ['account', 'migrate', 'postgres', 'proxy']);
  const {services, volumes} = deployment({...settings, COMPOSE_PROFILES: 'menu'});
  assert.deepEqual(Object.keys(services).sort(), ['account', 'gateway', 'menu-worker', 'migrate', 'postgres', 'proxy']);
  const {gateway, 'menu-worker': worker, proxy, account} = services;

  const udp = Object.entries(services).flatMap(([name, {ports = []}]) => ports.filter(port => port.protocol === 'udp')
    .map(({host_ip, published, target}) => [name, host_ip, published, target]));
  assert.deepEqual(udp, [['gateway', '192.0.2.10', '51820', 51820]]);
  assert.equal(gateway.ports.length, 1);
  assert.equal(worker.ports, undefined);
  assert.equal(gateway.networks.private.ipv4_address, '10.79.0.4');
  assert.equal(gateway.networks.private.ipv4_address, guestMenuAuthority.gateway);
  assert.deepEqual(gateway.environment, {NODE_ENV: 'production', GATEWAY_PRODUCTION_GUEST_MENU: '1',
    GATEWAY_COLLECTION_LIMIT: '60', GATEWAY_CELL_ID: settings.CLOUD_GATEWAY_CELL_ID, GATEWAY_SUBNET: '7',
    GATEWAY_PROXY_SOURCE: proxy.networks.private.ipv4_address, GATEWAY_TRUST_KEY: '/keys/issuer.pem',
    GATEWAY_BOT_KEY: '/keys/bot.key', GATEWAY_WIREGUARD_KEY: '/keys/wireguard.key'});
  const override = deployment({...settings, COMPOSE_PROFILES: 'menu', CLOUD_GATEWAY_COLLECTION_LIMIT: '7'}).services;
  assert.deepEqual(Object.keys(override).filter(name => override[name].environment?.GATEWAY_COLLECTION_LIMIT), ['gateway']);
  assert.equal(override.gateway.environment.GATEWAY_COLLECTION_LIMIT, '7');
  assert.equal(gateway.read_only, true);
  assert.deepEqual(gateway.cap_add, ['NET_ADMIN']);
  assert.equal(gateway.cap_drop, undefined, 'the gateway needs the default permissions to read the operator\'s key files');
  assert.deepEqual(Object.keys(proxy.depends_on), ['account']);

  const binds = service => service.volumes.filter(({type}) => type === 'bind').map(({source, target, read_only = false, bind}) => {
    assert.equal(bind?.create_host_path ?? false, false, target);
    return [source.replace(remote, ''), target, read_only];
  });
  assert.deepEqual(binds(gateway), [['/gateway/issuer.pem', '/keys/issuer.pem', true], ['/gateway/bot.key', '/keys/bot.key', true],
    ['/gateway/production/wireguard.key', '/keys/wireguard.key', true], ['/out/production', '/input', true]]);
  assert.deepEqual(binds(worker), [['/worker', '/worker', true], ['/worker/public-keys', '/worker/public-keys', false], ['/out', '/out', false]]);
  assert.deepEqual(gateway.volumes.filter(({type}) => type === 'volume').map(({source, target}) => [volumes[source].name, target]),
    [['one-host_gateway-state-production', '/state']]);

  assert.equal(worker.environment.DATABASE_URL, account.environment.DATABASE_URL);
  assert.equal(account.environment.CLOUD_CUSTOMER_MENU_CELLS, settings.CLOUD_CUSTOMER_MENU_CELLS);
  assert.equal(worker.environment.CLOUD_CUSTOMER_MENU_CELLS, settings.CLOUD_CUSTOMER_MENU_CELLS);
  for (const [name, service] of Object.entries(services)) {
    assert.equal(JSON.stringify(service).includes('sample-aws-key'), name === 'menu-worker', name);
  }

  const sample = JSON.parse(readFileSync('deploy/one-host/worker.example.json', 'utf8'));
  const {dnsModule, accountKeyFile} = sample.acme;
  assert.ok(existsSync(dnsModule.replace('/app/', '')), dnsModule);
  assert.match(sample.keyDirectory, /^\/worker\/public-keys$/);
  for (const path of [accountKeyFile, ...sample.routes.map(route => route.signingKeyFile)]) assert.match(path, /^\/worker\//);
  assert.deepEqual(sample.routes.map(({output, publicCertificates}) => [output, publicCertificates]),
    [['/out/production/manifest.json', '/out/production/public-certs']]);
  assert.equal(sample.routes[0].cellId, gateway.environment.GATEWAY_CELL_ID);
});

test('feedback opts in separately and shares recipient settings without the sending password', () => {
  const options = {CLOUD_SMTP_PASSWORD: 'send-only', CLOUD_SES_SETTINGS_FILE: '/sample/paris.json',
    CLOUD_MAIL_RECIPIENT_KEYS: 'recipient-keys', CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID: 'sample',
    CLOUD_SES_READER_PROFILE_FILE: '/sample/reader', CLOUD_OPERATOR_ACCOUNT_ID: 'operator',
    CLOUD_PAID_MAIL_COMPLAINT_MINIMUM: '3'};
  const {services} = deployment(options, {profiles: ['email', 'feedback']});
  const reader = services.feedback;
  assert.ok(reader);
  assert.deepEqual(reader.command, ['node', 'deploy/local-stack/schema-consumer.mjs', 'packages/registration/src/ses-feedback-cli.ts']);
  const env = reader.environment;
  assert.equal(env.AWS_PROFILE, 'feedback');
  assert.equal(reader.stop_grace_period, '25s');
  assert.equal(env.CLOUD_SES_FEEDBACK_CONSUMER, 'enabled');
  assert.equal(env.CLOUD_OPERATOR_ACCOUNT_ID, 'operator');
  assert.equal(env.CLOUD_PAID_MAIL_COMPLAINT_MINIMUM, '3');
  for (const key of ['DATABASE_URL', 'CLOUD_EMAIL_ACTIVE_KEY_ID', 'CLOUD_EMAIL_KEYS',
    'CLOUD_MAIL_RECIPIENT_KEYS', 'CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID', 'CLOUD_SES_FEEDBACK_CONFIG_FILE'])
    assert.equal(env[key], services['email-worker'].environment[key], key);
  assert.doesNotMatch(JSON.stringify(reader), /CLOUD_SMTP|send-only/);
  assert.deepEqual(reader.volumes.map(v => [v.source, v.target, v.read_only]), [
    ['/sample/paris.json', env.CLOUD_SES_FEEDBACK_CONFIG_FILE, true], ['/sample/reader', env.AWS_CONFIG_FILE, true]]);
  for (const [name, service] of Object.entries(services))
    if (name !== 'feedback') assert.doesNotMatch(JSON.stringify(service), /sample\/reader/);
});
