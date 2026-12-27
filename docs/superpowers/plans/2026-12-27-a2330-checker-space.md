# A2330 · Give the ordinary backup checker room to unpack

## Reuse search

`rg -n 'scratchVolume|diskBackedVerification|openTestBackupVerifier' deploy packages scripts`
found the worker lock, [private disk](../../backup-verifier-containment.md#use-a-private-disk-for-the-venue-level-trial),
timeouts and cleanup. Reuse all four. Lane H’s `receipts/a2330/refresh-result.md`
records a 159,386-byte failure on 256 MiB of temporary memory. The disk pass
used a different worker (`integration-verifier.mjs:27–37`).

## Scope and limits

One Cloud PR before PR 1. Restore by code (D793, #1809) needs a checked copy.
Keep Cloud’s 512 MiB ceiling (`object-transfer.ts:9–10`). No size trial, product
key changes, setup tools, Amazon work or deployment.

Allow **9,472 MiB free** on the existing private 16 GiB ext4 disk per check.
Encrypted and decrypted files take 2 × 512 MiB, expanded archive and database
2 × 4 GiB, plus 256 MiB kept free (Waitron `7db73046`, `backup-verification-archive.ts:54–59`,
`backup-compression.ts:45–49`, `cloud-backup-limits.ts:2`, `start-space.ts:16`).
Keep the separate 5 GiB download disk. One check at a time per database schema.
In the local run allow 1,024 MiB RAM for the checker plus 256 MiB for the worker, 1,280 MiB combined
ceiling, no extra swap (`backup-worker.mjs:38–43`, `bound-container-verifier.ts:23–27,84`,
`backup-verifier-runtime.mjs:17–20`, `test-cloud-integration.mjs:987–994`).

## Files and tests

- [ ] In `scripts/test-cloud-paid-verification.test.mjs` add “ordinary worker checks
  a small compressed backup”. Use local images, Waitron `7db73046`’s own target
  and real limits. Reuse the exit fixture’s numbered key before the small
  capture (`test-cloud-integration.mjs:908,958`, `cloud-backup-fixture.ts:88,105`).
  Run `node --test --test-name-pattern='ordinary worker' scripts/test-cloud-paid-verification.test.mjs`.
  First reproduce the memory-only failure. Test the default with the disk provisioned.
- [ ] Use the customer entry point in `packages/backups/src/worker-cli.ts:26–32`.
  For production checks default to the documented `streamed-verifier-scratch`
  volume when unset. Keep explicit volumes, the owner label and image checks.
  Require a separate absolute stage as in the disk instructions. Keep the
  test worker restriction in `backup-worker.mjs:27` and both image pins.
  Reuse the CLI path in `integration-verifier.mjs` with ordinary volume and stage
  settings, no exit mode. Use a disposable paired snapshot for the full check
  and test production selection separately in `worker.test.ts` without changing
  which restaurants qualify. Update the operator setup in `authenticated-captures.md`.
- [ ] In `verifier-controller.mjs` check available bytes (`bavail × bsize`) before
  creating each customer disk child after cleanup. Refuse missing or short space without
  falling back to memory. Preserve reclamation and the small disk controls.
- [ ] Rerun that case and the original `8eed667a` case separately. Require no skips, matching
  size and digest, every module passed, catalogue verified, no activation,
  child gone and both directories empty. Run `node --test deploy/test-cloud/backup-worker.test.mjs`
  with the database. Check lock exclusion and missing, undersized and foreign disk refusals. Record local results
  and limits in the guides and backlog. Paid restart stays with PR 1.

Land-check:
product: 10-60
tests: 15-100
files:
- packages/backups/src/worker-cli.ts
- packages/backups/test/worker.test.ts
- docs/authenticated-captures.md
- deploy/test-cloud/backup-verifier-runtime.mjs
- deploy/test-cloud/verifier-controller.mjs
- deploy/test-cloud/test-fixtures/integration-verifier.mjs
- deploy/test-cloud/backup-worker.test.mjs
- scripts/test-cloud-integration.mjs
- scripts/test-cloud-paid-verification.test.mjs
- docs/backup-verifier-containment.md
- docs/test-cloud.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-a2330-checker-space.md
