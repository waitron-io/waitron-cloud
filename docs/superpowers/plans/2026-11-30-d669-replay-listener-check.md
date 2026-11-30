# D669 replay listener check plan

A Cloud pull request should pass this shutdown check when replay closed its listeners and another server took a freed port.

## Change

1. In `scripts/cloud-cost/replay-stream.test.mjs`, reuse the existing listener observer for all six shutdown assertions that fetch from released ports. Capture each real server and its bound port so the early refusal cases can still identify the administration server after it closes. Match each existing endpoint to its original server and check `listening === false` at the same point in the case. In `cancellationCollectsTheFastExitingWriterAfterAnInterruptedLaterUpload`, match the writer and administration endpoints to distinct servers before cancellation and keep the count of three and the closure assertion on all three. Keep the backend socket, child collection, partial reply and measurement refusal checks, as well as test cleanup. The watcher cleared all six assertion changes on 30 November at 18:27 CET after Claude reviewed the first case.
2. In `docs/backlog/cost-conformance-fixtures.md` under D581, record that the repaired check still catches an owned listener left open and survives another server taking its port. The hosted run did not identify the responder. Keep the half-closed socket, native LIST, final drain and paced smoke investigations open.

Expect about 40 added and 15 removed test lines and four added backlog lines in one pull request. The fix has no production code, new test cases or dependencies.

## Verification

- **Failing reproduction, observed.** With Node 26.13.1 on `47f3d273b`, run only the named test in a disposable copy. Confirm all three replay servers stopped listening, bind an independent server to the writer's former port, and confirm it answers. The old fetch check failed with “Missing expected rejection: collect the actual session listeners,” the same message as job 142025310036 in run 46468872059. The unchanged named test passed once without the independent server.
- **Guard still catches a leak.** In a disposable copy of the fix, skip the administration listener's close in `stream-measurement.mjs:33`. Confirm `closeResources()` reaches the expected invalid measurement result and the retained `listening` assertion fails before the test's fallback closes the open server.
- **Port reuse passes.** Repeat the first control with the fixed check in a disposable copy. Use the saved real `listen` for the independent server so it stays outside the original three. Confirm it answers and keep it bound through the assertions. Close it in the test's cleanup.
- **Focused run.** For each control use `node --test --test-name-pattern='^cancellationCollectsTheFastExitingWriterAfterAnInterruptedLaterUpload$' scripts/cloud-cost/replay-stream.test.mjs`. Run `node --test scripts/cloud-cost/replay-stream.test.mjs` on the clean fix and check all cases pass.
