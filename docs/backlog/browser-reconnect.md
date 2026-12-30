# Browser reconnect historical reset attribution

**Open.** The earlier Linux socket resets do not all have an attributed cause. Waitron's
[lifecycle repair](https://github.com/clintongormley/waitron/pull/2279) and Cloud's stronger readiness qualify
later runs and do not explain every earlier failure. The ordinary cost-conformance journey and all eight
fault variants run nightly and by hand. Compare a recurrence with these traces; a passing retry is not a repair.

| Run | Refusing sample and observed route |
| --- | --- |
| [40920925400](https://github.com/waitron-io/waitron-cloud/actions/runs/40920925400) | First browser-facing reset trace; sample and route not identified. |
| [40922185069](https://github.com/waitron-io/waitron-cloud/actions/runs/40922185069) | Ordinary sample 13: live-stream cancellation; single-CPU sample 9: API cancellation around reload. |
| [40926773548](https://github.com/waitron-io/waitron-cloud/actions/runs/40926773548) | Ordinary sample 12 and single-CPU sample 5: late-read drain failure, explained; four old-page reads at the three-second deadline, no relay error. |
| [40988995366](https://github.com/waitron-io/waitron-cloud/actions/runs/40988995366) | Single-CPU sample 4: cancelled API request around navigation; endpoint and document unproved. |
| [40990548906](https://github.com/waitron-io/waitron-cloud/actions/runs/40990548906) | Single-CPU sample 22: application closes a connecting live stream before drain/reload. |
| [41023281681](https://github.com/waitron-io/waitron-cloud/actions/runs/41023281681) | Single-CPU sample 8: API reset in the navigation gap; document unproved. |
| [41028304505](https://github.com/waitron-io/waitron-cloud/actions/runs/41028304505) | Ordinary sample 21: unspecified route; single-CPU sample 4: cancelled alerts read without a matching protocol record. |

An old page's error callback can start a late read (reproduced on native Chromium/TLS). Applying that to the
Linux resets is an inference. Connecting-stream replacement and API cancellation around reload are separate
observations; no shared cause is established.

Also unexplained: a [gateway reconnect refusal](https://github.com/waitron-io/waitron-cloud/actions/runs/40597914600/job/122518692085)
with an accepted session (D373) and an earlier
[reconnect check](https://github.com/waitron-io/waitron-cloud/actions/runs/40246747289/job/121329853937) refusal.

## Keep on any change

- Keep the three-second readiness deadline, browser waits, fault controls and accounting checks. Do not accept
  socket resets, discard interrupted bytes, close streams before reload or retry a failed sample to qualify a journey.
- Agreeing local counters do not prove Chromium consumed the response.
- Readiness covers the top-level dashboard. Navigation during a drain and child-frame streams are unverified;
  retain a matching trace before extending that scope.
- Keep URLs, headers, initiators and abort reasons private; collect fixed route categories and numeric facts.
- Cloud's browser pin is `99c265981ba98f1afd0e5fc822624a9a91822ad2`; historical replay measurements keep
  `fbadd15785464e59747e697c11048bfbc6e4938f`.

The storage bind-refusal history is in the [storage investigation](storage-cache-fixture.md).

```sh
node --test scripts/cloud-cost/browser-readiness.test.mjs scripts/cloud-cost/remote-refusal-evidence.test.mjs scripts/cloud-cost/browser-relay-evidence.test.mjs
```
