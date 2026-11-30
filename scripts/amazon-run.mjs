import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const stockholmHoldMs = 900_000;

export async function stopAmazonRehearsalNode({instance, node, aws, kube, whileStopped, afterRestart, signal,
  holdMs = stockholmHoldMs, now = () => performance.now(), sleep = delay}) {
  assert.equal(holdMs, stockholmHoldMs, 'amazon.rehearsal_hold');
  assert.match(instance ?? '', /^i-[a-f0-9]{17}$/, 'amazon.rehearsal_instance');
  const instanceCall = (...args) => {
    signal?.throwIfAborted();
    return aws('ec2', [...args, '--instance-ids', instance]);
  };
  async function confirm(expected) {
    const {Reservations} = JSON.parse(await instanceCall('describe-instances'));
    const rows = Reservations.flatMap(row => row.Instances);
    assert.ok(rows.length === 1 && rows[0].InstanceId === instance && rows[0].State.Name === expected,
      'amazon.rehearsal_instance_state');
    return rows[0];
  }

  const started = now();
  await instanceCall('stop-instances', '--skip-os-shutdown');
  await instanceCall('wait', 'instance-stopped');
  await confirm('stopped');
  const stoppedAt = now();
  const fault = {signal: AbortSignal.any([signal, AbortSignal.timeout(holdMs + 30_000)].filter(Boolean))};
  const taint = 'node.kubernetes.io/out-of-service';
  await kube(['taint', 'node', node, taint + '=nodeshutdown:NoExecute'], fault);
  const result = await whileStopped({...fault, started, stoppedAt, holdMs});
  await sleep(Math.max(0, stoppedAt + holdMs - now()), undefined, {signal});
  await confirm('stopped');
  const offMs = Math.round(now() - stoppedAt);
  await instanceCall('start-instances');
  await instanceCall('wait', 'instance-running');
  await afterRestart(await confirm('running'), {signal});
  await kube(['taint', 'node', node, taint + ':NoExecute-'], {signal});
  return {...result, stopped: node, offMs};
}

export async function runAmazonExperiment(operations, {sleep = delay, waitExpiry, evidence} = {}) {
  let reported = false;
  const report = (outcome, measurements) => {
    process.stderr.write('D621 failure summary ' + JSON.stringify({outcome, evidence, measurements}) + '\n');
    reported = true;
  };
  try {
    await operations.create();
    await operations.prepare();
    if (operations.baseline) {
      const baseline = await operations.baseline();
      if (evidence?.some(stage => stage.failures.length)) {
        report('failed', baseline);
        throw Error('amazon.qualification_failed');
      }
      if (evidence) report('checks_passed');
      await waitExpiry();
      await operations.waitDeleted();
      return {baseline, removed: true};
    }
    let journeys, observation;
    if (operations.observe) observation = await operations.observe();
    else {
    const before = await operations.journey('before');
    await operations.stopWorker();
    await operations.waitStopped();
    await operations.replace();
    await sleep(900000);
    const after = await operations.journey('after');
    journeys = [before, after];
    }
    await operations.checkStopped();
    await waitExpiry();
    await operations.waitDeleted();
    return {...(journeys ? {journeys} : {observation}), removed: true};
  } catch (error) {
    if (evidence && !reported) report('aborted');
    try {
      process.stderr.write('Amazon early deletion requested\n');
      await operations.deleteStack();
      await operations.waitDeleted();
      process.stderr.write('Amazon early deletion confirmed\n');
    }
    catch (cleanup) {throw new AggregateError([error, cleanup], error.message + '; Amazon teardown failed');}
    throw error;
  }
}

import {execFile, spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
async function command(binary, args, input, signal, timeout = 180000) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = execFile(binary, args, {signal, timeout, maxBuffer: 32 * 1024 * 1024}, (error, stdout, stderr) => {
      if ((error || binary !== 'aws') && stderr) process.stderr.write(stderr);
      if (error) reject(Object.assign(Error('amazon.command_failed:' + binary + ':' + error.name + ':' + (error.killed ? 'ETIMEDOUT' : error.code)), {code: error.killed ? 'ETIMEDOUT' : error.code}));
      else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}

async function main() {
  const [mode, stack] = process.argv.slice(2);
  assert.equal(mode, 'stop', 'Use stop d618-<run-uuid>');
  assert.ok(process.env.D618_CONFIG, 'Set D618_CONFIG to your private run configuration JSON file.');
  const config = JSON.parse(await readFile(process.env.D618_CONFIG, 'utf8'));
  assert.match(config.region ?? '', /^[a-z]{2}-[a-z]+-\d$/, 'Set an explicit AWS region');
  const aws = (service, args, cleanup = false, request) => command('aws',
    ['--region', config.region, '--no-cli-pager', service, ...args, '--output', 'json'],
    undefined, cleanup ? undefined : AbortSignal.any([stop.signal, request].filter(Boolean)), 300000);
  const stop = new AbortController(), shutdown = () => stop.abort();
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  try {
    assert.match(stack ?? '', /^d618-[a-f0-9-]{36}$/);
    const rows = JSON.parse(await aws('cloudformation', ['describe-stacks', '--stack-name', stack])).Stacks;
    assert.ok(rows.length === 1 && rows[0].Tags.some(row => row.Key === 'cloud.campaign' && row.Value === 'D618'), 'Not a D618 stack');
    await aws('cloudformation', ['delete-stack', '--stack-name', stack], true);
    await aws('cloudformation', ['wait', 'stack-delete-complete', '--stack-name', stack], true);
  } finally {process.removeListener('SIGINT', shutdown); process.removeListener('SIGTERM', shutdown);}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {await main();} catch (error) {
    if (error.receipt) process.stdout.write(JSON.stringify(error.receipt) + '\n');
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

export async function observerCommand(binary, args, {onReady, signal, timeout = 3600000}) {
  signal?.throwIfAborted();
  const child = spawn(binary, args, {stdio: ['pipe', 'pipe', 'pipe']});
  let output = '', ready = false, task, failure, bytes = 0;
  const stop = error => {failure ??= error; child.kill('SIGKILL');};
  const abort = () => stop(Error('amazon.observer_cancelled'));
  const timer = setTimeout(() => stop(Error('amazon.observer_timeout')), timeout);
  signal?.addEventListener('abort', abort, {once: true});
  child.stdin.on('error', () => {});
  child.stdout.on('data', part => {
    bytes += part.length;
    if (bytes > 32 * 1024 * 1024) return stop(Error('amazon.observer_output_large'));
    output += part;
    if (!ready && output.includes('\n')) {
      if (!output.startsWith('P1_READY\n')) return stop(Error('amazon.observer_not_ready'));
      ready = true; output = output.slice('P1_READY\n'.length);
      task = Promise.resolve().then(() => onReady(value => child.stdin.write(value + '\n'))).catch(stop);
    }
  });
  child.stderr.on('data', part => {
    bytes += part.length;
    if (bytes > 32 * 1024 * 1024) stop(Error('amazon.observer_output_large'));
    else process.stderr.write(part);
  });
  try {
    const code = await new Promise(resolve => {
      child.once('error', error => {failure ??= error;}); child.once('close', resolve);
    });
    await task;
    if (failure) throw failure;
    assert.ok(ready && code === 0, 'amazon.observer_failed');
    return JSON.parse(output);
  } finally {clearTimeout(timer); signal?.removeEventListener('abort', abort); child.stdin.destroy();}
}
