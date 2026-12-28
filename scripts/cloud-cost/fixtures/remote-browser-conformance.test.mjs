// Explicit local integration: pinned Waitron routes, generated venue and real gateway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync, randomBytes, randomUUID, createHash } from 'node:crypto';
import {waitForGatewayReady} from '../remote-readiness.mjs';
import * as journey from '../local.mjs';
import {runBrowserFixture} from './browser-diagnostics.mjs';
import { signManifest } from '../../../packages/remote-access/src/manifest.ts';
import { assessAccounting } from '../accounting-policy.mjs';

const environment = { PATH: process.env.PATH, LANG: 'C', TZ: 'UTC' };
const run = (command, args) => runBrowserFixture(command, args, environment);
const docker = (...args) => run('docker', args);
const keyPair = () => {
  const key = generateKeyPairSync('x25519');
  return { privateKey: key.privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64'),
    publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') };
};
const wire = id => {
  const fields = docker('exec', id, 'wg', 'show', 'wg-cloud', 'transfer').split(/\s+/);
  assert.equal(fields.length, 3);
  const received = Number(fields[1]), sent = Number(fields[2]);
  assert.ok(Number.isSafeInteger(received) && Number.isSafeInteger(sent)); return { received, sent };
};
const difference = (before, after) => ({ received: after.received - before.received, sent: after.sent - before.sent });

// Missing runtime assets or allocation authority must fail before any gateway is started.
test('pinned browser backend provisions a generated preproduction allocation', { timeout: 30000 }, () => {
  const fixture = JSON.parse(readFileSync(process.env.COST_BROWSER_FIXTURE, 'utf8'));
  const root = mkdtempSync(join(tmpdir(), 'cloud-browser-native-'));
  try {
    const input = join(root, 'input'), state = join(root, 'state');
    mkdirSync(input); mkdirSync(state, { mode: 0o700 });
    cpSync(fixture.runtime, join(input, 'runtime.mjs'));
    cpSync(fixture.runtimeAssets, join(input, 'assets'), { recursive: true });
    cpSync(fixture.runtimePackages, join(input, 'node_modules'), { recursive: true });
    cpSync(fixture.migrations, join(input, 'migrations'), { recursive: true });
    mkdirSync(join(input, 'dashboard')); writeFileSync(join(input, 'dashboard/index.html'), '<title>Generated</title>');
    const certificate = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', join(input, 'staff.key'), '-out', join(input, 'staff.pem'), '-days', '1', '-subj', '/CN=staff.generated.example.test'],
    { encoding: 'utf8', timeout: 10000 });
    assert.equal(certificate.status, 0, certificate.stderr);
    const backend = readFileSync(new URL('./remote-browser-backend.mjs', import.meta.url), 'utf8')
      .replace("await import('/app/src/peer-cli.ts');", '')
      .replaceAll("'/tmp", "'" + state).replaceAll("'/input", "'" + input)
      .replace('server.listen(8443', 'server.listen(0');
    writeFileSync(join(root, 'backend.mjs'), backend + `
const allocations = store.venue.all(r.sql.raw('select environment, allocation_key, approval from fiscal_allocations'));
console.log('GENERATED_ALLOCATION=' + JSON.stringify(allocations.map(row => ({
  environment: row.environment, generated: row.allocation_key.startsWith('throwaway-'),
  source: JSON.parse(row.approval).sourceId,
}))));
const signedIn = await app.request('/management-api/session', { method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@example.test', password: 'Generated local password' }) });
const cookie = signedIn.headers.get('set-cookie')?.split(';')[0];
const routes = await Promise.all(['/api/theme', '/management-api/disk-stop'].map(async path => {
  const response = await app.request(path, { headers: { cookie: cookie ?? '' } });
  return { path, status: response.status };
}));
console.log('GENERATED_ROUTES=' + JSON.stringify({ login: signedIn.status, routes }));
process.kill(process.pid, 'SIGTERM');
`);
    const result = spawnSync(process.execPath, [join(root, 'backend.mjs')], { encoding: 'utf8', timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    const record = result.stdout.split('\n').find(line => line.startsWith('GENERATED_ALLOCATION='));
    assert.ok(record, result.stdout);
    assert.deepEqual(JSON.parse(record.slice('GENERATED_ALLOCATION='.length)), [
      { environment: 'preproduction', generated: true, source: 'throwaway-preproduction' },
    ]);
    const routes = result.stdout.split('\n').find(line => line.startsWith('GENERATED_ROUTES='));
    assert.ok(routes, result.stdout);
    assert.deepEqual(JSON.parse(routes.slice('GENERATED_ROUTES='.length)), { login: 200, routes: [
      { path: '/api/theme', status: 200 }, { path: '/management-api/disk-stop', status: 200 },
    ] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const fault of ['none', 'extra-config', 'missing-cookie', 'missing-bundle', 'late-asset-error', 'page-error', 'outside-request', 'missing-counter', 'mismatched-counter'])
test('pinnedDashboardBrowserLoadsAssetsAuthenticatesReconnectsAndSignsOut_' + fault, { timeout: 120000 }, async t => {
  assert.equal(typeof journey.measureRemoteBrowser, 'function', 'measure genuine owner and public routes');
  const fixture = JSON.parse(readFileSync(process.env.COST_BROWSER_FIXTURE, 'utf8'));
  assert.equal(fixture.revision, '99c265981ba98f1afd0e5fc822624a9a91822ad2');
  assert.equal(createHash('sha256').update(readFileSync(fixture.runtime)).digest('hex'), fixture.runtimeSha256);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cloud-cost-browser-'))), owner = randomUUID();
  const label = 'io.waitron.cloud-cost.remote-browser=' + owner, network = 'cost-remote-' + owner;
  const containers = []; let networkId;
  const accountingFault = ['missing-counter', 'mismatched-counter'].includes(fault);
  const secret = (path, value) => writeFileSync(join(root, path), value, { mode: 0o600 });
  const journal = entries => secret('ownership.json', JSON.stringify({ owner, containers, networkId, entries }));
  const start = args => {
    journal({ state: 'container-intent', sequence: containers.length });
    // Root must read and write this fixture's host-owned private mounts on Linux.
    const id = docker('create', '--pull=never', '--label', label, '--network', network,
      '--cap-drop=ALL', '--cap-add=NET_ADMIN', '--cap-add=NET_BIND_SERVICE', '--cap-add=DAC_OVERRIDE', '--read-only',
      '--security-opt=no-new-privileges:true', '--dns=127.0.0.1', '--log-driver=none',
      '--tmpfs=/tmp:rw,nosuid,size=16m', ...args);
    containers.push(id); journal({ state: 'container-created' }); docker('start', id); return id;
  };
  try {
    mkdirSync(join(root, 'src'), { mode: 0o700 }); mkdirSync(join(root, 'public-certs'), { mode: 0o700 });
    mkdirSync(join(root, 'state'), { mode: 0o700 }); mkdirSync(join(root, 'measure'), { mode: 0o700 });
    cpSync(new URL('../remote.mjs', import.meta.url), join(root, 'measure/remote.mjs'));
    cpSync(new URL('./remote-browser-smoke.mjs', import.meta.url), join(root, 'measure/remote-browser-smoke.mjs'));
    if (accountingFault) secret('measure/remote-browser-smoke.mjs', `
import net from 'node:net'; import {syncBuiltinESMExports} from 'node:module';
const originalServer = net.createServer, written = Object.getOwnPropertyDescriptor(net.Socket.prototype, 'bytesWritten').get;
net.createServer = (options, handle) => originalServer(options, socket => {
  Object.defineProperty(socket, 'bytesWritten', {get() {return ${fault === 'missing-counter' ? 'undefined' : 'written.call(this) + 1'};}});
  handle(socket);
}); syncBuiltinESMExports();
` + readFileSync(new URL('./remote-browser-smoke.mjs', import.meta.url), 'utf8'));
    cpSync(new URL('./remote-waitron-smoke.mjs', import.meta.url), join(root, 'measure/remote-waitron-smoke.mjs'));
    cpSync(new URL('../remote-journey.mjs', import.meta.url), join(root, 'measure/remote-journey.mjs'));
    cpSync(new URL('../remote-readiness.mjs', import.meta.url), join(root, 'measure/remote-readiness.mjs'));
    cpSync(new URL('../browser.mjs', import.meta.url), join(root, 'measure/browser.mjs'));
    cpSync(new URL('./browser-diagnostics.mjs', import.meta.url), join(root, 'measure/browser-diagnostics.mjs'));
    cpSync(realpathSync(join(realpathSync(new URL('../../../packages/ui-smoke/node_modules/playwright', import.meta.url)), '../playwright-core')), join(root, 'measure/node_modules/playwright-core'), { recursive: true });
    mkdirSync(join(root, 'peer'), { mode: 0o700 });
    cpSync(new URL('../../../packages/remote-access/src/', import.meta.url), join(root, 'src'), { recursive: true });
    const gatewayKey = keyPair(), peerKey = keyPair(), cell = randomUUID(), issuer = generateKeyPairSync('ed25519');
    const staffHost = 'staff.generated.example.test', publicHost = 'generated.example.test';
    for (const [name, host] of [['staff', staffHost], ['public', publicHost]])
      run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(root, name + '.key'),
        '-out', join(root, name + '.pem'), '-days', '1', '-subj', '/CN=' + host, '-addext', 'subjectAltName=DNS:' + host]);
    const staffCa = readFileSync(join(root, 'staff.pem')), publicCa = readFileSync(join(root, 'public.pem'));
    secret('public-certs/venue.pem', Buffer.concat([readFileSync(join(root, 'public.key')), publicCa]));
    secret('issuer.pem', issuer.publicKey.export({ type: 'spki', format: 'pem' }));
    secret('wireguard.key', gatewayKey.privateKey); secret('bot.key', randomBytes(32));
    const now = Date.now(); secret('manifest.json', JSON.stringify(signManifest({ version: 1, audience: 'waitron-cloud-gateway',
      cellId: cell, sequence: 1, issuedAt: now, expiresAt: now + 600000, routes: [{ installationId: randomUUID(),
        venueId: randomUUID(), staffHostname: staffHost, publicHostnames: [publicHost], address: '10.77.17.2', port: 443,
        peerPublicKey: peerKey.publicKey }] }, issuer.privateKey)));
    const image = docker('image', 'inspect', 'waitron-cloud-local-remote:dev', '--format', '{{.Id}}');
    assert.match(image, /^sha256:[a-f0-9]{64}$/);
    journal({ state: 'network-intent' }); networkId = docker('network', 'create', '--internal', '--label', label, network);
    journal({ state: 'network-created' });
    const gateway = start(['-v', join(root, 'src') + ':/app/src:ro',
      '-v', join(root, 'measure') + ':/measure:ro', '-v', join(root, 'public.pem') + ':/input/public-ca.pem:ro',
      '-v', join(root, 'state') + ':/state', '-v', join(root, 'public-certs') + ':/input/public-certs:ro',
      ...['issuer.pem', 'wireguard.key', 'bot.key', 'manifest.json'].flatMap(file => ['-v', join(root, file) + ':/input/' + file + ':ro']),
      '-v', join(root, 'staff.pem') + ':/input/venue-ca.pem:ro', '-e', 'GATEWAY_CELL_ID=' + cell,
      '-e', 'GATEWAY_SUBNET=17', '-e', 'GATEWAY_UPSTREAM_CA=/input/venue-ca.pem', image]);
    const gatewayIp = docker('inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', gateway);
    secret('peer/peer.json', JSON.stringify({ address: '10.77.17.2', privateKey: peerKey.privateKey,
      gatewayPublicKey: gatewayKey.publicKey, gatewayEndpoint: gatewayIp + ':51820', upstreamHost: '127.0.0.1', upstreamPort: 8443 }));
    secret('peer/staff.key', readFileSync(join(root, 'staff.key'))); secret('peer/staff.pem', staffCa);
    let backend = readFileSync(new URL('./remote-browser-backend.mjs', import.meta.url), 'utf8');
    const corruption = {
      'missing-cookie': "if (c.req.path === '/management-api/session') c.res.headers.delete('set-cookie');",
    };
    if (fault in corruption) {
      // Corrupt the outgoing response after the real route runs; provisioning and
      // authentication still use the pinned runtime and generated SQLite state.
      backend = backend.replace('const app = new r.Hono();',
        'const app = new r.Hono(); app.use(\"*\", async (c,next) => { await next(); ' + corruption[fault] + ' });');
    }
    secret('peer/backend.mjs', backend);
    cpSync(fixture.runtime, join(root, 'peer/runtime.mjs'));
    cpSync(fixture.runtimeAssets, join(root, 'peer/assets'), { recursive: true });
    cpSync(fixture.runtimePackages, join(root, 'peer/node_modules'), { recursive: true });
    cpSync(fixture.migrations, join(root, 'peer/migrations'), { recursive: true });
    cpSync(fixture.assets, join(root, 'peer/dashboard'), { recursive: true });
    if (fault === 'missing-bundle') rmSync(join(root, 'peer/dashboard/assets'), {recursive:true});
    const extra = {
      'late-asset-error': '<img src="/manage/generated-missing.png">',
      'page-error': '<script>throw Error("Generated browser failure")</script>',
      'outside-request': '<script>fetch("https://blocked.example.test/blocked").catch(()=>{})</script>',
    };
    if (fault in extra) secret('peer/dashboard/index.html', readFileSync(join(root,'peer/dashboard/index.html'),'utf8') + extra[fault]);
    const peer = start(['-v', join(root, 'src') + ':/app/src:ro', '-v', join(root, 'peer') + ':/input:ro', image, 'node', '/input/backend.mjs']);
    await waitForGatewayReady(() => JSON.parse(docker('exec', gateway, 'node', '/measure/remote-waitron-smoke.mjs', 'ready')));
    assert.equal(docker('network', 'inspect', networkId, '--format', '{{.Internal}}'), 'true');
    // Effective mounts contain no source database or staff private key on the gateway.
    for (const id of containers) {
      const info = JSON.parse(docker('inspect', id))[0];
      assert.equal(info.HostConfig.ReadonlyRootfs, true); assert.deepEqual(info.HostConfig.Dns, ['127.0.0.1']);
      assert.ok(info.Mounts.every(m => m.Type === 'tmpfs' && m.Destination === '/tmp'
        || m.Type === 'bind' && m.Source.startsWith(root + '/')), 'only this generated scratch is mounted');
    }
    assert.equal(JSON.parse(docker('inspect', gateway))[0].Mounts.some(m => m.Source.endsWith('staff.key') || m.Source.endsWith('/peer')), false);
    const nodeVersion = docker('exec', peer, 'node', '-p', 'process.version');
    const browserImage = docker('image', 'inspect', 'mcr.microsoft.com/playwright:v1.63.0-noble', '--format', '{{.Id}}');
    const runner = docker('create', '--pull=never', '--label', label, '--network=container:' + gateway,
      '--cap-drop=ALL', '--user', `${process.getuid()}:${process.getgid()}`, '--read-only', '--security-opt=no-new-privileges:true', '--log-driver=none',
      '--tmpfs=/tmp:rw,nosuid,size=512m', '-v', join(root, 'measure') + ':/measure:ro', browserImage, 'sleep', '120');
    containers.push(runner); journal({state:'browser-created'}); docker('start', runner);
    const runnerInfo = JSON.parse(docker('inspect', runner))[0];
    assert.equal(runnerInfo.HostConfig.NetworkMode, 'container:' + gateway);
    assert.equal(runnerInfo.HostConfig.ReadonlyRootfs, true);
    assert.deepEqual(runnerInfo.HostConfig.CapDrop, ['ALL']);
    assert.ok(runnerInfo.Mounts.every(m => m.Type === 'tmpfs' && m.Destination === '/tmp'
      || m.Type === 'bind' && m.Source.startsWith(root + '/') && m.RW === false));
    const browserNodeVersion = docker('exec', runner, 'node', '-p', 'process.version');
    const chromiumVersion = docker('exec', runner, 'node', '--input-type=module', '-e',
      "import {chromium} from '/measure/node_modules/playwright-core/index.mjs'; const browser = await chromium.launch({args:['--no-sandbox']}); process.stdout.write(browser.version()); await browser.close();");
    assert.match(chromiumVersion, /^\d+\.\d+\.\d+\.\d+$/);
    const gatewayBefore = wire(gateway), peerBefore = wire(peer);
    if (fault !== 'none' && !accountingFault) {
      assert.throws(() => docker('exec', runner, 'node', '/measure/remote-browser-smoke.mjs', fault),
        error => error.journeyRefused === true, 'incomplete or outside browser evidence refuses without partial output');
      return;
    }
    const result = JSON.parse(docker('exec', runner, 'node', '/measure/remote-browser-smoke.mjs'));
    const gatewayDelta = difference(gatewayBefore, wire(gateway)), peerDelta = difference(peerBefore, wire(peer));
    assert.deepEqual(gatewayDelta, { received: peerDelta.sent, sent: peerDelta.received });
    assert.ok(result.cachedRequests > 0, 'the reconnect uses the real immutable asset cache');
    assert.equal(result.kind, 'pinned-waitron-browser-gateway'); assert.equal(result.costMeasured, false);
    assert.deepEqual(result.actions, ['login-page', 'sign-in', 'dashboard-read', 'browser-reconnect', 'sign-out']);
    assert.ok(result.requests.document >= 2 && result.requests.script > 0);
    assert.ok(result.requests.api > 0 && result.requests.eventsource > 0);
    assert.equal(result.completedRequests + result.interruptedStreamRequests + result.unfinishedStreamRequests, Object.values(result.requests).reduce((a,b)=>a+b,0));
    assert.equal(result.bodyBytesCoverage, 'completed-requests-only'); assert.equal(result.streamBodyBytes, null);
    assert.equal(result.failedRequests, 0); assert.equal(result.unexpectedResponses, 0);
    assert.equal(result.pageErrors, 0); assert.equal(result.outsideRequests, 0);
    assert.ok(result.completedResponseBodyBytes > 100000, 'real bundled dashboard assets are counted');
    if (accountingFault) {
      assert.equal(result.snapshot.status, 'unknown');
      assert.equal(result.snapshot.reconciled, false);
      assert.equal(assessAccounting({ producer: 'remote', sources: [{ scope: 'remote', record: result.snapshot }] }).publicationEligible, false);
      assert.ok(result.snapshot.observer.bytesFromGateway > result.completedResponseBodyBytes);
      assert.equal(result.snapshot.producer.bytesFromGateway, fault === 'missing-counter' ? null
        : result.snapshot.observer.bytesFromGateway + result.snapshot.producer.connections);
    } else {
      assert.deepEqual(result.snapshot.producer, result.snapshot.observer);
      assert.ok(result.snapshot.producer.bytesFromGateway > result.completedResponseBodyBytes);
    }
    for (const value of ['owner@example.test', 'Generated local password', 'Generated owner', staffHost, publicHost])
      assert.equal(JSON.stringify(result).includes(value), false);
    assert.equal(Object.keys(JSON.parse(docker('inspect', gateway))[0].HostConfig.PortBindings ?? {}).length, 0);
    t.diagnostic(JSON.stringify({ ...result, waitronRevision: fixture.revision, runtimeSha256: fixture.runtimeSha256, nodeVersion, image, browserImage, browserNodeVersion, chromiumVersion, tunnelTotals: gatewayDelta }));
  } finally {
    const ownedContainers = new Set([...containers,
      ...docker('ps', '-aq', '--no-trunc', '--filter', 'label=' + label).split('\n').filter(Boolean)]);
    for (const id of [...ownedContainers].reverse()) {
      assert.equal(docker('inspect', '--format', '{{index .Config.Labels "io.waitron.cloud-cost.remote-browser"}}', id), owner);
      docker('rm', '-f', id);
    }
    const ownedNetworks = new Set([...(networkId ? [networkId] : []),
      ...docker('network', 'ls', '-q', '--no-trunc', '--filter', 'label=' + label).split('\n').filter(Boolean)]);
    for (const id of ownedNetworks) {
      assert.equal(docker('network', 'inspect', id, '--format', '{{index .Labels "io.waitron.cloud-cost.remote-browser"}}'), owner);
      docker('network', 'rm', id);
    }
    assert.equal(docker('ps', '-aq', '--filter', 'label=' + label), '');
    assert.equal(docker('network', 'ls', '-q', '--filter', 'label=' + label), '');
    rmSync(root, { recursive: true });
  }
});
