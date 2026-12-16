# A2087 part 2 — Skip a long-queued run when its job count changes

## Reuse search

- `rg -n 'readAutomaticPass|Incomplete job inventory' .` found the shared reader and its callers in `scripts/disposable-tests/ci-canary.mjs`.
- `rg -n 'jobInventory\(|automatic-ci-job-limit|pass\??\.complete' scripts/disposable-tests` found the over-limit precedent at `ci-canary.mjs:171–175` and the existing capacity and overflow guard at `control.mjs:62`.
- `rg -n 'changed-count|above the job limit|old empty queued' scripts/disposable-tests/ci-auto.test.mjs` found the paginated fixture at line 1738, isolation test at 1771 and empty-run cleanup controls at 2051.

## Evidence and scope

The supplied controller stderr 15016 shows a bare `Incomplete job inventory` between controller processes without a stack or run ID. The independent probe on `5deafb07b` reproduced a failure at `ci-canary.mjs:29,177` when a 90-minute queued attempt’s total changed from 31 to 32 between pages. The exception prevented the unrelated run from reaching pickup. Stable and 30-minute controls returned both runs. Line 177 is a likely source because control.mjs:115–119,217–233 rethrows this error while capacity logs a labelled warning at line 82. This explains the 13:29 CET crash mechanism, but the live pages are unknown. It does not explain the later gaps. At 14:00 and 14:12 UTC the restarted controller (3596807) allowed 2 of 6 and 1 of 5 free slots. Investigate the roughly 18 GiB per job memory check next (`ci-status.py:180`). The earlier quota hold is separate.

## Implementation

- [ ] **Test first** in `scripts/disposable-tests/ci-auto.test.mjs`. Route only the old run’s job pages through pagedJobFixture. Use the over-limit case’s ordinary fixture for run 789. For a 90-minute queued run with a changed total, duplicate ID or empty second page, assert `complete === false`, only run 789 remains, job 901 is admitted, no cancellation is posted and no ignored attempt is recorded. Confirm the changed-total case fails before implementing.
- [ ] **Isolate the failed read** in `scripts/disposable-tests/ci-canary.mjs:177`. Create a fresh Error inside the loop for this run and pass it through `jobInventory`’s existing message argument and catch only that object around the old-run read. Follow the over-limit precedent. Log `automatic-ci-job-inventory-incomplete` with run ID and attempt, mark the pass incomplete, omit that run and continue. Check it afresh next pass. Propagate API failures and aborts unchanged.
- [ ] **Verify recovery and boundaries.** Test that a subsequent stable read restores both runs, a rate-limited read still propagates and the existing young-run check passes. Run `node --test scripts/disposable-tests/ci-auto.test.mjs`, including existing capacity, cancellation, over-limit and quota-hold controls.
- [ ] Update `deploy/disposable-tests/README.md:677–685` and `docs/backlog.md` to explain that pickup continues for other runs while the capacity report stays stale. After a separately authorised installation by the controller operator, check for the new event alongside another run’s admission in the same scan.

## Boundaries and size

Keep the quota hold, hosted Server health and its existing queue priority so the check does not displace a waiting build. No hosted retry, placement changes, additional polling, persistent state or deployment. Existing incomplete-pass handling withholds capacity publication and forward overflow.

The watcher cleared this plan at 15:38 and added the Cloud nightly summary at 15:42. Job 153502866337 saw 83 instead of 82. Reuse the native summary’s deadline and transient lookup handling in `scripts/ci-native-summary.mjs`. Distinguish the changed count in `scripts/ci-reuse-api.mjs`, discard those pages and read from page one. Extend the large-page case in `scripts/ci-native-summary.test.mjs`. Keep the other evidence checks strict. Run the Cloud nightly after landing. Record recurring stale capacity reports separately in the backlog.

**Estimate** — 15–22 production lines, 45–65 test lines and 5–8 documentation lines. Two Claude run-it reviews at branch finishing.