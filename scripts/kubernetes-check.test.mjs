import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bootstrap} from '../deploy/local-stack/bootstrap.mjs';
import {runTestCloudClients} from './test-cloud-integration.mjs';
import {testRuntimeEnvironment} from '../deploy/test-cloud/runtime.mjs';

test('Kubernetes account selects its proxy while other roles discard that input and secrets', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-kube-runtime-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const config = await bootstrap(directory);
  const input = {CLOUD_TEST_SERVICE_PLANS: '1', CLOUD_HTTP_TRUSTED_PROXY_IPS: '10.244.0.12', NODE_AUTH_TOKEN: 'synthetic-not-forwarded'};
  const account = testRuntimeEnvironment('account', config, input);
  assert.equal(account.CLOUD_HTTP_TRUSTED_PROXY_IPS, '10.244.0.12');
  assert.equal(account.NODE_AUTH_TOKEN, undefined);
  assert.equal(testRuntimeEnvironment('account', config, {}).CLOUD_HTTP_TRUSTED_PROXY_IPS, '10.79.0.2');
  for (const role of ['email', 'monitor', 'usage', 'probe', 'backup', 'gateway', 'manifest', 'reconcile', 'translation']) {
    const environment = testRuntimeEnvironment(role, config, input);
    assert.equal(environment.CLOUD_HTTP_TRUSTED_PROXY_IPS, undefined, role);
    assert.equal(environment.NODE_AUTH_TOKEN, undefined, role);
  }
});

for (const detail of ['', ' npm E404']) test('client build records the observed builder without disclosing private output' + detail, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-kube-build-'));
  const before = process.env.PATH;
  t.after(async () => {process.env.PATH = before; await rm(directory, {recursive: true, force: true});});
  const image = 'sha256:' + 'b'.repeat(64);
  await writeFile(join(directory, 'docker'), `#!${process.execPath}
const a=process.argv.slice(2);
if(a[0]==='image'&&a[1]==='inspect')console.log(JSON.stringify([{Id:${JSON.stringify(image)},RepoTags:['d620-pinned:local'],Config:{Labels:{'cloud.waitron-revision':'8eed667ab0586a3144ed7911b57cf50fcb3b0766'}}}]));
if(a[0]==='build'){process.stderr.write(${JSON.stringify('DEPRECATED: The legacy builder is deprecated. Install the buildx component.' + detail + ' PRIVATE_BUILD_CANARY')});process.exit(17);}
`, {mode: 0o700});
  process.env.PATH = directory + ':' + before;
  await assert.rejects(runTestCloudClients({image: 'sha256:' + 'a'.repeat(64), waitronImage: image}), error => {
    assert.equal(error.message, 'integration.command_failed:client-build:integration.client_build_used_legacy_builder');
    assert.equal(String(error.stack).includes('PRIVATE_BUILD_CANARY'), false);
    return true;
  });
});

// Without the target binding guard, an incomplete Kubernetes target can silently run Compose.
test('Kubernetes journey refuses an incomplete target before building or creating Compose services', async () => {
  await assert.rejects(runTestCloudClients({image: 'sha256:' + 'a'.repeat(64), waitronImage: 'sha256:' + 'b'.repeat(64),
    kubernetes: {namespace: 'default'}}), /integration.kubernetes_binding/);
});

// This exercises the actual native clients and every retained refusal against Kubernetes.
test('one-node Kubernetes services sign in, pair, restore a captured backup and withdraw remote access', {
  skip: process.env.TEST_KUBERNETES_CHECK !== '1', timeout: 900000,
}, () => {
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs'], {encoding: 'utf8', timeout: 840000});
  assert.equal(run.status, 0, run.stderr);
  if (run.stderr) process.stderr.write(run.stderr);
  const reply = JSON.parse(run.stdout);
  assert.match(reply.kubernetes.cluster, /^d620-/);
  assert.equal(reply.accountMail.free, 'proved'); assert.equal(reply.accountMail.paid, 'proved');
  assert.equal(reply.clients.demoVenues, 2); assert.equal(reply.clients.restartIdentity, 'proved');
  assert.deepEqual(reply.freeRemote.submit, {status: 403, error: 'permission_denied'});
  assert.deepEqual(reply.freeRemote.invalidProof, {status: 401, error: 'invalid_proof'});
  assert.equal(reply.paidRemote.routes.staffAvailability, 200);
  assert.equal(reply.paidRemote.routes.publicAfterChallenge, 200);
  assert.equal(reply.paidRemote.withdrawal.peerRemoved, true);
  assert.ok(reply.paidSnapshot, 'the native client must publish a captured backup');
  assert.equal(reply.paidSnapshot.verification, 'verified');
  const verification = reply.paidSnapshot.workerVerification;
  for (const key of ['pointId', 'sha256', 'bytes']) assert.equal(verification[key], reply.paidSnapshot[key]);
  assert.equal(verification.modules, 15); assert.equal(verification.status, 'passed');
  assert.equal(verification.activation, 'not_attempted'); assert.equal(verification.noSupersession, true);
  assert.equal(verification.cleanupConfirmed, true); assert.equal(verification.childAbsent, true);
  assert.equal(verification.workerStoppedNaturally, true);
  assert.deepEqual(reply.cleanup.remaining, []);
  assert.equal(reply.kubernetes.removed, true);
});

test('Kubernetes refuses unsupported recovery modes and a target outside its owned cluster', async t => {
  const fixture = await commandFixture(t, 'guards'), before = process.env.PATH;
  process.env.PATH = fixture.env.PATH; t.after(() => {process.env.PATH = before;});
  const target = {cluster: 'd620-abc', namespace: 'default', account: 'kube-account', ca: 'not-consumed',
    network: 'kind', proxyIp: '172.18.0.2', port: 3000, mailPort: 8025,
    exec: () => assert.fail('must not reach cluster'), remote: {worker: () => assert.fail('must not reach worker')}};
  const options = {image: 'sha256:' + 'a'.repeat(64), waitronImage: 'sha256:' + 'b'.repeat(64), kubernetes: target};
  for (const flag of ['paidRecovery', 'paidAuthorisedRecovery', 'paidStream', 'paidContinuousRecovery',
    'measureCapacity', 'measureIntegration', 'cloudRollback', 'schemaRollback', 'fixedProject', 'pairedExpiry', 'paidSnapshot']) {
    await assert.rejects(runTestCloudClients({...options, [flag]: true}), /integration.kubernetes_scope/, flag);
  }
  for (const change of [{account: 'some-real-container'}, {network: 'bridge'}]) {
    await assert.rejects(runTestCloudClients({...options, kubernetes: {...target, ...change}}), /integration.kubernetes_binding/);
  }
  assert.equal(await readFile(fixture.log, 'utf8').catch(() => ''), '', 'invalid targets must reach no external tool');
});

async function commandFixture(t, mode) {
  const directory = await mkdtemp(join(tmpdir(), 'cloud-kube-commands-')), log = join(directory, 'calls');
  t.after(async () => {
    for (const line of (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)) {
      const row = JSON.parse(line); if (row.forward || row.exporter) {try {process.kill(row.forward || row.exporter, 'SIGKILL');} catch {}}
    }
    await rm(directory, {recursive: true, force: true});
  });
  await writeFile(join(directory,'controller-lease'),'synthetic-controller-owner',{mode:0o600});
  const source = `#!${process.execPath}
const fs=require('node:fs'),a=process.argv.slice(2),name=require('node:path').basename(process.argv[1]);
const log=${JSON.stringify(log)},mode=${JSON.stringify(mode)},record=row=>fs.appendFileSync(log,JSON.stringify(row)+'\\n');
const placement=mode.startsWith('placement-'),stateFile=${JSON.stringify(join(directory, 'placement'))};
const state=placement&&fs.existsSync(stateFile)?JSON.parse(fs.readFileSync(stateFile,'utf8')):{cordoned:false};
record({name,args:a});
if(name==='docker'&&a[0]==='save'&&mode==='load-fails'){record({exporter:process.pid});process.stdout.on('error',()=>{});process.on('SIGTERM',()=>{});setInterval(()=>process.stdout.write(Buffer.alloc(1024)),25);}
if(name==='docker'&&a[0]==='save'&&mode==='load-exit'){record({exporter:process.pid});process.stdout.write('archive');}
if(name==='kind'&&a[0]==='delete'&&mode==='wait-cloud-cleanup-fails'){process.stderr.write('synthetic cleanup refusal');process.exit(24);}
if(name==='kind'&&a[0]==='version')console.log('kind v0.31.0');
if(name==='kind'&&a[0]==='create'&&a.includes('--config'))record({configuration:JSON.parse(fs.readFileSync(0,'utf8'))});
if(name==='kind'&&a[0]==='create'&&mode==='create-fails')process.exit(17);
if(name==='docker'&&a[0]==='volume'&&a[1]==='create')console.log(a.at(-1));
if(name==='docker'&&a[0]==='volume'&&a[1]==='inspect')console.log('/var/lib/docker/volumes/'+a.at(-1)+'/_data');
if(name==='docker'&&a[0]==='volume'&&a[1]==='ls')console.log(a.find(v=>v.startsWith('name=')).slice(5));
if(name==='docker'&&a[0]==='inspect')console.log(JSON.stringify([{NetworkSettings:{Networks:{kind:{IPAddress:'172.18.0.2'}}}}]));
if(name==='kubectl'){
 const b=a[0]==='--context'?a.slice(4):a;
 if(placement&&['cordon','uncordon'].includes(b[0])){state.cordoned=b[0]==='cordon';fs.writeFileSync(stateFile,JSON.stringify(state));}
 if(b[0]==='version')console.log(JSON.stringify({clientVersion:{gitVersion:'v1.34.3'}}));
 if(b[0]==='wait'&&((mode.startsWith('wait-cloud')&&b.includes('pod/cloud'))||(mode==='wait-gateway'&&b.includes('pod/gateway')))){process.stderr.write('x'.repeat(10000)+'synthetic wait refusal');if(mode==='wait-gateway')process.kill(process.pid,'SIGTERM');else process.exit(23);}
 if(b[0]==='get'&&b[1]==='pod/cloud'){console.log(JSON.stringify({spec:{nodeName:'control-plane'},status:{containerStatuses:[{name:'storage',restartCount:2,state:{waiting:{reason:'CrashLoopBackOff',message:'PRIVATE_STATE_CANARY'}},lastState:{terminated:{exitCode:1,signal:0,reason:'Error',message:'PRIVATE_STATE_CANARY'}}}]}}));process.exit(0);}
 if(b[0]==='exec'&&b.some(arg=>arg.includes('/run/local-stack/storage-authority/.controller.lock'))){const source=b[b.indexOf('-e')+1].replace('/run/local-stack/storage-authority/.controller.lock',${JSON.stringify(join(directory,'controller-lease'))});process.stdout.write(require('node:child_process').execFileSync(process.execPath,['-e',source]));process.exit(0);}
 if(b[0]==='get'&&b[1]==='events'){console.log('x'.repeat(20000)+'cloud FailedCreatePodSandBox synthetic event');process.exit(0);}
 if(b[0]==='get'&&b[1]==='nodes'){console.log('worker2 NotReady');process.exit(0);}
 if(b[0]==='logs'&&b[1]==='pod/cloud'&&b.includes('storage')){console.log('x'.repeat(20000)+(b.includes('--previous')?'previous storage exit':'current storage startup'));process.exit(0);}
 if(b[0]==='get'&&b[1]==='pods'&&!b.includes('-l')&&mode!=='wait-cloud-slow-pods'){console.log('cloud 0/8 Pending');process.exit(0);}
 if(b[0]==='apply'){let text='';process.stdin.on('data',v=>text+=v);process.stdin.on('end',()=>{record({manifest:JSON.parse(text)});if(placement){const cluster=a[1].replace(/^kind-/, '');state.node=cluster+(mode==='placement-default'?'-control-plane':mode==='placement-after'||!state.cordoned?'-worker':'-worker2');fs.writeFileSync(stateFile,JSON.stringify(state));}if(mode==='apply-fails')process.exit(17);});}
 if(b[0]==='get'&&b.includes('app=verifier')&&mode==='wait-cloud-probe-fails'){process.stderr.write('synthetic optional verifier missing');process.exit(17);}
 if(b[0]==='get'&&b[1]==='pods'&&!b.includes('-l')&&mode==='wait-cloud-slow-pods'){record({forward:process.pid});setTimeout(()=>console.log('slow pods'),20000);return;}
 if(b[0]==='get'){
  const role=b[b.indexOf('-l')+1]?.split('=')[1],cluster=placement?a[1].replace(/^kind-/, ''):a[1].slice(5);
  const node=placement?(role==='manifest'?state.node:cluster+(role==='verifier'&&mode!=='placement-default'?'-worker':'-control-plane')):cluster+'-control-plane';
  console.log(JSON.stringify({items:[{metadata:{name:role},spec:{nodeName:node,containers:[{name:'account',image:cluster+':cloud'}]},status:role==='verifier'&&mode==='signal'?{containerStatuses:[{name:'verifier',state:{terminated:{reason:'Error',exitCode:137}}}]}:undefined}]}));
 }
 if(b[0]==='port-forward'){
  process.on('SIGTERM',()=>{});record({forward:process.pid});
  for(const port of b.filter(v=>/^:\\d+$/.test(v)))console.log('Forwarding from 127.0.0.1:41000 -> '+port.slice(1));
  setInterval(()=>{},1000);
 }
 if(placement&&b[0]==='exec'&&b.includes('/run/local-stack/lan/ca.pem')){console.log('synthetic-ca');return;}
 if(b[0]==='exec'&&mode==='retry-exhausted'){if(b.includes('/run/local-stack/lan/ca.pem'))console.log('synthetic-ca');else{process.stderr.write('last retry stderr');process.exit(23);}return;}
 if(b[0]==='exec'){if(mode==='load-exit'){process.stdin.resume();process.stdin.on('end',()=>{process.stderr.write('PRIVATE_IMAGE_LOAD_CANARY');process.exit(17);});}else if(mode==='load-fails'){const refuse=()=>{if(fs.readFileSync(log,'utf8').includes('\"exporter\":')){process.stderr.write('PRIVATE_IMAGE_LOAD_CANARY');process.exit(17);}setTimeout(refuse,5);};refuse();}else process.kill(process.ppid,'SIGTERM');}
}
`;
  for (const name of ['kind', 'kubectl', 'docker']) await writeFile(join(directory, name), source, {mode: 0o700});
  return {directory, log, env: {...process.env, TMPDIR: directory, PATH: directory + ':' + process.env.PATH,
    TEST_CLOUD_INTEGRATION_IMAGE: 'sha256:' + 'a'.repeat(64), TEST_CLOUD_INTEGRATION_WAITRON_IMAGE: 'sha256:' + 'b'.repeat(64)}};
}
for (const [target, mode, resource, deadline, exitCode, signal] of [
  ['kind', 'wait-cloud-probe-fails', 'pod/cloud', '180s', 23, null],
  ['kind', 'wait-cloud-cleanup-fails', 'pod/cloud', '180s', 23, null],
  ['amazon', 'wait-cloud', 'pod/cloud', '180s', 23, null],
  ['amazon', 'wait-gateway', 'pod/gateway', '120s', null, 'SIGTERM'],
]) test('failed ' + resource + ' wait retains bounded command and pod evidence on ' + target, async t => {
  const fixture = await commandFixture(t, mode), args = [];
  if (target === 'amazon') {
    const cluster = 'd618-12345678-1234-4234-8234-123456789abc', file = join(fixture.directory, 'target.json');
    await writeFile(file, JSON.stringify({type:'amazon', cluster, context:cluster, phase:'before', address:'10.77.0.1',
      instances:['i-'+'1'.repeat(17), 'i-'+'2'.repeat(17), 'i-'+'3'.repeat(17)],
      nodes:['-control-plane','-worker','-worker2'].map(suffix => cluster + suffix)}));
    args.push('--amazon', file);
  }
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', ...args], {env:fixture.env, encoding:'utf8', timeout:10000});
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, mode === 'wait-cloud-cleanup-fails' ? /kubernetes.command_failed:kind:delete/ : /kubernetes.command_failed:kubectl:wait/);
  const line = run.stderr.split('\n').find(line => line.startsWith('Kubernetes command failure '));
  assert.ok(line, run.stderr);
  assert.equal(run.stderr.split('\n').filter(line => line.startsWith('Kubernetes command failure ')).length, mode === 'wait-cloud-cleanup-fails' ? 2 : 1, 'caught diagnostic probes must not be reported as the terminal failure');
  const failure = JSON.parse(line.slice('Kubernetes command failure '.length));
  assert.equal(failure.stage, 'kubectl:wait'); assert.equal(failure.target, target);
  assert.equal(failure.phase, target === 'amazon' ? 'before' : null);
  assert.deepEqual(failure.wait, ['--for=condition=Ready', resource, '--timeout=' + deadline]);
  assert.equal(failure.exitCode, exitCode); assert.equal(failure.signal, signal);
  assert.equal(failure.exception, 'Error'); assert.equal(failure.processTimeoutMs, 180000);
  assert.ok(Number.isInteger(failure.elapsedMs) && failure.elapsedMs > 0 && failure.elapsedMs < 10000);
  assert.equal(failure.stderr.length, 8192); assert.equal(failure.stderrTruncated, true);
  assert.ok(failure.stderr.endsWith('synthetic wait refusal'));
  assert.match(run.stderr, /cloud 0\/8 Pending/); assert.match(run.stderr, /FailedCreatePodSandBox synthetic event/);
  const events = run.stderr.split('\n').find(line => line.startsWith('Kubernetes failure events '));
  assert.equal(events.slice('Kubernetes failure events '.length).length, 16384);
  assert.match(run.stderr, /Kubernetes failure nodes worker2 NotReady/);
  for (const [label, ending] of [['storage-current', 'current storage startup'], ['storage-previous', 'previous storage exit']]) {
    const output = run.stderr.split('\n').find(line => line.startsWith('Kubernetes failure ' + label + ' '));
    assert.ok(output, 'failure must retain ' + label);
    assert.equal(output.slice(('Kubernetes failure ' + label + ' ').length).length, 16384);
    assert.ok(output.endsWith(ending));
  }
  const leaseLine=run.stderr.split('\n').find(line=>line.startsWith('Kubernetes failure storage-lease '));assert.ok(leaseLine,run.stderr);
  const lease=JSON.parse(leaseLine.slice('Kubernetes failure storage-lease '.length));
  assert.ok(lease.ageMs>=0&&lease.ageMs<10000);assert.equal(lease.ownerSha256,'fc32d28fa018a30be7a92c4e6162b5a1467cea5e7a15a4eae339d18f7aa0890d');
  const stateLine=run.stderr.split('\n').find(line=>line.startsWith('Kubernetes failure storage-state '));assert.ok(stateLine,run.stderr);
  assert.deepEqual(JSON.parse(stateLine.slice('Kubernetes failure storage-state '.length)),{node:'control-plane',restarts:2,current:{waitingReason:'CrashLoopBackOff'},previous:{exitCode:1,signal:0,reason:'Error'}});
  assert.equal(run.stderr.includes('PRIVATE_STATE_CANARY'),false);assert.equal(run.stderr.includes('synthetic-controller-owner'),false);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(JSON.parse);
  for (const previous of [false, true]) assert.ok(rows.some(row => row.name === 'kubectl'
    && JSON.stringify(row.args.slice(4)) === JSON.stringify(['logs', 'pod/cloud', '-c', 'storage', '--tail=100', '--limit-bytes=16384', '--request-timeout=5s', ...(previous ? ['--previous'] : [])])));
  assert.equal(rows.some(row => row.name === 'kind' && row.args[0] === 'delete'), target === 'kind');
  assert.equal(rows.some(row => row.name === 'kind'), target === 'kind');
});

test('an exhausted journey retains recent caught command evidence with its terminal assertion', async t => {
  const fixture = await commandFixture(t, 'retry-exhausted');
  const source = `import {mock} from 'node:test';const real=await import('./scripts/test-cloud-integration.mjs');
    mock.module('./scripts/test-cloud-integration.mjs',{namedExports:{...real,runTestCloudClients:async({kubernetes})=>{
      for(let i=0;i<3;i++)try{await kubernetes.exec('account',['probe']);}catch{}throw Error('synthetic retries exhausted');}}});
    const {runKubernetesCheck}=await import('./scripts/kubernetes-check.mjs');await runKubernetesCheck();`;
  const run = spawnSync(process.execPath, ['--experimental-test-module-mocks','--input-type=module','-e',source], {env:fixture.env,encoding:'utf8',timeout:10000});
  assert.equal(run.status,1); assert.match(run.stderr,/synthetic retries exhausted/);
  const records=run.stderr.split('\n').filter(line=>line.startsWith('Earlier Kubernetes command failure '));
  assert.equal(records.length,2,run.stderr);
  for(const line of records){const value=JSON.parse(line.slice('Earlier Kubernetes command failure '.length));assert.equal(value.stage,'kubectl:exec');assert.equal(value.exitCode,23);assert.equal(value.stderr,'last retry stderr');}
});

test('interrupting failed-check pod evidence still stops it before owned cleanup', async t => {
  const fixture = await commandFixture(t, 'wait-cloud-slow-pods');
  const child = spawn(process.execPath, ['scripts/kubernetes-check.mjs'], {env:fixture.env, stdio:['ignore','ignore','pipe']});
  child.stderr.resume();
  t.after(() => child.kill('SIGKILL'));
  const finished = new Promise(resolve => child.once('close', resolve));
  const deadline = Date.now() + 8000;
  while (!(await readFile(fixture.log, 'utf8').catch(() => '')).includes('"forward":')) {
    assert.ok(Date.now() < deadline, 'the pod read must start');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const started = Date.now(); child.kill('SIGINT');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  const code = await finished; clearTimeout(timer);
  assert.equal(code, 1); assert.ok(Date.now() - started < 5000);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(rows.some(row => row.name === 'kind' && row.args[0] === 'delete'));
});

for (const mode of ['create-fails', 'signal', 'apply-fails']) test('local command cleans owned cluster, tag and scratch after ' + mode, async t => {
  const fixture = await commandFixture(t, mode);
  const child = spawn(process.execPath, ['scripts/kubernetes-check.mjs'], {env: fixture.env, stdio: ['ignore', 'ignore', 'pipe']});
  let error = ''; child.stderr.on('data', part => {error += part;});
  const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
  const code = await new Promise(resolve => child.once('close', resolve)); clearTimeout(timer);
  assert.equal(code, 1, error);
  if (mode === 'apply-fails') assert.match(error, /kubernetes.command_failed:kubectl:apply/);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  if (mode === 'signal') {
    assert.match(error, /Kubernetes verifier termination \{"reason":"Error","exitCode":137\}/);
    assert.ok(rows.some(row => row.args?.[4] === 'logs'), 'cancelled runs must still collect worker output');
  }
  if (mode === 'apply-fails') {
    const applied = rows.find(row => row.manifest).manifest;
    assert.equal(applied.items.some(item => item.metadata.name === 'verifier'), false, 'verifier must wait for the actual captured point');
    const config = applied.items.find(item => item.kind === 'ConfigMap').data['proxy.cfg'];
    const original = await readFile(new URL('../deploy/test-cloud/proxy.cfg', import.meta.url), 'utf8');
    for (const line of original.split('\n').filter(line => !line.includes('bind :3000') && !line.includes('server account account:3000'))) assert.ok(config.includes(line));
    assert.ok(config.includes('bind :3443')); assert.ok(config.includes('server account 127.0.0.1:3000'));
  }
  assert.ok(rows.some(row => row.name === 'kind' && row.args[0] === 'delete'), 'owned cluster deletion must run');
  assert.ok(rows.some(row => row.name === 'docker' && row.args[0] === 'image' && row.args[1] === 'rm'), 'owned tag removal must run');
  const create = rows.find(row => row.name === 'kind' && row.args[0] === 'create').args;
  const remove = rows.find(row => row.name === 'kind' && row.args[0] === 'delete').args;
  assert.equal(remove[remove.indexOf('--name') + 1], create[create.indexOf('--name') + 1]);
  assert.equal(create.includes('--config'), false, 'the default target retains one node');
  assert.equal(rows.find(row => row.name === 'docker' && row.args[0] === 'image').args.at(-1), rows.find(row => row.name === 'docker' && row.args[0] === 'tag').args.at(-1));
  assert.equal((await readdir(fixture.directory)).some(name => name.startsWith('cloud-kubernetes-')), false);
});

test('three-node target mounts one private configuration directory into every node', async t => {
  const fixture = await commandFixture(t, 'create-fails');
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--worker-loss'], {env: fixture.env, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 1, run.stderr);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(JSON.parse);
  const config = rows.find(row => row.configuration)?.configuration;
  assert.deepEqual(config?.nodes.map(row => row.role), ['control-plane', 'worker', 'worker']);
  const source = config.nodes[0].extraMounts[0].hostPath;
  for (const node of config.nodes) assert.deepEqual(node.extraMounts, [{hostPath: source, containerPath: '/var/local/d620-config'}]);
  const volume = rows.find(row => row.name === 'docker' && row.args[0] === 'volume' && row.args[1] === 'create');
  assert.ok(volume, 'create an owned Linux volume before kind');
  const name = volume.args.at(-1);
  assert.match(name, /^d620-[a-f0-9-]+-config$/);
  assert.ok(volume.args.includes('cloud.campaign=D618'));
  assert.ok(volume.args.includes('cloud.d618.run=' + name.slice(0, -7)));
  assert.equal(source, '/var/lib/docker/volumes/' + name + '/_data');
  const removed = rows.findIndex(row => row.name === 'docker' && row.args[0] === 'volume' && row.args[1] === 'rm');
  assert.deepEqual(rows[removed]?.args, ['volume', 'rm', name]);
  assert.ok(removed > rows.findIndex(row => row.name === 'kind' && row.args[0] === 'delete'), 'the owned volume outlives cluster teardown');
  assert.ok(rows.some(row => row.args?.[0] === 'delete'), 'failed creation still removes its own cluster');
});

test('three-node target rejects a manifest worker on the data node', async t => {
  const fixture = await commandFixture(t, 'wrong-node');
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--worker-loss'], {env: fixture.env, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /kubernetes.node_binding/);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(JSON.parse);
  const create = rows.find(row => row.name === 'kind' && row.args[0] === 'create').args;
  const cluster = create[create.indexOf('--name') + 1], items = rows.find(row => row.manifest).manifest.items;
  for (const name of ['cloud', 'gateway']) assert.deepEqual(items.find(row => row.metadata.name === name).spec.nodeSelector, {'kubernetes.io/hostname': cluster + '-control-plane'});
  const affinity = items.find(row => row.metadata.name === 'manifest').spec.template.spec.affinity.nodeAffinity;
  assert.deepEqual(affinity.requiredDuringSchedulingIgnoredDuringExecution.nodeSelectorTerms[0].matchExpressions, [{key: 'kubernetes.io/hostname', operator: 'In', values: [cluster + '-worker', cluster + '-worker2']}]);
  assert.deepEqual(affinity.preferredDuringSchedulingIgnoredDuringExecution[0], {weight: 100, preference: {matchExpressions: [{key: 'kubernetes.io/hostname', operator: 'In', values: [cluster + '-worker2']}]}});
  assert.deepEqual(rows.filter(row => row.name === 'docker' && row.args[0] === 'exec').map(row => row.args[1]), [cluster + '-control-plane', cluster + '-worker', cluster + '-worker2']);
});

// Without the temporary cordon, an allowed standby placement fails the strict initial binding.
for (const [label, target, controlled] of [
  ['local three-node', 'kind-worker-loss', true],
  ['Amazon before', 'before', true],
  ['Amazon after', 'after', false],
  ['default', 'kind', false],
]) test('manifest placement permits client startup: ' + label, async t => {
  const fixture = await commandFixture(t, 'placement-' + (target === 'kind' ? 'default' : target));
  const cluster = 'd618-12345678-1234-4234-8234-123456789abc';
  const input = ['before', 'after'].includes(target) ? {type: 'amazon', cluster, context: cluster, phase: target,
    address: '10.77.0.1', ...(target === 'before' ? {observer: true} : {}),
    instances: ['i-' + '1'.repeat(17), 'i-' + '2'.repeat(17), 'i-' + '3'.repeat(17)],
    nodes: ['-control-plane', '-worker', '-worker2'].map(suffix => cluster + suffix)} : target;
  const source = `import assert from 'node:assert/strict';import {appendFileSync, readFileSync} from 'node:fs';
    import {runKubernetesCheck} from './scripts/kubernetes-check.mjs';
    await runKubernetesCheck(${JSON.stringify(input)}, {flux: async () => ({close:async()=>{},reconcile:async()=>({})}), clients: async ({kubernetes}) => {
      assert.equal(kubernetes.ca, 'synthetic-ca');
      assert.equal(JSON.parse(readFileSync(${JSON.stringify(join(fixture.directory, 'placement'))}, 'utf8')).cordoned, false, 'standby must accept replacement before clients');
      appendFileSync(${JSON.stringify(fixture.log)}, JSON.stringify({clients:true})+'\\n');
      throw Error('synthetic client entry');
    }});`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', source], {env: fixture.env, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr.slice(-2500), /synthetic client entry/);
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(JSON.parse);
  const commands = rows.map(row => row.name === 'kubectl' ? row.args.slice(4) : []);
  const cordon = commands.findIndex(args => args[0] === 'cordon');
  const uncordon = commands.findIndex(args => args[0] === 'uncordon');
  const apply = commands.findIndex(args => args[0] === 'apply');
  const client = rows.findIndex(row => row.clients);
  assert.ok(client > apply);
  if (controlled) {
    const bound = commands.findIndex(args => args[0] === 'get' && args.includes('app=manifest'));
    const ready = commands.findIndex(args => args[0] === 'wait' && args.includes('pod/gateway'));
    const creation = rows.find(row => row.name === 'kind' && row.args[0] === 'create')?.args;
    const standby = (creation ? creation[creation.indexOf('--name') + 1] : cluster) + '-worker';
    assert.deepEqual(commands[cordon], ['cordon', standby]);
    assert.deepEqual(commands[uncordon], ['uncordon', commands[cordon][1]]);
    assert.ok(cordon < apply && apply < ready && ready < bound && bound < uncordon && uncordon < client);
    assert.ok(uncordon < commands.findIndex(args => args[0] === 'port-forward'));
  } else {
    assert.equal(cordon, -1); assert.equal(uncordon, -1);
  }
});

test('an unsupported Kubernetes target reaches no external commands', async t => {
  const fixture = await commandFixture(t, 'guards');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    "import {runKubernetesCheck} from './scripts/kubernetes-check.mjs'; await runKubernetesCheck('production');"], {env: fixture.env, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 1); assert.match(run.stderr, /kubernetes.target/);
  assert.equal(await readFile(fixture.log, 'utf8').catch(() => ''), '');
});

test('worker loss confirms the owned node stopped before fencing and requiring replacement', async () => {
  const api = await import('./kubernetes-check.mjs'); assert.equal(typeof api.loseKubernetesWorker, 'function');
  for (const running of [true, false]) {
    const calls = [], cluster = 'd620-unit';
    const run = async (binary, args) => {calls.push([binary, ...args]); return args[0] === 'inspect' ? String(running) : '';};
    const kube = async args => {calls.push(['kubectl', ...args]);};
    const lost = api.loseKubernetesWorker({cluster, run, kube, manifest: 'manifest-old'});
    if (running) {await assert.rejects(lost, /kubernetes.worker_still_running/); assert.equal(calls.length, 2);}
    else {
      assert.deepEqual(await lost, {stopped: cluster + '-worker2', replacement: cluster + '-worker'});
      assert.deepEqual(calls, [
        ['docker', 'kill', cluster + '-worker2'], ['docker', 'inspect', '--format', '{{.State.Running}}', cluster + '-worker2'],
        ['kubectl', 'taint', 'node', cluster + '-worker2', 'node.kubernetes.io/out-of-service=nodeshutdown:NoExecute'],
        ['kubectl', 'wait', '--for=delete', 'pod/manifest-old', '--timeout=180s'],
        ['kubectl', 'rollout', 'status', 'deployment/manifest', '--timeout=180s'],
      ]);
    }
  }
});

test('local manifest keeps one instance per role and enables only the declared test adapters', async () => {
  const value = JSON.parse(await readFile(new URL('../deploy/kubernetes/local-checks.yaml', import.meta.url), 'utf8'));
  const roles = [];
  for (const item of value.items.filter(item => ['Pod', 'Deployment'].includes(item.kind))) {
    if (item.kind === 'Deployment') assert.equal(item.spec.replicas, 1);
    const spec = item.kind === 'Pod' ? item.spec : item.spec.template.spec;
    for (const container of [...(spec.initContainers ?? []), ...spec.containers]) {
      roles.push(container.name);
      const flag = container.env?.find(entry => entry.name === 'CLOUD_TEST_SERVICE_PLANS')?.value;
      if (flag !== undefined) assert.equal(flag, ['account', 'storage', 'manifest', 'verifier'].includes(container.name) ? '1' : '0', container.name);
    }
  }
  assert.deepEqual(roles.sort(), ['bootstrap', 'postgres', 'migrate', 'account', 'storage', 'email', 'mailpit', 'monitor', 'usage', 'probe', 'proxy', 'manifest', 'gateway', 'docker', 'verifier'].sort());
});

test('the Task 12 command starts the outside rehearsal preflight', () => {
  const env = {...process.env};
  delete env.TEST_CLOUD_INTEGRATION_IMAGE;
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--outside-baseline', '--task12'], {env, encoding: 'utf8', timeout: 10000});
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /baseline\.cloud_image_id/);
});

test('Task 12 checks the committed archive before starting Kind', async t => {
  const fixture = await commandFixture(t, 'task12');
  const linux = 'data:text/javascript,Object.defineProperty(process,"platform",{value:"linux"})';
  const head = '1'.repeat(40), tree = '2'.repeat(40);
  const archiveSha256 = createHash('sha256').update('synthetic archive').digest('hex');
  const git = `#!/bin/sh
case "$*" in
  'status --porcelain') ;;
  'rev-parse HEAD') printf '%s' '${head}' ;;
  'rev-parse HEAD^{tree}') printf '%s' '${tree}' ;;
  '-c tar.umask=0022 archive --format=tar ${head}') printf '%s' 'synthetic archive' ;;
  *) exit 99 ;;
esac
`;
  await writeFile(join(fixture.directory, 'git'), git, {mode: 0o700});
  await writeFile(join(fixture.directory, 'kind'), '#!/bin/sh\necho synthetic Kind preflight >&2\nexit 23\n', {mode: 0o700});
  const runTask12 = digest => spawnSync(process.execPath,
    ['--import', linux, 'scripts/kubernetes-check.mjs', '--outside-baseline', '--task12'], {
      env: {...fixture.env, TEST_CLOUD_TASK12_HEAD: head, TEST_CLOUD_TASK12_TREE: tree, TEST_CLOUD_TASK12_ARCHIVE_SHA256: digest},
      encoding: 'utf8', timeout: 10000,
    });
  const mismatched = runTask12('9'.repeat(64));
  assert.equal(mismatched.status, 1, mismatched.stderr);
  assert.match(mismatched.stderr, /task12\.source\.archiveSha256/);
  assert.doesNotMatch(mismatched.stderr, /synthetic Kind preflight/);
  const matched = runTask12(archiveSha256);
  assert.equal(matched.status, 1, matched.stderr);
  assert.match(matched.stderr, /synthetic Kind preflight/);

  const script = `import {mock} from 'node:test';
    const real = await import('./scripts/kubernetes-node-loss.mjs');
    mock.module('./scripts/kubernetes-node-loss.mjs', {namedExports: {...real, runKubernetesNodeLoss: async () => ({
      cluster: 'synthetic-kind', networkId: 'net', balancer: 'balancer',
      nodes: [{name: 'a', id: 'one'}, {name: 'b', id: 'two'}, {name: 'c', id: 'three'}],
      services: {serviceStops: [{stopped: 'b', failures: [{check: 'session'}]}], coldRestart: {recoveryMs: 12},
        cleanup: {created: [], removed: [], remaining: [{kind: 'container', id: 'client'}]}},
    })}});
    const {runKubernetesCheck} = await import('./scripts/kubernetes-check.mjs');
    console.log(JSON.stringify(await runKubernetesCheck('kind-baseline', {task12: true}))); `;
  const completed = spawnSync(process.execPath, ['--import', linux, '--experimental-test-module-mocks', '--input-type=module', '-e', script],
    {env: {...fixture.env, TEST_CLOUD_TASK12_HEAD: head, TEST_CLOUD_TASK12_TREE: tree, TEST_CLOUD_TASK12_ARCHIVE_SHA256: archiveSha256}, encoding: 'utf8', timeout: 10000});
  assert.equal(completed.status, 0, completed.stderr);
  const receipt = JSON.parse(completed.stdout);
  assert.deepEqual(receipt.services.serviceStops, [{stopped: 'b', failures: [{check: 'session'}], runId: 'synthetic-kind', machineId: 'two'}]);
  assert.deepEqual([receipt.failures, receipt.cleanup.remaining], [[{check: 'session'}], [{kind: 'container', id: 'client'}]]);
  assert.deepEqual(receipt.cleanup.removed.map(row => row.id), ['one', 'two', 'three', 'balancer', 'net']);
});

test('nested verifier adapter binds the captured point and pinned image to its own Pod', async () => {
  let api;
  await assert.doesNotReject(async () => {api = await import('./kubernetes-check.mjs');}, 'import must not launch a cluster');
  assert.equal(typeof api.createKubernetesVerifier, 'function');
  const value = JSON.parse(await readFile(new URL('../deploy/kubernetes/local-checks.yaml', import.meta.url), 'utf8'));
  const template = value.items.find(item => item.metadata.name === 'verifier'); assert.ok(template);
  const daemon = template.spec.containers.find(row => row.name === 'docker');
  assert.equal(template.spec.volumes.find(row => row.name === 'tmp').emptyDir.sizeLimit, '96Mi');
  for (const container of template.spec.containers) {
    const socket = container.volumeMounts.find(row => row.name === 'socket').mountPath;
    const canonical = socket === '/var/run' ? '/run' : socket;
    assert.equal(['/run/local-stack', '/run/backup-verifier'].some(path => path.startsWith(canonical + '/')), false, 'socket mount must not hide private runtime or controller state');
    const endpoint = 'unix://' + socket + '/docker.sock';
    assert.equal(container.env.find(row => row.name === 'DOCKER_HOST')?.value, endpoint);
    assert.deepEqual(daemon.args, ['--host=' + endpoint]);
  }
  const point = '12345678-1234-4234-8234-123456789abc', image = 'sha256:' + 'b'.repeat(64), revision = 'c'.repeat(40);
  const statuses = [{name: 'docker', state: {running: {}}}, {name: 'verifier', state: {running: {}}}];
  const identity = {version: 1, owner: 'waitron-cloud-test-backup', image, scope: point};
  let applied, loaded, importing, finishLoad, node = 'surviving-a'; const calls = [];
  const entered = new Promise(resolve => {importing = resolve;}), transfer = new Promise(resolve => {finishLoad = resolve;});
  const adapter = api.createKubernetesVerifier({template, selectNode: async () => node,
    pod: async role => {assert.ok(['cloud', 'verifier'].includes(role)); return {spec: {nodeName: applied?.spec.nodeName},
      status: {podIP: '10.244.0.5', containerStatuses: statuses}};},
    loadImage: async id => {loaded = id; assert.ok(applied); importing(); await transfer;},
    kube: async (args, input) => {
      calls.push(args);
      if (args[0] === 'apply') applied = JSON.parse(input);
      if (args[0] === 'exec') {
        assert.equal(args[2], 'pod/verifier');
        if (args[4] === 'docker') return 'nested-daemon-output';
        if (args.includes('cat')) return JSON.stringify(identity);
        if (args.includes('process.kill(1,"SIGTERM")')) statuses[1].state = {terminated: {exitCode: 0}};
      }
      return '';
    }});
  await assert.rejects(adapter.start('not-a-point', {image, revision}), /kubernetes.verifier_binding/); assert.deepEqual(calls, []);
  const starting = adapter.start(point, {image, revision}); await entered;
  assert.equal(calls.some(args => args.some(value => value.includes('image-loaded'))), false, 'worker stays gated while image import is unfinished');
  finishLoad(); assert.equal(await starting, 'kube-verifier');
  assert.deepEqual(calls.find(args => args[0] === 'delete'), ['delete', 'pod/verifier', '--ignore-not-found', '--wait=true', '--timeout=30s']);
  assert.ok(calls.findIndex(args => args[0] === 'delete') < calls.findIndex(args => args[0] === 'apply'), 'a finished Pod must be removed before new immutable environment is applied');
  const previousLog = calls.findIndex(args => args[0] === 'logs');
  assert.ok(previousLog >= 0 && previousLog < calls.findIndex(args => args[0] === 'delete'), 'retain the previous worker output before deleting it');
  assert.ok(calls.some(args => args.includes('require("node:fs").writeFileSync("/run/backup-verifier/image-loaded","")')), 'successful import must release the worker');
  const worker = applied.spec.containers.find(row => row.name === 'verifier');
  const environment = Object.fromEntries(worker.env.map(row => [row.name, row.value]));
  assert.equal(environment.CLOUD_INTEGRATION_POINT_ID, point); assert.equal(environment.CLOUD_VERIFIER_IMAGE, image);
  assert.equal(environment.CLOUD_INTEGRATION_WAITRON_REVISION, revision); assert.equal(environment.CLOUD_TEST_SERVICE_PLANS, '1');
  assert.equal(loaded, image); assert.equal(applied.spec.restartPolicy, 'Never');
  assert.equal(applied.spec.nodeName, 'surviving-a');
  assert.deepEqual(applied.spec.hostAliases, [{ip: '10.244.0.5', hostnames: ['waitron.local']}]);
  assert.deepEqual(await adapter.identity(), identity); assert.equal(await adapter.running(), true);
  assert.equal(await adapter.docker(['ps', '-aq']), 'nested-daemon-output');
  await adapter.stop(); assert.equal(await adapter.running(), false); assert.equal(await adapter.exitCode(), '0');
  calls.length = 0;
  const nextPoint = '87654321-4321-4321-8321-cba987654321';
  node = 'surviving-c';
  await adapter.start(nextPoint, {image, revision});
  assert.equal(applied.spec.nodeName, 'surviving-c');
  assert.equal(calls.filter(args => args[0] === 'delete').length, 1);
  assert.equal(applied.spec.containers.find(row => row.name === 'verifier').env.find(row => row.name === 'CLOUD_INTEGRATION_POINT_ID').value, nextPoint);
  assert.notEqual(template.spec.containers.find(row => row.name === 'verifier').env.find(row => row.name === 'CLOUD_INTEGRATION_POINT_ID').value, point);
  calls.length = 0;
  await adapter.start(point, {image, revision, holdOnNode: 'owned-stop'});
  assert.equal(applied.spec.nodeName, 'owned-stop');
  assert.equal(await adapter.placement(), 'owned-stop');
  assert.match(applied.spec.containers.find(row => row.name === 'verifier').command[2], /^export PATH=\/run\/backup-verifier:\$PATH\n/);
  const wrapper = calls.findIndex(args => args.some(arg => arg.includes('worker-claim-held')));
  assert.ok(wrapper >= 0 && wrapper < calls.findIndex(args => args.some(arg => arg.includes('image-loaded'))));
  calls.length = 0;
  await adapter.start(nextPoint, {image, revision});
  assert.equal(applied.spec.nodeName, 'surviving-c');
  assert.equal(calls.some(args => args.some(arg => arg.includes('worker-claim-held'))), false);
});

test('Kubernetes verification needs the complete nested adapter before any Docker call', async t => {
  const fixture = await commandFixture(t, 'guards'), before = process.env.PATH;
  process.env.PATH = fixture.env.PATH; t.after(() => {process.env.PATH = before;});
  const methods = ['start', 'identity', 'docker', 'running', 'stop', 'exitCode'];
  const verifier = Object.fromEntries(methods.map(name => [name, () => assert.fail('must inspect the pinned image first')]));
  const target = {cluster: 'd620-abc', namespace: 'default', account: 'kube-account', ca: 'not-consumed', network: 'kind',
    proxyIp: '172.18.0.2', port: 3000, mailPort: 8025, exec: () => assert.fail(), remote: {worker: () => assert.fail()}, verifier};
  const options = {image: 'sha256:' + 'a'.repeat(64), waitronImage: 'sha256:' + 'b'.repeat(64), paidVerification: true};
  for (const method of methods) await assert.rejects(runTestCloudClients({...options,
    kubernetes: {...target, verifier: {...verifier, [method]: undefined}}}), /integration.kubernetes_binding/, method);
  assert.equal(await readFile(fixture.log, 'utf8').catch(() => ''), '');
  await assert.rejects(runTestCloudClients({...options, kubernetes: target}), /integration.invalid_json/);
  assert.ok((await readFile(fixture.log, 'utf8')).includes('inspect'));
});

test('first verifier start has no previous diagnostics to lose', async t => {
  const {createKubernetesVerifier} = await import('./kubernetes-check.mjs');
  const manifest = JSON.parse(await readFile(new URL('../deploy/kubernetes/local-checks.yaml', import.meta.url), 'utf8'));
  const diagnostics = [];
  t.mock.method(process.stderr, 'write', value => {diagnostics.push(String(value)); return true;});
  const adapter = createKubernetesVerifier({template: manifest.items.find(row => row.metadata.name === 'verifier'),
    pod: async role => role === 'cloud' ? {status: {podIP: '10.244.0.5'}} : undefined,
    kube: async () => '', loadImage: async () => {}});
  await adapter.start('12345678-1234-4234-8234-123456789abc', {image: 'sha256:' + 'b'.repeat(64), revision: 'c'.repeat(40)});
  assert.deepEqual(diagnostics, []);
});

test('malformed private verifier identity has a fixed error without its contents', async () => {
  const {createKubernetesVerifier} = await import('./kubernetes-check.mjs');
  const adapter = createKubernetesVerifier({kube: async () => 'PRIVATE_VERIFIER_IDENTITY_CANARY'});
  await assert.rejects(adapter.identity(), error => {
    assert.equal(error.message, 'integration.invalid_json'); assert.equal(String(error.stack).includes('PRIVATE_VERIFIER_IDENTITY_CANARY'), false); return true;
  });
});

for (const mode of ['load-fails', 'load-exit']) test('failed verifier image transfer drains its own exporter without printing private output: ' + mode, {timeout: 10000}, async t => {
  const {loadVerifierImage} = await import('./kubernetes-check.mjs'); assert.equal(typeof loadVerifierImage, 'function');
  const fixture = await commandFixture(t, mode);
  await assert.rejects(loadVerifierImage('sha256:' + 'b'.repeat(64),
    ['--context', 'kind-d620-unit', '--namespace', 'default', 'exec', '-i', 'pod/verifier', '-c', 'docker', '--', 'docker', 'load'], fixture.env), error => {
      assert.equal(error.message, 'kubernetes.verifier_image_load'); assert.equal(String(error.stack).includes('PRIVATE_IMAGE_LOAD_CANARY'), false); return true;
    });
  const rows = (await readFile(fixture.log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const exporter = rows.find(row => row.exporter).exporter;
  assert.throws(() => process.kill(exporter, 0), {code: 'ESRCH'});
});

// The worker must identify a failure without echoing its private input or assertion text.
for (const [code, expected] of [
  [undefined, {stage: 'point', exceptionClass: 'AssertionError', code: 'ERR_ASSERTION'}],
  ['EAI_AGAIN', {stage: 'runtime', exceptionClass: 'Error', code: 'EAI_AGAIN'}],
  ['28P01', {stage: 'runtime', exceptionClass: 'Error', code: '28P01'}],
]) test('verifier startup reports its stage and error class without private values: ' + code, () => {
  const stub = 'data:text/javascript,' + encodeURIComponent(`export function loadRuntime(){throw Object.assign(Error('PRIVATE_POINT_CANARY'),{code:${JSON.stringify(code)}});}`);
  const loader = 'data:text/javascript,' + encodeURIComponent(`import {registerHooks} from 'node:module';registerHooks({resolve(s,c,next){return s==='../../local-stack/runtime.mjs'&&c.parentURL?.endsWith('/test-fixtures/integration-verifier.mjs')?{url:${JSON.stringify(stub)},shortCircuit:true}:next(s,c);}});`);
  const run = spawnSync(process.execPath, [...(code ? ['--import', loader] : []), 'deploy/test-cloud/test-fixtures/integration-verifier.mjs'], {
    encoding: 'utf8', env: {...process.env, CLOUD_INTEGRATION_POINT_ID: code ? '12345678-1234-4234-8234-123456789abc' : 'PRIVATE_POINT_CANARY'}, timeout: 10000});
  assert.equal(run.status, 1); assert.equal(run.stdout, '');
  const row = run.stderr.split('\n').filter(line => line.startsWith('integration.verifier_diagnostic ')).at(-1); assert.ok(row, run.stderr);
  assert.deepEqual(JSON.parse(row.slice('integration.verifier_diagnostic '.length)), expected);
  assert.equal(run.stderr.includes('PRIVATE_POINT_CANARY'), false);
});

// The shell must acknowledge waiting before the parent releases it, then execute the worker.
test('manifest worker stays behind the actual image-transfer gate', {timeout: 5000}, async t => {
  const fixture = await commandFixture(t, 'guards'), ready = join(fixture.directory, 'image-loaded');
  const manifest = JSON.parse(await readFile(new URL('../deploy/kubernetes/local-checks.yaml', import.meta.url), 'utf8'));
  const worker = manifest.items.find(row => row.metadata.name === 'verifier').spec.containers.find(row => row.name === 'verifier');
  await writeFile(join(fixture.directory, 'sleep'), '#!/bin/sh\nprintf "waiting\\n"\n/bin/sleep 0.05\n', {mode: 0o700});
  await writeFile(join(fixture.directory, 'node'), '#!/bin/sh\n[ "$1" = deploy/test-cloud/test-fixtures/integration-verifier.mjs ] || exit 19\nprintf "started\\n"\n', {mode: 0o700});
  const child = spawn(worker.command[0], [worker.command[1], worker.command[2].replace('/run/backup-verifier/image-loaded', '"$VERIFIER_READY"')], {
    env: {...fixture.env, VERIFIER_READY: ready}, stdio: ['ignore', 'pipe', 'pipe']});
  const closed = new Promise(resolve => child.once('close', resolve)), timer = setTimeout(() => child.kill('SIGKILL'), 3000);
  t.after(() => {clearTimeout(timer); child.kill('SIGKILL');}); child.stderr.resume();
  let output = ''; child.stdout.on('data', part => {output += part;});
  const first = await Promise.race([new Promise(resolve => child.stdout.once('data', part => resolve(String(part)))), closed.then(() => '')]);
  assert.equal(first.split('\n')[0], 'waiting'); assert.equal(output.includes('started'), false);
  await writeFile(ready, ''); assert.equal(await closed, 0); assert.ok(output.endsWith('started\n'));
});

// A retained observation needs the real backup restore and remote adapters.
test('observer target refuses missing retained-client work before commands', async () => {
  const cluster = 'd618-12345678-1234-4234-8234-123456789abc';
  const target = {type: 'amazon', cluster, context: cluster, phase: 'before', address: '10.77.0.1', observer: true,
    instances: ['i-' + '1'.repeat(17), 'i-' + '2'.repeat(17), 'i-' + '3'.repeat(17)],
    nodes: ['-control-plane', '-worker', '-worker2'].map(suffix => cluster + suffix)};
  const {assertAmazonBinding} = await import('./test-cloud-integration.mjs');
  assertAmazonBinding(target);
  await assert.rejects(runTestCloudClients({image: 'sha256:' + 'a'.repeat(64), waitronImage: 'sha256:' + 'b'.repeat(64),
    kubernetes: {...target, amazon: target, namespace: 'default', account: 'kube-account', network: cluster,
      proxyIp: '10.77.0.1', ca: 'test-ca', port: 3000, mailPort: 8025, exec: async () => {}, remote: {worker: async () => {}}}}), /integration.observer_binding/);
});

test('local observer confirms worker stop before signalling or moving its manifest', async () => {
  const {loseKubernetesWorker} = await import('./kubernetes-check.mjs');
  for (const running of ['false', 'true']) {
    const calls = [];
    const loss = loseKubernetesWorker({cluster: 'owned', manifest: 'old',
      run: async (binary, args) => {calls.push(args[0]); return args[0] === 'inspect' ? running : '';},
      onStopped: () => calls.push('confirmed'), kube: async args => {calls.push(args[0]);}});
    if (running === 'true') {await assert.rejects(loss, /worker_still_running/); assert.deepEqual(calls, ['kill', 'inspect']);}
    else {await loss; assert.deepEqual(calls, ['kill', 'inspect', 'confirmed', 'taint', 'wait', 'rollout']);}
  }
});

// This drives the Amazon adapter's actual stdout/stdin and strict post-replacement placement.
for (const failProbe of [null, 'p1.remote_after_recovery', 'integration.command_failed:remote-inspect-retained-snapshot', 'shutdown-during-setup']) test('Amazon observer emits ready first, reads its live input and finishes with JSON' + (failProbe ? ' or retains failed-probe diagnostics: ' + failProbe : ''), async t => {
  const directory = await mkdtemp(join(tmpdir(), 'p1-wire-')), ownedPids = join(directory, 'owned-pids');
  t.after(async () => {
    const pids = await readFile(ownedPids, 'utf8').catch(error => {if (error.code !== 'ENOENT') throw error; return '';});
    for (const pid of pids.trim().split(/\s+/).filter(Boolean)) {try {process.kill(Number(pid), 'SIGKILL');} catch (error) {if (error.code !== 'ESRCH') throw error;}}
    await rm(directory, {recursive: true, force: true});
  });
  await writeFile(join(directory, 'package.json'), JSON.stringify({type: 'commonjs'}));
  const standalone = join(directory, 'standalone.mjs');
  await writeFile(standalone, `import {registerHooks} from 'node:module'; registerHooks({resolve(specifier,context,next){if(!/^(node:|file:|\\.)/.test(specifier))throw Error('standalone.package_dependency:'+specifier);return next(specifier,context);}});`);
  const {emailLoginPolicy} = await import('../packages/account-http/test/fixtures.ts');
  const cluster = 'd618-12345678-1234-4234-8234-123456789abc', moved = join(directory, 'moved');
  const target = {type: 'amazon', cluster, context: cluster, address: '10.77.0.1', phase: 'before', observer: true,
    instances: ['i-' + '1'.repeat(17), 'i-' + '2'.repeat(17), 'i-' + '3'.repeat(17)],
    nodes: ['-control-plane', '-worker', '-worker2'].map(suffix => cluster + suffix)};
  const fake = `#!${process.execPath}
const fs=require('node:fs'),a=process.argv.slice(2),name=require('node:path').basename(process.argv[1]),cluster=${JSON.stringify(cluster)};
if(name==='kubectl'){
 const b=a[0]==='--context'?a.slice(4):a;
 if(b[0]==='version')console.log(JSON.stringify({clientVersion:{gitVersion:'v1.34.3'}}));
 if(b[0]==='apply'){const manifest=JSON.parse(fs.readFileSync(0,'utf8'));require('node:assert/strict').equal(manifest.items.some(item=>item.kind==='Deployment'),false,'observer must create its Deployment from Git');const account=manifest.items.find(item=>item.metadata.name==='cloud').spec.containers.find(c=>c.name==='account');require('node:assert/strict').deepEqual(JSON.parse(account.env.find(e=>e.name==='CLOUD_FACTOR_POLICY').value),${JSON.stringify(emailLoginPolicy)});}
 if(b[0]==='get'){
  const role=b[b.indexOf('-l')+1]?.split('=')[1];
  const suffix=role==='manifest'?(fs.existsSync(${JSON.stringify(moved)})?'-worker':'-worker2'):'-control-plane';
  console.log(JSON.stringify({items:role==='verifier'?[]:[{metadata:{name:role},spec:{nodeName:cluster+suffix,containers:[{name:'account',image:cluster+':cloud'}]},status:{containerStatuses:[{state:{running:{startedAt:'2026-11-12T10:00:00Z'}}}]}}]}));
 }
 if(b[0]==='exec')console.log('synthetic-ca');
 if(b[0]==='port-forward'){
  fs.appendFileSync(${JSON.stringify(ownedPids)},process.pid+'\\n');
  for(const port of b.filter(v=>/^:\\d+$/.test(v)))console.log('Forwarding from 127.0.0.1:41000 -> '+port.slice(1));
  setInterval(()=>{},1000);
 }
}
`;
  for (const name of ['docker', 'kubectl']) await writeFile(join(directory, name), fake, {mode: 0o700});
  const code = `import assert from 'node:assert/strict';import {runKubernetesCheck} from './scripts/kubernetes-check.mjs';
let mirrorClosed=false;const result=await runKubernetesCheck(${JSON.stringify(target)},{
 flux:async ({deployment})=>{if(deployment.metadata.name!=='manifest')throw Error('wrong Git inventory');return {reconcile:async()=>({measured:true}),close:async()=>{mirrorClosed=true;}};},
 clients:async ({kubernetes:k})=>{if(${JSON.stringify(failProbe)}==='shutdown-during-setup'){process.emit('SIGTERM');await k.exec('account',['true']);}return {observed:await k.observe({},()=>{}),worker:await k.remote.worker('time')};},
 observer:async ({ready,stopped,replacement,reconcile})=>{if(${JSON.stringify(failProbe)})throw Error(${JSON.stringify(failProbe)});ready();await stopped();await replacement();assert.deepEqual(await reconcile(),{measured:true});return {done:true};}
});if(!mirrorClosed)throw Error('mirror was not cleaned');process.stdout.write(JSON.stringify(result)+'\\n');`;
  const child = spawn(process.execPath, ['--import', standalone, '--input-type=module', '-e', code], {env: {...process.env, PATH: directory + ':' + process.env.PATH,
    TEST_CLOUD_INTEGRATION_IMAGE: 'sha256:' + 'a'.repeat(64), TEST_CLOUD_INTEGRATION_WAITRON_IMAGE: 'sha256:' + 'b'.repeat(64)}, stdio: ['pipe', 'pipe', 'pipe']});
  let stdout = '', stderr = '', sent = false;
  const closed = new Promise(resolve => child.once('close', resolve));
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  t.after(() => {clearTimeout(timer); child.kill('SIGKILL');});
  child.stdout.on('data', part => {
    stdout += part;
    if (!sent && stdout.startsWith('P1_READY\n')) {
      sent = true; void writeFile(moved, '').then(() => child.stdin.write('P1_STOPPED\nP1_REPLACEMENT_READY\n'));
    }
  }); child.stderr.on('data', part => {stderr += part;});
  const exit = await closed;
  if (failProbe === 'shutdown-during-setup') {
    assert.equal(exit, 1, stderr);assert.match(stderr, /AbortError/);
    assert.equal(stderr.includes('Kubernetes failure '), false, stderr);return;
  }
  if (failProbe) {
    assert.equal(exit, 1, stderr);
    for (const label of ['pods', 'events', 'nodes', 'storage-current', 'storage-previous']) assert.ok(stderr.includes('Kubernetes failure ' + label + ' '), label);
    assert.ok(stderr.includes('Error: ' + failProbe), stderr); return;
  }
  assert.equal(exit, 0, stderr);
  assert.equal(sent, true);
  assert.deepEqual(stdout.trim().split('\n').map((line, index) => index ? JSON.parse(line) : line),
    ['P1_READY', {observed: {done: true}, worker: '2026-11-12T10:00:00Z'}]);
});

test('--node-loss checks the local Kind version without needing venue images', async t => {
  const {directory, env, log} = await commandFixture(t, 'node-loss-version');
  await writeFile(join(directory, 'kind'), `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));
console.error('synthetic Kind version failure');
process.exit(37);
`, {mode: 0o700});
  delete env.TEST_CLOUD_INTEGRATION_IMAGE;
  delete env.TEST_CLOUD_INTEGRATION_WAITRON_IMAGE;
  const result = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--node-loss'], {env, encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /kind version failed \(37.*\)\s+synthetic Kind version failure/);
  assert.deepEqual(JSON.parse(await readFile(log, 'utf8')), ['version']);
});

test('--node-loss removes its network through real child processes after Kind fails', async t => {
  const {directory, env, log} = await commandFixture(t, 'node-loss-cleanup');
  const id = 'a'.repeat(64);
  for (const tool of ['docker', 'kind', 'kubectl']) await writeFile(join(directory, tool), `#!${process.execPath}
const fs = require('node:fs'), name = require('node:path').basename(process.argv[1]);
const args = process.argv.slice(2), cluster = process.env.KIND_EXPERIMENTAL_DOCKER_NETWORK;
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({name, args}) + '\\n');
if (name === 'kind' && args[0] === 'version') console.log('kind v0.31.0');
else if (name === 'kind') {console.error('synthetic Kind startup error'); process.exitCode = 37;}
else if (name === 'kubectl') console.log(JSON.stringify({clientVersion: {gitVersion: 'v1.34.3'}}));
else if (args[1] === 'create') console.log(${JSON.stringify(id)});
else if (args[1] === 'inspect') console.log(JSON.stringify([{Id: ${JSON.stringify(id)}, Name: cluster, Labels: {'cloud.kind.node-loss': cluster}}]));
`, {mode: 0o700});
  const result = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--node-loss'], {env, encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 1, result.stderr);
  const calls = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.find(call => call.name === 'docker' && call.args.includes('rm'))?.args, ['network', 'rm', id], result.stderr);
  assert.match(result.stderr, /synthetic Kind startup error/);
});

test('the services command checks its image bindings before starting Kind', async t => {
  const {env, log} = await commandFixture(t, 'services-images');
  const run = spawnSync(process.execPath, ['scripts/kubernetes-check.mjs', '--services'], {
    env: {...env, TEST_CLOUD_INTEGRATION_WAITRON_IMAGE: ''}, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /services\.waitron_image_id/);
  await assert.rejects(readFile(log), {code: 'ENOENT'});
});

test('the remote-only Kind target validates image pins before creating resources', async () => {
  const result = spawnSync(process.execPath, [new URL('./kubernetes-check.mjs', import.meta.url).pathname, '--remote'], {
    encoding: 'utf8', env: {...process.env, TEST_CLOUD_INTEGRATION_IMAGE: 'cloud:latest'},
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /remote\.cloud_image_id/);
});


test('the gateway-machine fault is accepted only alongside the private remote target', () => {
  const cli = new URL('./kubernetes-check.mjs', import.meta.url).pathname;
  const env = {...process.env, TEST_CLOUD_INTEGRATION_IMAGE: 'cloud:latest'};
  const remote = spawnSync(process.execPath, [cli, '--remote', '--stop-gateway-node'], {encoding: 'utf8', env});
  assert.equal(remote.status, 1);
  assert.match(remote.stderr, /remote\.cloud_image_id/);
  const services = spawnSync(process.execPath, [cli, '--services', '--stop-gateway-node'], {encoding: 'utf8', env});
  assert.equal(services.status, 1);
  assert.match(services.stderr, /kubernetes\.target/);
});
