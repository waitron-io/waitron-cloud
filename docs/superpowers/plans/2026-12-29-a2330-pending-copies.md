# A2330 part 2 · Keep deletion open while a copy can still arrive

## Reuse search

- `rg -n 'publish|publicationSession|pinSchedule|destroyOrdered|cleanupOne' packages/backups/src/catalogue.ts` — **extend** the two short transactions at lines 847–881, the existing owner order and monthly selection. **Use unchanged** the per-capture lock and committed schedule.
- `rg -n 'copyMonthly|removeMonthly|destroyOrdered' packages/backups` — **use** `destroy.ts` for conditional copying, version listing and checked removal, and `worker.ts:75–100` for retries. **Do not use** the worker’s in-memory skip list as the note because it disappears on restart.
- `git show --stat 6b254dba3` and `rg -n 'paris_month|paris_only' packages/registration/test` — **extend** the existing backup record and migration checks. Leave `paris_month` exclusively for confirmed copies.
- Read `docs/authenticated-captures.md:142–154,229–259`, the integration contract and Lane H’s `receipts/a2330/cloud11/slow-publish.log`. The local 512 MiB write blocked all three operations for ten seconds.


One Cloud pull request after #1848. Lane H watcher, 29 December 00:56 and 01:33. An owner can download and order deletion during an ordinary upload. A pending monthly copy stays accountable through a lost reply, failed removal and worker restart. Keep the order open until removal finishes.

**Limits.** A lost response before bytes arrive cannot distinguish a delayed copy from one that will never arrive. An empty listing or elapsed timeout cannot settle that uncertainty. Keep the order open, retry inspection and verify the overdue warning (docs/authenticated-captures.md:299–305). This can leave an order pending indefinitely. Keep weekly and monthly activation off. No AWS, spending, database deletion, increased size limit, new job, portal change, checker changes or general storage sweep.

## Test-first steps by layer

For each step, run the named test first, confirm the expected failure, make the smallest change and rerun it. Use local PostgreSQL and synthetic storage, one file at a time.

1. **Persistence — “Upgrading leaves existing backups without a pending transfer.”** Add migration 147 with a nullable `paris_transfer` field on `backup_points`, restricted to `pending` and `seen`. The existing object key names the intended file. Register the migration and extend every count, history and preserved-row assertion below.
2. **Worker — “A late Paris file survives a lost reply only until removal succeeds.”** Extend `worker.test.ts` with a paused copy, an owner order, an initially empty Paris listing, a late arrival, refused removal and a fresh worker. Assert the note commits before copying, `deleted_at` stays empty through failure, another order proceeds, and retry removes every version and the incoming upload. Include restart after storage succeeds but before completion commits.
3. **Catalogue — “An uncertain copy cannot finish deletion or ordinary expiry.”** Commit `pending` during selection. Preserve it across ambiguous failures. Recheck the order after transfer and on each retention pass. Commit `seen` when arrival is established, before removal, so interruption after removal is recoverable. Reuse checked destruction and clear the note with completion. Without an order, retain conditional retry and checked monthly confirmation. Preserve the existing missing-source, renewal and deletion-race tests.
4. **Publication and account routes — “A slow ordinary 512 MiB publication leaves the venue available.”** Repeat the measured 16-second delayed write once locally and use a release signal in the committed test with the account server’s database timeouts. Before release, require a successful reservation, complete owner export (200) and deletion (204) of existing copies. Finish cleanup and assert nothing remains for the ordered copy. Share the two-transaction publication path, keeping ordinary admission, size, staging and retry behaviour. Recheck authority, capture, storage destination and metadata before insertion. Extend the existing publication tests for revocation during transfer.
5. Update the three documents below with the local evidence, unresolved lost-response limit and activation restriction.

**Estimate** — 110–180 added product lines and 180–260 added test lines, including migration checks.

```
Land-check:
product: 110-180
tests: 180-260
files:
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