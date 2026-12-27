import {readdir} from 'node:fs/promises';
import {loadRuntime} from '../../local-stack/runtime.mjs';
import {testRuntimeEnvironment} from '../runtime.mjs';
import {openTestBackupVerifier, runTestBackupWorker} from '../backup-worker.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {runUntilSelectedVerification} from './integration-verifier-drain.mjs';
const execute=promisify(execFile);

// The trusted worker owns the socket; its bounded verifier child receives no host mounts or network.
const stop = new AbortController(), shutdown = () => stop.abort();
let pool, stage = 'point';
const progress = value => {stage = value; console.error('integration.verifier_diagnostic ' + JSON.stringify({stage}));};
process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
try {
  const pointId = process.env.CLOUD_INTEGRATION_POINT_ID;
  assert.match(pointId ?? '', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  progress('runtime');
  const environment = testRuntimeEnvironment('backup', await loadRuntime('/run/local-stack'), process.env);
  const {Pool} = createRequire(new URL('../../../packages/registration/package.json', import.meta.url))('pg');
  progress('pool');
  pool = new Pool({connectionString: environment.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000});
  const expectedRevision = process.env.CLOUD_INTEGRATION_WAITRON_REVISION;
  const scratchVolume = process.env.CLOUD_INTEGRATION_EXIT_SCRATCH;
  progress('verifier-open');
  const opened = await openTestBackupVerifier({directory: environment.CLOUD_VERIFIER_STATE_DIR, image: environment.CLOUD_VERIFIER_IMAGE, expectedRevision, scratchVolume});
  console.log(JSON.stringify({controllerScope: opened.controllerScope}));
  const small = process.env.CLOUD_INTEGRATION_SMALL_VOLUME;
  if (small) {
    const once = settings => execute(process.execPath, ['packages/backups/src/worker-cli.ts', '--once'], {
      env: {...environment, CLOUD_VERIFIER_OWNER:'waitron-cloud-test-backup', CLOUD_VERIFIER_WAITRON_REVISION:expectedRevision,
        CLOUD_BACKUP_STAGE_ROOT:'/run/exit-backup-stage', ...settings}});
    progress('production-missing-disk');
    await assert.rejects(once({NODE_ENV:'production', LOCAL_STACK_CONFIG_DIR:'/tmp/missing', CLOUD_VERIFIER_SCRATCH_VOLUME:'absent-'+pointId}),
      {code:1, stderr:/checks and deletions wait until CLOUD_VERIFIER_SCRATCH_VOLUME/});
    progress('production-small-disk');
    await assert.rejects(once({NODE_ENV:'production', LOCAL_STACK_CONFIG_DIR:'/tmp/small', CLOUD_VERIFIER_SCRATCH_VOLUME:small}),
      {code:1, stderr:/checks and deletions wait.*9472 MiB/});
    progress('production-private-disk');
    await once({NODE_ENV:'production', LOCAL_STACK_CONFIG_DIR:environment.CLOUD_VERIFIER_STATE_DIR, CLOUD_VERIFIER_SCRATCH_VOLUME:scratchVolume});
    progress('memory-control');
    for (let i=0; i<10; i++) {
      await once({LOCAL_STACK_CONFIG_DIR:'/tmp/memory'});
      const {rows} = await pool.query('SELECT reason,cleanup_confirmed FROM backup_verification_attempts WHERE point_id=$1', [pointId]);
      if (rows.length) {
        assert.deepEqual(rows,[{reason:'resource_limit',cleanup_confirmed:true}]);
        break;
      }
      assert.ok(i<9,'missing memory result');
    }
  }
  await runUntilSelectedVerification({signal: stop.signal,
    runOnce: async () => {
      progress('worker-once');
      if (!scratchVolume) return runTestBackupWorker(environment, ['--once'], {expectedRevision});
      try {
        const {stdout}=await execute(process.execPath,['packages/backups/src/worker-cli.ts','--once'],{signal:stop.signal,
          env:{...environment,LOCAL_STACK_CONFIG_DIR:environment.CLOUD_VERIFIER_STATE_DIR,
            CLOUD_VERIFIER_OWNER:'waitron-cloud-test-backup',CLOUD_VERIFIER_WAITRON_REVISION:expectedRevision,
            CLOUD_VERIFIER_SCRATCH_VOLUME:scratchVolume,CLOUD_BACKUP_STAGE_ROOT:'/run/exit-backup-stage'}});
        if (small) assert.deepEqual(await readdir('/run/exit-backup-stage'), []);
        console.log(stdout.trim());
      } catch (error) {if (!stop.signal.aborted) throw error;}
    },
    admitted: async () => (progress('qualification-query'), await pool.query("SELECT current_verification='verified' AS admitted FROM backup_point_qualification WHERE point_id=$1", [pointId])).rows[0]?.admitted === true});
} catch (error) {
  const exceptionClass = ['Error', 'TypeError', 'AssertionError', 'RangeError', 'SyntaxError'].includes(error.name) ? error.name : 'OTHER';
  const code = ['ENOENT', 'EACCES', 'EPERM', 'ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNRESET', 'EHOSTUNREACH', '28P01', '42P01', '42703', '42501', 'ERR_ASSERTION'].includes(error.code) ? error.code : 'OTHER';
  console.error('integration.verifier_diagnostic ' + JSON.stringify({stage, exceptionClass, code}));
  console.error('integration.verifier_worker_failed');
  process.exitCode = 1;
} finally {
  await pool?.end();
  process.removeListener('SIGTERM', shutdown); process.removeListener('SIGINT', shutdown);
}
