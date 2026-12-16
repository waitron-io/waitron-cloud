# A2087 part 2 — Keep pickup open when one old run has an incomplete job list

## Reuse search

- `rg -n 'readAutomaticPass|Incomplete job inventory' .` found the shared reader and its callers in `scripts/disposable-tests/ci-canary.mjs`.
- `rg -n 'jobInventory\(|automatic-ci-job-limit|pass\??\.complete' scripts/disposable-tests` found the over-limit precedent at `ci-canary.mjs:171–175` and the existing capacity and overflow guard at `control.mjs:62`.
- `rg -n 'changed-count|above the job limit|old empty queued' scripts/disposable-tests/ci-auto.test.mjs` found the paginated fixture at line 1738, isolation test at 1771 and empty-run cleanup controls at 2051.

## Evidence and scope

The supplied 12:30 UTC controller stderr 15016 contains `Incomplete job inventory` without a stack or run ID. The independent probe on `5deafb07b` reproduced a failure at `ci-canary.mjs:29,177` when a 90-minute queued attempt’s total changed from 31 to 32 between pages. The exception prevented the unrelated run from reaching pickup. Stable and 30-minute controls returned both runs. The exact live cause remains unproved.

## Implementation

- [ ] **Test first** in `scripts/disposable-tests/ci-auto.test.mjs`. Route only the old run’s job pages through pagedJobFixture. Use the over-limit case’s ordinary fixture for run 789. For a 90-minute queued run with a changed total, duplicate ID or empty second page, assert `complete === false`, only run 789 remains, job 901 is admitted, no cancellation is posted and no ignored attempt is recorded. Confirm the changed-total case fails before implementing.
- [ ] **Isolate the failed read** in `scripts/disposable-tests/ci-canary.mjs:177`. Pass a distinct error object through `jobInventory`’s existing message argument and catch only that object around the old-run read. Follow the over-limit precedent. Log `automatic-ci-job-inventory-incomplete` with run ID and attempt, mark the pass incomplete, omit that run and continue. Check it afresh next pass. Propagate API failures and aborts unchanged.
- [ ] **Verify recovery and boundaries.** Test that a subsequent stable read restores both runs, a rate-limited read still propagates and the existing young-run check passes. Run `node --test scripts/disposable-tests/ci-auto.test.mjs`, including existing capacity, cancellation, over-limit and quota-hold controls.
- [ ] Update `deploy/disposable-tests/README.md:677–685` and `docs/backlog.md` with the local result and the outstanding live observation.

## Boundaries and size

Keep the quota hold, hosted Server health and its existing queue priority. No hosted retry, placement changes, additional polling, persistent state, memory investigation or deployment. Existing incomplete-pass handling withholds capacity publication and forward overflow.

**Estimate** — 10–15 production lines, 45–65 test lines and 5–8 documentation lines. Two Claude run-it reviews at branch finishing.