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
  head_sha: run.head_sha, pull_requests: run.pull_requests?.map(pull => pull.number),
});
const jobRow = job => ({
  id: job.id, name: job.name, run_id: job.run_id, run_attempt: job.run_attempt,
  status: job.status, labels: job.labels, runner_id: job.runner_id, created_at: job.created_at,
  started_at: job.started_at, completed_at: job.completed_at,
});
const list = data => ({
  total: data.total_count, count: data.workflow_runs.length, runs: data.workflow_runs.map(runRow),
});
function failure(error, stage) {
  if (Number.isInteger(error.status)) return {error: stage, status: error.status};
  const timedOut = signal.aborted || error.name === 'TimeoutError';
  return {error: timedOut ? stage + ' timed out' : stage + ' failed'};
}

const observation = {startedAt, runId: Number(runId), jobId: Number(jobId), reads: {}};
try {
  const {ci} = JSON.parse(readFileSync(configFile, 'utf8'));
  const client = join(dirname(configFile), 'scripts/disposable-tests/github-app.mjs');
  const {GithubApp} = await import(pathToFileURL(client));
  const app = new GithubApp(ci);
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
  observation.authentication = failure(error, 'authentication');
}
console.log(JSON.stringify({...observation, endedAt: now()}));
