import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {installStockholmDatabase} from './kubernetes-data.mjs';
import {untilRemote} from './kubernetes-remote.mjs';

const namespace = 'd621-data', database = 'cloud-db';
const recoveryLimitMs = 240_000;
const before = 'before-restart', after = 'after-restart';

function databaseWitness(kube) {
  const marker = randomUUID();
  const table = 'cold_restart_probe_' + marker.replaceAll('-', '');
  const insert = marker => `INSERT INTO ${table} VALUES ('${marker}') RETURNING marker`;
  const select = marker => `SELECT marker FROM ${table} WHERE marker = '${marker}'`;
  const command = (args, active) => kube(['-n', namespace, ...args], {signal: active});
  const sql = (pod, query, active) => command(['exec', pod, '-c', 'postgres', '--', 'psql',
    '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'app', '-c', query], active);
  async function findPrimary(active, readiness = "SELECT NOT pg_is_in_recovery()", observe, copies = [3]) {
    const {status} = JSON.parse(await command(['get', 'clusters.postgresql.cnpg.io', database, '-o', 'json'], active));
    const primary = status?.currentPrimary;
    observe?.({ready: status?.readyInstances ?? null, primary: primary ?? null, writable: null});
    if (!copies.includes(status?.readyInstances) || !/^cloud-db-\d+$/.test(primary)) return;
    const writable = await sql(primary, readiness, active) === 't';
    observe?.({writable});
    if (writable) return primary;
  }
  const create = (primary, value, active) => sql(primary, `CREATE TABLE ${table} (marker text PRIMARY KEY); ${insert(value)}`, active);
  const drop = (primary, active) => sql(primary, `DROP TABLE ${table}`, active);
  return {marker, insert, select, findPrimary, sql, create, drop};
}

const streaming = copies => `SELECT NOT pg_is_in_recovery() AND (SELECT count(*) FROM pg_stat_replication WHERE state = 'streaming') = ${copies - 1}`;

export async function prepareDatabaseStopWitness({kube, signal}) {
  const {marker, select, findPrimary, sql, create, drop} = databaseWitness(kube);
  const writer = await untilRemote(active => findPrimary(active, streaming(3)), 180_000, signal, 'stop_replication');
  const digest = value => createHash('sha256').update(value).digest('hex');
  const acknowledged = await create(writer, marker, signal);
  assert.equal(acknowledged, marker, 'services.stop_acknowledged_row');
  const read = async (primary, limit) => {
    const value = await sql(primary, select(marker), limit);
    return {fingerprint: value ? digest(value) : null};
  };
  return {before: digest(acknowledged),
    during: limit => untilRemote(async active => {
      const primary = await findPrimary(active, undefined, undefined, [2, 3]);
      return primary && read(primary, active);
    }, 90_000, limit, 'stop_database_witness').then(({fingerprint}) => fingerprint),
    async after(limit) {
      const primary = await untilRemote(active => findPrimary(active, streaming(3)), 180_000, limit, 'stop_replication');
      const {fingerprint} = await read(primary, limit);
      await drop(primary, limit);
      return fingerprint;
    }};
}

export async function prepareDatabaseWitness({kube, signal, initialReadiness}) {
  const {insert, select, findPrimary, sql, create, drop} = databaseWitness(kube);
  let primary, preparation = signal;
  if (initialReadiness) {
    preparation = AbortSignal.any([signal, initialReadiness.signal].filter(Boolean));
    const started = performance.now(), observed = {initialReady: null, ready: null, primary: null, writable: null};
    let lastCommand;
    try {
      primary = await untilRemote(async active => {
        let stage = 'cluster';
        try {
          return await findPrimary(active, undefined, sample => {
            if (stage === 'cluster') observed.initialReady ??= sample.ready;
            Object.assign(observed, sample);
            stage = 'primary_sql';
          });
        } catch (error) {
          if (!active.aborted) lastCommand = {stage, code: error.code ?? error.name};
          throw error;
        }
      }, initialReadiness.ms, preparation, 'cold_restart.initial_primary');
      preparation.throwIfAborted();
    } catch (cause) {
      throw Error('cold_restart.initial_primary', {cause});
    } finally {
      process.stderr.write('D621 restart readiness ' + JSON.stringify({
        elapsedMs: Math.round(performance.now() - started), ...observed, lastCommand,
      }) + '\n');
    }
  } else {
    primary = await findPrimary(signal);
    assert.ok(primary, 'cold_restart.initial_primary');
  }
  assert.equal(await create(primary, before, preparation), before, 'cold_restart.acknowledged_row');

  return async () => {
    const started = performance.now();
    const active = AbortSignal.any([signal, AbortSignal.timeout(recoveryLimitMs)]);
    // The saved operator status can outlive a full stop. Confirm the standbys are streaming now.
    const readiness = streaming(3);
    let current, lastError;
    try {
      while (!current) {
        active.throwIfAborted();
        try {current = await findPrimary(active, readiness);}
        catch (error) {lastError = error;}
        if (!current) await delay(1000, undefined, {signal: active});
      }
    } catch (error) {
      const reason = active.reason ?? error;
      throw Error('cold_restart.database_readiness: ' + reason.message + (lastError ? '\n' + lastError.message : ''), {cause: reason});
    }
    active.throwIfAborted();
    assert.equal(await sql(current, select(before), active), before, 'cold_restart.retained_row');
    assert.equal(await sql(current, insert(after), active), after, 'cold_restart.new_write');
    assert.equal(await sql(current, select(after), active), after, 'cold_restart.new_row');
    const databaseRecoveryMs = Math.round(performance.now() - started);
    await drop(current, active);
    return {primary: current, databaseRecoveryMs};
  };
}

export async function runKubernetesColdRestart(context) {
  const {nodes, run, restartAll} = context;
  const input = await readFile(new URL('../deploy/kubernetes/bounded-amazon/bootstrap.sh', import.meta.url), 'utf8');
  const markerPath = '/var/local/d621-postgres/.cold-restart-marker';
  const onNode = (node, ...args) => run('docker', ['exec', node.id, ...args]);
  for (const node of nodes) {
    await run('docker', ['exec', '-i', node.id, 'bash', '-s', '--', 'database-storage'], {input});
    await onNode(node, 'sh', '-ec', 'printf "%s\\n" "$1" > "$2"', 'marker', node.name, markerPath);
  }
  await installStockholmDatabase({...context, nodes: nodes.map(({name}) => name)});
  const verifyDatabase = await prepareDatabaseWitness(context);
  const api = await restartAll();
  const database = await verifyDatabase();
  for (const node of nodes) {
    assert.equal(await onNode(node, 'cat', markerPath), node.name, 'cold_restart.node_marker');
  }
  process.stderr.write(`Kind cold restart: Kubernetes recovered in ${api.recoveryMs} ms, PostgreSQL in ${database.databaseRecoveryMs} ms after Kubernetes\n`);
  return {...api, ...database};
}
