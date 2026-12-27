# D792 · Give portal jobs room to finish

## Reuse search

`rg 'portalFiles|ci-portal-durations'` found the six-job runner in
`scripts/ci-run-portal-shard.mjs`, its JSON weights and the existing
`scripts/ci-portal-partition.test.mjs` check for every file exactly once.
Keep the runner, its three-worker estimate in `scripts/ci-measured-shards.mjs`
and the eight-minute limit. Change only the estimates and their documentation.

## Watcher request · Lane J, 27 December 09:24

[Job 2](https://github.com/waitron-io/waitron-cloud/actions/runs/52077960899)
timed out twice after 2,085 passes. In the [latest green portal run measured](https://github.com/waitron-io/waitron-cloud/actions/runs/52077971786)
the six jobs took 321, 427, 413, 318, 290 and 455 seconds including setup.
GitHub's incident history listed no incident then. Checkout took at most
three seconds in those jobs. I found no HTTP 5xx downloads in their logs.

Setup and cleanup outside Node took 45, 50, 42, 37, 41 and 39 seconds.

The watcher cleared all 246 measurements on 27 December at 09:30.
They count as data outside the 40-line allowance.

- [ ] Replace the weights in `scripts/ci-portal-durations.json` with the
  rounded milliseconds from that run. Replaying all measured times on
  the new groups estimates 345, 320, 320, 320, 320 and 320 seconds
  before setup. The old groups peaked at 405. A file measured alone
  can slow down beside others. The method file took 275 seconds alone
  and 411 seconds beside others on run 52013779583. Check both jobs
  including setup. With the earlier overheads, the password job
  would take 390 seconds, above both targets. The method job would take
  370 seconds, or 489 if that file takes 411 seconds again. The latter
  exceeds the eight-minute limit.
- [ ] Run `node --test scripts/ci-portal-partition.test.mjs` and check
  the password file runs alone. Update the source note and D546 results
  in the files below. Keep the five-minute target. Report the PR and head
  in Lane J questions.md. The watcher lands this before #1801.
- [ ] If the password job alone exceeds seven minutes, give portal jobs
  twelve minutes like account HTTP in this PR (watcher, 09:30).

Land-check:
product: 0-40
tests: 0-40
files:
- .github/workflows/ci.yml
- scripts/ci-workflow.test.mjs
- scripts/ci-portal-durations.json
- docs/ci-package-selection.md
- docs/backlog.md
- docs/backlog/ci-cache-saving.md
- docs/superpowers/plans/2026-12-27-d792-portal-times.md
