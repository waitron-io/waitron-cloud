# A2330 part 2 · Keep deletion open while a copy can still arrive

## Reuse search

- `rg -n 'publish|publicationSession|pinSchedule|destroyOrdered|cleanupOne' packages/backups/src/catalogue.ts` — **extend** the two short transactions at lines 847–881, the existing owner order and monthly selection. **Use unchanged** the per-capture lock and committed schedule.
- `rg -n 'copyMonthly|removeMonthly|destroyOrdered' packages/backups` — **use** `destroy.ts` for conditional copying, version listing and checked removal, and `worker.ts:75–100` for retries. **Do not use** the worker’s in-memory skip list as the note because it disappears on restart.
- `git show --stat 6b254dba3` and `rg -n 'paris_month|paris_only' packages/registration/test` — **extend** the existing backup record and migration checks. Leave `paris_month` exclusively for confirmed copies.
- Read `docs/authenticated-captures.md:142–154,229–259`, the integration contract and Lane H’s `receipts/a2330/cloud11/slow-publish.log`. The local 512 MiB write blocked all three operations for ten seconds.

## What the owner gets

One Cloud PR after #1848, requested by the watcher on 29 December at 00:56 and 01:33. During an ordinary upload, an owner can download and delete listed backups. An order for a monthly copy survives a lost reply, failed removal and worker restart.

**Watcher decision, 29 December 01:42.** Record the start time before sending. Inspect uncertain writes on each pass. After 24 hours of empty results, finish deletion and keep the address for one more check after seven days. Remove and report late arrivals. Test both deadlines and a restart. The 24 hours are our choice. At 02:05 the watcher also cleared a retry after 24 hours of empty checks without an order. Keep the final check after deletion even when the retry succeeds. Keep weekly and monthly service off. No Amazon access, spending, database deletion, cap change, new job, portal change, checker work or general sweep.

## Test first, one file at a time with local PostgreSQL and imitation storage

For each case observe the failure, make the smallest change and rerun. Estimates include migration checks.

1. **Ordinary publication.** In account-http’s backups test hold a 512 MiB write open until a reservation, owner download (200, check bytes) and deletion order (204) for listed files succeed under server timeouts. Drain cleanup and check all copies of the ordered file are gone. Repeat the 16-second delay once locally. Share the two transactions around storage. Keep ordinary admission, staging limits, committed schedule and two writes on retry (`venue-service-backups.test.ts:380`). Only test-venue mode checks permission revisions and reuses a stored file. Test production-mode success and revocation before commit. Recheck authority, capture, destination and metadata. Refresh the reviewed reader digest. Watcher 02:08 and 02:10: mark a newly created file on definite refusal, expire the capture and let the worker recheck the mark and missing record under lock before removal. Preserve existing records and uncertain commits.
2. **Transfer.** Migration 147 adds nullable `backup_points.paris_transfer` (pending or seen) beside the existing key. Extend migration history and old-row checks. After checking the adapter and renewing the claim, commit pending before sending. Test in destroy.test.ts that unsent and definite refusal allow retry, arrival survives receipt failure, and unknown outcomes stay pending. Disable hidden copy retries. Wait for the 24-hour cutoff before retrying an uncertain write. Inspect for arrival on retention passes, verify before monthly confirmation and commit seen before removal.
3. **Deletion.** Guard destroyOrdered, final cleanupOne and #unmark. Replace cleanup after completion with checked removal before completion. Clear the note with completion only. In worker.test.ts revise before/lost at line 462 to assert pending then retry, retaining both absence checks. Exercise an empty listing, another pass without resending, another order progressing, late arrival, failed removal and restart even after removal before commit. Check every version and incoming file. Preserve missing-source and renewal checks. Report copy_on_its_way with copyId through the worker’s skip and retry path. Check the existing 24-hour alarm. Document the first-error limit, local evidence and activation hold.
**Estimate** — 110–200 added product lines and 180–290 added test lines, including migration checks.

```
Land-check:
product: 110-200
tests: 180-290
files:
- docs/superpowers/plans/2026-12-29-a2330-pending-copies.md
- packages/backups/src/destroy.ts
- packages/backups/test/destroy.test.ts
- packages/account-http/test/backup-alarm.test.ts
- scripts/ci-package-readers.mjs
- packages/backups/src/catalogue.ts
- packages/backups/test/worker.test.ts
- packages/backups/test/venue-service-backups.test.ts
- packages/account-http/test/backups.test.ts
- packages/registration/migrations/147_pending_monthly_copy.sql
- packages/registration/src/migrate.ts
- packages/registration/test/fixtures/allowance-schema.ts
- packages/registration/test/*.test.ts
- packages/translation/test/result-storage-upgrade.test.ts
- docs/authenticated-captures.md
- docs/waitron-integration-contract.md
- docs/backlog.md
```
