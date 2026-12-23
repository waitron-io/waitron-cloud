# D762 · Keep a real venue’s Cloud backups after a file restore

## Reuse search

I followed lane B’s A2322 §4 and question 2 through Cloud `07ea4a046` and Waitron `feab385666`. Source read only.

- Waitron `apps/server/src` — `rg -n 'readVenueId|retained_snapshots|managedCloud'`. Keep **Connect**. File restore brings back the database (`restore.ts:449`). Connect uses its venue ID and a fresh key. Without an ID it requests a new venue or completes go-live from Prepare (`cloud-boot-connection.ts:111,204`, `cloud-pairing.ts:66–94`). Keep the saved schedule. Upload waits for Cloud to configure backups (`backup-supervisor.ts:335`, `cloud-archive-target.ts:150–158,252,312`).
- Cloud `packages` — searched for `insertVenueInstallation`, `backup_locations` and `.provision(`. Extend ordinary Connect (`registration/src/pairing.ts:302`). Replacing a registered box and reconnecting after removal both leave backups unconfigured (`registration/src/index.ts:129,251–264`). Reuse go-live’s transfer (`pairing.ts:145–153`). Cloud restore already moves storage on confirmation (`backups/src/replacement.ts:125–139`, Waitron `cloud-replacement.ts:348`). Leave test-only sign-in and spare handovers alone (`cloud-client-sign-in.ts:93`, `setup-pairing.ts:166`, `planned-handover.ts:25`, `emergency-handover.ts:32`).
- `docs/authenticated-captures.md:30–32` leaves the operator command open. Reuse `BackupCatalogue.provision` (`catalogue.ts:518–575`). Skip test storage creation (`integration-account.mjs:272`). Each venue needs its own storage container, called a bucket (`011_managed_backups.sql:6`).

## One Cloud pull request

For a connected real venue, including one already live, the operator confirms the bucket exists and runs `node packages/backups/src/provision-snapshot-cli.ts <venue-id> <bucket>`. The command does no storage probe. Use `captureRuntime` for the server’s storage address, region and keys. Both paths use go-live’s catalogue settings (`app.ts:152–153`, plan mode `existing`, customer snapshots on). Lock the current active production box and call `provision` in one transaction. This gives it a first location or repairs one left on a retired box. Repeating on the same box leaves even a failed service unchanged (`catalogue.ts:548–553`).

Give ordinary Connect its own transfer callback. Keep go-live gated separately (`account-http/src/pairing.ts:124`, `registration/src/pairing.ts:200,271`). Only for a production venue, follow go-live’s policy-first lock order, then after registration and before saving the result reclaim the stored location. Watcher correction, 23 December at 22:43. Keep Connect working on transfer failure. Undo the transfer, log the alarm, queue the operator email and repair with the command. Report missing backup settings at startup for provisioned real venues. Leave venues without a place and practice connections unchanged. No new screens, remote access changes, continuous copies, infrastructure or deployment.

## Test first

Watch each PostgreSQL case fail before its change, then pass.

- `account-http/test/pairing.test.ts` — first assignment, safe repeat and repair after an earlier replacement with a fresh key and readable copies. Refuse test, revoked, missing settings and another venue’s bucket.
- HTTP pairing and backups `replacement.test.ts` — replacement and reconnection after removal, rollback, no place and practice unchanged. Check an unfinished Cloud restore cannot replace the new box (`replacement.ts:131`).
- HTTP `pairing.test.ts` — with go-live disabled, refuse go-live but allow replacement. Retry completion, check one key change, old copies intact, old box refused and new box publishing. Rerun go-live and Cloud restore tests.
- Locally restore a synthetic file with daily Cloud backups enabled on a fresh Waitron box. Connect, approve replacement and check the next scheduled copy beside the old one.
```
Land-check:
product: 40-85
tests: 95-180
files:
- packages/backups/src/provision-snapshot-cli.ts
- packages/backups/test/replacement.test.ts
- packages/registration/src/pairing.ts
- packages/registration/src/account-input.ts
- packages/registration/src/account-mail.ts
- packages/registration/src/email-outbox.ts
- packages/account-http/src/server-cli.ts
- packages/account-http/test/server.test.ts
- packages/account-http/src/app.ts
- packages/account-http/src/pairing.ts
- packages/account-http/test/pairing.test.ts
- docs/authenticated-captures.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d762-backup-place.md
```
