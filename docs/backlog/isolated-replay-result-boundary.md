# Isolated replay result-boundary refusal (D297)

An altered-stream control refused before reading its changed worker result in
[cost CI](https://github.com/waitron-io/waitron-cloud/actions/runs/40281251676/job/121434888588).
The counts variant failed again in [D543 merge CI](https://github.com/waitron-io/waitron-cloud/actions/runs/41202820800/job/124541925301)
before the host read the result, after a clean native replication exit. That trace
names checkpoint admission, but does not identify its refusing guard. The historical
cause remains open. All thirteen host cases, including the three altered-worker controls, later passed
[on Linux](https://github.com/waitron-io/waitron-cloud/actions/runs/41847362561/job/126639867964);
that explains neither failure.

## Reproduction

Use the campaign's shared Linux test-box helper to run the counts case, then the
host group in its original order:

```sh
node scripts/cloud-cost/conformance.mjs \
  --only isolated-replay-conformance.test.mjs \
  --pattern '^isolatedHostRefusesAlteredWorkerStreamEvidence_counts$'
node scripts/cloud-cost/conformance.mjs \
  --only isolated-replay-conformance.test.mjs --pattern '^(?:isolatedHost|streamResultReporter)'
```

Keep D297 open. On a new failure, read `isolated-stream-result-refusal` first.
`resultRead` distinguishes a refusal before the host reads the result from a
rejected result; `changed` records whether the host saw the intended alteration.
For `checkpoint-admission`, retain the preceding `checkpoint-transport` event,
including its fixed reason, validation stage and pending/completed request counts.
Use those observations to reproduce the refusing operation before changing a guard.
Preserve the result-boundary assertion, deadlines, cleanup rules and private-output
filtering while investigating.
