import assert from 'node:assert/strict';
import {rm, writeFile, truncate} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import test from 'node:test';

import {retryApi, runKubernetesNodeLoss as runCheck} from './kubernetes-node-loss.mjs';

function fixture({foreign = false, foreignNetwork = false, partial = false, failWhileStopped = false, restarts = false, rejoin = undefined, readTimeout = false, leaseTimeout = false, cold = false, cancelWhileDown = false, apiSurvives = false, invalidProbe = false} = {}) {
  const calls = [], containers = new Map(), networkId = 'a'.repeat(64);
  let label, removed = false, pod, expectStaleLease = leaseTimeout;
  const starts = new Set(), refreshed = new Set();
  let dnsReads = 0, outageProbes = 0;
  const names = ['control-plane', 'control-plane2', 'control-plane3'];
  const execute = async (binary, args, options) => {
    calls.push({binary, args, options});
    if (binary === 'kind') {
      if (args[0] === 'version') return 'kind v0.31.0';
      assert.equal(options.env.KIND_EXPERIMENTAL_DOCKER_NETWORK, label);
      assert.ok(`${label}-external-load-balancer`.length <= 63, 'the Kind balancer name must fit one DNS label');
      assert.equal(options.env.KIND_EXPERIMENTAL_PROVIDER, 'docker');
      assert.ok(args.includes('--retain'));
      const configuration = JSON.parse(options.input);
      assert.equal(configuration.networking.apiServerAddress, '127.0.0.1');
      assert.deepEqual(configuration.nodes.map(node => node.role), names.map(() => 'control-plane'));
      for (const [index, suffix] of (partial ? names.slice(0, 1) : names.concat('external-load-balancer')).entries()) {
        const id = String(index + 1).repeat(64);
        containers.set(id, {Id: id, Name: '/' + label + '-' + suffix, State: {Running: true, Restarting: false},
          Config: {Labels: {'io.x-k8s.kind.cluster': foreign && index === 2 ? 'foreign' : label,
            'io.x-k8s.kind.role': index === 3 ? 'external-load-balancer' : 'control-plane'}},
          NetworkSettings: {Networks: {[label]: {NetworkID: networkId, IPAddress: '172.30.250.' + (index + 2)}},
            Ports: {'6443/tcp': [{HostIp: '127.0.0.1', HostPort: '59876'}]}}});
      }
      if (partial) throw Error('synthetic Kind creation failure');
      return '';
    }
    if (binary === 'kubectl') {
      if (args[0] === 'version') return JSON.stringify({clientVersion: {gitVersion: 'v1.34.3'}});
      assert.equal(args[0], '--kubeconfig');
      assert.equal(args[1], options.env.KUBECONFIG);
      assert.equal(args[2], '--request-timeout=10s');
      const [verb, kind] = args.slice(3);
      if (verb === 'config') return JSON.stringify({clusters: [{cluster: {server: 'https://127.0.0.1:59876'}}]});
      if (verb === 'get' && kind === 'nodes') return JSON.stringify({items: names.map((suffix, i) => ({metadata: {name: label + '-' + suffix,
        uid: rejoin === 'node' && starts.size && i === 0 ? 'replacement-uid' : 'uid-' + i}}))});
      if (verb === 'get' && kind === 'lease') {
        const name = args[5];
        const id = Array.from(containers.keys()).find(key => containers.get(key).Name === '/' + name);
        if (leaseTimeout) {
          leaseTimeout = false;
          throw Error('Unable to connect to the server: context deadline exceeded');
        }
        if (cold) {
          const fresh = starts.has(id) && refreshed.has(id);
          if (starts.has(id)) refreshed.add(id);
          return JSON.stringify({spec: {renewTime: fresh ? '2026-11-18T09:00:03Z' : '2026-11-18T09:00:00Z'}});
        }
        const fresh = starts.has(id) && !expectStaleLease;
        if (starts.has(id)) expectStaleLease = false;
        return JSON.stringify({spec: {renewTime: fresh ? '2026-11-18T09:00:01Z' : '2026-11-18T09:00:00Z'}});
      }
      if (verb === 'get' && kind === '--raw=/readyz') {
        if (cold && !apiSurvives && [...containers.values()].filter(row => !row.State.Running).length === 3) {
          if (cancelWhileDown) {
            process.emit('SIGTERM');
            throw Error('kubectl failed (ABORT_ERR, limit 15000ms)');
          }
          if (invalidProbe) throw Error('kubectl failed (SIGKILL, limit 15000ms)');
          const errors = ['Unable to connect to the server: EOF',
            'The connection to the server 127.0.0.1:59876 was refused - did you specify the right host or port?'];
          throw Error(errors[outageProbes++ % 2]);
        }
        return 'ok';
      }
      if (verb === 'patch' && kind === 'deployment' && args[5] === 'coredns') return 'deployment.apps/coredns patched';
      if (verb === 'rollout' && kind === 'status' && args[5] === 'deployment/coredns') return 'deployment "coredns" successfully rolled out';
      if (verb === 'patch' && kind === 'service' && args[5] === 'kube-dns') return 'service/kube-dns patched';
      if (verb === 'get' && kind === 'endpointslices') {
        dnsReads++;
        return JSON.stringify({items: [{endpoints: names.map((suffix, i) => {
          const name = label + '-' + suffix;
          return {nodeName: name, conditions: {ready: true}, hints: {forNodes: [{name: dnsReads === 1 && i === 2 ? 'other-node' : name}]}};
        })}]});
      }
      if (verb === 'apply') {
        const manifest = JSON.parse(options.input);
        const stopped = Array.from(containers.values()).find(row => !row.State.Running);
        assert.ok(stopped, 'the API write must happen while a node is stopped');
        if (failWhileStopped) throw Error('synthetic API write failure');
        if (manifest.kind === 'Pod') {
          const terms = manifest.spec.affinity.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution.nodeSelectorTerms;
          assert.deepEqual(terms, [{matchFields: [{key: 'metadata.name', operator: 'NotIn', values: [stopped.Name.slice(1)]}]}]);
          assert.equal(manifest.spec.containers[0].imagePullPolicy, 'Never');
          pod = {...manifest, spec: {...manifest.spec, nodeName: Array.from(containers.values()).find(row => row.State.Running).Name.slice(1)}};
        } else {
          pod = manifest;
        }
        return '';
      }
      if (verb === 'get' && kind === 'configmap' && readTimeout) {
        const message = readTimeout === 'eof' ? 'kubectl failed\nerror: EOF\n' : 'Unable to connect to the server: context deadline exceeded';
        readTimeout = false;
        throw Error(message);
      }
      if (verb === 'get' && (kind === 'configmap' || kind === 'pod')) return JSON.stringify(pod);
      if (verb === 'taint' || verb === 'wait' || kind === 'events') return '';
    }
    assert.equal(binary, 'docker');
    assert.equal(options.env.DOCKER_CONTEXT, 'default');
    assert.equal(options.env.DOCKER_HOST, undefined);
    const [verb, second, ...rest] = args;
    if (verb === 'ps') return Array.from(containers.keys()).join('\n');
    if (verb === 'network') {
      if (second === 'create') {
        label = args.at(-1);
        assert.ok(args.includes('--subnet'));
        assert.ok(args.includes('cloud.kind.node-loss=' + label));
        return networkId;
      }
      if (second === 'ls') return removed || !label ? '' : networkId;
      assert.equal(rest[0], networkId);
      if (second === 'inspect') return JSON.stringify([{Id: networkId, Name: label, Labels: {'cloud.kind.node-loss': foreignNetwork ? 'foreign' : label}}]);
      if (second === 'rm') {removed = true; return networkId;}
      const node = containers.get(rest.at(-1));
      assert.equal(node.State.Running, false);
      if (second === 'disconnect') delete node.NetworkSettings.Networks[label];
      else if (second === 'connect') {
        if (rejoin === 'connect') throw Error('synthetic reattach failure');
        node.NetworkSettings.Networks[label] = {NetworkID: networkId, IPAddress: rest[2]};
      }
      else assert.fail(args.join(' '));
      return '';
    }
    if (verb === 'inspect') return JSON.stringify(args.slice(2).map(id => containers.get(id)));
    if (verb === 'exec') return args.at(-1) === 'health' ? '127.0.0.1:2379 is healthy' :
      names.map((suffix, i) => `0123456789abcde${rejoin === 'member' && starts.size && i === 0 ? 9 : i}, started, ${label}-${suffix}, https://unused:2380, https://unused:2379, false`).join('\n');
    if (verb === 'logs') return 'synthetic container log';
    if (cold && ['update', 'kill', 'start'].includes(verb)) {
      for (const id of args.slice(verb === 'start' ? 1 : 2)) {
        const row = containers.get(id);
        assert.ok(row && !row.Name.endsWith('-external-load-balancer'), 'operate only on fixture nodes');
        if (verb === 'kill') {
          Object.assign(row.State, {Running: restarts && id.startsWith('3'), FinishedAt: '2026-11-18T09:00:01Z'});
          if (!row.State.Running) row.NetworkSettings.Networks[label].IPAddress = '';
        }
        if (verb === 'start') {
          assert.ok(!row.State.Running);
          Object.assign(row.State, {Running: true, StartedAt: '2026-11-18T09:00:02Z'});
          starts.add(id);
        }
      }
      return '';
    }
    const node = containers.get(args.at(-1));
    assert.ok(node, args.join(' '));
    if (verb === 'update') assert.equal(second, '--restart=no');
    else if (verb === 'kill') {assert.equal(second, '--signal=SIGKILL'); node.State.Running = restarts;}
    else if (verb === 'start') {node.State.Running = true; starts.add(node.Id);}
    else if (verb === 'rm') containers.delete(node.Id);
    else assert.fail(args.join(' '));
    return '';
  };
  return {calls, execute, removed: () => removed, remaining: () => containers.size,
    markForeign: id => {containers.get(id).Config.Labels['io.x-k8s.kind.cluster'] = 'foreign';},
    mutations: verb => calls.filter(row => row.binary === 'docker' && row.args[0] === verb).map(row => row.args.at(-1))};
}

test('a failed command inside a pod is not retried as a Kubernetes API disconnect', async () => {
  const failure = Error('kubectl exec failed\npsql: error: SSL error: unexpected eof while reading\ncommand terminated with exit code 2');
  let attempts = 0;
  await assert.rejects(retryApi(async () => {
    if (++attempts === 1) throw failure;
    return 'the second database attempt answered';
  }, AbortSignal.timeout(5000), 'promoted write'), error => error === failure);
  assert.equal(attempts, 1);
});

test('the Kind fault loop stops each exact container, schedules on a survivor and verifies rejoin', async () => {
  const f = fixture(), result = await runCheck({execute: f.execute});
  assert.equal(result.legs.length, 3);
  assert.deepEqual(f.mutations('kill'), ['1', '2', '3'].map(digit => digit.repeat(64)));
  assert.deepEqual(f.mutations('start'), f.mutations('kill'));
  for (const {stopped} of result.legs) {
    const reads = f.calls.filter(({binary, args}) => binary === 'kubectl' && args.includes('lease') && args.includes(stopped));
    assert.equal(reads.length, 2, 'rejoin must observe a fresh node heartbeat');
  }
  assert.ok(result.legs.every(leg => leg.stopped !== leg.scheduledOn));
  assert.deepEqual(Object.values(result.members), ['0', '1', '2'].map(digit => '0123456789abcde' + digit));
  assert.ok(f.removed());
  assert.equal(f.remaining(), 0);
});

test('the three-machine rehearsal waits for DNS across machines before starting workloads', async () => {
  const f = fixture();
  let dnsReady = false;
  const execute = async (binary, args, options) => {
    const output = await f.execute(binary, args, options);
    if (binary === 'kubectl' && args[3] === 'rollout' && args[5] === 'deployment/coredns') {
      await new Promise(setImmediate);
      dnsReady = true;
    }
    return output;
  };
  const {storage: handoff} = await runCheck({execute, storage: async () => ({dnsReady, commandCount: f.calls.length})});
  assert.ok(handoff, 'cluster setup hands off to storage');
  assert.ok(handoff.dnsReady, 'the DNS rollout finishes before the storage workload starts');
  const commands = f.calls.slice(0, handoff.commandCount).filter(({binary}) => binary === 'kubectl').map(({args}) => args.slice(3));
  const nodesReady = commands.findIndex(args => args[0] === 'wait' && args.includes('nodes'));
  const patch = commands.findIndex(args => args[0] === 'patch' && args[2] === 'coredns');
  const rollout = commands.findIndex(args => args[0] === 'rollout' && args[2] === 'deployment/coredns');
  assert.ok(nodesReady >= 0 && nodesReady < patch, 'place DNS after the three nodes are ready');
  assert.deepEqual(commands[patch].slice(0, -1),
    ['patch', 'deployment', 'coredns', '-n', 'kube-system', '--type=merge', '-p']);
  const spec = JSON.parse(commands[patch].at(-1)).spec;
  assert.equal(spec.replicas, 3);
  assert.deepEqual(spec.strategy, {type: 'RollingUpdate', rollingUpdate: {maxSurge: 0, maxUnavailable: 1}});
  const template = spec.template.spec;
  assert.deepEqual(template.affinity?.podAntiAffinity?.requiredDuringSchedulingIgnoredDuringExecution, [{
    labelSelector: {matchLabels: {'k8s-app': 'kube-dns'}}, topologyKey: 'kubernetes.io/hostname',
  }]);
  assert.ok(patch < rollout, 'wait for the DNS rollout before handing off to storage');
  assert.deepEqual(commands[rollout], ['rollout', 'status', 'deployment/coredns', '-n', 'kube-system', '--timeout=120s']);
  const service = commands.findIndex(args => args[0] === 'patch' && args[1] === 'service' && args[2] === 'kube-dns');
  assert.ok(rollout < service, 'prefer local DNS after the replicas roll out');
  assert.deepEqual(JSON.parse(commands[service].at(-1)), {spec: {trafficDistribution: 'PreferSameNode'}});
  const hints = commands.filter(args => args[0] === 'get' && args[1] === 'endpointslices');
  assert.equal(hints.length, 2, 'wait for the third machine to gain its own routing hint');
  assert.ok(commands.indexOf(hints[0]) > service);
  assert.ok(hints.every(args => args.includes('kubernetes.io/service-name=kube-dns')));
});

test('a container with an unrelated Kind label is never stopped or removed', async () => {
  const f = fixture({foreign: true});
  await assert.rejects(runCheck({execute: f.execute}), /container.ownership/);
  assert.deepEqual(f.mutations('kill'), []);
  assert.ok(!f.mutations('rm').includes('3'.repeat(64)));
});


test('a network with a foreign ownership label is left alone before Kind starts', async () => {
  const f = fixture({foreignNetwork: true});
  await assert.rejects(runCheck({execute: f.execute}), /network.ownership/);
  assert.ok(!f.calls.some(({binary, args}) => binary === 'kind' && args[0] === 'create'));
  assert.equal(f.removed(), false);
});

test('a node that stays running is refused before any fault workload starts', async () => {
  const f = fixture({restarts: true});
  await assert.rejects(runCheck({execute: f.execute}), /container_still_running/);
  assert.ok(!f.calls.some(({binary, args}) => binary === 'kubectl' && args.includes('apply')));
  assert.equal(f.remaining(), 0);
  assert.ok(f.removed());
});

for (const [mode, message] of [['partial', /synthetic Kind creation failure/], ['failWhileStopped', /synthetic API write failure/]]) {
  test(`owned containers and network are removed after ${mode === 'partial' ? 'a failed Kind create' : 'a failed API write during a fault'}`, async () => {
    const f = fixture({[mode]: true});
    await assert.rejects(runCheck({execute: f.execute}), message);
    assert.equal(f.remaining(), 0);
    assert.ok(f.removed());
    const diagnostics = f.calls.findIndex(({binary, args}) => binary === 'docker' && args[0] === 'logs');
    const removal = f.calls.findIndex(({binary, args}) => binary === 'docker' && args[0] === 'rm');
    assert.ok(diagnostics !== -1 && diagnostics < removal, 'read owned container logs before removing them');
    const writes = f.calls.filter(({binary, args}) => binary === 'kubectl' && args.includes('apply'));
    assert.equal(writes.length, mode === 'partial' ? 0 : 1, 'a refused write should fail immediately');
  });
}

for (const [rejoin, message] of [['node', /node_identity/], ['member', /etcd_identity/], ['connect', /synthetic reattach failure/]]) {
  test(`a failed rejoin (${rejoin}) stops the run and still removes owned containers`, {timeout: 3000}, async () => {
    const f = fixture({rejoin});
    await assert.rejects(runCheck({execute: f.execute}), message);
    assert.equal(f.mutations('kill').length, 1);
    assert.equal(f.remaining(), 0);
    assert.ok(f.removed());
  });
}


test('the fault check retries a transient API connection timeout while the node stays down', async () => {
  const f = fixture({readTimeout: true}), result = await runCheck({execute: f.execute});
  assert.equal(result.legs.length, 3);
  assert.equal(f.calls.filter(({binary, args}) => binary === 'kubectl' && args.includes('configmap') && args.includes('node-loss-1')).length, 2);
  assert.equal(f.mutations('kill').length, 3);
  assert.ok(f.removed());
});


test('lease recovery retries a connection timeout and waits out a stale heartbeat', async () => {
  const f = fixture({leaseTimeout: true}), result = await runCheck({execute: f.execute});
  const first = result.legs[0].stopped;
  const reads = f.calls.filter(({binary, args}) => binary === 'kubectl' && args.includes('lease') && args.includes(first));
  assert.equal(reads.length, 4, 'two reads while stopped and two after restart');
  assert.equal(result.legs.length, 3);
});

test('the remote rehearsal receives the owned node stop', async () => {
  const f = fixture();
  const result = await runCheck({execute: f.execute, async remote({nodes, stopNode}) {
    assert.equal(typeof stopNode, 'function', 'remote rehearsals need the owned node stop');
    return stopNode(nodes[1].name, {whileStopped: async () => ({measured: true})});
  }});
  assert.equal(result.remote.stopped, result.nodes[1].name);
  assert.equal(result.remote.measured, true);
});

test('the database check can stop only an owned node and leaves cleanup to the Kind fixture', async () => {
  const f = fixture();
  await assert.rejects(runCheck({execute: f.execute, async database({nodes, stopNode}) {
    assert.equal(nodes.length, 3);
    assert.equal(f.mutations('kill').length, 0);
    await stopNode('unrelated-node', {whileStopped: () => assert.fail('foreign fault started')});
  }}), /node_loss\.unknown_node/);
  assert.deepEqual(f.mutations('kill'), []);
  assert.equal(f.remaining(), 0);
  assert.ok(f.removed());
});

test('a database fault runs its checks around the stop and restart of the selected node', async () => {
  const f = fixture();
  const result = await runCheck({execute: f.execute, async database({nodes, stopNode}) {
    const [node] = nodes;
    await stopNode(node, {
      whileStopped: async () => {
        assert.deepEqual(f.mutations('kill'), ['1'.repeat(64)]);
        assert.deepEqual(f.mutations('start'), []);
      },
      afterRestart: async () => {
        assert.deepEqual(f.mutations('start'), ['1'.repeat(64)]);
      }
    });
    return {rejoined: node};
  }});
  assert.equal(result.database.rejoined, result.nodes[0].name);
  assert.equal(f.remaining(), 0);
  assert.ok(f.removed());
});

test('the fault check retries a bare Kubernetes API EOF while the node stays down', async () => {
  const f = fixture({readTimeout: 'eof'});
  const result = await runCheck({execute: f.execute});
  assert.equal(result.legs.length, 3);
  assert.equal(f.calls.filter(({binary, args}) => binary === 'kubectl' && args.includes('configmap') && args.includes('node-loss-1')).length, 2);
  assert.deepEqual(f.mutations('start'), f.mutations('kill'));
});

function servicesFixture({unmountError, outside = false, cold = false} = {}) {
  const {execute: executeKind, calls, remaining} = fixture({cold});
  const workPaths = [];
  const execute = async (binary, args, options) => {
    if (binary === 'fallocate') {
      assert.deepEqual(args.slice(0, 2), ['-l', '1G']);
      await writeFile(args[2], '');
      await truncate(args[2], 1024 ** 3);
      return '';
    }
    if (binary === 'mkfs.ext4') return '';
    if (binary === 'mount') {
      assert.deepEqual(args.slice(0, 2), ['-o', 'loop,nodev,nosuid,noexec']);
      return '';
    }
    if (binary === 'install') {
      assert.deepEqual(args.slice(0, -1), ['-d', '-m', '0700', '-o', '1000', '-g', '1000']);
      workPaths.push(args.at(-1));
      return '';
    }
    if (binary === 'sh') {
      assert.equal(remaining(), 0, 'remove the cluster before unmounting scratch');
      assert.deepEqual(workPaths, (outside ? ['work', 'work-b', 'work-c'] : ['work'])
        .map(name => join(args.at(-1), name)));
      calls.push({binary, args});
      if (unmountError) throw unmountError;
      return '';
    }
    if (binary === 'kind' && args[0] === 'create') {
      assert.equal(workPaths.length, outside ? 3 : 1, 'prepare scratch before creating Kind');
      assert.equal(new Set(workPaths).size, workPaths.length);
      assert.deepEqual(JSON.parse(options.input).nodes.map(node => node.extraMounts),
        [0, 1, 2].map(index => workPaths[index] && [{hostPath: workPaths[index], containerPath: '/var/local/d621-verifier-scratch'}]));
    }
    return executeKind(binary, args, options);
  };
  return {execute, calls, directory: () => dirname(dirname(workPaths[0]))};
}

test('the healthy services rehearsal uses the three owned nodes without stopping them', async () => {
  const {execute, calls} = servicesFixture();
  const result = await runCheck({execute, services: async ({nodes, cluster, kube}) => {
    assert.deepEqual(nodes.map(node => node.ip), ['172.30.250.2', '172.30.250.3', '172.30.250.4']);
    assert.equal((await kube(['get', '--raw=/readyz'])), 'ok');
    return {network: cluster};
  }});
  assert.deepEqual(result.services, {network: result.cluster, verifierScratchBytes: 1024 ** 3});
  assert.equal(calls.filter(({binary, args}) => binary === 'docker' && args[0] === 'kill').length, 0);
  assert.equal(calls.filter(({binary}) => binary === 'sh').length, 1);
});

test('outside services can run the verifier on any owned machine', async () => {
  const {execute} = servicesFixture({outside: true});
  const result = await runCheck({execute, outsideServices: true, services: async ({stopNode}) => {
    assert.equal(typeof stopNode, 'function');
    return {};
  }});
  assert.equal(result.services.verifierScratchBytes, 1024 ** 3);
});

test('the outside stop uses a surviving Kubernetes API and its original TLS identity', async () => {
  const {execute: run, calls} = servicesFixture({outside: true});
  const execute = (binary, args, options) => run(binary, args.filter(value =>
    !value.startsWith('--server=') && !value.startsWith('--tls-server-name=')), options);
  await runCheck({execute: async (binary, args, options) => {
    const result = await execute(binary, args, options);
    if (binary === 'kubectl' && args.includes('--selector=service-proof')) {
      assert.ok(args.includes('--server=https://172.30.250.3:6443'));
      assert.ok(args.includes('--tls-server-name=127.0.0.1'));
    }
    return result;
  }, outsideServices: true, services: async ({nodes, stopNode, kube, kubeTarget, bindEvidenceKube}) => {
    const evidenceKube = await bindEvidenceKube();
    await stopNode(nodes[0].name, {whileStopped: async options => {
      assert.equal(options.timeout, 185_000, 'the outside smoke window covers the later reads as well as account recovery');
      await kube(['get', 'nodes', '-o', 'json', '--selector=service-proof'], options);
      await evidenceKube(['get', 'nodes', '-o', 'json', '--selector=service-proof'], options);
      assert.deepEqual(kubeTarget().slice(2), ['--server=https://172.30.250.3:6443', '--tls-server-name=127.0.0.1']);
    }});
    await kube(['get', '--raw=/readyz']);
    assert.equal(calls.at(-1).binary, 'kubectl');
    assert.equal(kubeTarget().length, 2, 'the healthy baseline uses the original API address again');
    return {};
  }});
});

for (const holdMs of [undefined, 900_000]) test(`a measured Kind stop keeps only the confirmed node off for ${(holdMs ?? 360_000) / 60_000} minutes`, async () => {
  const {execute: run, calls} = servicesFixture({outside: true});
  const execute = (binary, args, options) => run(binary, args.filter(value =>
    !value.startsWith('--server=') && !value.startsWith('--tls-server-name=')), options);
  let clock = 10_000;
  const result = await runCheck({execute, holdMs, now: () => clock, sleep: async ms => {
    assert.equal(ms, (holdMs ?? 360_000) - 50_000);
    calls.push({binary: 'hold', args: []});
    clock += ms;
  }, outsideServices: true, services: async ({nodes, stopNode}) => {
    const node = nodes[0];
    return stopNode(node.name, {measured: true, whileStopped: async fault => {
      assert.equal(fault.holdMs, holdMs ?? 360_000);
      calls.push({binary: 'proof', args: []});
      clock += 50_000;
      return {observed: true, offMs: 42};
    }});
  }});
  const node = result.nodes[0], taint = 'node.kubernetes.io/out-of-service';
  const kill = calls.findIndex(({binary, args}) => binary === 'docker' && args[0] === 'kill');
  const mark = calls.findIndex(({args}) => args.includes(taint + '=nodeshutdown:NoExecute'));
  const proof = calls.findIndex(({binary}) => binary === 'proof');
  const hold = calls.findIndex(({binary}) => binary === 'hold');
  const start = calls.findIndex(({binary, args}) => binary === 'docker' && args[0] === 'start');
  const clear = calls.findIndex(({args}) => args.includes(taint + ':NoExecute-'));
  assert.ok(calls.slice(kill + 1, mark).some(({binary, args}) =>
    binary === 'docker' && args[0] === 'inspect' && args.at(-1) === node.id));
  assert.ok(kill < mark && mark < proof && proof < hold && hold < start && start < clear);
  assert.deepEqual(calls[mark].args.slice(-4), ['taint', 'node', node.name, taint + '=nodeshutdown:NoExecute']);
  assert.deepEqual(calls[clear].args.slice(-4), ['taint', 'node', node.name, taint + ':NoExecute-']);
  assert.equal(result.services.offMs, holdMs ?? 360_000);
  assert.equal(result.services.observed, true);
});

test('a measured Kind stop refuses a running node before tainting it', async () => {
  const {execute: run, calls} = fixture({restarts: true});
  const execute = (binary, args, options) => run(binary, args.filter(value =>
    !value.startsWith('--server=') && !value.startsWith('--tls-server-name=')), options);
  await assert.rejects(runCheck({execute, outsideServices: true, database: ({nodes, stopNode}) =>
    stopNode(nodes[0], {measured: true, whileStopped: () => assert.fail('proof ran on a live node')})}),
  /container_still_running/);
  assert.ok(calls.every(({args}) => !args.some(arg => arg.startsWith('node.kubernetes.io/out-of-service'))));
});

test('a scratch unmount failure preserves the service failure', async t => {
  const serviceError = Error('restore failed'), unmountError = Error('scratch busy');
  const {execute, directory} = servicesFixture({unmountError});
  t.after(() => rm(directory(), {recursive: true, force: true}));
  await assert.rejects(runCheck({execute, services: async () => {throw serviceError;}}), error => {
    assert.deepEqual(error.errors, [serviceError, unmountError]);
    return true;
  });
});

test('cold restart sees the full outage before starting the same nodes and waits for fresh leases', async () => {
  const f = fixture({cold: true});
  const result = await runCheck({execute: f.execute, coldRestart: ({restartAll}) => restartAll()});
  const ids = ['1', '2', '3'].map(digit => digit.repeat(64));
  const stop = f.calls.findIndex(({args}) => args[0] === 'kill');
  const start = f.calls.findIndex(({args}) => args[0] === 'start');
  const waits = f.calls.slice(stop + 1, start).filter(({args}) => args.includes('--raw=/readyz'));
  assert.deepEqual(f.calls[stop].args, ['kill', '--signal=SIGKILL', ...ids]);
  assert.deepEqual(f.calls[start].args, ['start', ...ids]);
  assert.equal(waits.length, 2);
  const addresses = f.calls.slice(stop + 1, start).filter(({args}) => args[0] === 'network' && args[1] === 'connect');
  assert.deepEqual(addresses.map(({args}) => args.slice(4)), [['172.30.250.2', ids[0]], ['172.30.250.3', ids[1]], ['172.30.250.4', ids[2]]]);
  const afterStart = f.calls.slice(start + 1);
  const ready = afterStart.findIndex(({args}) => args.includes('--for=condition=Ready'));
  assert.ok(ready >= 0);
  assert.ok(result.coldRestart.recoveryMs >= 0);
  for (const {name} of result.nodes) {
    assert.equal(afterStart.slice(0, ready).filter(({args}) => args.includes('lease') && args.includes(name)).length, 2);
  }
  assert.equal(f.remaining(), 0);
  assert.ok(f.removed());
});

test('the outside journey sees the confirmed outage before the same Kind machines restart', async () => {
  const {execute, calls} = servicesFixture({cold: true, outside: true});
  const result = await runCheck({execute, outsideServices: true, services: ({restartAll}) =>
    restartAll(async ({confirmStopped}) => {
      await confirmStopped();
      calls.push({args: ['outside outage']});
      return {unavailable: true};
    })});
  const stop = calls.findIndex(({args}) => args[0] === 'kill');
  const outage = calls.findIndex(({args}) => args[0] === 'outside outage');
  const start = calls.findIndex(({args}) => args[0] === 'start');
  assert.ok(stop >= 0 && stop < outage && outage < start);
  assert.deepEqual(result.services.outage, {unavailable: true});
});

for (const [mode, reason] of [
  ['restarts', /container_still_running/],
  ['apiSurvives', /api_still_ready/], ['cancelWhileDown', /aborted/i],
]) {
  test(`cold restart refuses to start nodes after ${mode} and cleans up its own resources`, async () => {
    const f = fixture({cold: true, [mode]: true});
    await assert.rejects(runCheck({execute: f.execute, coldRestart: ({restartAll}) => restartAll()}), reason);
    assert.deepEqual(f.mutations('start'), []);
    assert.equal(f.remaining(), 0);
    assert.ok(f.removed());
  });
}

test('cold restart keeps the original diagnostic when the host probe itself fails', async () => {
  const f = fixture({cold: true, invalidProbe: true});
  await assert.rejects(runCheck({execute: f.execute, coldRestart: ({restartAll}) => restartAll()}), {
    message: 'kubectl failed (SIGKILL, limit 15000ms)',
  });
  assert.deepEqual(f.mutations('start'), []);
  assert.equal(f.remaining(), 0);
});

test('cold restart verifies ownership again before sending any stop command', async () => {
  const f = fixture({cold: true});
  const foreignId = '3'.repeat(64);
  await assert.rejects(runCheck({execute: f.execute, coldRestart: ({restartAll}) => {
    f.markForeign(foreignId);
    return restartAll();
  }}), /container_ownership/);
  assert.deepEqual(f.mutations('update'), []);
  assert.deepEqual(f.mutations('kill'), []);
  assert.ok(!f.mutations('rm').includes(foreignId));
  assert.equal(f.remaining(), 1);
});

for (const [rejoin, reason] of [['node', /node_identity/], ['member', /etcd_identity/]]) {
  test(`cold restart rejects a changed ${rejoin} identity`, async () => {
    const f = fixture({cold: true, rejoin});
    await assert.rejects(runCheck({execute: f.execute, coldRestart: ({restartAll}) => restartAll()}), reason);
    assert.equal(f.remaining(), 0);
    assert.ok(f.removed());
  });
}
