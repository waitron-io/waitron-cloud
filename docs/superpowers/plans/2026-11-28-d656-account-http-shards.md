# D656 Account HTTP shard balance

**Lane G, watcher assignment, 28 Nov at 21:10.** Run the full account HTTP suite in four groups balanced by measured file time. Aim for 240 seconds per hosted job. Keep the eight-minute cap, every check and the current runner.

**Evidence.** The [#1489 PR job][pr1] was cancelled after 425 passes. The [merge job][merge] reported 453 passes, including 12 required cases, then was cancelled 1.2 seconds later. Node took 463 seconds. Earlier passes took 417 and 420 seconds. The [PR retry][pr2] took 247 seconds in Node, and the merge retry still took 333 seconds as a job. Many files slowed by about 2.1–2.2 times. Five added 63–92 seconds each. The logs establish no single stalled case or teardown. The cause of the host speed variation remains open.

The existing split assigns 859, 1,340 and 306 seconds of overlapping file durations. Three measured groups model 835 seconds each, with little room for slower hosts. Four measured groups model 626 each, compared with 792 for the heaviest of four filename-order groups. That adds one runner setup and cuts the largest weight by about half. These are scheduling weights. Hosted elapsed times decide whether the allocation works.

1. **Test first.** In `scripts/ci-account-http-shards.test.mjs`, use the workflow-command fixture pattern from `ci-remote-allocation.test.mjs`. Assert exactly-once execution of the full current inventory and a future file, reporter wiring, the 30-second timeout, and invalid and empty shard refusal. In `ci-workflow.test.mjs`, pin the two mutually exclusive account routes. Change the account count row in `ci-package-allocation.test.mjs` to four and retain its omission and wrong-count checks. See the new checks fail before editing implementation.
2. **Pack and route.** In `scripts/ci-account-http-durations.json` use the higher rounded per-file milliseconds from both 89-file samples, sorted by basename. In `scripts/ci-run-account-http-shard.mjs` reuse `ci-measured-shards.mjs` and registration’s live discovery, process replacement, reporters, 30-second timeout and default concurrency. In `.github/workflows/ci.yml` require account-http and `matrix.shards == 4` for the new runner, and keep the native route for older three-row checkouts. Set four independently in `ci-scope.mjs` and `ci-summary.mjs`. Keep source validation. In `ci-reuse-source.test.mjs` update the existing paginated source to 45 jobs and 43 successes and keep the two skips and missing and red job checks.
3. **Verify and document.** Update the fixed counts in the named checks (full plan 30→31 jobs and 31→32 logical shards). Confirm the same 89 files, 1,161 cases and 46 required checks on the exact head, alongside all selected CI jobs. Read elapsed times from job start to finish. If a job misses the target, inspect its step and file times and resolve the excess before landing. Read exact-merge CI. Keep both original logs in Lane G receipts and link the evidence in the PR. In `docs/ci-package-selection.md` document current counts, packing and the two-sample weight refresh. Link the guidance from `docs/backlog.md`.

```bash
node --test --test-concurrency=1 \
  scripts/ci-{account-http-shards,workflow,package-allocation,package-groups}.test.mjs \
  scripts/ci-{scope,summary,reuse-source,cli,plan,docs,receipts,scripts}.test.mjs \
  scripts/ci-{gateway-scripts,input-audit-integration,input-audit-v2-integration}.test.mjs \
  scripts/ci-{local-stack-receipt,root-complete-review,capacity-receipt,database-receipt,gateway-receipt}.test.mjs
```

**Size.** About 22 wrapper lines, 91 weight lines, 8 workflow/count lines, 65–100 test lines, count updates across existing checks and 10–15 documentation lines. Limit changes to CI and its documentation. The eight-minute workflow and 30-second test limits stay in force.

[pr1]: https://github.com/waitron-io/waitron-cloud/actions/runs/46182025685/job/141093631694
[merge]: https://github.com/waitron-io/waitron-cloud/actions/runs/46183621144/job/141098667462
[pr2]: https://github.com/waitron-io/waitron-cloud/actions/runs/46182025685/job/141096493274
