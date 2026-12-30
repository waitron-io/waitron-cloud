# Cost conformance fixture investigations

Every cause below is unexplained unless it says otherwise. Keep pins, attempt limits, budgets,
checksums, cancellation, accounting, cleanup and deadlines; inspect the next labelled failure
before claiming a repair. A passing run explains nothing.

### Fixture archive download retries (D311)

Downloads retry HTTP 5xx, resets and 30 seconds of silence within a shared 120-second budget.
Unexplained: HTTP 504 on the SeaweedFS archive
([40373727040](https://github.com/waitron-io/waitron-cloud/actions/runs/40373727040)), a body
stalled at 10,237,952 bytes ([40811399202](https://github.com/waitron-io/waitron-cloud/actions/runs/40811399202/job/123243127986))
and HTTP 500 on all three Litestream attempts
([41139422264](https://github.com/waitron-io/waitron-cloud/actions/runs/41139422264/job/124349848462)).
Responses now carry fixed service labels.

### Replay close scheduling (D530)

[PR #1225](https://github.com/waitron-io/waitron-cloud/actions/runs/43719646426/job/132828722954) and
[PR #1227](https://github.com/waitron-io/waitron-cloud/actions/runs/43734040435) failed close cases;
two controlled schedules reproduce and fix them
(`node --test scripts/cloud-cost/replay-stream.test.mjs`). The hosted callback order and the
official Litestream shutdown are unqualified.

Still open: if the writer opens a connection between the last idle check and its stop signal,
then resets it, the measurement is refused. This is the "requests starting after the final drain"
point under [D581](#admin-listener-shutdown-and-paced-replay-d581).

### Cost fixture timing under ordinary CI load (D530)

[PR #1224's receipts job](https://github.com/waitron-io/waitron-cloud/actions/runs/43706133990/job/132787577662)
exceeded a ten-second image-build limit and a five-second install deadline. Controlled pressure
(24 workers on one CPU) reproduces both; the original runner's load is unmeasured, and the
repaired native-install case still fails its limit under that pressure. On a recurrence, time the
package tool's start inside CI; never raise the limit. The header-progress, exhausted-attempts
and body-stall cases now use a controlled clock; production networks and expiry before a request
reaches the server stay unmeasured.

Repaired: a [hanging-build case](https://github.com/waitron-io/waitron-cloud/actions/runs/52683577407/job/163043801968)
killed its fake Docker at a one-second test deadline and then read an incomplete state file. A
three-second pause forced into the fake's state write reproduced that error. The image-build,
image-acquisition and isolation-image fakes now replace the file whole. In the first two, the
shortened deadline waits for the hanging command to be recorded, up to a limit
(`node --test scripts/cloud-cost/conformance-image-build.test.mjs scripts/cloud-cost/conformance-image-acquisition.test.mjs scripts/cloud-cost/isolation-image-acquisition.test.mjs`).
The isolation test keeps its real 500 ms deadline, so a slow fake can still be killed before it is
recorded. `conformance-setup-diagnostics.test.mjs` and `conformance-install-diagnostics.test.mjs`
also keep a fixed one-second deadline; on a missing marker there, look at that first.

### Litestream conformance transport-close refusal (D141)

[Cost run 39987879658](https://github.com/waitron-io/waitron-cloud/actions/runs/39987879658/job/120531832768)
lost its original error. Close, result-assembly, request-validation, admission and refused-attempt
diagnostics now keep the first refusal without private content. Still to attribute:

| Refusal | Evidence |
| --- | --- |
| Result assembly after clean closes (PR556) | [40433930926](https://github.com/waitron-io/waitron-cloud/actions/runs/40433930926/job/121958110536) |
| Delayed committed PUT aborted at stop (G474) | [40961277969](https://github.com/waitron-io/waitron-cloud/actions/runs/40961277969/job/123754465362) |
| Body-byte comparison at `replication-meter-snapshot` (D513) | [41105691430](https://github.com/waitron-io/waitron-cloud/actions/runs/41105691430/job/124234895797) |
| Request validation at stop idle (D378, PR620) | [40600605206](https://github.com/waitron-io/waitron-cloud/actions/runs/40600605206/job/122527571695) |
| After-stop admission (D381, PR622) | [40611462709](https://github.com/waitron-io/waitron-cloud/actions/runs/40611462709/job/122563803926) |
| Non-list operation after stop (D383, PR625) | [40615344423](https://github.com/waitron-io/waitron-cloud/actions/runs/40615344423/job/122576493560) |
| Registration SQL setup timeouts (D385, PR627) | [40617804734](https://github.com/waitron-io/waitron-cloud/actions/runs/40617804734/job/122584381707) |

For D513, use `meter.snapshotRefusal`, `meter.firstInvalidation` and `meter.pendingAttempts` from
the next `litestream-result` record; do not repeat the passing body-byte baseline without a new
trigger.

## Admin listener shutdown and paced replay (D581)

**Open; the historical causes are unknown.** The exhaustion fixture's listener shutdown is
repaired ([limits](storage-cache-fixture.md#admin-owner-probe-draining-d581)).
The six replay shutdown assertions now check the original servers. In local controls
on the interrupted-upload cancellation case, the check passed when another server took
the former writer port and failed when the original administration server was left
open. The [failing CI job](https://github.com/waitron-io/waitron-cloud/actions/runs/46468872059/job/142025310036)
ran the old fetch check. Which server answered the request remains unknown.
Replay shutdown now half-closes used storage sockets and waits for their peers inside the
existing two-second budget, which repairs one measured ordering and explains none of the
older CI traces. A request reusing a half-closed socket, the native LIST investigation and
requests starting after the final drain remain open.

Controlled official Litestream runs (0.5.17, and 0.5.18 in one comparison) show a
snapshot-retention task still listing storage after a confirmed database stop, so a
passive idle wait is not completion and a later LIST can be cancelled. Completing that
retention sequence before stop passes as an ordering control only; waiting for the whole
turn after stop reaches the three-request guard. Next: reproduce this boundary in the real
smoke without treating a briefly idle transport as finished maintenance. The smoke's final
sale and concurrent maintenance still need qualification. Do not copy replay's socket
retirement into the smoke: all three native trials refuse at retry-sequence validation.

Keep every acceptance guard, the two-second stop budget and the pins (cost experiments stay
on 0.5.17). Real bucket-control billing stays unknown and cannot qualify because two
transfer counters agree; generated archive and stream runs finish without a new measured
receipt for that reason. Keep the assertion on PR1050's byte discrepancy of 742 instead of
-1 until the synthetic proof captures its exact cause. Controls:
`node --test scripts/cloud-cost/litestream-idle-retirement.test.mjs
scripts/cloud-cost/replay-stream.test.mjs scripts/cloud-cost/checkpoint-socket-diagnostics.test.mjs`.
