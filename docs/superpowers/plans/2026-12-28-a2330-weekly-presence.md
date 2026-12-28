# Reuse search

- `rg -n 'backup-reserve|weeklyServiceSql|current_verification|HeadObjectCommand' packages docs` found the signed route (`packages/account-http/src/captures.ts:15–24`) and weekly flag and verdict (`catalogue.ts:243–264`). Reuse `backup-reserve` from `@waitron-io/contract` 0.2.191 (`dist/signing/installation-proof.js:96–129`).
- `capture-config.ts:13–22` uses `workerObjects` (`worker-config.ts:6–12,38–42`). The API gets `BackupObjects` pinned to primary storage. Its `look` throws (`storage.ts:468–470`). Leave the two-country check to cleanup.

## A2330 · Cloud PR 10 · Check one weekly file

Lane H watcher, `questions.md`, 28 December 2026 at 19:34. Once a day when deciding whether to upload, the box will POST to `/api/installations/backup-reserve` with its last weekly file ID as `operationId` and exactly `{"check":"weekly"}` as the signed body. Return only `{id, presence}`. Only `failed` and `gone` trigger an early upload. `present`, `unknown` and request errors leave the normal schedule alone.

## Build and test by layer

Watch each named case fail before implementing it, then rerun it.

- [ ] **Storage — “check only the Spanish file”.** In `storage.test.ts` use `fakeS3` to expect one time-limited `HeadObjectCommand` for `snapshots/<id>` in Spain (`eu-south-2`). Add `BackupObjects.presence` in `storage.ts`, optional on `ObjectStore` for test doubles. Success gives `present`, 404 gives `gone`. Timeout, 403 and other errors give `unknown`. A missing file can give 403 without listing rights (`deploy/aws/modules/workload-permissions/main.tf:45–49`, `catalogue.ts:75`). No download, listing, Paris request or permission change.
- [ ] **Catalogue — “only this box’s weekly snapshot”.** In `venue-service-captures.test.ts` use PostgreSQL and `admitPointFixture`. In `BackupCatalogue.weeklyPresence` reuse admission at `catalogue.ts:691–694`. Require the current installation to own the storage location. Match ID, installation, venue, `kind='snapshot'` and `weekly` together. Absent, foreign, previous-box and daily IDs give `unknown` without storage access. Completed deletion gives `gone`, deletion underway gives `unknown`. Map `backup_point_qualification.current_verification` failure to `failed` and pending to `unknown`. Only verified files need HEAD. Release locks first, then recheck authority, destination and point. Test revocation during HEAD.
- [ ] **HTTP — “signed weekly check issues no grant”.** In `captures.test.ts` assert the exact reply and no reservation, key or grant. Reject forged signatures, expired or mismatched leases, disabled service and extra fields. In `packages/backups/src/captures.ts:42–65` reuse the signature and lease checks binding key, installation, venue and environment. Branch before reservation even with signed uploads required. Check reply types before existing field assertions in the venue and replacement tests. Keep every assertion.

Run the named files individually through `scripts/test-postgres.mjs`, then `pnpm typecheck`. Document the request and local results in the guides and backlog below. No box changes, new table, background job, retention change or rollout. Weekly stays off through PR 12. Stop and write to the watcher before exceeding about 150 lines of code.

```text
Land-check:
product: 45-75
tests: 50-75
files:
- packages/backups/src/storage.ts
- packages/backups/src/catalogue.ts
- packages/backups/src/captures.ts
- packages/backups/test/storage.test.ts
- packages/backups/test/venue-service-captures.test.ts
- packages/backups/test/replacement.test.ts
- packages/account-http/test/captures.test.ts
- docs/authenticated-captures.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-28-a2330-weekly-presence.md
```
