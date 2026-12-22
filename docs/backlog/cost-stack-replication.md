# Cost-stack replication interruption (D152)

**Open:** the historical causes, and a trustworthy boundary for "all background storage work has
finished" that survives the genuine storage and restore journeys. Production shutdown is also unqualified.

Stop refusals now retain exit code, signal, the first failed audit stage, interrupted attempts,
body counts and up to sixteen active transfers.

The owner decided against a custom Litestream binary on 25 October. Keep the official release
and its pins. The [after-stop accounting design](../superpowers/specs/2026-10-24-litestream-native-drain-design.md)
replaced it with a small, separately counted shutdown allowance (at most three affected
attempts), shipped in #437. Keep the acceptance guard, the two-second stop budget, the
three-attempt cap, ordinary accounting, restore assertions and every deadline. A generic
`active-close`, a broken pipe and any interrupted exchange still refuse measurement.

What controlled experiments establish (none identifies a historical event):

- Stopping on a committed PUT's held reply cancels the exchange, and the fixed smoke waits for
  it. A client that closes early reproduces `response-pipeline` with `put` or `list`.
- `POST /stop` can return `stopped` while a snapshot-retention LIST is unfinished
  (`Store.monitorCompactionLevel` → `Store.EnforceSnapshotRetention`), and a later LIST can
  start after the transport first reads idle. The
  [store monitor](https://github.com/benbjohnson/litestream/blob/v0.5.17/store.go#L560) uses the
  store context, while the [stop handler](https://github.com/benbjohnson/litestream/blob/v0.5.17/server.go#L221)
  disables only the database. So an idle transport, a stop reply and a zero exit code are not a
  drain, and an admission count does not say when the writer issued a request.
- Waiting through the observed final retention level avoids cancellation with one toy database
  and three levels. It is not a production rule.
- Initial uploads can be admitted after stop: see
  [D393](#initial-upload-admitted-after-stop-d393).

Unexplained refusals to compare a recurrence with: transport close after 21 attempts
([40015106057](https://github.com/waitron-io/waitron-cloud/actions/runs/40015106057/job/120625121669)),
`response-pipeline` on a list
([40099523703](https://github.com/waitron-io/waitron-cloud/actions/runs/40099523703/job/120888687281)),
`ERR_STREAM_PREMATURE_CLOSE` with equal bodies but different outcomes
([41303338930](https://github.com/waitron-io/waitron-cloud/actions/runs/41303338930/job/124838744224),
[nightly 41990933182](https://github.com/waitron-io/waitron-cloud/actions/runs/41990933182/job/127137641411)),
an exit-step refusal with an interrupted PUT and 20 producer against 19 observer attempts
(D325, [40443038771](https://github.com/waitron-io/waitron-cloud/actions/runs/40443038771/job/121987717163)),
and `active-close` at stop
([40144823848](https://github.com/waitron-io/waitron-cloud/actions/runs/40144823848/job/121023853072)).
Reproduce a new diagnostic recurrence before changing transport, accounting or cleanup.
Official-binary truncated streams, production shutdown and real process-exit timing are
unqualified.

### Broken-pipe shutdown investigation (D270)

[Cost run 40216346521](https://github.com/waitron-io/waitron-cloud/actions/runs/40216346521/job/121238245625)
refused at the stop's idle step with `EPIPE` and one unsettled accounting attempt. A caller
closing while a large list reply starts reproduces the error; attribution needs a labelled
recurrence.

### Delayed PUT shutdown investigation (D268)

The committed-PUT-reply check refused at `idle` with one pending exchange
([40181699752](https://github.com/waitron-io/waitron-cloud/actions/runs/40181699752/job/121133970845)),
and again in the [PR823 merge](https://github.com/waitron-io/waitron-cloud/actions/runs/41243190309/job/124661299921)
with a PUT 498 ms old at the 2,002 ms refusal. The fixture now orders uploads by transaction;
it cannot see transactions still inside the writer or predict later uploads. Stop refusals keep
up to sixteen upload records; use them to investigate the remaining idle timeout.

### Litestream LIST-response interruption (D352)

[Cost run 40546771851](https://github.com/waitron-io/waitron-cloud/actions/runs/40546771851/job/122339634344)
refused the transport body-accounting case: at stop/idle a LIST response closed after headers,
and the native process exited 0 with the audit unfinished. The cause is unknown; keep all
accounting guards and deadlines.

### Initial upload admitted after stop (D393)

**Open.** [PR635's merge cost run](https://github.com/waitron-io/waitron-cloud/actions/runs/40634308325/job/122638015466)
refused an initial PUT after a validated stop reply, with writer exit zero, and the
[native admin-port qualification](https://github.com/waitron-io/waitron-cloud/actions/runs/41037164023/job/124000805980)
met another. Controlled macOS and Linux runs of the official 0.5.17 binary reproduce the
admission refusal with a held snapshot upload (`DB.Snapshot` under
`Store.monitorCompactionLevel` on macOS); they do not identify the historical upload. You cannot infer first
HTTP admission from the SDK request log, an idle transfer count or a zero writer exit. Do not
delay production stop or admit late uploads on the strength of these probes; a pre-signal idle
wait passes one controlled ordering only. Controls:
`node --test scripts/cloud-cost/litestream-pre-admission-put.test.mjs`.

### Held-list control failure ordering (D391)

**Open.** In [PR633's merge cost run](https://github.com/waitron-io/waitron-cloud/actions/runs/40631222000/job/122627856885)
the first LIST was interrupted at the transport while the storage observer reported success.
Failure records now order up to sixteen LISTs against stop and acknowledgement. In the
[29 November nightly](https://github.com/waitron-io/waitron-cloud/actions/runs/46259863948/job/141336918107),
the held LIST completed on both sides after acknowledgement. A second LIST arrived after SIGTERM.
The native reproduction counted two late admissions with one intermediate compaction level and
one with none. The fixture now uses no intermediate levels. Both configurations produced a
macOS socket reset at the idle check with no request in flight. The October attempt-one LIST
cutoff still needs a recurrence with ordering evidence before any shutdown rule changes.
