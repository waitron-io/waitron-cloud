# Lane J D669 — Prove replay closes its own listeners

**Queue ask.** “make the check prove the replay's own listeners closed without relying on the freed port staying unused (for example the listeners' own close results, or a retained socket so the port cannot be taken), keeping what the test protects. Failing reproduction first (lane G's control). One small PR. Update D581's entry in docs/backlog/cost-conformance-fixtures.md with what this closes and what stays open; do not take on the rest of D581's investigation.”

## Change

1. In `scripts/cloud-cost/replay-stream.test.mjs:485`, keep the real `Server.prototype.listen` wrapper. In that wrapper, record each server and attach a one-time `close` listener that records the event for that instance. Replace the two fetch-refusal assertions with a check that every recorded server emitted `close`. Read the event record immediately after awaiting `closeResources()`, before `finish()` or the `t.after` fallback. Remove the two endpoint captures used by the fetches. Keep the three-listener count, each server's `listening === false` check, the fallback cleanup, and all existing partial-reply, backend socket, child collection and measurement refusal checks. Replay awaits session disposal (`replay-stream.mjs:104–106,223–227`), which awaits the three listener closures (`stream-measurement.mjs:25–33`, `meter.mjs:415–417`, `litestream.mjs:748`).
2. In `docs/backlog/cost-conformance-fixtures.md` under D581, record that this replay check now survives reuse of a closed listener's port. Keep the historical CI causes unknown, the half-closed socket reuse, native LIST and requests after the final drain open, and the existing paced-smoke qualification work open.

Expect about 15 changed test lines and 3 changed backlog lines in one PR, with zero production lines.

## Parent verification

Use `node --test --test-name-pattern='^cancellationCollectsTheFastExitingWriterAfterAnInterruptedLaterUpload$' scripts/cloud-cost/replay-stream.test.mjs` from the root of the relevant disposable copy for each control.

1. **Red first, already reproduced by the parent.** On `47f3d273b` with Node 26.13.1, all three replay servers had `listening === false` before the old fetch checks. A separate HTTP server bound the former writer address and answered fetch. The old assertion failed with “Missing expected rejection: collect the actual session listeners,” matching GitHub job `142025310036` in run `46468872059`. The CI log leaves the responder unknown.
2. **Guard against a leak.** In a disposable copy of the fix, skip the administration listener's close in `stream-measurement.mjs:33`. Run the focused command and expect the new per-server close check to fail before fallback cleanup closes the leaked listener.
3. **Reuse the port with the fix.** In a disposable copy, capture the writer address before cancellation. Between replay cleanup and the new check, bind a separate HTTP server there using the saved real `listen` so the test observes only the original three. Fetch its reply and keep it bound through the assertions, then close it in cleanup. Run the focused command and expect the case to pass.
4. **Run the whole named file.** Run `node --test scripts/cloud-cost/replay-stream.test.mjs` on the clean fix and expect all cases to pass.
