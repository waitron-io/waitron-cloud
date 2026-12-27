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

- [ ] Use the 246 file times reported by those six jobs. In
  `scripts/ci-portal-durations.json` refresh the 30 largest absolute differences
  from the table, using zero for missing entries in the ranking and rounding
  to milliseconds to stay inside the 40-line allowance. This puts the 345-second password file alone. Scoring the new groups with all 246 measurements gives 345, 323, 316, 329, 321 and 328
  seconds before setup, down from 405 for the old groups. With the overhead
  above that gives about 390, 373, 358, 366, 362 and 367 seconds. The
  password file took 345 beside others, up from 240 for reasons unknown.
  Try it alone before raising any limit. A different file, connect-method,
  goes back beside others and could slow down.
- [ ] Run `node --test scripts/ci-portal-partition.test.mjs`. It checks the partition. Update the source note in
  `docs/ci-package-selection.md` including the method file, and record D546 results in `docs/backlog.md`.
  Check all six hosted jobs against about six minutes including setup.
  Keep D546’s five-minute target in docs/backlog/ci-cache-saving.md.
  Report measured totals, PR and head in Lane J questions.md. The watcher
  lands this before #1801. A passing run alone cannot settle D546.

Land-check:
product: 0-30
tests: 0-0
files:
- scripts/ci-portal-durations.json
- docs/ci-package-selection.md
- docs/backlog.md
- docs/backlog/ci-cache-saving.md
- docs/superpowers/plans/2026-12-27-d792-portal-times.md
