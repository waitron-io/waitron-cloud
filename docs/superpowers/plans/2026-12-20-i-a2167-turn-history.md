# A2167 — Archive finished CI jobs before history fills

## Reuse search

- `rg -n 'turns|terminalHistory|ciRetryReady|transaction\(' scripts/disposable-tests/{leases,control,publish}.mjs` found duplicate and retry checks at `leases.mjs:227–249` and `control.mjs:107–112,199`. Preserve both. Reject `publish.mjs:64–86` for archiving because it accepts a later completed attempt or a finished job.
- `rg -n 'addRecentRuns|attempts/|quotaHoldUntil|>=4000' scripts/disposable-tests/{ci-canary,control,github-app}.mjs` found the latest 100 runs, exact attempt lookup and App quota hold. Reuse all three.
- `rg -n 'ledger|report_once|SERVER_STATUS_CMD' deploy/disposable-tests/ci-status.py ~/waitron-campaign-shared/watch-stalls.sh` found the status read at line 134 and a warning path gated on five minutes of waiting at lines 151–153. Extend both.

## Controller change

Repeat lane I’s 20 December reconciliation (6,832 archived, 3,168 retained, `~/waitron-campaign-i/progress.log:230`). Keep the 10,000 guard at `leases.mjs:242`.

1. At 6,000 entries and above, reconcile before `automaticTick` launches workers, even at 10,000. Return completed runs separately from pickup in `ci-canary.mjs:111–124`. Require GitHub status `completed` and exact repository ID, run ID and attempt. Keep conflicting or unconfirmed entries.
2. Outside the lock, check older attempts in rotation with at most one extra App request per minute. Save position and next read time in the ledger across restarts. Respect GitHub retry times and skip extra reads during the 4,000-request quota hold.
3. In `LocalLeases.transaction`, remove only unchanged `LANE:ci-RUN-ATTEMPT-JOB` entries. Keep manual and legacy keys. Exclude active or paused workers and recheck all slots for matching lease generations, quarantine, pending invocations and retained runners.
4. **Archive first.** Reuse `leases.mjs:203–216` to write the exact keys and values privately beside the ledger directory. Sync the temporary file, rename to `reconciled-<uuid>.json` and sync its directory before deleting keys. A crash can leave two copies. On archive failure keep history, log and continue pickup.
5. Expose the count in `ci-status.py`, unknown if unreadable. In the separate watcher script read status once per pass, even without a queue. Warn through `report_once` at 8,000/10,000 and reuse that reading for stalls. Document thresholds and archives in the guide, local results and pending installation under D592.

## Focused verification

Run `automaticTick` from `control.mjs` with a temporary ledger, simulated GitHub on localhost and local workers. Reproduce refusal at 10,000 first. Repeat and verify admission, exact retained and archived entries, and no loss on restart either side of the rename. Include a rerun, active slot, write failure, quota hold and lookup rotation. Run the status reader and scratch watcher with no queue at 7,999 and 8,000. Only the latter should warn. No live changes.

Estimate 90–140 added Cloud product lines, zero test lines and 5–12 separate watcher lines.

Land-check:
product: 90-140
tests: 0-0
files:
- scripts/disposable-tests/control.mjs
- scripts/disposable-tests/ci-canary.mjs
- scripts/disposable-tests/leases.mjs
- deploy/disposable-tests/ci-status.py
- deploy/disposable-tests/README.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-20-i-a2167-turn-history.md
