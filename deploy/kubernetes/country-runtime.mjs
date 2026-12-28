const setting = (name, value) => ({name, value});
const secret = (name, key, secretName) => ({name, valueFrom: {secretKeyRef: {name: secretName, key}}});
const config = (name, key) => ({name, valueFrom: {configMapKeyRef: {name: 'spain-rehearsal', key}}});
const secretVolume = (name, secretName, options) => ({name, secret: {secretName, ...options}});
const mount = (name, mountPath) => ({name, mountPath, readOnly: true});

const portalOrigin = config('CLOUD_PORTAL_ORIGIN', 'portal-origin');
const emailKeys = [
  secret('CLOUD_EMAIL_ACTIVE_KEY_ID', 'active-key-id', 'spain-email'),
  secret('CLOUD_EMAIL_KEYS', 'keys', 'spain-email'),
];

function bindDatabase(pod, url) {
  const [container] = pod.containers;
  (container.env ??= []).push(secret('RDS_LOGIN', 'login', 'spain-rds'), setting('DATABASE_URL', url));
  (pod.volumes ??= []).push({name: 'rds-ca', configMap: {name: 'spain-rds-ca'}});
  (container.volumeMounts ??= []).push(mount('rds-ca', '/run/rds'));
}

function mailpit(namespace) {
  const metadata = {name: 'mailpit', namespace};
  const labels = {app: 'mailpit'};
  const selector = {matchLabels: labels};
  return [
    {apiVersion: 'v1', kind: 'Service', metadata, spec: {type: 'ClusterIP', selector: labels, ports: [{port: 1025}]}},
    {apiVersion: 'apps/v1', kind: 'Deployment', metadata, spec: {selector, replicas: 1,
      template: {metadata: {labels}, spec: {automountServiceAccountToken: false,
        volumes: [secretVolume('mailpit', 'spain-mailpit', {items: ['auth', 'tls.crt', 'tls.key'].map(key => ({key, path: key}))})],
        containers: [{
          name: 'mailpit', image: 'docker.io/axllent/mailpit:v1.31.1@sha256:98b916bd3c8d61f7633a52d3ea2f58d00620cb01ca57ab59edde68c347a95365',
          env: [
            setting('MP_SMTP_REQUIRE_TLS', 'true'), setting('MP_SMTP_AUTH_FILE', '/run/mailpit/auth'),
            setting('MP_SMTP_TLS_CERT', '/run/mailpit/tls.crt'), setting('MP_SMTP_TLS_KEY', '/run/mailpit/tls.key'),
            setting('MP_UI_BIND_ADDR', '127.0.0.1:8025'),
          ],
          volumeMounts: [mount('mailpit', '/run/mailpit')],
          readinessProbe: {exec: {command: ['/mailpit', 'readyz']}},
        }],
      }},
    }},
  ];
}

export function bindCountryRuntime(database, country, schema, gatewayEndpoint, backupApiRole) {
  const {endpoint, name, port} = database ?? {};
  // The PostgreSQL client sets the TLS server name only for a hostname.
  if (typeof endpoint !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i.test(endpoint)
      || typeof name !== 'string' || !/^[a-z0-9_]+$/i.test(name)
      || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid Spain database address');
  }
  // Pods receive only the encoded login from the Secret. The rendered URL fixes the TLS policy.
  const url = `postgresql://$(RDS_LOGIN)@${endpoint}:${port}/${name}?sslmode=verify-full&sslrootcert=/run/rds/ca.pem`;
  bindDatabase(schema.spec.template.spec, url);

  const namespace = schema.metadata.namespace;
  for (const {metadata: {name}, spec: {template: {spec: pod}}} of country.items) {
    const [container] = pod.containers;
    if (name === 'remote-gateway') {
      container.env.push(config('GATEWAY_CELL_ID', 'cell-id'));
      continue;
    }
    bindDatabase(pod, url);
    if (name === 'remote-worker') {
      // This worker checks the schema itself. Mount only the inputs it reads and keep its state directory writable.
      const directory = '/run/remote-worker';
      container.env.push(config('CLOUD_STOCKHOLM_REMOTE_CELL', 'cell-id'), setting('LOCAL_STACK_CONFIG_DIR', directory),
        setting('CLOUD_REMOTE_GATEWAY_ENDPOINT', gatewayEndpoint));
      pod.volumes.push(secretVolume('remote-worker', 'spain-remote-worker', {defaultMode: 0o600}));
      for (const file of ['gateway-issuer.pem', 'gateway-signing-key.pem', 'gateway-wireguard.key', 'gateway-manifest.json']) {
        container.volumeMounts.push({...mount('remote-worker', `${directory}/${file}`), subPath: file});
      }
      continue;
    }

    container.command.splice(1, 0, 'deploy/local-stack/schema-consumer.mjs');
    if (['account', 'email', 'monitor'].includes(name)) container.env.push(...emailKeys);
    if (name === 'account') {
      if (backupApiRole) {
        pod.volumes.push({name: 'password-screening', configMap: {name: 'spain-rehearsal',
          items: [{key: 'password-corpus', path: 'password-corpus'}]}});
        container.volumeMounts.push(mount('password-screening', '/run/password-screening'));
        container.env.push(setting('NODE_ENV', 'production'),
          setting('CLOUD_COMPROMISED_PASSWORD_CORPUS', '/run/password-screening/password-corpus'),
          setting('CLOUD_BACKUP_ENDPOINT', 'https://s3.eu-south-2.amazonaws.com'),
          setting('CLOUD_BACKUP_REGION', 'eu-south-2'),
          setting('CLOUD_BACKUP_AUTHORITY', JSON.stringify({
            restoreRole: backupApiRole.replace(/-api$/, '-restore'),
            streamRole: backupApiRole.replace(/-api$/, '-stream'),
          })),
          secret('CLOUD_BACKUP_MASTER_KEY', 'backup-master-key', 'spain-account'),
          secret('CLOUD_RECOVERY_ACTIVE_KEY_ID', 'recovery-active-key-id', 'spain-account'),
          secret('CLOUD_RECOVERY_KEYS', 'recovery-keys', 'spain-account'));
      }
      container.env.push(portalOrigin, setting('CLOUD_COUNTRY_CODE', 'ES'),
        secret('CLOUD_HTTP_RATE_KEY', 'rate-key', 'spain-account'),
        secret('CLOUD_INSTALLATION_ISSUER_KEY', 'installation-issuer', 'spain-account'),
        config('CLOUD_FACTOR_POLICY', 'factor-policy'),
        secret('CLOUD_FACTOR_ACTIVE_KEY_ID', 'factor-active-key-id', 'spain-account'),
        secret('CLOUD_FACTOR_KEYS', 'factor-keys', 'spain-account'),
        secret('CLOUD_PAIRING_ACTIVE_KEY_ID', 'pairing-active-key-id', 'spain-account'),
        secret('CLOUD_PAIRING_KEYS', 'pairing-keys', 'spain-account'));
    }
    if (name === 'email') {
      container.env.push(portalOrigin, setting('CLOUD_MAIL_TRANSPORT', 'smtp'),
        setting('CLOUD_SMTP_HOST', `mailpit.${namespace}.svc.cluster.local`), setting('CLOUD_SMTP_PORT', '1025'),
        setting('CLOUD_SMTP_USER', 'rehearsal'), setting('CLOUD_MAIL_FROM', 'cloud@example.test'),
        secret('CLOUD_SMTP_PASSWORD', 'password', 'spain-mailpit'), setting('NODE_EXTRA_CA_CERTS', '/run/mailpit/ca.pem'));
      pod.volumes.push(secretVolume('mailpit', 'spain-mailpit', {items: [{key: 'ca.pem', path: 'ca.pem'}]}));
      container.volumeMounts.push(mount('mailpit', '/run/mailpit'));
    }
  }
  country.items.push(...mailpit(namespace));
}
