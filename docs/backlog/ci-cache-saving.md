# CI dependency-cache saving

## Dependency-cache save stalls (D507)

Keep optional saves last, after mandatory steps. Cost conformance and the
shared UI build restore the stable pnpm store separately and give saving one
minute. That minute still counts against the job's deadline. A save-step
timeout can leave a passing job. A job-wide timeout cancels it. Shared UI
publication still requires a separate manual invocation.
[Cache save controls](https://github.com/waitron-io/waitron-cloud/pull/920)

### Healthy-run timing sample, 6 November 2026

All ten sampled job definitions finished within their caps.
[Timing table and run evidence](https://github.com/waitron-io/waitron-cloud/pull/1004)

### Historical upload transport cause (D507)

Open. A cost job passed conformance and stopped advancing its cache upload
for five minutes before cancellation. Retain the complete save log and runner
diagnostics on recurrence before assigning a cause.
[Original job](https://github.com/waitron-io/waitron-cloud/actions/runs/41041958752/job/124016759662)

### Cache-miss job budget qualification (D507)

Open. Compare setup, mandatory work, save and cleanup in healthy cache-miss
runs for root, type checking, receipts, packages, cost and venue. The sampled
jobs in those definitions skipped saving. Keep the
existing job caps, matrix and checks pending a separate owner decision.
Two native cases also remain unexplained. The pnpm setup check once counted
two descendant attempts instead of three, and the unavailable-mirror download
check counted two commands instead of one. Keep both assertions.
[Healthy-run method and controls](https://github.com/waitron-io/waitron-cloud/pull/1004)

## Portal shard job budget (D546 qualification)

Open. Six complete file partitions reduce work per job. Keep every assertion,
the 120-second case limit and the 12-minute job cap. With the new groups,
[portal job 2](https://github.com/waitron-io/waitron-cloud/actions/runs/52082815647/job/161043538361)
passed in 434 seconds including setup, above the seven-minute threshold for extending the cap. Earlier jobs passed every
case and then timed out. Compare setup, tests and cleanup against the five-minute job target.
On 27 December [portal job 2](https://github.com/waitron-io/waitron-cloud/actions/runs/52077960899)
timed out twice after 2,085 passes. The [updated file times](../ci-package-selection.md)
put the password browser file alone. Check the spread across hosted runs.
Of the nine scheduled nightlies from 13 to 22 December 2026 that ran package jobs, the slowest
portal job took over 300 seconds in six (up to 340) and the slowest registration job in seven
(up to 324). Runtime variance and the historical upload stall remain open.
[Partition change and controls](https://github.com/waitron-io/waitron-cloud/pull/820)
