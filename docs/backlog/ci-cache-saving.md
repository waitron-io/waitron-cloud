# CI dependency-cache saving

## Dependency-cache save stalls (D507)

Keep optional saves last, after mandatory steps. Cost conformance and the
shared UI build restore the stable pnpm store separately and give saving one
minute. That minute still counts against the job's deadline. A save-step
timeout can leave a passing job. A job-wide timeout cancels it. Shared UI
publication still requires a separate manual invocation.
[Cache save controls](https://github.com/waitron-io/waitron-cloud/pull/920)

### Healthy-run timing sample, 6 November 2026

All ten sampled job definitions finished within their caps. Registration
partition 1/6 had 35 seconds left with a cache hit, less than the one-minute
save limit. The older browser and relay samples came from retired diagnostics.
[Timing table and run evidence](https://github.com/waitron-io/waitron-cloud/pull/1004)

### Historical upload transport cause (D507)

Open. A cost job passed conformance and stopped advancing its cache upload
for five minutes before cancellation. Retain the complete save log and runner
diagnostics on recurrence before assigning a cause.
[Original job](https://github.com/waitron-io/waitron-cloud/actions/runs/41041958752/job/124016759662)

### Cache-miss job budget qualification (D507)

Open. Compare setup, mandatory work, save and cleanup in healthy cache-miss
runs for root, type checking, receipts, packages, cost and venue. The sampled
jobs in those definitions skipped saving. Start with registration. Keep the
existing job caps, matrix and checks pending a separate owner decision.
Two native cases also remain unexplained. The pnpm setup check once counted
two descendant attempts instead of three, and the unavailable-mirror download
check counted two commands instead of one. Keep both assertions.
[Healthy-run method and controls](https://github.com/waitron-io/waitron-cloud/pull/1004)

## Portal shard job budget (D546 qualification)

Six complete file partitions reduce work per job. Keep every assertion,
120-second case limit and eight-minute job cap. Earlier jobs passed every
case and then timed out. Compare setup, tests and cleanup on a six-partition
candidate and its merge against the five-minute job target. Runtime variance
and the historical upload stall remain open.
[Partition change and controls](https://github.com/waitron-io/waitron-cloud/pull/820)
