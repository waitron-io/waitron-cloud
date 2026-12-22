import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {randomUUID, X509Certificate} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join, resolve} from 'node:path';
import {after, before, test} from 'node:test';
import {connect} from 'node:tls';

const name = `waitron-cloud-certificate-test-${randomUUID()}`, host = 'portal.example.test';
const root = mkdtempSync(join(tmpdir(), 'cloud-certificate-test-'));
const issued = join(root, 'issued'), served = join(root, 'served'), bin = join(root, 'bin'), proxyFile = join(served, 'proxy.pem');
const ownedImage = process.env.TEST_CLOUD_DOCKER_PROOF_IMAGE ? undefined : name;
const run = (command, args) => execFileSync(command, args, {encoding: 'utf8', timeout: 180_000, stdio: ['ignore', 'pipe', 'pipe']}).trim();
const docker = (...args) => run('docker', args);
const realDocker = run('/bin/sh', ['-c', 'command -v docker']);

function certificate(label, {dns = host, signed = true} = {}) {
  const at = suffix => join(root, `${label}.${suffix}`);
  run('openssl', ['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', `/CN=${label}`, '-keyout', at('key'), '-out', at('csr')]);
  writeFileSync(at('ext'), signed ? `subjectAltName=DNS:${dns}\n` : `subjectAltName=DNS:${dns}\nbasicConstraints=critical,CA:TRUE\n`);
  run('openssl', ['x509', '-req', '-in', at('csr'), '-days', '90', '-set_serial', `0x${randomUUID().replaceAll('-', '')}`, '-extfile', at('ext'), '-out', at('crt'),
    ...(signed ? ['-CA', join(root, 'ca.crt'), '-CAkey', join(root, 'ca.key')] : ['-signkey', at('key')])]);
  return {chain: readFileSync(at('crt'), 'utf8'), key: readFileSync(at('key'), 'utf8')};
}
function issue({chain, key}) {
  writeFileSync(join(issued, 'fullchain.pem'), chain);
  writeFileSync(join(issued, 'privkey.pem'), key);
}
function install(env = {}) {
  const result = spawnSync('bash', ['deploy/one-host/certificate/install.sh'], {encoding: 'utf8', timeout: 90_000, env: {...process.env,
    CERTIFICATE_NAME: host, CERTIFICATE_ISSUED_DIR: issued, CERTIFICATE_SERVED_DIR: served, CERTIFICATE_COMPOSE_PROJECT: name, ...env}});
  assert.ifError(result.error);
  const output = result.stdout + result.stderr;
  assert.doesNotMatch(output, /PRIVATE KEY/);
  for (const line of readFileSync(join(issued, 'privkey.pem'), 'utf8').split('\n').slice(1, -2)) assert.ok(!output.includes(line));
  assert.deepEqual(readdirSync(served), ['proxy.pem']);
  return {status: result.status, output};
}
const fingerprint = ({chain}) => new X509Certificate(chain).fingerprint256;
async function serving() {
  const port = docker('port', name, '443/tcp').split(':').at(-1);
  const socket = connect({host: '127.0.0.1', port, servername: host, rejectUnauthorized: false});
  try {
    await new Promise((ok, fail) => socket.once('secureConnect', ok).once('error', fail).setTimeout(2000, () => socket.destroy(Error('TLS timed out'))));
    return socket.getPeerCertificate().fingerprint256;
  } finally {socket.destroy();}
}
async function eventuallyServing() {
  for (let attempt = 0; ; attempt++) {
    try {return await serving();}
    catch (error) {if (attempt === 40) throw error;}
    await new Promise(done => setTimeout(done, 250));
  }
}

let first, second;
before(async () => {
  for (const directory of [issued, served, bin]) mkdirSync(directory);
  if (ownedImage) docker('build', '-q', '-f', 'deploy/test-cloud/test-fixtures/proxy.Dockerfile', '-t', ownedImage, '.');
  certificate('ca', {signed: false});
  first = certificate('first');
  second = certificate('second');
  writeFileSync(proxyFile, first.chain + first.key, {mode: 0o600});
  docker('run', '--detach', '--name', name, '--label', `com.docker.compose.project=${name}`, '--label', 'com.docker.compose.service=proxy',
    '--init', '--read-only', '--restart', 'unless-stopped', '--publish', '127.0.0.1::443', '--add-host', 'account:127.0.0.1',
    '--env', `CLOUD_HTTPS_HOST=${host}`, '--env', 'SSL_CERT_FILE=/ca.crt', '--volume', `${join(root, 'ca.crt')}:/ca.crt:ro`,
    '--volume', `${served}:/run/one-host:ro`, '--volume', `${resolve('deploy/one-host/haproxy.cfg')}:/haproxy.cfg:ro`,
    ownedImage ?? process.env.TEST_CLOUD_DOCKER_PROOF_IMAGE, 'haproxy', '-W', '-db', '-f', '/haproxy.cfg');
  assert.equal(await eventuallyServing(), fingerprint(first));
}, {timeout: 180_000});
after(() => {
  spawnSync('docker', ['rm', '--force', '--volumes', name]);
  if (ownedImage) spawnSync('docker', ['image', 'rm', ownedImage]);
  rmSync(root, {recursive: true});
});

test('one-host certificate: a new certificate is served and a second run leaves it alone', async () => {
  issue(second);
  const result = install();
  assert.equal(result.status, 0, result.output);
  assert.equal(await serving(), fingerprint(second));
  const {ino, mode} = statSync(proxyFile);
  assert.equal(mode & 0o777, 0o600);
  assert.deepEqual(install(), {status: 0, output: ''});
  assert.equal(statSync(proxyFile).ino, ino);
});

const half = text => text.slice(0, text.length / 2);
for (const [title, bad, says, env] of [
  ['untrusted', () => certificate('stranger', {signed: false}), /not trusted for the portal/],
  ['for another name', () => certificate('other', {dns: 'other.example.test'}), /not trusted for the portal/],
  ['with another key', () => ({chain: certificate('good').chain, key: first.key}), /cannot use the new certificate and key/],
  ['cut in half', () => ({chain: half(first.chain), key: ''}), /holds no certificate/],
  ['with its key cut in half', () => ({chain: first.chain, key: half(first.key)}), /cannot use the new certificate and key/],
  ['with no running proxy to take it', () => first, /one running proxy/, {CERTIFICATE_COMPOSE_PROJECT: 'another-project'}],
]) {
  test(`one-host certificate: one ${title} changes nothing`, async () => {
    const file = readFileSync(proxyFile), current = await serving();
    issue(bad());
    const result = install(env);
    assert.notEqual(result.status, 0);
    assert.match(result.output, says);
    assert.ok(readFileSync(proxyFile).equals(file));
    assert.equal(await serving(), current);
  });
}

test('one-host certificate: a missed reload fails, the next run repairs it, and the proxy survives a crash', async () => {
  const third = certificate('third'), current = await serving();
  issue(third);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\ncase "$*" in *USR2*) exit 0;; esac\nexec '${realDocker}' "$@"\n`, {mode: 0o755});
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n', {mode: 0o755});
  const missed = install({PATH: bin + delimiter + process.env.PATH});
  assert.notEqual(missed.status, 0);
  assert.match(missed.output, /does not serve the new certificate/);
  assert.equal(await serving(), current);

  const repaired = install();
  assert.equal(repaired.status, 0, repaired.output);
  assert.equal(await serving(), fingerprint(third));

  docker('exec', name, 'sh', '-c', 'kill -KILL $(pidof haproxy)');
  assert.equal(await eventuallyServing(), fingerprint(third));
  assert.equal(docker('inspect', '--format', '{{.RestartCount}}', name), '1');
});
