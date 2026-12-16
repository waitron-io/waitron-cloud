# A2087 part 2. Did memory keep the next job waiting?

## Reuse search

- `rg -n '18 GiB|pending starts|five minutes' deploy/disposable-tests/README.md`
  found the placement estimate and rollback rule at lines 533–548. Use both.
- `rg -n 'memoryCapacity|memoryFits|publishCapacity' scripts/disposable-tests`
  found the existing checks below. Reuse them without rebuilding the controller.

## Check the two readings on 16 December

- [x] Compare the watcher’s estimates at 14:00 and 14:12 UTC (two of six free
  slots and one of five) with saved slot lists. Lane I’s `receipts/a2087/pickup-1513.txt`
  lines 1–3 give the 14:12 host budgets and occupied slots. If the matching 14:00
  snapshot is missing, leave that reading unverified. Never substitute today’s ledger.
- [x] Count whole 18 GiB jobs per host for status (`deploy/disposable-tests/ci-status.py:163–180`).
  Compare the timestamp and serverSlots actually available to placement with
  `publishCapacity` (`scripts/disposable-tests/ci-canary.mjs:235–244`), including
  healthy slots and pending starts. Check for a stale report or quota hold before
  attributing a hosted placement to this estimate.
- [x] Actual admission checks each job’s own size plus 2 GiB on a healthy free
  slot (`scripts/disposable-tests/control.mjs:179–186`, `leases.mjs:37–63`).
  As a control, assume both hosts healthy and no pending starts at 14:12.
  Slots 1, 6 and 7 share 27,938 MiB spare. Slots 8 and 15 share 13,602 MiB.
  That fits one 18 GiB job or three successive 12 GiB jobs (two then one).
  Check the first eligible job only where order changes the answer.
- [x] Compare GitHub job labels and queue times with lease creation times in the
  controller’s recovery.stdout.log, read only from 14:00 to 14:15 UTC.
  Count PR jobs sent to GitHub from 14:00 through 14:12 when their own size fit
  but the 18 GiB estimate showed no room. Decide whether to publish room by size.
  Report a rollback trigger to the operator if five continuous minutes had room,
  queued server work and no admission. Two snapshots alone cannot establish that.
  Leave the cause unknown where health, pending starts or eligibility is missing.
  If smaller waiting jobs fit but placement saw no room, investigate reporting.
  If memory actually filled, check guest memory kills and host usage before
  considering any change to reservations.

Replace the backlog claim that the controller allowed two of six and one of five
with the status estimates and actual admissions. About five documentation lines, zero code and test lines.
No change to the quota hold, deployment, rollback or new tooling.
