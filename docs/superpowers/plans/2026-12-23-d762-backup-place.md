# D762 · Keep a real venue’s Cloud backups after a file restore

## Reuse search

I followed lane B’s A2322 §4 and question 2 through Cloud `07ea4a046` and Waitron `feab385666`. Source read only.

- Waitron `apps/server/src` — `rg -n 'readVenueId|retained_snapshots|managedCloud'`. Keep **Connect**. File restore brings back the database (`restore.ts:449`). Connect uses its venue ID and a fresh key. Without an ID it requests a new venue or completes go-live from Prepare (`cloud-boot-connection.ts:111,204`, `cloud-pairing.ts:66–94`). Keep the saved schedule. Upload waits for Cloud to configure backups (`backup-supervisor.ts:335`, `cloud-archive-target.ts:150–158,252,312`).
- Cloud `packages` — searched for `insertVenueInstallation`, `backup_locations` and `.provision(`. Extend ordinary Connect (`registration/src/pairing.ts:302`). Replacing a registered box and reconnecting after removal both leave backups unconfigured (`registration/src/index.ts:129,251–264`). Reuse go-live’s transfer (`pairing.ts:145–153`). Cloud restore already moves storage on confirmation (`backups/src/replacement.ts:125–139`, Waitron `cloud-replacement.ts:348`). Leave test-only sign-in and spare handovers alone (`cloud-client-sign-in.ts:93`, `setup-pairing.ts:166`, `planned-handover.ts:25`, `emergency-handover.ts:32`).
- `docs/authenticated-captures.md:30–32` leaves the operator command open. Reuse `BackupCatalogue.provision` (`catalogue.ts:518–575`). Skip test storage creation (`integration-account.mjs:272`). Each venue needs its own storage container, called a bucket (`011_managed_backups.sql:6`).

## One Cloud pull request

Assume the operator supplies an existing bucket. For any connected real venue without storage, including after go-live, run `node packages/backups/src/provision-snapshot-cli.ts <venue-id> <bucket>` once. Use `captureRuntime` in customer mode and the server’s storage address and region (`capture-config.ts:7–23`). Lock the venue’s current active production box and call `provision` in one transaction. The venue can then select Waitron Cloud in Backups.

Make the same transfer available with go-live disabled (`app.ts:152`, `account-http/src/pairing.ts:39–42`). Inside production Connect, after registration and before saving the result, pass the venue’s stored location to `provision`. Keep earlier copies and issue a fresh key. Roll back replacement if settings are missing or transfer fails. Without a stored location, Connect stays unchanged. No new screens, Waitron changes, continuous copies, infrastructure or deployment.

## Test first

Watch each new PostgreSQL case fail before its change, then pass.

- `provision-snapshot-cli.test.ts` — “Only a current real box gets a place”. Repeat safely. Refuse test, revoked, missing settings and another venue’s bucket.
- `pairing.test.ts` — “Both replacement paths keep backups”. With go-live off, retry completion. Check one key change, old copies intact, old box refused and a signed upload published by the new box. Check rollback and pairing without storage. Rerun go-live and `replacement.test.ts`.
- Locally restore a synthetic file with daily Cloud backups enabled on a fresh Waitron box. Connect, approve replacement and check the next scheduled copy beside the old one.

```
Land-check:
product: 40-85
tests: 95-180
files:
- packages/backups/src/provision-snapshot-cli.ts
- packages/backups/test/provision-snapshot-cli.test.ts
- packages/registration/src/pairing.ts
- packages/account-http/src/app.ts
- packages/account-http/src/pairing.ts
- packages/account-http/test/pairing.test.ts
- docs/authenticated-captures.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d762-backup-place.md
```
