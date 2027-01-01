# Registration CI runtime

## Allocate work by elapsed file time

The nine registration jobs share files using the weights in
[`ci-registration-durations.json`](../../scripts/ci-registration-durations.json);
[how files are assigned](../ci-package-selection.md#keep-slow-files-apart) is described with portal and account HTTP.

To refresh the table, read the `# File duration:` JSON records from every
registration job in a healthy, passing hosted run. Use only complete file
inventories with passing case totals. Keep sorted basenames and the median
reported `durationMs` per file, rounded to whole milliseconds. Leave out a run's
time for a file whose number of cases has changed since. The current table uses 29
passing runs from 29 December 2026; the commit that set it names them all.
The [D659 measurement](../superpowers/plans/2026-11-29-d659-registration-balance.md)
gives the timing by area and compares allocations before a package split.

The times are weights only: they omit module loading, and workers overlap. Measure a job from its start to its
end. Calibrate any other reporter first with a known module-level delay and a known test delay. After a change run:

```sh
node --test scripts/ci-registration-shards.test.mjs scripts/ci-package-allocation.test.mjs
```

Aim for about four minutes per registration job and require every exact-head
job within 300 seconds before qualifying an allocation. The eight-minute job cap stays unchanged; timing
predictions do not qualify a pull request or its merge.

**Open:** `monitoring.test.ts` runs alone in job 1. Beside other files its median was 284 seconds in 11 passing
runs (165 to 403). With about 30 seconds of setup, expect that job to exceed 300 seconds in many runs unless the
file runs faster alone. Splitting the file could shorten it; moving other files cannot.

## What remains unexplained

Keep the database launcher, migration behaviour, assertions and deadlines.

- The [original registration job](https://github.com/waitron-io/waitron-cloud/actions/runs/41825684230/job/126588741665)
  passed reminder cases every 11 to 15 seconds until its eight-minute cancellation. Linux controls do not
  reproduce that. SQL measurements put the time in schema removal and migrations, and a memory-backed database
  saves too little to justify changing the launcher.
- A test that retains a live timer keeps the Node command running past the 30-second test deadline; the
  eight-minute job cap is the outer limit.
- Job 3 reached the cap twice on 29 December 2026 after all 241 cases passed, in
  [a pull request run](https://github.com/waitron-io/waitron-cloud/actions/runs/52531487030/job/162526015448)
  and [a main run](https://github.com/waitron-io/waitron-cloud/actions/runs/52552734380/job/162599557180).
  `monitoring.test.ts` took 418 and 414 seconds, against 309 and 247 in the reruns.
- The [account HTTP event](https://github.com/waitron-io/waitron-cloud/actions/runs/41859910075/job/126686634772)
  is separate: about 402 seconds of runner setup, then image inspection reached its 120-second limit before any
  test ran. Capture the slow operation and runner timings on a recurrence.
- Account HTTP shard 4 reached its 12-minute limit after
  [case 302](https://github.com/waitron-io/waitron-cloud/actions/runs/53030067955/job/164204202795)
  and again after [case 315](https://github.com/waitron-io/waitron-cloud/actions/runs/53051233496/job/164274229465).
  In the second run a setup case passed less than three seconds before cancellation.

## Other fixture causes still unknown

Keep the reproduced mechanisms separate from the historical runs, which did not
capture the timing or state needed to attribute their failures:

- Relay capacity's exact host delay.
- The local usage-privacy false alarm's identifier, and pairing membership/session
  expiry scheduling; retain the owned-identifier and actual-blocker evidence.
- Portal's first authenticator sign-in response and consumed periods, HTTP and
  registration replay periods, registration enrolment activation, server startup
  timing and one-second relay admission window timestamps.
- Local PostgreSQL `53200` capacity under unsplit schema migration work, and the
  exact handles behind the relay-control and relay-operator-stop process holds.
- The passive audit-read fixture does not cover delayed activity updates or
  absolute session-expiry changes.

On recurrence, retain the named case, response, verifier/consumed periods,
observed database blocker or open-handle evidence before changing a fixture.
Other pairing expiry fixtures' generic lock waits do not prove membership-lock
waits. Do not change authority, privacy, replay, rollback or deadline assertions.
