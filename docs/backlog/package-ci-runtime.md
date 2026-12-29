# Registration CI runtime

## Allocate work by elapsed file time

The nine registration jobs share files using elapsed-time weights in
[`ci-registration-durations.json`](../../scripts/ci-registration-durations.json).
The runner assigns each remaining file, heaviest first, to the job that would
finish first with three Node file workers. It estimates each finish in filename
order, the same order it passes to Node. Lower assigned weight and then lower
job number settle ties. New files use the mean weight of current measured
files. Removed files drop out of that mean. Discovery supplies the file list,
so every current test still runs once.

To refresh the table, read the `# File duration:` JSON records from every
registration job in a healthy, passing hosted run. Use only complete file
inventories with passing case totals. Keep sorted basenames and the median
reported `durationMs` per file, rounded to whole milliseconds. Leave out a run's
time for a file whose number of cases has changed since. The current table uses 29
passing runs from 29 December 2026, from
[the first](https://github.com/waitron-io/waitron-cloud/actions/runs/52416874017)
to [the last, on its second attempt](https://github.com/waitron-io/waitron-cloud/actions/runs/52552734380/attempts/2);
the commit that set it names them all. The
[D659 measurement](../superpowers/plans/2026-11-29-d659-registration-balance.md)
gives the timing by area and compares allocations before a package split. The table
built from it used each file's largest time; the current one uses medians, so one
slow run does not set a file's weight.

With this table `monitoring.test.ts` runs alone in job 1. Beside other files, its
median was 284 seconds in the 11 passing runs with its current cases, ranging from
165 to 403; two jobs stopped at the cap took 414 and 418. With about 30 seconds of
setup, expect that job to exceed the 300-second limit below in many runs unless the
file runs faster alone. Moving other files cannot shorten it further; splitting the
file could.

The case reporter uses Node's file summaries, which omit module loading.
Workers overlap and share runner resources. Their reported times are weights
for allocation. Measure elapsed time from the start to the end of each hosted
job to include setup.

Run the portable allocation checks after changing the table.

```sh
node --test scripts/ci-registration-shards.test.mjs scripts/ci-package-allocation.test.mjs
```

Calibrate any alternate reporter first with a known module-level delay and a
known test delay. Node 26.13.0's per-file summary omitted the module delay in the
local control: it reported 508 milliseconds for 750 milliseconds of deliberate
delays, while process elapsed time exceeded 750 milliseconds.

Aim for about four minutes per registration job and require every exact-head
job within 300 seconds before qualifying an allocation. Read each job's elapsed
time and complete case count. The eight-minute job cap stays unchanged; timing
predictions do not qualify a pull request or its merge.

## What remains unexplained

The [original registration job](https://github.com/waitron-io/waitron-cloud/actions/runs/41825684230/job/126588741665)
kept passing reminder cases every 11 to 15 seconds
before its eight-minute cancellation. Current Linux controls do not reproduce
that slowdown. A memory-backed database control takes 47.124 seconds versus
48.600 seconds for the unchanged narrow control, so it does not justify changing
the launcher. SQL measurements put the time in schema removal and migrations;
1,008 migration-file reads take only 0.169 seconds. Nested measurements overlap.
Keep the database launcher, migration behavior, assertions and deadlines intact.

The run-it review observed both the original and new Node commands still running
after 42 seconds when a test retained a live timer. The 30-second test deadline
does not establish process termination in that case; the existing eight-minute
job cap remains the outer limit. Measured allocation does not change that behavior.

Job 3 reached the same cap twice on 29 December 2026 after all 241 cases passed: in
[a pull request run](https://github.com/waitron-io/waitron-cloud/actions/runs/52531487030/job/162526015448)
and in [a main run](https://github.com/waitron-io/waitron-cloud/actions/runs/52552734380/job/162599557180).
`monitoring.test.ts` took 418 and 414 seconds, against 309 and 247 in the reruns of
the same commits. The cause of the slower times is unknown.

The [recorded account HTTP event](https://github.com/waitron-io/waitron-cloud/actions/runs/41859910075/job/126686634772)
is separate: runner setup takes about 402 seconds,
then image inspection reaches its 120-second limit before any package test runs.
The account HTTP event occurred before tests started. Capture the slow operation
and runner timings if either historical failure recurs. Current-head CI and the
merge's own CI remain required before claiming a qualified landing.

## Other fixture causes still unknown

Keep the reproduced mechanisms separate from the historical runs, which did not
capture the timing or state needed to attribute their failures:

- Relay capacity's exact host delay; the worker fixture still holds all four SMTP
  deliveries until competing claims finish.
- The local usage-privacy false alarm's identifier, and pairing membership/session
  expiry scheduling; retain the owned-identifier and actual-blocker evidence.
- Portal's first authenticator sign-in response and consumed periods, HTTP and
  registration replay periods, registration enrolment activation, server startup
  timing and one-second relay admission window timestamps.
- Local PostgreSQL `53200` capacity under unsplit schema migration work, and the
  exact handles behind the relay-control and relay-operator-stop process holds.
  The two-file command and failed-setup cleanup do not identify those handles.
- The passive audit-read fixture does not cover delayed activity updates or
  absolute session-expiry changes; its clock-default repair did not add that coverage.

On recurrence, retain the named case, response, verifier/consumed periods,
observed database blocker or open-handle evidence before changing a fixture.
Other pairing expiry fixtures' generic lock waits do not prove membership-lock
waits. Do not change authority, privacy, replay, rollback or deadline assertions.
