import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {verifyReceipt} from './kubernetes-receipt.mjs';

const expected = {
  expectedHead: 'a'.repeat(40), expectedTree: 'b'.repeat(40),
  expectedWaitronImage: 'sha256:' + 'c'.repeat(64), expectedArchiveSha256: 'd'.repeat(64),
};
const sha = 'f'.repeat(64);
const restored = pointId => ({pointId, sha256: sha, attemptId: pointId + '-attempt', status: 'passed', childAbsent: true, modules: 8});
function fixture(mode = 'services') {
  const runId = 'test-run', machines = {first: 'one', second: 'two', third: 'three'};
  const services = ['session', 'remote', 'login', 'signup', 'backup'];
  const acknowledgement = {database: sha, storage: sha, keys: sha,
    route: {hostname: 'staff.example.test', endpoint: 'gateway.example.test:51820', publicKey: 'test-peer'}};
  const steps = Object.entries(machines).map(([stopped, machineId], index) => {
    const samples = services.flatMap(name => {
      const cadence = {session: 5000, remote: 5000, login: 60_000}[name];
      return Array.from({length: cadence ? 900_000 / cadence : 1}, (_, sample) =>
        ({name, startedMs: 1000 + sample * (cadence ?? 0), durationMs: 1000, ok: true}));
    });
    return {runId, stopped, machineId, faultAtMs: index * 1_000_000, stoppedMs: 1000, offMs: 900_000, samples,
      roles: {primary: 'first', gateway: 'second', operator: 'third', fluxSource: 'first', fluxApply: 'second'},
      recovery: Object.fromEntries(services.map(name => [name, {withinMs: 2000, longestGapMs: 60_000}])),
      reconciliation: {flux: {appliedRevision: String(index + 1).repeat(40), revisionMs: 35_000, driftMs: 15_000}},
      rejoin: {primary: 'first', storeRepairedOn: stopped},
      backupProofs: {fresh: [{...restored(stopped + '-first'), completedMs: 2000}, {...restored(stopped + '-second'), completedMs: 400_000}], retained: true},
      stateWitness: {before: acknowledgement, during: structuredClone(acknowledgement), after: structuredClone(acknowledgement)}};
  });
  const probeAttempts = steps.flatMap((leg, index) => {
    const atMs = index * 1_000_000;
    return [
      {name: 'signup-request', atMs: atMs + 1100, stopped: leg.stopped, status: 202},
      {name: 'signup-complete', atMs: atMs + 1800, stopped: leg.stopped, status: 201},
      ...leg.samples.filter(row => row.name === 'login').map(({startedMs}) =>
        ({name: 'login', atMs: atMs + startedMs, stopped: leg.stopped, email: 'observer@example.test'})),
    ].sort((a, b) => a.atMs - b.atMs);
  });
  const owned = [{kind: 'cluster', id: 'test-cluster'}];
  return {source: {head: expected.expectedHead, tree: expected.expectedTree, waitronImage: expected.expectedWaitronImage,
    archiveSha256: expected.expectedArchiveSha256, runId, machines}, failures: [],
    cleanup: {created: owned, removed: structuredClone(owned), remaining: []},
    [mode]: {serviceStops: steps, probeAttempts,
      workerClaim: {runId, machineId: 'one', replacementMachineId: 'two', jobId: 'claimed', replacementJobId: 'claimed',
        claimedMs: 0, expiresMs: 360_000, reclaimedMs: 361_000, pointId: 'pending', sha256: sha, restore: restored('pending')},
      coldRestart: {runId, machineIds: Object.values(machines), outage: {account: 'ECONNREFUSED', public: 'ECONNRESET',
        staff: 'ETIMEDOUT', store: 'ECONNREFUSED'}, sessionBeforeStop: {status: 200, expiresAt: '2026-11-29T14:00:00.000Z'},
        sessionAfterRestart: {status: 200, expiresAt: '2026-11-29T14:00:00.000Z'}, backup: {...restored('after-restart'), retainedPointId: 'before-restart'}}}};
}

test('accepts the same complete evidence from Kind and Stockholm', () => {
  for (const mode of ['services', 'baseline']) assert.doesNotThrow(() => verifyReceipt(fixture(mode), expected));
});
test('refuses a legacy run even if its launcher reported cleanup', () => {
  assert.throws(() => verifyReceipt({baseline: {serviceStops: [{offMs: 900_000}]}, removed: true}, expected), /source/);
});
test('refuses non-digest pins even if the receipt agrees with the supplied values', () => {
  for (const [field, option, value] of [['head', 'expectedHead', 'main'], ['tree', 'expectedTree', 'HEAD^{tree}'],
    ['waitronImage', 'expectedWaitronImage', 'waitron:latest'], ['archiveSha256', 'expectedArchiveSha256', 'bundle.tar']]) {
    const receipt = fixture();
    receipt.source[field] = value;
    assert.throws(() => verifyReceipt(receipt, {...expected, [option]: value}), new RegExp('source.' + field));
  }
});
for (const [label, change, check] of [
  ['wrong Cloud tree', r => {r.source.tree = 'c'.repeat(40);}, /source.tree/],
  ['spliced leg', (_, run, leg) => {leg.runId = 'other-run';}, /machine|runId/],
  ['spliced stopped machine', (_, run, leg) => {leg.machineId = 'two';}, /machine/],
  ['null stop', (_, run) => {run.serviceStops[0] = null;}, /serviceStops/],
  ['short leg', (_, run, leg) => {leg.offMs = 899_999;}, /offMs/],
  ['missing node', (_, run) => run.serviceStops.pop(), /serviceStops/],
  ['wrong role placement', (_, run) => {for (const leg of run.serviceStops) leg.roles.gateway = leg.stopped === 'first' ? 'second' : 'first';}, /roles/],
  ['late login', (_, run, leg) => {
    leg.recovery.login.withinMs = 90_001;
    leg.samples = leg.samples.filter(row => row.name !== 'login');
    for (let startedMs = 89_001; startedMs < 900_000; startedMs += 60_000)
      leg.samples.push({name: 'login', startedMs, durationMs: 1000, ok: true});
  }, /login/],
  ['a failure hidden by declaring recovery again', (_, run, leg) => {
    leg.recovery.session.withinMs = 12_000;
    leg.samples.find(row => row.name === 'session' && row.startedMs === 6000).ok = false;
  }, /session/],
  ['missing longest success gap', (_, run, leg) => {delete leg.recovery.remote.longestGapMs;}, /remote/],
  ['missing scheduled remote probe', (_, run, leg) => {leg.samples = leg.samples.filter(row => row.name !== 'remote' || row.startedMs !== 601_000);}, /remote/],
  ['failed session after recovery', (_, run, leg) => {leg.samples.find(row => row.name === 'session' && row.startedMs === 601_000).ok = false;}, /session/],
  ['signup email without completion', (_, run) => {run.probeAttempts.find(row => row.name === 'signup-complete').status = 400;}, /signup/],
  ['signup completed after its recovery window', (_, run) => {
    run.probeAttempts.find(row => row.name === 'signup-complete').atMs = 2001;
  }, /signup/],
  ['signup request outside its recovery window', (_, run) => {
    run.probeAttempts.find(row => row.name === 'signup-request').atMs = 999;
    run.probeAttempts.sort((a, b) => a.atMs - b.atMs);
  }, /signup/],
  ['signup request after completion', (_, run) => {
    run.probeAttempts.find(row => row.name === 'signup-request').atMs = 1900;
    run.probeAttempts.sort((a, b) => a.atMs - b.atMs);
  }, /signup/],
  ['more than one completed signup for one hold', (_, run) => {
    run.probeAttempts.splice(3, 0, {...run.probeAttempts[2], atMs: 1900});
  }, /signup/],
  ['observed sign-in missing from the attempt log', (_, run) => {
    run.probeAttempts.splice(run.probeAttempts.findIndex(row => row.name === 'login'), 1);
  }, /probeAttempts/],
  ['signup retries exceed the shared budget', (_, run) => {
    run.probeAttempts.unshift(...Array.from({length: 7}, () => ({name: 'signup-request', atMs: 0, status: 503})));
  }, /probeAttempts/],
  ['late repository repair', (_, run, leg) => {leg.reconciliation.flux.driftMs = 180_000;}, /reconciliation/],
  ['first fresh restore outside the hold', (_, run, leg) => {leg.backupProofs.fresh[0].completedMs = 5_000_000;}, /backupProofs/],
  ['second restore finished before the first', (_, run, leg) => {leg.backupProofs.fresh[1].completedMs = 1999;}, /backupProofs/],
  ['missing database rejoin', (_, run, leg) => {delete leg.rejoin.primary;}, /rejoin/],
  ['retained read instead of a second fresh restore', (_, run, leg) => {leg.backupProofs.fresh[1] = {...leg.backupProofs.fresh[0], completedMs: 400_000};}, /backupProofs/],
  ['malformed restore list', (_, run, leg) => {leg.backupProofs.fresh = {};}, /backupProofs/],
  ['missing restore cleanup', (_, run, leg) => {leg.backupProofs.fresh[1].childAbsent = false;}, /backupProofs/],
  ['lost acknowledged data', (_, run, leg) => {leg.stateWitness.during.database = 'a'.repeat(64);}, /stateWitness/],
  ['empty tunnel route', (_, run, leg) => {for (const phase of Object.values(leg.stateWitness)) phase.route.endpoint = '';}, /route/],
  ['route changed during the stop', (_, run, leg) => {leg.stateWitness.during.route.endpoint = 'other.example.test:51820';}, /stateWitness/],
  ['worker claim from a different run', (_, run) => {run.workerClaim.runId = 'other-run';}, /workerClaim/],
  ['worker claim has the same machine as replacement', (_, run) => {run.workerClaim.replacementMachineId = 'one';}, /workerClaim/],
  ['replacement claimed the wrong job', (_, run) => {run.workerClaim.replacementJobId = 'other-job';}, /workerClaim/],
  ['worker recovery after the machine rejoined', (_, run) => {run.workerClaim.reclaimedMs = 902_000;}, /workerClaim/],
  ['worker claimed back too early', (_, run) => {run.workerClaim.reclaimedMs = 359_999;}, /workerClaim/],
  ['worker restored another point', (_, run) => {run.workerClaim.restore = restored('another-point');}, /workerClaim/],
  ['restart from a different run', (_, run) => {run.coldRestart.runId = 'other-run';}, /coldRestart/],
  ['wrong machine at full restart', (_, run) => {run.coldRestart.machineIds[2] = 'other';}, /coldRestart/],
  ['unfinished cleanup', r => {r.cleanup.removed = [];}, /cleanup/],
  ['resource still present after cleanup', r => {r.cleanup.remaining.push(r.cleanup.created[0]);}, /cleanup/],
  ['empty entries in both cleanup lists', r => {r.cleanup.created = [null]; r.cleanup.removed = [null];}, /cleanup/],
  ['recorded failure', r => {r.failures.push({check: 'remote', count: 1});}, /failures/],
]) {
  test('refuses ' + label, () => {
    const receipt = fixture();
    change(receipt, receipt.services, receipt.services.serviceStops[0]);
    assert.throws(() => verifyReceipt(receipt, expected), check);
  });
}
test('the command reports acceptance and a wrong archive pin exits nonzero', () => {
  const directory = mkdtempSync(join(tmpdir(), 'p1-receipt-'));
  try {
    const file = join(directory, 'receipt.json');
    writeFileSync(file, JSON.stringify(fixture('baseline')));
    const args = [fileURLToPath(new URL('./kubernetes-receipt.mjs', import.meta.url)), file,
      '--head', expected.expectedHead, '--tree', expected.expectedTree, '--waitron-image', expected.expectedWaitronImage,
      '--archive-sha256', expected.expectedArchiveSha256];
    assert.match(spawnSync(process.execPath, args, {encoding: 'utf8'}).stdout, /PASS/);
    const alias = join(directory, 'checker.mjs');
    symlinkSync(args[0], alias);
    const refusal = spawnSync(process.execPath, [alias, ...args.slice(1, -1), sha], {encoding: 'utf8'});
    assert.equal(refusal.status, 1);
    assert.match(refusal.stderr, /source.archiveSha256/);
  } finally {
    rmSync(directory, {recursive: true});
  }
});
