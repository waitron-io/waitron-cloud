# A2167 — Archive finished CI jobs before history fills

## Reuse search

- `rg -n 'turns|terminalHistory|ciRetryReady|transaction\(' scripts/disposable-tests/{leases,control,publish}.mjs` found duplicate and retry checks at `leases.mjs:227–249` and `control.mjs:107–112,199`. Preserve both. Reject `publish.mjs:64–86` for archiving because it accepts a later completed attempt or a finished job.
- `rg -n 'addRecentRuns|attempts/|quotaHoldUntil|>=4000' scripts/disposable-tests/{ci-canary,control,github-app}.mjs` found the latest 100 runs, exact attempt lookup and App quota hold. Reuse all three.
- `rg -n 'ledger|report_once|SERVER_STATUS_CMD' deploy/disposable-tests/ci-status.py ~/waitron-campaign-shared/watch-stalls.sh` found the status read at line 134 and a warning path gated on five minutes of waiting at lines 151–153. Extend both.

## Controller change

Repeat Lane I’s 20 December reconciliation (6,832 archived, 3,168 retained, `~/waitron-campaign-i/progress.log:230`). The manual and legacy share is unknown. Count both before rollout. They still count toward the 10,000 guard at `leases.mjs:242`.

1. On every successful multi-slot scan before launching workers, even at 10,000, collect completed runs separately from pickup at `ci-canary.mjs:111–124`. Require GitHub status `completed` and exact repository ID, run ID and attempt. Keep conflicting or unconfirmed entries. Skip cleanup without a pass.
2. For attempts missing from recent results, including a failed recent list, check one exact attempt outside the lock. Rotate by the current 30-second interval modulo the candidate count, once per interval in memory. The timer waits 30 seconds between invocations (`waitron-disposable-controller.timer.in:6`). Up to 120 extra reads per hour of regular polling, with no ledger change. Respect retry times and the 4,000-request hold. Failed checks leave entries intact.
3. Keep this pass’s exclusions. Pass in run IDs from `pass.runs`, cached job lists and active workers including paused and starting children. Skip those runs. Inside `LocalLeases.transaction` recheck unchanged `LANE:ci-RUN-ATTEMPT-JOB` entries against all slot leases and generations, quarantine, pending invocations and retained runners. Keep manual and legacy keys.
4. For a nonempty batch use the private write pattern at `leases.mjs:203–216` inside that transaction. Sync `STATE/reconciled-<uuid>.tmp`, rename to matching `.json` and sync STATE before deleting exact keys. A crash may leave both copies. On failure log, keep history and continue pickup. Delete reconciled-*.json older than 30 days each pass. To restore, stop workers and controller, insert only missing keys from the archive into turns under LocalLeases.transaction and restart.
5. Expose the count in `ci-status.py`, unknown if unreadable. Document thresholds and archive location in the guide, local results and pending installation under D592. At rollout switch disposable-ci-status.py line 2 to the new ci-status.py and deployed config. The watcher applies the exact edit at ~/waitron-campaign-i/a2167/watcher-rollout.md lines for watch-stalls.sh:151–153. Reuse one SSH status read per pass (one extra when idle), keeping the five-minute stall rule. Warn at 8,000 via `report_once` with an hourly key, including after a dip if still high next hour.

## Focused verification

Run `control.mjs`’s `automaticTick` with a temporary ledger, ci-auto.test.mjs’s fake GitHub and local workers. Reproduce refusal at 10,000 first. Repeat and verify admission, exact retained and archived entries and no loss on restart either side of rename. Include a stale queued job after completion (no relaunch), rerun, active slot, write failure, quota hold, missing inventory and rotation. Run status and a scratch watcher without a queue at 7,999 and 8,000. Only the latter should warn. Rerun ci-auto and ci-leases. No live changes during verification.

Estimate 100–160 added Cloud product lines, 0–20 test lines and 5–12 separate watcher lines.

Land-check:
product: 100-160
tests: 0-20
files:
- scripts/disposable-tests/ci-auto.test.mjs
- scripts/disposable-tests/control.mjs
- scripts/disposable-tests/ci-canary.mjs
- scripts/disposable-tests/leases.mjs
- deploy/disposable-tests/ci-status.py
- deploy/disposable-tests/README.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-20-i-a2167-turn-history.md
