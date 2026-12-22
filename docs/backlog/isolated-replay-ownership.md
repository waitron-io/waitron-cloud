# Isolated replay ownership fixture refusal (D294)

**Open; historical cause unknown.** `isolatedControllerNeverClaimsCleanupAfterLosingItsOwnership`
did not observe its ownership-changing hook, nor the replay worker's started journal state, in
[cost run 40265731418, job 121387722438](https://github.com/waitron-io/waitron-cloud/actions/runs/40265731418/job/121387722438).
The log records `changed` as false after 32.1 seconds, but cannot distinguish an earlier
preparation refusal from a missed observer. The case has since passed alone and in its original
order on Linux, and in [a later Linux controller job](https://github.com/waitron-io/waitron-cloud/actions/runs/41847362561/job/126639867921);
none of these reproduces or repairs the failure.

Repeat the two selections through the campaign's `test-box-run.sh` helper:

```sh
node scripts/cloud-cost/conformance.mjs \
  --only isolated-replay-conformance.test.mjs \
  --pattern '^isolatedControllerNeverClaimsCleanupAfterLosingItsOwnership$'
node scripts/cloud-cost/conformance.mjs \
  --only isolated-replay-conformance.test.mjs --pattern '^isolatedController'
```

Check the reporter and journal rules without Docker:

```sh
node --test --test-timeout=30000 \
  scripts/cloud-cost/replay-ownership-diagnostics.test.mjs \
  scripts/cloud-cost/owned-journal.test.mjs
```

On a new failure, read `ownership-start-refusal` before changing
the test: `workerStarted` distinguishes a recorded worker from earlier preparation,
and `lastPreparation` identifies the last recorded preparation step. If the worker
was recorded but `changed` is false, investigate the ownership-changing observer.
If the worker was not recorded, reproduce the earlier preparation refusal first.
Keep the ownership assertion, deadlines, resource collection and refusal to claim
cleanup after ownership loss. Qualify any repair with the genuine runtime fixture.
