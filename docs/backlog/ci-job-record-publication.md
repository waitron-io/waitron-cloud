# CI job record publication

GitHub can report a successful package group
before its jobs list shows every partition as completed. The summary requires
every planned job exactly once and every required dependency group successful.
An `in_progress` record with no result or a published `success` can also prove
its job through completed steps. It needs successful setup and final
`Complete job` steps, ordered unique step numbers, and only successful or skipped
intervening steps. This evidence must name the current run, attempt and source
commit. Earlier attempts can
supply completed successful records, but cannot supply unfinished step evidence.
Final failed, cancelled, timed-out, skipped or unknown jobs still fail.

Steps alone cannot prove success: the runner publishes its final step before
[uploads and job-result submission](https://github.com/actions/runner/blob/4c989f2f108bb6798e07ea5935bc8bc4aab7de2f/src/Runner.Worker/JobRunner.cs#L290).
Final successful dependency results cover failures after the steps finish.
Missing or duplicate partitions and unexpected executed jobs still fail.
Without sufficient evidence, the summary waits within its original 60 seconds,
polling every two seconds. An API read starts with a ten-second budget. A timed-out
read doubles the next budget, capped by the remaining total allowance; a successful
read resets it to ten seconds. This lets a slow healthy response finish instead of
repeatedly stopping it at ten seconds. Other lookup
errors fail immediately. A timed-out API process is forcibly stopped so ignoring
a termination request cannot extend its allowance. Each partition's step
evidence is reported once. Exhaustion names the pending jobs and last timeout;
the summary job retains its two-minute limit. Run
`node --test scripts/ci-summary.test.mjs scripts/ci-cli.test.mjs` to check the
command and refusal paths. Landing still requires every actual job record final.

When that wait expires, you also see `last observed unmet step evidence` for
each unresolved planned job. Fixed labels identify invalid current run identity,
job status or result, a different run, attempt or source commit, missing steps,
unsuccessful setup or final cleanup, and invalid step names, completion, results
or number order. For example, `[run attempt]` means that the last record could
not supply step evidence for the current attempt. The diagnostic uses the last
successful read, including when a later read times out; it cannot explain changes
GitHub has not published. It excludes arbitrary step names and API field values.
These explanations preserve the acceptance checks and overall time limits.

## Slow job lookups (D573)

**Open.** GitHub's service-side cause is unproved. Between 21 October and 4 November eleven summaries
reached a job-record lookup deadline: eight ended with `ETIMEDOUT` and three waited for stale
records. The growing read budget fixes a reproduced local defect; it does not guarantee recovery
during an outage, and it can refuse where four short retries would have passed. Run `39828383029` still had account HTTP shard 2/3 unfinished after its final
step, despite successful dependency results.

The evidence tool also refuses CI 44104446979 attempt 2 (44 latest final jobs against 45
attempt-specific records); the watcher closed that merge on the native view on 17 November
at 16:10, leaving this readback gap open. D586's job-page race and historical readback timeout
are unproved.
