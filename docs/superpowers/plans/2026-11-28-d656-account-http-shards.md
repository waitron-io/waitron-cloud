# D656 Account HTTP shard balance

**Lane G, watcher assignment, 28 Nov at 21:10.** Run the full account HTTP suite in four groups balanced by measured file time. Aim for 240 seconds per hosted job. Keep the eight-minute cap, every check and the current runner.

**Evidence.** Shard 2 stopped after 425 passes in the [#1489 PR first attempt][pr1]. The [merge job][merge] passed 453 cases, including 12 required cases, in 462.55 seconds of TAP time and was cancelled 1.2 seconds after totals. The [same-head retry][pr2] took 247.45 seconds. Earlier passes took 420.4 and 417.0 seconds. Shard 2 file medians rose 2.1–2.2×. `server`, `remote-access`, `account-http`, `backups` and `staff-problem-reports` each added 63–92 seconds. The logs show broad slowdown and no isolated teardown stall. Its underlying cause remains unexplained. Keep both cancelled logs in Lane G receipts and link them from the PR.

1. **Test first.** Add `scripts/ci-account-http-shards.test.mjs` using the workflow-command fixture pattern in `ci-remote-allocation.test.mjs`. Run the command for all four rows. Check that the 89 current files and one future file run exactly once, all six required-case files are covered, a missing named case fails the reporter, and invalid or empty shards fail. In `scripts/ci-workflow.test.mjs`, cover both routes and exercise a three-shard row on a checkout without the wrapper. In `scripts/ci-package-allocation.test.mjs`, require rows 1–4 and reject each omission and a self-consistent 1–3 plan. In `scripts/ci-reuse-source.test.mjs`, retain the paginated checks and prove old three-shard evidence falls back to fresh work. Run the focused checks below and see the new assertions fail before editing implementation.
2. **Pack and route.** Put the larger `# File duration:` millisecond value per file from the complete PR retry and merge in `scripts/ci-account-http-durations.json`. Match both 89-file inventories to the tracked tests and sort basename keys. Four measured groups reduce the modeled maximum weight versus three measured or four filename-order groups. File durations overlap, so measure job time in CI. Use `scripts/ci-measured-shards.mjs` in `scripts/ci-run-account-http-shard.mjs` to pack live `test/*.test.ts`, using the current measured mean for new files. Follow registration’s process replacement, TAP and required-case reporters, 30-second Node timeout, default concurrency and exit status. In `.github/workflows/ci.yml`, route account-http **and** `matrix.shards == 4` through `node scripts/test-postgres.mjs exec pnpm --filter @waitron-cloud/account-http exec node ../../scripts/ci-run-account-http-shard.mjs <shard>`. Keep the native route for old three-shard rows because CI checks out the branch head. Set four independently in `scripts/ci-scope.mjs` and `scripts/ci-summary.mjs`. Keep source and workflow provenance checks.
3. **Verify and document.** Update fixed counts as in `8c4d1556d` (full plan 30→31 jobs and 31→32 logical shards). Run the checks below again and confirm they pass. Use `gh run view <run> --json headSha,jobs` and per-job logs to verify all four exact-head jobs, elapsed times, one result per file, complete pass totals and all 46 required cases. Claim the 240-second target only if all four meet it. Read exact-merge CI at landing. Update current counts, packing, weight refresh and verification in `docs/ci-package-selection.md`. Link it from the existing CI-runtime entry in `docs/backlog.md`. `docs/backlog/package-ci-runtime.md` needs no update for this allocation. Its older account HTTP event stalled during setup.

```sh
node --test --test-concurrency=1 \
  scripts/ci-{account-http-shards,workflow,package-allocation,package-groups}.test.mjs \
  scripts/ci-{scope,summary,reuse-source,cli,plan,docs,receipts,scripts}.test.mjs \
  scripts/ci-{gateway-scripts,input-audit-integration,input-audit-v2-integration}.test.mjs \
  scripts/ci-{local-stack-receipt,root-complete-review,capacity-receipt,database-receipt,gateway-receipt}.test.mjs
```

**Size.** About 22 wrapper lines, 91 weight lines, 8 workflow/count lines, 80–120 test lines and 10–15 documentation lines. Limit changes to CI and its documentation. Timing is a hosted check for this change only.

[pr1]: https://github.com/waitron-io/waitron-cloud/actions/runs/46182025685/job/141093631694
[merge]: https://github.com/waitron-io/waitron-cloud/actions/runs/46183621144/job/141098667462
[pr2]: https://github.com/waitron-io/waitron-cloud/actions/runs/46182025685/job/141096493274
