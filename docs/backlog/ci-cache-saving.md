# CI dependency-cache saving

Keep optional saves last, after mandatory steps. A save gets one minute, which still counts against the job's
deadline: a save-step timeout can leave a passing job, and a job-wide timeout cancels it. Shared UI publication
still requires a separate manual invocation.
[Cache save controls](https://github.com/waitron-io/waitron-cloud/pull/920)

## Historical upload transport cause (D507)

Open. A cost job passed conformance and stopped advancing its cache upload
for five minutes before cancellation. Retain the complete save log and runner
diagnostics on recurrence before assigning a cause.
[Original job](https://github.com/waitron-io/waitron-cloud/actions/runs/41041958752/job/124016759662)

## Cache-miss job budget qualification (D507)

Open. Compare setup, mandatory work, save and cleanup in healthy cache-miss
runs for root, type checking, receipts, packages, cost and venue; the jobs sampled so far skipped saving. Keep the
existing job caps, matrix and checks pending a separate owner decision.
Two native cases also remain unexplained: the pnpm setup check once counted
two descendant attempts instead of three, and the unavailable-mirror download
check counted two commands instead of one. Keep both assertions.
[Healthy-run method and controls](https://github.com/waitron-io/waitron-cloud/pull/1004)

## Portal shard job budget (D546 qualification)

Open. Compare setup, tests and cleanup against the five-minute job target, and check the spread across hosted
runs. Keep every assertion, the 120-second case limit and the 12-minute job cap.
[Portal job 2](https://github.com/waitron-io/waitron-cloud/actions/runs/52082815647/job/161043538361)
passed in 434 seconds including setup, and [timed out twice](https://github.com/waitron-io/waitron-cloud/actions/runs/52077960899)
on 27 December after 2,085 passes. The [updated file times](../ci-package-selection.md)
put the password browser file alone. In nine nightlies from 13 to 22 December the slowest
portal job took over 300 seconds in six (up to 340) and the slowest registration job in seven (up to 324).
[Partition change and controls](https://github.com/waitron-io/waitron-cloud/pull/820)
