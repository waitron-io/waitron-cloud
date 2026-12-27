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

- [ ] Use the 246 file times reported by those six jobs. In
  `scripts/ci-portal-durations.json` refresh the 30 largest absolute differences
  from the table, using zero for missing entries in the ranking and rounding
  to milliseconds. This puts the 345-second password file alone. The three-worker
  replay with those measurements estimates 345, 323, 316, 329, 321 and 328
  seconds before setup, down from a maximum of 405. A file measured alone
  can slow down beside others. No worker or test changes.
- [ ] Run `node --test scripts/ci-portal-partition.test.mjs`. Compare the six
  returned lists with every portal test file. Update the source note in
  `docs/ci-package-selection.md` and the D546 job budget in `docs/backlog.md`.
  Check all six hosted jobs against about six minutes including setup.
  If they still run long, report timings to the watcher before changing scope.

Land-check:
product: 0-30
tests: 0-0
files:
- scripts/ci-portal-durations.json
- docs/ci-package-selection.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d792-portal-times.md
