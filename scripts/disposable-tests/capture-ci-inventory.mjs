import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const [configFile, runId, jobId] = process.argv.slice(2);
const positiveId = id => Number.isSafeInteger(Number(id)) && Number(id) > 0 && String(Number(id)) === id;
assert.ok(configFile && isAbsolute(configFile) && positiveId(runId) && positiveId(jobId),
  'Expected the absolute controller configuration path and positive run and job IDs');

const now = () => new Date().toISOString();
const startedAt = now();
const signal = AbortSignal.timeout(25_000);
const runRow = run => ({
  id: run.id, status: run.status, event: run.event, workflow_id: run.workflow_id, path: run.path,
  run_attempt: run.run_attempt, created_at: run.created_at, run_started_at: run.run_started_at,
  repository_id: run.repository?.id, head_repository_id: run.head_repository?.id,
  head_sha: run.head_sha,
  pull_requests: Array.isArray(run.pull_requests) ? run.pull_requests.map(pull => pull?.number) : undefined,
});
const jobRow = job => ({
  id: job.id, name: job.name, run_id: job.run_id, run_attempt: job.run_attempt,
  head_sha: job.head_sha, status: job.status, labels: job.labels, runner_id: job.runner_id, created_at: job.created_at,
  started_at: job.started_at, completed_at: job.completed_at,
});
function list(data) {
  const total = data?.total_count;
  const rows = Array.isArray(data?.workflow_runs) ? data.workflow_runs : undefined;
  const runs = rows?.filter(run => Number.isSafeInteger(run?.id) && run.id > 0) ?? [];
  const invalid = !Number.isSafeInteger(total) || total < 0 || rows?.length !== runs.length;
  return {total, count: rows?.length, runs: runs.map(runRow), ...(invalid ? {error: 'invalid-response'} : {})};
}
const appErrorReasons = new Map([
  ['GitHub response byte limit exceeded', 'too-large'],
  ['App credential must be a private owned regular file', 'credential-permissions'],
  ['Invalid App configuration', 'invalid-app-configuration'],
  ['Missing App identity', 'missing-app-identity'],
  ['Invalid App token response', 'invalid-token-response'],
]);
function failure(error, stage) {
  if (Number.isInteger(error.status)) {
    return {error: stage, status: error.status, retryAt: error.retryAt};
  }
  if (signal.aborted || error.name === 'TimeoutError') return {error: stage + ' timed out'};

  // JSON parsing errors can quote the response body.
  const syntaxReason = stage === 'setup' ? 'invalid-json' : 'invalid-response';
  const reason = error instanceof SyntaxError ? syntaxReason : appErrorReasons.get(error.message);
  return {error: stage + ' failed', reason, code: error.code ?? error.cause?.code};
}

const observation = {startedAt, runId: Number(runId), jobId: Number(jobId), reads: {}};
let stage = 'setup';
try {
  const {ci} = JSON.parse(readFileSync(configFile, 'utf8'));
  const client = join(dirname(configFile), 'scripts/disposable-tests/github-app.mjs');
  const {GithubApp} = await import(pathToFileURL(client));
  const app = new GithubApp(ci);
  stage = 'authentication';
  const authorization = await app.token();
  const base = '/repos/' + ci.repository + '/actions';

  const requests = [
    ['queued', '/runs?status=queued&per_page=100', list],
    ['inProgress', '/runs?status=in_progress&per_page=100', list],
    ['recent', '/runs?per_page=100', list],
    ['run', '/runs/' + runId, run => ({run: runRow(run)})],
    ['job', '/jobs/' + jobId, job => ({job: jobRow(job)})],
  ];
  await Promise.all(requests.map(async ([name, endpoint, project]) => {
    const startedAt = now();
    let result;
    try {
      const data = await app.request(base + endpoint, {authorization, signal});
      result = project(data);
    } catch (error) {
      result = failure(error, 'read');
    }
    observation.reads[name] = {startedAt, endedAt: now(), ...result};
  }));
} catch (error) {
  observation[stage] = failure(error, stage);
  process.exitCode = 1;
}
console.log(JSON.stringify({...observation, endedAt: now()}));
