// Acceptance in docs/superpowers/plans/2026-10-22-cloud-country-cell.md:
// Lines 34, 269, 273-275: three 900-second stops, role coverage, identities, rejoin and owned cleanup.
// Lines 38-41: sign-in and tunnel recovery, durable state, two fresh restores and repository repair.
// Lines 43-45: probe deadlines, cadence, gaps, one signup per stop and shared attempt budgets.
// docs/superpowers/plans/2026-11-29-d621-task12-receipt.md, steps 2, 4b and 5:
// exact source and archive pins, the same worker job after the six-minute lease, and full restart.
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual, parseArgs} from 'node:util';

const roles = ['primary', 'gateway', 'operator', 'fluxSource', 'fluxApply'];
const probeCadence = {session: 5000, remote: 5000, login: 60_000, signup: 0, backup: 0};
const text = value => typeof value === 'string' && value.trim().length > 0;
const ms = (value, limit = Infinity) => Number.isFinite(value) && value >= 0 && value <= limit;
const empty = value => Array.isArray(value) && value.length === 0;
function check(condition, field) {
  if (!condition) throw Error('Invalid Kubernetes receipt: ' + field);
}
const restored = proof => proof?.status === 'passed' && proof.childAbsent === true &&
  Number.isInteger(proof.modules) && proof.modules > 0 && text(proof.pointId) && text(proof.attemptId) &&
  typeof proof.sha256 === 'string' && /^[a-f0-9]{64}$/.test(proof.sha256);

function verifyAttempts(attempts) {
  check(Array.isArray(attempts) && attempts.length && attempts.every((row, index) => ms(row?.atMs) &&
    (!index || row.atMs >= attempts[index - 1].atMs) &&
    (row.name === 'login' ? text(row.email) : ['signup-request', 'signup-complete'].includes(row.name))), 'probeAttempts');
  const logins = attempts.filter(row => row.name === 'login');
  const signups = attempts.filter(row => row.name !== 'login');
  const count = (rows, at, window, predicate) => rows.filter(row =>
    row.atMs > at - window && row.atMs <= at && predicate(row)).length;
  check(logins.every(({atMs, email}) => count(logins, atMs, 60_000, () => true) <= 8 &&
    count(logins, atMs, 900_000, row => row.email === email) <= 24) &&
    signups.every(({atMs}) => count(signups, atMs, 900_000, () => true) <= 8), 'probeAttempts rolling limits');
}

function verifyProbes(leg) {
  const {samples, recovery, stoppedMs, offMs} = leg;
  check(Array.isArray(samples) && samples.every(row => ms(row?.startedMs) && ms(row.durationMs)), 'samples');
  const end = stoppedMs + offMs;
  for (const [name, cadence] of Object.entries(probeCadence)) {
    const {withinMs, longestGapMs} = recovery?.[name] ?? {};
    check(ms(withinMs, name === 'backup' ? 300_000 : 90_000) && ms(longestGapMs), 'recovery.' + name);
    const rows = samples.filter(row => row.name === name && row.startedMs >= stoppedMs)
      .sort((a, b) => a.startedMs - b.startedMs);
    const first = rows.findIndex(row => row.ok === true);
    const recovered = rows.slice(first);
    check(first >= 0 && recovered[0].startedMs + recovered[0].durationMs === withinMs &&
      recovered.every(row => row.ok === true && row.startedMs + row.durationMs <= end), 'samples.' + name);
    // The observer samples every second and stops scheduling a probe before its five-second deadline.
    if (cadence) check(recovered.every((row, index) => row.durationMs <= 5000 &&
      (!index || row.startedMs - recovered[index - 1].startedMs <= cadence + 1000)) &&
      end - recovered.at(-1).startedMs <= cadence + 6000, 'samples.' + name + ' cadence');
  }
}

export function verifyReceipt(receipt, {expectedHead, expectedTree, expectedWaitronImage, expectedArchiveSha256} = {}) {
  const {source, cleanup, failures, baseline, services} = receipt ?? {};
  for (const [key, expected, format] of [['head', expectedHead, /^[a-f0-9]{40}$/],
    ['tree', expectedTree, /^[a-f0-9]{40}$/], ['waitronImage', expectedWaitronImage, /^sha256:[a-f0-9]{64}$/],
    ['archiveSha256', expectedArchiveSha256, /^[a-f0-9]{64}$/]]) {
    check(typeof expected === 'string' && format.test(expected) && source?.[key] === expected, 'source.' + key);
  }
  const {runId, machines} = source;
  const machineIds = Object.values(machines ?? {});
  check(text(runId) && machineIds.length === 3 && machineIds.every(text) && new Set(machineIds).size === 3, 'source.machines');
  check(empty(failures), 'failures');
  const {serviceStops: legs, probeAttempts, workerClaim: claim, coldRestart: restart} = baseline ?? services ?? {};
  check(Array.isArray(legs) && legs.length === 3 && legs.every(leg => text(leg?.stopped)) &&
    new Set(legs.map(leg => leg.stopped)).size === 3, 'serviceStops');
  verifyAttempts(probeAttempts);
  for (const leg of legs) {
    const {stopped, machineId, faultAtMs, stoppedMs, offMs, reconciliation, backupProofs, stateWitness} = leg;
    check(Object.hasOwn(machines, stopped) && machines[stopped] === machineId && leg.runId === runId, 'serviceStops machine or runId');
    check(ms(faultAtMs), 'serviceStops.faultAtMs');
    check(ms(stoppedMs) && ms(offMs) && offMs >= 900_000, 'serviceStops.offMs');
    check(roles.every(role => Object.hasOwn(machines, leg.roles?.[role])), 'serviceStops.roles');
    verifyProbes(leg);
    const attempts = probeAttempts.filter(row => row.stopped === stopped);
    const logins = leg.samples.filter(row => row.name === 'login' && row.ok && row.startedMs >= stoppedMs);
    check(attempts.filter(row => row.name === 'login').length >= logins.length, 'probeAttempts.login');
    const completed = attempts.filter(row => row.name === 'signup-complete' && row.status === 201);
    const signupBy = faultAtMs + leg.recovery.signup.withinMs;
    check(completed.length === 1 && completed[0].atMs <= signupBy &&
      attempts.some(row => row.name === 'signup-request' && row.status === 202 &&
        row.atMs >= faultAtMs + stoppedMs && row.atMs <= completed[0].atMs), 'signup completion');
    const flux = reconciliation?.flux;
    check(text(flux?.appliedRevision) && ms(flux.revisionMs) && ms(flux.driftMs) &&
      flux.revisionMs + flux.driftMs <= 180_000, 'reconciliation');
    check(Object.hasOwn(machines, leg.rejoin?.primary) && leg.rejoin.storeRepairedOn === stopped, 'rejoin');
    check(Array.isArray(backupProofs?.fresh) && backupProofs.fresh.length === 2, 'backupProofs.fresh');
    const [first, second] = backupProofs.fresh;
    check(restored(first) && restored(second) &&
      first.pointId !== second.pointId && first.attemptId !== second.attemptId && backupProofs.retained === true &&
      first.completedMs === leg.recovery.backup.withinMs && second.completedMs > first.completedMs &&
      ms(second.completedMs, stoppedMs + offMs), 'backupProofs');
    const acknowledged = stateWitness?.before;
    check(['hostname', 'endpoint', 'publicKey'].every(key => text(acknowledged?.route?.[key])), 'stateWitness.route');
    check(['database', 'storage', 'keys'].every(key => text(acknowledged?.[key])) &&
      isDeepStrictEqual(acknowledged, stateWitness.during) && isDeepStrictEqual(acknowledged, stateWitness.after), 'stateWitness');
  }
  for (const role of roles) check(legs.some(leg => leg.roles[role] === leg.stopped), 'roles.' + role);

  const interrupted = legs.find(leg => leg.machineId === claim?.machineId);
  check(interrupted && claim.runId === runId && machineIds.includes(claim.replacementMachineId) &&
    claim.machineId !== claim.replacementMachineId && text(claim.jobId) && claim.replacementJobId === claim.jobId &&
    Number.isFinite(claim.claimedMs) && claim.expiresMs === claim.claimedMs + 360_000 && ms(claim.reclaimedMs) &&
    claim.claimedMs < interrupted.stoppedMs && interrupted.stoppedMs < claim.expiresMs &&
    claim.reclaimedMs >= claim.expiresMs && claim.reclaimedMs <= interrupted.stoppedMs + interrupted.offMs &&
    restored(claim.restore) && claim.restore.pointId === claim.pointId &&
    claim.restore.sha256 === claim.sha256, 'workerClaim');
  check(restart?.runId === runId && Array.isArray(restart.machineIds) &&
    isDeepStrictEqual([...restart.machineIds].sort(), [...machineIds].sort()) &&
    ['account', 'public', 'staff', 'store'].every(path => text(restart.outage?.[path])) &&
    restart.sessionBeforeStop?.status === 200 && isDeepStrictEqual(restart.sessionBeforeStop, restart.sessionAfterRestart) &&
    restored(restart.backup) && text(restart.backup.retainedPointId) && restart.backup.retainedPointId !== restart.backup.pointId, 'coldRestart');
  const resources = rows => rows.map(row => JSON.stringify([row?.kind, row?.id])).sort();
  check(Array.isArray(cleanup?.created) && cleanup.created.length > 0 && Array.isArray(cleanup.removed) &&
    cleanup.created.every(row => text(row?.kind) && text(row.id)) && empty(cleanup.remaining) && isDeepStrictEqual(resources(cleanup.created), resources(cleanup.removed)), 'cleanup');
}

if (import.meta.main) {
  try {
    const options = Object.fromEntries(['head', 'tree', 'waitron-image', 'archive-sha256'].map(name => [name, {type: 'string'}]));
    const {positionals, values} = parseArgs({options, allowPositionals: true});
    check(positionals.length === 1 && Object.keys(values).length === 4,
      'usage: kubernetes-receipt.mjs FILE --head SHA --tree TREE --waitron-image ID --archive-sha256 SHA');
    let receipt;
    try {receipt = JSON.parse(await readFile(positionals[0], 'utf8'));}
    catch {throw Error('Could not read a JSON Kubernetes receipt');}
    verifyReceipt(receipt, {expectedHead: values.head, expectedTree: values.tree,
      expectedWaitronImage: values['waitron-image'], expectedArchiveSha256: values['archive-sha256']});
    console.log('PASS Kubernetes receipt');
  } catch (error) {
    console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid Kubernetes receipt command arguments' : error.message);
    process.exitCode = 1;
  }
}
