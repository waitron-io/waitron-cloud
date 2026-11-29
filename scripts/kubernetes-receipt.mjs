// Country-cell plan, Acceptance and boundaries and Task 12
// (docs/superpowers/plans/2026-10-22-cloud-country-cell.md): three 900-second stops and required roles,
// timely probes and retries within budget, two genuine restores, durable state and route continuity,
// repository repair, full rejoin, exact source and run identities, and owned cleanup.
// D621 Task 12 plan (2026-11-29-d621-task12-receipt.md), steps 4b and 5: same-job recovery
// after the six-minute disk-backed lease, clean source and archive pins and the full restart.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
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
    const withinMs = recovery?.[name]?.withinMs;
    check(ms(withinMs, name === 'backup' ? 300_000 : 90_000), 'recovery.' + name);
    const recovered = samples.filter(row => row.name === name && row.startedMs >= stoppedMs &&
      row.startedMs + row.durationMs >= withinMs).sort((a, b) => a.startedMs - b.startedMs);
    check(recovered[0]?.startedMs + recovered[0]?.durationMs === withinMs &&
      recovered.every(row => row.ok === true && row.startedMs + row.durationMs <= end), 'samples.' + name);
    // The observer samples every second and stops scheduling a probe before its five-second deadline.
    if (cadence) check(recovered.every((row, index) => row.durationMs <= 5000 &&
      (!index || row.startedMs - recovered[index - 1].startedMs <= cadence + 1000)) &&
      end - recovered.at(-1).startedMs <= cadence + 6000, 'samples.' + name + ' cadence');
  }
}

export function verifyReceipt(receipt, {expectedHead, expectedTree, expectedWaitronImage, expectedArchiveSha256} = {}) {
  const {source, cleanup, failures, baseline, services} = receipt ?? {};
  for (const [key, expected] of [['head', expectedHead], ['tree', expectedTree],
    ['waitronImage', expectedWaitronImage], ['archiveSha256', expectedArchiveSha256]]) {
    check(text(expected) && source?.[key] === expected, 'source.' + key);
  }
  const {runId, machines} = source;
  const machineIds = Object.values(machines ?? {});
  check(text(runId) && machineIds.length === 3 && machineIds.every(text) && new Set(machineIds).size === 3, 'source.machines');
  check(empty(failures), 'failures');
  const {serviceStops: legs, probeAttempts, workerClaim: claim, coldRestart: restart} = baseline ?? services ?? {};
  check(Array.isArray(legs) && legs.length === 3 && new Set(legs.map(leg => leg?.stopped)).size === 3, 'serviceStops');
  verifyAttempts(probeAttempts);
  for (const leg of legs) {
    const {stopped, machineId, stoppedMs, offMs, reconciliation, backupProofs, stateWitness} = leg;
    check(Object.hasOwn(machines, stopped) && machines[stopped] === machineId && leg.runId === runId, 'serviceStops machine or runId');
    check(ms(stoppedMs) && ms(offMs) && offMs >= 900_000, 'serviceStops.offMs');
    check(roles.every(role => Object.hasOwn(machines, leg.roles?.[role])), 'serviceStops.roles');
    verifyProbes(leg);
    const signup = probeAttempts.filter(row => row.stopped === stopped);
    check(signup.some((row, index) => row.name === 'signup-request' && row.status === 202 &&
      signup.slice(index + 1).some(reply => reply.name === 'signup-complete' && reply.status === 201)), 'signup completion');
    const flux = reconciliation?.flux;
    check(text(flux?.appliedRevision) && ms(flux.revisionMs) && ms(flux.driftMs) &&
      flux.revisionMs + flux.driftMs <= 180_000, 'reconciliation');
    check(leg.rejoin?.storeRepairedOn === stopped, 'rejoin');
    const [first, second] = backupProofs?.fresh ?? [];
    check(backupProofs?.fresh?.length === 2 && restored(first) && restored(second) &&
      first.pointId !== second.pointId && first.attemptId !== second.attemptId && backupProofs.retained === true &&
      second.completedMs > leg.recovery.backup.withinMs && ms(second.completedMs, stoppedMs + offMs), 'backupProofs');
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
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
