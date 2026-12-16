# A2087 part 2. Did memory keep the next job waiting?

The [pickup fix](2026-12-16-i-a2087-queued-pickup.md) describes a likely cause of the 13:29 CET
crash. After restart on 16 December, process 3596807 was running when status
estimated room for 2 of 6 free slots at 14:00 UTC and 1 of 5 at 14:12 UTC.
Keep [A2087](../../backlog.md#disposable-test-slots-and-repository-runners-d592) open.

## Reuse search

- `rg -n 'A2087|18 GiB|pending starts' docs deploy/disposable-tests/README.md`
  found the [memory plan](2026-11-13-a1454-memory-admission.md) and controller
  guide. Reuse the guide’s sizing, mutation and status rules at lines 501–538, 598–615 and 719.
- `rg -n 'memoryCapacity|memoryFits|findAutomatic|mutationCapacity|ciGuestMemoryMiB' scripts/disposable-tests`
  found the functions below. Reuse the pending, oldest-job and nightly cases in
  `scripts/disposable-tests/ci-auto.test.mjs` and reservation checks in
  `scripts/disposable-tests/ci-leases.test.mjs`.

## Check each scan against saved evidence

- [ ] **Reproduce the estimate.** Match the installed release, `config.json` and
  `ledger/state.json` by time and generation. On NEW and BENCH separately,
  reserve 16 GiB for the host. Subtract each lease or recorded start once at
  guest size plus 2 GiB. Count whole 18 GiB jobs up to each host’s free slots
  (`deploy/disposable-tests/ci-status.py:163–180`). Flag any mismatch with
  either reading. Check the published report’s age separately. An incomplete
  job list can leave placement using an older report
  (`scripts/disposable-tests/control.mjs:61–82`). Leave the quota hold unchanged.
- [ ] **Recover the order.** Use `findAutomatic` in `scripts/disposable-tests/ci-canary.mjs:543–595`
  with the scan’s run and job lists, approvals, labels, hosted attempts and
  exclusions. Take queued, unassigned jobs from ordinary runs before mutation
  runs, oldest run first, then oldest eligible job within it.
- [ ] **Replay each start.** Follow `scripts/disposable-tests/control.mjs:43–49,105–186`
  and `scripts/disposable-tests/leases.mjs:14–65`. Count each pending worker’s
  slot and memory once by job ID until recorded. Stop new mutation jobs when
  running and promised shards reach half the reachable capacity rounded down
  (`mutationCapacity`). Use `ciGuestMemoryMiB` and `memoryFits` to reserve the
  first healthy free slot that fits. Stop if neither host fits the next job,
  even when a smaller job could run.
- [ ] **Identify the first limit.** Compare starts with the ledger,
  `recovery.stdout.log` and `recovery.stderr.log`. Count memory as the limit
  only if the next job passes earlier checks, at least one slot is usable and
  every usable slot lacks memory. One fit rules out that controller limit. Check locks,
  retries and host refusals separately, including retained guests, CPU and disk
  reserves (`deploy/disposable-tests/host.py:226–305`). If evidence of order,
  pending starts, health, reservations or worker outcomes is missing, mark
  the affected decision **unknown**.

**Control.** The supplied 14:12 replay assumed healthy hosts and no pending starts.
`memoryCapacity` gave 12 slots, 11 busy. Separate trials fit one
`test-ui` (18 GiB), one `test-server-1` (16 GiB) or three `test-bookings-1`
(12 GiB each). These alternatives establish no live order.

**Size.** One page, zero code lines and zero test lines. No new tools, product changes or deployment.
