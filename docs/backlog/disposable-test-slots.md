# Disposable test slots and repository runners (D592)

The server controller on NEW owns the only ledger; the two-host pool is NEW and BENCH
(A1479), and the Mac controller is off. OLD's CI startup is disabled; it stays available
for periodic benchmarks and practice, not as a quota fallback. The owner-approved
[design](../superpowers/specs/2026-11-06-disposable-test-server-design.md) and
[plan](../superpowers/plans/2026-11-06-disposable-test-server.md) govern the bridge work; the
[controller guide](../../deploy/disposable-tests/README.md) owns behaviour and limits,
including the 55-minute default and how to request up to 65 minutes for a manual turn.
Keep contributor approval and the accepted public-repository limits. D591's selection work
stays separate.

**Open:**

- For a replacement release, qualify a full busy hour below 3,800 used requests per
  login (D852, watcher, 1 January 2027). Report each reset series separately and
  check the polling cache’s hourly counts against the minute reports. Check the
  separate 4,000-request hold publishes zero capacity. The App quota ran out again on 12 November; the later lower counts come
  from different workloads and prove no saving. On 7 December the App passed 4,000 at 10:38Z
  (4,725 by 10:50Z), and Waitron's Server health read fresh zero-slot capacity at 10:40Z and
  10:41Z with zero running, though the controller was still admitting jobs. The controller
  installed on 21 December 2026 (Cloud `2a7982dae`) carries A1910, which reports real
  occupancy during a hold, and A1923, which asks GitHub for job lists and runner state less often.
  A1923's saving is unmeasured; measure the hour on this controller.
- Qualify the hosted-routing publication window on the next matched release, including
  draining existing server-labelled work, native qualification and restoring the saved mode.
- Prove cancellation on the second machine. On 27 December 2026 the source copy from the Mac did
  not arrive within the 120 seconds allowed, so the proofs for shared packages 0.2.187 and 0.2.191
  ran cancellation on the first machine only.
- Qualify dashboard shards 5–6 (Waitron A1398-2), changed guest dependencies with the
  affected job commands before restoring their routing caps, and full browser coverage:
  the ten-slot trial exhausted guest memory. Keep the larger guest profile until smaller
  guests finish coverage without out-of-memory kills.
- Record the first server assignment for each enabled job family, then hourly
  server-versus-hosted jobs, server-caused failures and host memory and load for
  [automatic pickup](../../deploy/disposable-tests/README.md#pick-up-ordinary-pr-jobs-automatically).
  Cancelled jobs without assignment and hosted retries must not establish server health,
  and an API-monitor failure is not a measure of a guest's speed.
- Natural pickup after A1472's rereads and A1440's smaller pages, and sustained operation,
  remain to be measured. The old fallback's exact failed status field is unproved.
- A1810: record an ordinary server admission during a persistent short run list on the controller
  installed from [#1563](https://github.com/waitron-io/waitron-cloud/pull/1563). The local regression
  covers admission from the recent list and withholding capacity publication while the filtered
  list is short. A local regression also covers clearing a marker after its exact attempt
  finishes while its run still says queued. Observe that retirement on a controller running the
  stale-marker fix.
- D854. After the next approved controller install, observe a queued server job
  on a pending CI run. The local replay in `node --test scripts/disposable-tests/ci-auto.test.mjs`
  supplies that run only in the newest 100. Check the live pickup separately.
- A run omitted from GitHub's status lists and older than the newest 100 can still be
  missed, so the campaign's SERVER STUCK alarm stays. Use the
  [App inventory capture](../../deploy/disposable-tests/README.md#capture-the-controller-apps-ci-inventory)
  at the next missed private job. Collect a failed sample before changing pickup or
  returning ordinary Waitron CI to the private pool. An isolated private run can
  supply it. Use the health alert's occupied and promised slot
  counts and ledger read time to diagnose a full pool called stuck (Waitron A1834).
- Physical Mac sleep is watcher-deferred to a coordinated window. Guest-tools adoption, the
  coordinated Waitron workflow, first-day queue measurements, the first ordinary Cloud
  typecheck with hosted fallback, frozen transitive guest packages and permanent-host
  reproduction remain open.

## CI self-recovery (A1473)

The controller supports quota holds, one delayed retry for HTTP 5xx on the final admission reads or
runner registration, HTTP 409 on registration or a host's status-75 refusal during
preparation, obsolete-PR cancellation and forward overflow. The
[forward-overflow plan](../superpowers/plans/2026-11-10-a1473-forward-overflow.md) records
the rules and their measurement prerequisite. One owned overflow drill ran on 13 November;
it qualifies no product test or speed.

**Open:** natural pickup after an admission or registration 5xx, a registration 409 or a host's
status-75 refusal during preparation, a live
capacity reading through an admission that takes the last slot and then clears after refusal, a live rate limit (the six recorded
403s have no headers), the busy-runner retry, obsolete-PR cancellation, marker retirement
and stale queued runs, and an owned stuck cancel. The watcher held new code for the
five-minute untaken-job rule (13 November 07:02) until a real case is measured; reverse
movement waits for one too. Main pushes, schedules and manual runs still need hand moves.

**Still not retried:** a job whose worker cannot prove its guest absent, for example because a
guest the controller does not count occupies its slot (the
[proof rule](../../deploy/disposable-tests/README.md#build-the-shared-tool-disk) is for people,
not a guard), and a job whose worker stops after reserving a slot and before recording the
failure. If the job stays queued, cancel its run, then start it again by hand.
