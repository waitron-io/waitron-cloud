# A2330 · Give the ordinary backup checker room to unpack

## Reuse search

`rg -n 'scratchVolume|diskBackedVerification|openTestBackupVerifier' deploy packages scripts`
found the worker lock, [private disk](../../backup-verifier-containment.md#use-a-private-disk-for-the-venue-level-trial),
timeouts and cleanup. Reuse all four. Lane H’s `receipts/a2330/refresh-result.md`
records a 159,386-byte failure on 256 MiB of temporary memory. The disk pass
used the customer command with test settings and a 1 GiB disk
(`integration-verifier.mjs:27–37`). Operators already have disk instructions
(`authenticated-captures.md:296–303`). The gap is startup without that disk.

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
ceiling, no extra swap (`worker-cli.ts:25,37`, `bound-container-verifier.ts:23–27,84`,
`backup-verifier-runtime.mjs:17–20`, `test-cloud-integration.mjs:987–994`).

Local Docker reported 16,743,522,304 bytes total (`docker info --format '{{.MemTotal}}'`).
The 256 MiB worker limit applies to this test. Budget the checker plus the worker
on the future host. Neither live headroom nor a full-size check within 270 seconds
is established here.

## Files and tests

- In `worker.test.ts` run the production command with otherwise valid settings.
  First show it starts without the disk or stage. Require startup refusal for
  missing volume, missing or relative stage and insufficient disk. Keep status
  and retry available. In `worker-cli.ts` require an explicit owned volume and
  absolute stage for production work. Pass the minimum through the runtime.
  Check available space once after the controller reclaims old work, before
  taking jobs. Keep both image pins and the existing small test disks.
- Add an on-demand “ordinary worker checks a small compressed backup” case in
  `test-cloud-paid-verification.test.mjs`. Select it by name with both local images.
  Use one integration option to reuse the numbered key, separate stage and
  private volume mounts without exit download or account staging. Use Waitron
  `7db73046`’s own target and module count. Keep the older case separate.
  Run the same `worker-cli.ts` with a disposable paired snapshot in trial mode
  on memory alone (expect resource_limit) and the 16 GiB disk (expect verified,
  matching digest and size, all modules passed, no activation, child gone and
  directories empty). No skipped cases. Keep customer eligibility unchanged.
- Document the unique owner label, uid 1000, same-host remount, separate stage,
  revision and controller state switch. The local Compose profile and free/paid
  test worker retain their memory limits. This change starts no service.

Land-check:
product: 10-60
tests: 15-100
files:
- packages/backups/src/worker-cli.ts
- packages/backups/test/worker.test.ts
- deploy/test-cloud/backup-verifier-runtime.mjs
- deploy/test-cloud/verifier-controller.mjs
- deploy/test-cloud/test-fixtures/integration-verifier.mjs
- scripts/test-cloud-integration.mjs
- scripts/test-cloud-paid-verification.test.mjs
- docs/backup-verifier-containment.md
- docs/authenticated-captures.md
- docs/test-cloud.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-a2330-checker-space.md
