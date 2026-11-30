import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {isDeepStrictEqual, promisify} from 'node:util';
import {pathToFileURL} from 'node:url';
import {stopAmazonRehearsalNode} from './amazon-run.mjs';
import {observeP1} from './p1-observer.mjs';
import {createMeasuredSessionProbe, createObserverLogin} from './test-cloud-integration.mjs';
const run = promisify(execFile);
const holdMs = 900_000;
export async function runSpainRehearsal({stops, prepare, probes, aws, signal, report}) {
  assert.equal(typeof probes, 'function', 'Supply the private probes function');
  assert.ok(Array.isArray(stops) && stops.length === 3 && new Set(stops.map(stop => stop.node)).size === 3 &&
    new Set(stops.map(stop => stop.instance)).size === 3, 'Supply three distinct Spain workers');
  assert.ok(stops.every(({node, instance, survivor}) => /^[a-z0-9][a-z0-9.-]*$/.test(node ?? '') &&
    /^i-[a-f0-9]{17}$/.test(instance ?? '') && survivor !== node && stops.some(stop => stop.node === survivor)),
    'Each stop needs a valid worker and a different surviving Spain worker');
  let passed = true, saved;
  for (const stop of stops) {
    const {node, instance, survivor} = stop;
    signal?.throwIfAborted();
    const kube = await prepare(stop, signal);
    const readNode = async name => JSON.parse(await kube(['get', 'node', name, '-o', 'json'], {signal}));
    const target = await readNode(node);
    assert.match(target.spec.providerID, new RegExp('^aws:///eu-south-2[a-z]/' + instance + '$'));
    assert.ok([target, await readNode(survivor)].every(worker => worker.status.conditions.some(row => row.type === 'Ready' && row.status === 'True')),
      'Both the selected and surviving workers must be ready');
    const {Reservations} = JSON.parse(await aws('ec2', ['describe-instances', '--instance-ids', instance], signal));
    const row = Reservations.flatMap(item => item.Instances).find(item => item.InstanceId === instance);
    assert.ok(row?.State.Name === 'running' && row.Tags?.some(tag => tag.Key === 'waitron:cell' && tag.Value === 'es-01'),
      'The selected instance must be a running es-01 worker');
    const {api, browser, login, remote, signup, savedData} = await probes(stop, kube, signal) ?? {};
    for (const [name, bind] of Object.entries({api, remote, signup, savedData, mailbox: login?.mailbox, readMail: login?.readMail}))
      assert.equal(typeof bind, 'function', `Supply the ${name} probe binding`);
    assert.ok(browser?.cookie && login?.email && login?.password, 'Supply a session cookie and sign-in credentials');
    const current = await savedData(signal);
    saved ??= structuredClone(current);
    assert.ok(saved && Object.keys(saved).length && isDeepStrictEqual(current, saved), 'Supply the same saved synthetic venue state before each stop');
    const signIn = createObserverLogin({...login, api, replaceStranded: true});
    const ready = Promise.withResolvers(), stopped = Promise.withResolvers(), finished = new AbortController();
    const observation = observeP1({holdMs, signal: AbortSignal.any([finished.signal, ...[signal].filter(Boolean)]), recordFailures: true,
      ready: ready.resolve, stopped: () => stopped.promise, replacement: async () => {}, probes: {
        session: createMeasuredSessionProbe(api, browser), remote, signup,
        login: async request => {assert.equal((await signIn(request)).status, 200, 'Spain sign-in');},
        async backup(request) {
          assert.ok(isDeepStrictEqual(await savedData(request), saved), 'Saved rehearsal data changed');
          return {retained: true};
        },
      }});
    try {
      await Promise.race([ready.promise, observation]);
      let measured;
      const result = await stopAmazonRehearsalNode({instance, node, kube, signal, holdMs,
        aws: (service, args) => aws(service, args, signal), afterRestart: async () => {},
        whileStopped({stoppedAt}) {
          stopped.resolve(stoppedAt);
          return observation.then(value => (measured = value), error => ({error}));
        },
      }).catch(error => ({error}));
      const {offMs, error, failures, backupProofs} = result;
      const rejoinError = offMs === undefined ? null : await kube(['wait', '--for=condition=Ready', 'node', node, '--timeout=180s'], {signal}).then(() => null, error => error);
      const afterRecovery = measured && ['session', 'remote', 'login'].map(name => {
        const recoveredMs = measured.recovery[name].withinMs;
        const after = measured.samples.filter(sample => sample.name === name && sample.startedMs >= recoveredMs);
        return {name, recoveredMs: recoveredMs ?? null, successful: after.filter(sample => sample.ok).length, total: after.length};
      });
      if (error) {report({node, offMs, afterRecovery, rejoined: offMs === undefined ? null : !rejoinError, error: error.message, passed: false}); throw error;}
      const savedAfter = !rejoinError && await savedData(signal).then(value => ({value}), error => ({error}));
      const retained = backupProofs.retained && isDeepStrictEqual(savedAfter?.value, saved) && !failures.some(({check}) => check.startsWith('p1.backup'));
      const pass = retained && !failures.some(({check}) => check.endsWith('_baseline')) && afterRecovery.every(
        ({recoveredMs, successful, total}) => recoveredMs !== null && recoveredMs <= 90_000 && total > 0 && successful * 100 >= total * 99);
      report({node, offMs, stoppedMs: measured.stoppedMs, afterRecovery, retained, failures, rejoined: !rejoinError, passed: pass});
      if (rejoinError || savedAfter?.error) throw rejoinError ?? savedAfter.error;
      passed &&= pass;
    } finally {finished.abort(); await observation.catch(() => {});}
  }
  assert.ok(passed, 'The Spain rehearsal missed a recovery or saved-data check');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.ok(process.argv.length === 3 && process.stdin.isTTY, 'Run with an absolute path to the private Spain rehearsal module in a terminal');
  const {default: {stops, probes} = {}} = await import(pathToFileURL(process.argv[2]));
  const control = new AbortController(), terminal = createInterface({input: process.stdin, output: process.stderr});
  const abort = () => control.abort();
  process.once('SIGINT', abort); terminal.once('SIGINT', abort); process.once('SIGTERM', abort);
  try {
    await runSpainRehearsal({stops, probes, signal: control.signal, report: result => console.log(JSON.stringify(result)),
      aws: async (service, args, signal) => (await run('aws', ['--region', 'eu-south-2', '--output', 'json', '--no-cli-pager', service, ...args], {signal, timeout: 300_000})).stdout,
      async prepare({node, survivor}, signal) {
        await terminal.question(`Use the private API tunnel through ${survivor} and suspend replacement for ${node}. Press Enter when ready. `, {signal});
        return async (args, {signal}) => (await run('kubectl', args, {signal, timeout: 190_000})).stdout;
      },
    });
  } finally {terminal.close(); process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort);}
}
