# Portal lost-reply test ordering

The reused-reset-link message, lost-reset-reply callback and translation
control after reload failed on the same hosted run. That run lacked a common
cause, and the same tree passed another run. Capture the next failure's bounded
browser and server trace, reproduce the named stage on Linux and keep all
session, ownership, reset, consent, cleanup and deadline checks.
[Failure and trace investigation](https://github.com/waitron-io/waitron-cloud/pull/554)

The landed remote-DNS fix waits for successful reply-drop injection before
the four-second saved-name check and keeps interception active through that
check. The older failure without these traces remains unattributed. Use the
saved stages and setup screen on recurrence.
[Ordering fix and controls](https://github.com/waitron-io/waitron-cloud/pull/103)

## Operator venue stop after a lost reply (D530)

CI timed out waiting for **Allow**. Linux and Mac probes saw follow-up reads go
missing while Chromium disabled interception. Keeping the route through the
follow-up repaired the reproduced ordering. Chromium's internal reason and
its role in the historical CI failure remain open. On recurrence, compare
the stop and proof requests with route teardown and server receipt.
[Fix and experiments](https://github.com/waitron-io/waitron-cloud/pull/1422)

## Usage rate-limit wait (D530)

A usage wait and a translation-consent wait failed in the
[same CI job](https://github.com/waitron-io/waitron-cloud/actions/runs/41183089824/job/124484426019) (PR #598). The
usage failure lacked the request boundary. On recurrence use the named stage,
endpoint events and controller snapshot to reproduce the usage wait before
changing the fixture. A response event records headers, a finished event
records completion, and neither establishes controller acceptance. Node subtest
failures bypass the snapshot. Its 250 ms budget preserves the original
four-second page wait and two-minute test deadline.
[Usage evidence and controls](https://github.com/waitron-io/waitron-cloud/pull/836)

## Consent database waits (D530)

The consent requests reached the server without a recorded completion. On
recurrence capture the separate 250 ms database snapshot and reproduce the
named wait with PostgreSQL. It samples up to 20 fixture connections, lock
waiters first, and reports only coarse statement families and wait information.
An unavailable snapshot leaves the cause open. Keep the original five-second
page wait and assertions.
[Consent evidence and controls](https://github.com/waitron-io/waitron-cloud/pull/838)
