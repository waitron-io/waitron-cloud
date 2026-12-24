# D765 · Download a backup and keep practice copies for 30 days

## Reuse search

Ran on Cloud `ab6d07c33` for the cleared A2322/D760 §§4–5 and D759. Source read only.

- `rg -n 'ownerVenue|requireConnectionProof|readExitRecovery' packages/account-http/src/backups.ts` found the owner, fresh sign-in and service deadline checks. Keep all three.
- `rg -n 'cleanupOne|cleanupCapture|#exitPoint|startExitRange' packages/backups/src/catalogue.ts` found the shared download checks, large-file route and cleanup. Extend the go-live update found by `rg -n 'backup_points|backups.provision' packages/registration/src/pairing.ts`.
- `rg -n 'snapshot-choice|downloadable|selected=this.page|getRandomValues' apps/portal/src/backup-*.ts` found the button, selection fallback and file writer.

**Current design.** Keep the layout on main (`backup-screen.ts:20–54`, `staff-history-screen.ts`). Change availability and words only.

**Pieces used.** Dated snapshot selector, details, result, `wt-button`, `accountActionProofScreen`, status, alert, date formatter and Activity row.

## Section 4 · PR 5 · Owner downloads, history and email

Watcher decision, 24 Dec 00:24. Both kinds of venue use one server export. The browser worker currently requests the same archive and key for both buttons (lines 317–365). Keep the raw archive, key, manifest, ranges and database restricted to test venues on test servers. Test direct refusals for each. Only the new export relaxes the venue, plan mode and verification filters. Lane B owns checker acceptance.

Use `POST /api/account/backups/export` with `venueId` and `pointId`. Return a no-store binary attachment with length and the box’s filename convention, using capture time and `source_node_id`. Keep the account errors including `restore_key_unavailable`. Remove browser archive encryption and its fallback (about 100 lines). Only the test database button uses the old worker’s raw requests.

In `app.ts` construct the download catalogue with storage in all three modes. Restrict its old actions and billing behaviour separately. Pass the private absolute staging directory through `server-cli.ts` and `exitRanges` (room for source and output, just over 1 GiB). Test contention with test ranges on that same slot. Keep the 25-second storage fetch limit. Finish the database transaction before conversion. Measure first byte through the proxy at full size and memory including fixed key derivation costs.

Keep the worker’s 4 GiB expansion, 4096 entry and 16 KiB key limits. Authenticate before using the entry. Waitron `7db730462e`, `cloudCopyKeyEntry`, supplies masterKeyId, masterKeyDay, keyNumber, salt and the final frame key (`key`). Do not derive it again. Use a Waitron-generated copy for the server tests.

Reuse the catalogue’s single staging slot and checksum. In `backup-export.ts` authenticate the staged source, read the A2322 entry `restore-key.json` (Waitron #6993) and stream the unchanged archive contents into a private encrypted file. Use the entry’s one-file key and salt directly with a fresh nonce in the version 2 format. Preserve any D763 mark inside the archive. Check interoperability with Waitron. Reuse the missing-key refusal.

Recheck access, then commit history and the owner email together once per finished file before sending bytes. A refusal sends neither. A disconnect after release keeps the record. A fresh export counts again. Stream to the portal’s existing file storage, release files and slot on success, error or cancellation. Test bounded memory through 512 MiB, failed export, disconnect, concurrent refusal and reuse. Update the integration script’s filename and transfer checks. Each migration takes the next free number.

Watcher, 24 Dec 02:14. Share the LAN worker's exclusive directory lock and startup cleanup with the account CLI. Check a browser's memory limit before recording or releasing a file. Test a leftover stage, a second process and a browser without disk storage.

Watcher, 24 Dec 02:20, lane P read 1. Use the existing loading button and in-place form refusal. Email every owner with the venue in the subject and the downloading account and time in the body. Migration 068 permits one owner per organisation.

PR 1 landed. Proof needs PR 3. Screen and controller offer **Download backup** beside every practice and real result, even refused or unchecked. After fresh password and code, a missing key saves nothing and shows “This copy has no usable restore key.” / “Esta copia no tiene una clave de restauración válida.”

Use the stored source box ID for `waitron-<time>-<box id>-<copy id>.backup.enc`. Never request the master key in the portal.

“Every download is logged and emailed to the owner” (21 Nov). Add `backup.downloaded` to history and `backup_downloaded` to both email kind and notice-token checks. Use “Backup downloaded” / “Copia de seguridad descargada” and “A backup of {venue} was downloaded” / “Se ha descargado una copia de seguridad de {venue}”.

**Test first** (paths relative to `packages/` or `apps/`).

- `account-http/test/backups.test.ts`, `backups/test/catalogue.test.ts` — allow owners at both venue checks in `existing`, `test-free-paid` and `test-venue-levels`. No storage gives 404. Allow only these modes. Refuse another owner, staff, signed out, missing or stale proof, expired access, bad checksum, deleting or deleted copies. Real venues get backup only. Refuse **Download database** there and outside test servers. Stage every size. Allow 512 MiB, refuse one byte over, tell a concurrent second downloader to retry.
- `portal/test/backup-{controller,browser,download-worker}.test.ts` — all results and missing key. Assert the backup button requests only export.
- `backups/test/backup-export.test.ts` — download twice. Both open with the expected name, original salt, distinct fresh random nonces (one-use numbers) and unchanged D763 signature. Reject another copy’s one-file key or another venue’s recovery key, wrong master key, one changed byte and truncation. One-file key only in Cloud copies, never local backups, logs or errors.
- `portal/test/staff-history-browser.test.ts`, `account-http/test/security-audit.test.ts`, `registration/test/account-mail.test.ts` — one history row and one owner email per download.

~~~
Land-check:
product: 280-380
tests: 250-430
files:
- packages/registration/migrations/*_backup_downloads.sql
- packages/registration/src/{migrate,security-audit,account-input,account-mail,email-outbox,local-mailer,smtp-mailer}.ts
- packages/backups/src/catalogue.ts
- packages/backups/src/backup-export.ts
- scripts/test-cloud-integration.mjs
- scripts/test-cloud-exit-download.test.mjs
- deploy/one-host/haproxy.cfg
- deploy/test-cloud/proxy.cfg
- deploy/test-cloud/runtime.mjs
- packages/account-http/src/exit-stage.ts
- apps/portal/src/api.ts
- apps/portal/src/styles.css
- deploy/test-cloud/capture-mailer.mjs
- deploy/test-cloud/capture-mailer.test.mjs
- packages/account-http/src/{backups,app,server-cli}.ts
- packages/account-http/README.md
- apps/portal/src/{app,backup-*,staff-history-screen,locale}.ts
- packages/{registration,backups,account-http}/test/**
- apps/portal/test/**
- docs/*
~~~

## PR 6 · D759 after PR 5

Use the next free migration after PR 5. In the go-live transaction set `deleting=true` and nullable `keep_until` to switch time plus 30 days. Skip deleting or deleted rows. Guard both deletion and ordinary expiry in `cleanupOne`. Exclude kept copies from `cleanupCapture`. List and download each enforce expiry even if storage retains versions. Only an unexpired practice copy of this now-real venue bypasses the deleting check. Keep all other checks.

Return `practiceUntil`. In date order show “Preparation” / “Preparación”. Keep a failed check beside that label and its warning below the details. Hide live recovery and retention advice when only preparation copies are listed or one is selected (watcher, 24 Dec 03:47, lane E questions.md). Show only Captured, “Kept until” / “Se conserva hasta” and Identifier. Never auto-select one (`backup-controller.ts:89`).

**Test first**

- `account-http/test/{pairing,backups}.test.ts` — failed switch rolls back both fields. List and download on day 29, neither on day 31 even with cleanup paused. Deny both to another owner, staff and signed-out users. Watcher, 24 Dec 03:34 in lane E questions.md, requires fresh proof only for download. Reject damage. No real copy qualifies through this exception.
- `backups/test/{catalogue,worker,recovery}.test.ts` — survive ordinary expiry through day 29, clean up by day 31, retain old key until last kept copy goes. Even without real copies, never verify, offer for Cloud restore, default to or count a practice copy as newest.
- `portal/test/backup-{controller,browser,qualification-browser}.test.ts` — labels, details, explicit choice and restore filename. A live box cannot reset from its screen. Restore on a second empty box by USB with the practice pack and three confirmations. Expect Preparation, data and staff sign-in. Reject the real pack and Cloud sign-in or Connect to the now-real venue.

**Review note, 24 December 2026.** The two reviewers found that skipping capture cleanup leaves temporary uploads behind. Keep the published bytes and let cleanup remove temporary uploads. The catalogue test checks both files. The replacement test covers rollback, the deadline and exclusion from recovery and verification. The account test downloads the old copy after the switch rotates the key. The USB and second-box checks remain open in the joint switch-on proof below.

~~~
Land-check:
product: 90-200
tests: 150-380
files:
- packages/registration/migrations/*_practice_backup_keep.sql
- packages/registration/src/{migrate,pairing}.ts
- packages/backups/src/{catalogue,worker}.ts
- packages/account-http/src/{backups,app}.ts
- apps/portal/src/{backup-*,locale}.ts
- packages/{registration,backups,account-http}/test/**
- packages/translation/test/result-storage-upgrade.test.ts
- apps/portal/test/**
- packages/account-http/README.md
- docs/*
~~~

## Local proof and landing

Both PRs need migration count and name checks, contract, local backup guide and backlog updates, two run-it reviews and lane P’s screen review. Show the owner English and Spanish, light and dark, at 390 and 1280 before landing.

Joint switch-on proof with lane B, separate from the PR checks. On the A2322 rig (scripts only), upload and verify synthetic practice and real copies. Retire each source box. Download in Chromium, check name, history and Mailpit. Restore on an empty box from a mounted USB image with the right master key. Reject the other pack. Block tax traffic. With time unsynchronised, a cash sale waits for confirmation then succeeds. For real replacements approve Connect and verify storage transfer separately ([Cloud #1727](../../waitron-integration-contract.md)).

Restore a refused download and one just under 512 MiB (storage fetch within 25 seconds, checker, download, restore). Include the container checker and installed box image. With lane B, test one release ahead of the checker. Unchanged database structure allows Cloud restore. A newer structure triggers refusal and operator email while the older copy stays available. Lane B owns the rule, checker and guide. All seven PRs precede switch-on. D763 signing precedes the first real restaurant. No AWS or deployment.
