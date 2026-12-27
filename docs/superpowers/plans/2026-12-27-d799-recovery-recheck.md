# D799 · Keep recovery open when the same copy passes again

## Reuse search

Base #1809 (`1720dc50f`). D798’s local walk “A second recovery within the first hour” recorded 410 on the original link and even after Close succeeded.

- `git show -s 121d162ed` explains why #307 required the exact approved check before releasing keys or replacing a box. It ruled out stale or uncertain evidence. Waitron compares the saved request digest (`apps/server/src/cloud-recovery-v2.ts:166`, `cloud-recovery.ts:629`). Substituting a later pass changes it.
- `rg -n 'snapshotBinding|verification_attempt_id|takesCopyCheckedBy' packages/backups/src` traced approval, selection, delivery and replacement to `recovery.ts:192–201` (`replacement.ts:40,72,121`). Extend that one check. Reuse migration 043’s saved attempts and current verdict (lines 140–164,195–234) and `recovery-v2.ts:17` for compatibility.
- `packages/account-http/src/recovery.ts:56` inspects replacement after closing. The portal accepts a closed operation without replacement details (`apps/portal/src/recovery-types.ts:64–65`).

## First see the failures

Use `verifyPointFixture`. Keep all four second-pass cases and the four changed-copy refusals. Name the seven second-pass changes and both pending Close cases under **Changed test checks** in the PR.

- [x] **backups** `recovery-qualification.test.ts:32,77` · “all snapshot access rechecks new-success” allows info, read and restored with original evidence. “replacement cannot silently adopt a newer success” completes with the saved check unchanged.
- [x] **account-http** `recovery-qualification.test.ts:13,35` · “grant wait rechecks new-success” and “already unqualified new-success” each return 200, one grant, the chosen key and original evidence. Preserve all four refusals when the copy changes, even with identical bytes (`recovery-v2.test.ts:253`).
- [x] **backups** `recovery-v2.test.ts:209,308,389` · “owner replay” keeps the approved evidence. In “an explicit selection”, allow read after a second pass. Keep the successful explicit refresh before download in a separate run. After read, selecting the same copy returns the fixed evidence and expiry. At line 323 read the newly chosen copy with its saved evidence after another pass. Test “a new incompatible pass releases no key” alongside a compatible checker change.
- [x] **account-http** `venue-service-replacement.test.ts` · “Close reports closed after a second check passed” checks inspection after replacement preparation, Close and immediate approval of another recovery. “Close reports closed after a second check failed” still requires inspection to refuse.

Run both first. Expect same-copy refusals or changed evidence and 410 on Close. Rerun after the fix. Require every case to pass.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test --test-concurrency=1 test/recovery-qualification.test.ts test/recovery-v2.test.ts test/recovery-request.test.ts test/recovery-older-checker.test.ts test/replacement.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test --test-concurrency=1 test/recovery-qualification.test.ts test/recovery-v2.test.ts test/venue-service-replacement.test.ts
```

## Apply the watcher’s 21:35 rule

- [x] In backups `recovery.ts`, join the saved pass and current check for the same point in `snapshotBinding`. Keep `FROM backup_point_qualification` for the lock test at `recovery-qualification.test.ts:153`. Require matching copy metadata, current verified status and box compatibility with both checks. Return only the saved evidence. Preserve explicit selection before download as documented in the integration contract at lines 1524–1528. Keep every check after waits and every refusal for failed, missing, deleting or incompatible copies.
- [x] Before Close in account-http `recovery.ts`, inspect replacement, treating only `backup.unavailable` as absent. Return the closed operation from the authorised update in `BackupRecovery.close`. Reply with it in the checked request view without another read. Preserve completed registration (`replacement.test.ts:306`). Return null for pending replacements on Close for both sources (`venue-service-replacement.test.ts:84`). The portal accepts pending only while restored (`recovery-types.ts:43`). Also omit pending replacements when inspecting a closed recovery.
- [x] Correct the retry advice in `docs/waitron-integration-contract.md:1524–1556` and record local results in `docs/backlog.md:165`. No migration, Waitron, portal, continuous copy verification, expiry or deployment changes. Allow up to 60 product and 220 test lines.

## As built on 27 December

The watcher cleared Close and reload at 21:43. Both omit a pending replacement
after closure. The HTTP cases use the existing fixture in `venue-service-replacement.test.ts`.
Two callbacks in `recovery-request.test.ts` await Close and discard its result.
The checker and test Cloud guides describe when the box can resume.
The focused PostgreSQL runs passed 156 backup and 67 account tests.

Land-check:
product: 1-60
tests: 1-220
files:
- packages/backups/src/recovery.ts
- packages/account-http/src/recovery.ts
- packages/backups/test/recovery-qualification.test.ts
- packages/backups/test/recovery-v2.test.ts
- packages/account-http/test/recovery-qualification.test.ts
- packages/backups/test/recovery-request.test.ts
- docs/backup-verifier-containment.md
- docs/test-cloud.md
- packages/account-http/test/venue-service-replacement.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d799-recovery-recheck.md
