# CI job record publication

GitHub can report a successful package group before its jobs list shows every part as completed. How the
summary decides, waits and explains a refusal is in [`ci-summary.mjs`](../../scripts/ci-summary.mjs) and its
[checks](../../scripts/ci-summary.test.mjs). Finished steps alone cannot prove success: the runner publishes its
final step before [uploads and job-result submission](https://github.com/actions/runner/blob/4c989f2f108bb6798e07ea5935bc8bc4aab7de2f/src/Runner.Worker/JobRunner.cs#L290).
Landing still requires every actual job record final.

## Slow job lookups (D573)

**Open.** GitHub's service-side cause is unproved. Between 21 October and 4 November eleven summaries
reached a job-record lookup deadline: eight ended with `ETIMEDOUT` and three waited for stale
records. The growing read budget fixes a reproduced local defect. It does not guarantee recovery
during an outage, and it can refuse where four short retries would have passed. Run `39828383029` still had
account HTTP shard 2/3 unfinished after its final step, despite successful dependency results.

The evidence tool also refuses CI 44104446979 attempt 2 (44 latest final jobs against 45
attempt-specific records); the watcher closed that merge on the native view on 17 November
at 16:10, leaving this readback gap open. D586's job-page race and historical readback timeout
are unproved.
