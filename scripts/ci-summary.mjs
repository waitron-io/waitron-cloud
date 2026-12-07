import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {setTimeout} from 'node:timers/promises';
import {assertDocumentation} from './ci-docs.mjs';
import {packageMembers} from './ci-package-groups.mjs';
import {assertReceiptSuites} from './ci-run-receipts.mjs';
import {assertScriptWork} from './ci-scripts.mjs';
import {assertRootInputWork, rootVerificationContext} from './ci-root-inputs.mjs';
import {assertReuseProof} from './ci-reuse-proof.mjs';
import {assertCurrentReuse} from './ci-reuse.mjs';
import {bindRuntimeWorkflow, completeMissingMainDecision, readRuntimeReuseContext, runtimeReuseDependencies} from './ci-reuse-runtime.mjs';

export const packageShards = Object.freeze({
  '@waitron-cloud/registration': 9,
  '@waitron-cloud/account-http': 4,
  '@waitron-cloud/backups': 7,
  '@waitron-cloud/portal': 6,
  '@waitron-cloud/identity': 1,
  '@waitron-cloud/operations': 1,
  '@waitron-cloud/remote-access': 4,
  '@waitron-cloud/translation': 1,
  '@waitron-cloud/ui-smoke': 1,
});

export function assertPackageAllocations(packages) {
  assert.ok(Array.isArray(packages), 'Missing package allocations');
  const logicalPackages = packages.flatMap(row => packageMembers(row).map(name => `${name}:${row.shard}`));
  assert.equal(new Set(logicalPackages).size, logicalPackages.length, 'Duplicate package execution');
  const groupedPackages = packages.filter(row => Object.hasOwn(row, 'members')).flatMap(packageMembers);
  for (const name of groupedPackages) {
    assert.equal(packages.filter(row => packageMembers(row).includes(name)).length, 1, 'Duplicate package execution');
  }
  // Successful jobs cannot prove completeness when the plan itself omits a shard.
  // Check the execution contract independently of the plan's declared counts.
  const allocations = new Map();
  for (const row of packages) {
    if (Object.hasOwn(row, 'members')) continue;
    const count = packageShards[row.package];
    assert.ok(count && Number.isSafeInteger(row.shard) && row.shard >= 1 && row.shard <= count, 'Invalid package allocation');
    assert.deepEqual(Object.keys(row).sort(), count > 1 ? ['package', 'shard', 'shards'] : ['package', 'shard'], 'Invalid package allocation fields');
    if (count > 1) assert.equal(row.shards, count, 'Invalid package allocation partition count');
    allocations.set(row.package, (allocations.get(row.package) ?? 0) + 1);
  }
  for (const [name, count] of allocations) assert.equal(count, packageShards[name], `Incomplete package allocation: ${name}`);
}

function expectedSummaryJobs(plan, results, rootVerification) {
  assert.equal(results.changes, 'success', 'CI planner must succeed');
  assert.ok(Array.isArray(plan.packages) && Array.isArray(plan.receipts) && typeof plan.typecheck === 'boolean', 'Missing CI plan');
  if (rootVerification) assertRootInputWork(plan, rootVerification);
  if (plan.rootInputs || Object.hasOwn(plan, 'rootTests')) {
    assert.ok(rootVerification, 'Root work requires trusted verification context');
  } else if (plan.scripts) {
    assertScriptWork(plan);
  } else if (plan.reuse) {
    assert.ok(!plan.documentation, 'Reuse cannot declare document work');
    assertReuseProof(plan.reuse, '.github/workflows/ci.yml');
    assert.equal(plan.packages.length + plan.receipts.length, 0);
    assert.equal(plan.typecheck, false);
  } else if (plan.documentation) {
    assertDocumentation(plan.documentation);
    assert.equal(plan.packages.length + plan.receipts.length, 0);
    assert.equal(plan.typecheck, false);
  } else {
    assert.ok(plan.packages.length > 0, 'Empty scope cannot pass');
    assert.equal(plan.typecheck, true);
  }
  const expected = ['changes'];
  if (plan.scripts) expected.push('scripts');
  if (plan.scripts || results.scripts !== undefined) {
    assert.equal(results.scripts, plan.scripts ? 'success' : 'skipped', 'scripts did not match its plan');
  }
  if (plan.documentation) expected.push('documentation');
  if (plan.documentation || results.documentation !== undefined) {
    assert.equal(results.documentation, plan.documentation ? 'success' : 'skipped', 'documentation did not match its plan');
  }
  const rootTests = plan.rootInputs ? plan.rootTests : plan.typecheck;
  if (plan.typecheck) expected.push('typecheck');
  if (rootTests) expected.push('root (1/8)', 'root (2/8)', 'root (3/8)', 'root (4/8)', 'root (5/8)', 'root (6/8)', 'root (7/8)', 'root (8/8)');
  if (rootTests || results.root !== undefined) {
    assert.equal(results.root, rootTests ? 'success' : 'skipped', 'root did not match its plan');
  }
  assertPackageAllocations(plan.packages);
  for (const row of plan.packages) expected.push(`package (${row.package}${row.shards ? `, shard ${row.shard}/${row.shards}` : ''})`);
  if (plan.receipts.length) {
    assertReceiptSuites(plan.receipts);
    expected.push('receipts');
  }
  assert.equal(new Set(expected).size, expected.length, 'Duplicate planned jobs');
  for (const [group,required] of [['typecheck',plan.typecheck],['packages',plan.packages.length>0],['receipts',plan.receipts.length>0]]) {
    assert.equal(results[group], required ? 'success' : 'skipped', `${group} did not match its plan`);
  }
  return expected;
}

function assertSummaryJobs(expected, jobs, waiting = null) {
  const known = new Set(['changes', 'typecheck', 'root (1/8)', 'root (2/8)', 'root (3/8)', 'root (4/8)', 'root (5/8)', 'root (6/8)', 'root (7/8)', 'root (8/8)',
    'receipts', 'scripts', 'documentation', 'summary',
    'root (${{ matrix.shard }}/8)',
    "package (${{ matrix.package }}${{ ((matrix.shards && format(', shard {0}/{1}', matrix.shard, matrix.shards)) || '') }})",
    'package (@waitron-cloud/identity + @waitron-cloud/operations)',
    ...Object.entries(packageShards).flatMap(([name, count]) => Array.from({length: count}, (_, index) =>
      `package (${name}${count > 1 ? `, shard ${index + 1}/${count}` : ''})`)),
  ]);
  const seen = new Set();
  for (const job of jobs) {
    assert.ok(job && typeof job.name === 'string' && job.name.trim().length > 0, 'Invalid job record: missing job name');
    assert.ok(!seen.has(job.name), `Missing or duplicate job: ${job.name}`); seen.add(job.name);
    assert.ok(known.has(job.name), `Unexpected executed job: ${job.name}`);
    if (job.name === 'summary') {
      assert.ok(job.status === 'in_progress' && job.conclusion === null || job.status === 'completed' && job.conclusion === 'success', 'summary did not pass or remain live');
      continue;
    }
    if (expected.includes(job.name)) continue;
    if (waiting && job.status !== 'completed') {
      waiting.push(job.name);
    } else {
      assert.ok(job.status === 'completed' && job.conclusion === 'skipped', `Unexpected executed job: ${job.name}`);
    }
  }
  for (const name of expected) {
    const matches = jobs.filter(job=>job.name===name);
    assert.equal(matches.length, 1, `Missing or duplicate job: ${name}`);
    if (waiting && matches[0].status !== 'completed') {
      waiting.push(name);
      continue;
    }
    assert.equal(matches[0].status, 'completed', `${name} is unfinished`);
    assert.equal(matches[0].conclusion, 'success', `${name} did not pass`);
  }
}

export function assertSummary(plan, results, jobs, rootVerification) {
  assertSummaryJobs(expectedSummaryJobs(plan, results, rootVerification), jobs);
}

function readCurrentJobs(timeoutMs) {
  const pages = JSON.parse(execFileSync('gh', ['api','--paginate','--slurp',`repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}/jobs?filter=latest&per_page=30`], {encoding:'utf8',timeout:timeoutMs,killSignal:'SIGKILL'}));
  assert.ok(Array.isArray(pages) && pages.length > 0, 'Invalid job list pages');
  const jobs = [];
  let total;
  const identities = new Set();
  for (const page of pages) {
    assert.ok(page && Array.isArray(page.jobs), 'Invalid job list page');
    assert.ok(Number.isSafeInteger(page.total_count) && page.total_count >= 0, 'Invalid job list total');
    if (total === undefined) total = page.total_count;
    assert.equal(page.total_count, total, 'Job list total changed');
    for (const job of page.jobs) {
      assert.ok(Number.isSafeInteger(job?.id) && job.id > 0, 'Invalid job identity');
      assert.ok(!identities.has(job.id), 'Duplicate job identity');
      identities.add(job.id);
      jobs.push(job);
    }
  }
  assert.equal(jobs.length, total, 'Incomplete job list');
  return jobs;
}

export function hasFinishedSteps(job, identity) {
  if (!identity || !Number.isSafeInteger(identity.runId) || identity.runId <= 0 ||
      !Number.isSafeInteger(identity.runAttempt) || identity.runAttempt <= 0 ||
      !/^[a-f0-9]{40}$/.test(identity.headSha)) return false;
  if (job.status !== 'in_progress' || (job.conclusion !== null && job.conclusion !== 'success') ||
      job.run_id !== identity.runId || job.run_attempt !== identity.runAttempt ||
      job.head_sha !== identity.headSha) return false;
  const steps = job.steps;
  if (!Array.isArray(steps) || steps.length < 2 ||
      steps[0]?.name !== 'Set up job' || steps[0].conclusion !== 'success' ||
      steps.at(-1)?.name !== 'Complete job' || steps.at(-1).conclusion !== 'success' ||
      steps.filter(step => step?.name === 'Complete job').length !== 1) return false;
  return steps.every((step, index) => step && typeof step.name === 'string' && step.name.trim().length > 0 && step.status === 'completed' &&
    ['success', 'skipped'].includes(step.conclusion) &&
    Number.isSafeInteger(step.number) && step.number > 0 &&
    (index === 0 || step.number > steps[index - 1].number));
}

function unmetStepEvidence(job, identity) {
  // Closed labels explain the last record without printing arbitrary API fields.
  if (!identity || !Number.isSafeInteger(identity.runId) || identity.runId <= 0 ||
      !Number.isSafeInteger(identity.runAttempt) || identity.runAttempt <= 0 ||
      !/^[a-f0-9]{40}$/.test(identity.headSha)) return ['current run identity'];
  const reasons = [];
  if (job.status !== 'in_progress') reasons.push('job status');
  if (job.conclusion !== null && job.conclusion !== 'success') reasons.push('job result');
  if (job.run_id !== identity.runId) reasons.push('run identity');
  if (job.run_attempt !== identity.runAttempt) reasons.push('run attempt');
  if (job.head_sha !== identity.headSha) reasons.push('source commit');
  const steps = job.steps;
  if (!Array.isArray(steps) || steps.length < 2) return [...reasons, 'step list'];
  if (steps[0]?.name !== 'Set up job' || steps[0].conclusion !== 'success') reasons.push('successful setup');
  if (steps.at(-1)?.name !== 'Complete job' || steps.at(-1).conclusion !== 'success' ||
      steps.filter(step => step?.name === 'Complete job').length !== 1) reasons.push('successful final step');
  if (!steps.every(step => step && typeof step.name === 'string' && step.name.trim().length > 0)) reasons.push('step names');
  if (!steps.every(step => step?.status === 'completed')) reasons.push('completed steps');
  if (!steps.every(step => ['success', 'skipped'].includes(step?.conclusion))) reasons.push('step results');
  if (!steps.every((step, index) => Number.isSafeInteger(step?.number) && step.number > 0 &&
      (index === 0 || step.number > steps[index - 1]?.number))) reasons.push('step number order');
  return reasons;
}

export async function waitForSummary(plan, results, {
  readJobs = readCurrentJobs,
  jobPrefix = process.env.CI_JOB_PREFIX ?? '',
  now = () => performance.now(),
  sleep = setTimeout,
  timeoutMs = 60_000,
  pollMs = 2_000,
  identity = {runId: Number(process.env.GITHUB_RUN_ID), runAttempt: Number(process.env.GITHUB_RUN_ATTEMPT), headSha: process.env.CI_HEAD_SHA},
  report = message => console.log(message),
  rootVerification,
  reuseContext,
  reuseDependencies,
} = {}) {
  assert.ok(['', 'standard / '].includes(jobPrefix), 'Invalid CI job prefix');
  const expected = expectedSummaryJobs(plan, results, rootVerification);
  const deadline = now() + timeoutMs;
  let waiting = [];
  let lookupError;
  let readBudget = 10_000;
  let attempts = 0;
  let evidence = [];
  const evidenceMessage = () => evidence.length ? `; last observed unmet step evidence: ${evidence.join('; ')}` : '';
  const reported = new Set();
  for (;;) {
    const started = now();
    const remaining = deadline - started;
    const names = waiting.join(', ') || expected.join(', ');
    assert.ok(remaining > 0, `Timed out waiting for job records: ${names}${lookupError ? `; last lookup: ${lookupError.message}` : ''}${evidenceMessage()}`);
    let jobs;
    const budget = Math.ceil(Math.min(readBudget, remaining));
    attempts++;
    try {
      jobs = await readJobs(budget);
    } catch (error) {
      if (error.code !== 'ETIMEDOUT') {
        throw new Error(`Could not read job records for ${names}: ${error.message}`, {cause: error});
      }
      lookupError = error;
      const finished = now();
      report(`Job records lookup ${attempts} timed out after ${Math.round(finished - started)} ms (budget ${budget} ms; ${Math.max(0, Math.floor(deadline - finished))} ms remaining)`);
      // A slow healthy lookup needs more time on retry, inside the same deadline.
      readBudget *= 2;
      await sleep(Math.max(0, Math.min(pollMs, deadline - finished)));
      continue;
    }
    assert.ok(now() < deadline, `Timed out reading job records: ${names}${evidenceMessage()}`);
    lookupError = undefined;
    readBudget = 10_000;
    // A called workflow shares its run with cost and venue. The parent requires
    // those families separately; this summary still checks every standard job.
    if (jobPrefix) {
      for (const job of jobs) assert.ok(job && typeof job.name === 'string' && job.name.trim().length > 0, 'Invalid job record: missing job name');
      jobs = jobs.filter(job => job.name.startsWith(jobPrefix))
        .map(job => ({...job, name: job.name.slice(jobPrefix.length)}));
    }
    waiting = [];
    // The runner finishes its final step before uploads and job-result publication.
    // Final needs success is also required; steps alone cannot prove job success.
    const resolved = jobs.map(job => expected.includes(job?.name) && hasFinishedSteps(job, identity)
      ? {...job, status: 'completed', conclusion: 'success'} : job);
    assertSummaryJobs(expected, resolved, waiting);
    evidence = jobs.filter(job => expected.includes(job.name) && waiting.includes(job.name))
      .map(job => `${job.name} [${unmetStepEvidence(job, identity).join(', ')}]`);
    for (let index = 0; index < jobs.length; index++) {
      if (resolved[index] !== jobs[index] && !reported.has(jobs[index].name)) {
        report(`Final needs and completed steps: ${jobs[index].name} (run ${identity.runId}, attempt ${identity.runAttempt}, ${identity.headSha})`);
        reported.add(jobs[index].name);
      }
    }
    if (waiting.length === 0) {
      if (plan.reuse) {
        let context = reuseContext ?? readRuntimeReuseContext();
        const dependencies = reuseDependencies ?? runtimeReuseDependencies(context);
        if (!reuseContext) context = bindRuntimeWorkflow(context, dependencies.api);
        assertCurrentReuse(plan.reuse, context, dependencies);
      }
      return;
    }
    await sleep(Math.max(0, Math.min(pollMs, deadline - now())));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const plan = JSON.parse(process.env.CI_PLAN);
    const results = Object.fromEntries(Object.entries(JSON.parse(process.env.CI_RESULTS)).map(([name,job])=>[name,job.result]));
    await waitForSummary(plan, results, {rootVerification: rootVerificationContext(plan)});
    if (process.env.CI_RECORD_DECISION === 'true') {
      const context = readRuntimeReuseContext();
      context.workflowPath = process.env.CI_WORKFLOW_PATH ?? context.workflowPath;
      completeMissingMainDecision(plan, process.env.CI_MODE, {context, published: process.env.CI_DECISION_ARTIFACT});
    }
    console.log(plan.reuse ? `same tree as PR head ${plan.reuse.sha}, run ${plan.reuse.runId}` : plan.documentation ? `Passed 1 document check (${plan.documentation.paths.length} paths)` : plan.scripts ? 'Passed root script checks' : `Passed ${plan.packages.length} package jobs and ${plan.receipts.length} receipts`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
