# Reuse search

- `rg -n 'backup-reserve|weeklyServiceSql|current_verification|HeadObjectCommand' packages docs` found the signed route (`packages/account-http/src/captures.ts:15–24`) and weekly flag and verdict (`catalogue.ts:243–264`). Reuse `backup-reserve` from `@waitron-io/contract` 0.2.191 (`dist/signing/installation-proof.js:96–129`).
- `capture-config.ts:13–22` uses `workerObjects` (`worker-config.ts:6–12,38–42`). The API gets `BackupObjects` pinned to primary storage. Its `look` throws (`storage.ts:468–470`). Leave the two-country check to cleanup.

- `rg -n 'newestUpload|ListBucket' packages/backups deploy/aws/modules/workload-permissions` found the ten-second listing in `storage.ts:280–295`. Reuse it with an exact key filter. A prefix alone also matches longer names. With today's permissions a missing file can look like refused access (`docs/aws-infrastructure.md:696–698`).

## A2330 · Cloud PR 10 · Check one weekly file

Lane H watcher, `questions.md`, 28 December 2026 at 19:34. Once a day when deciding whether to upload, the box will POST to `/api/installations/backup-reserve` with its last weekly file ID as `operationId` and exactly `{"check":"weekly"}` as the signed body. Return only `{id, presence}`. Only `failed` and `gone` trigger an early upload. `present`, `unknown` and request errors leave the normal schedule alone.

## Build and test by layer

Watch each named case fail before implementing it, then rerun it.

- [ ] **Storage.** Subject to watcher clearance, allow the API to list only the Spanish snapshot bucket under the snapshot prefix. Pin that exact permission and count in the mocked custody plan. In `amazon-rights.test.ts` exercise the declared rights against imitation storage with matching keys and dates. Keep every write permission deletion check. Remove the listing permission separately and expect `unknown`. Expect `present` for the verified file and `gone` when only a longer name remains. Extend `newestUpload` with optional exact matching, preserving folder callers. No download or Paris request.
- [ ] **Catalogue.** In `venue-service-captures.test.ts` use `admitPointFixture` and PostgreSQL. In `BackupCatalogue.weeklyPresence` reuse admission at `catalogue.ts:691–694` once. Require the current box to own the location. Match ID, venue, installation, snapshot kind and weekly flag together. Unknown, foreign, previous-box, daily and deleting IDs give `unknown` without storage access. Propose `gone` for completed deletion. A failed current check gives `failed`. Release locks before listing `snapshots/<id>` through the object store. Confirmed absence gives `gone` even during verification. A file found gives `present` only if verified. Otherwise, including storage errors, return `unknown`.
- [ ] **HTTP.** In `captures.test.ts` check the exact reply and no reservation, key or grant. Reject forged signatures, expired or mismatched leases, disabled service and extra fields. Reuse the signed checks in `packages/backups/src/captures.ts:42–65` before the reservation body check, including signed-only and upload-origin configurations. Narrow reply types in existing tests without losing assertions. Document that a 400 from older Cloud leaves the normal schedule alone.

Run the named files individually through `scripts/test-postgres.mjs`, then `pnpm typecheck`. Document the request and local results in the guides and backlog below. No box changes, new table, background job, retention change or rollout. Weekly stays off through PR 12. Stop and write to the watcher before exceeding about 150 lines of code.

```text
Land-check:
product: 45-65
tests: 60-85
files:
- deploy/aws/modules/workload-permissions/main.tf
- deploy/aws/modules/workload-permissions/tests/custody.tftest.hcl
- packages/backups/test/amazon-rights.test.ts
- packages/backups/test/fixtures/amazon.ts
- docs/aws-infrastructure.md
- packages/backups/src/storage.ts
- packages/backups/src/catalogue.ts
- packages/backups/src/captures.ts
- packages/backups/test/venue-service-captures.test.ts
- packages/backups/test/replacement.test.ts
- packages/account-http/test/captures.test.ts
- docs/authenticated-captures.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-a2330-weekly-presence.md
```
