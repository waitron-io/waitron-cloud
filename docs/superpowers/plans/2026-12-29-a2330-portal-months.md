# A2330 · Approve recovery when only monthly backups remain

## Reuse search

- `rg -n 'snapshotCheck|deferredMonths|approvalCopy' packages/backups` — extend `recovery.ts:303–306,628–653`. Both inspection and approval during a live storage outage currently look only for checked copies. Reuse `deferredMonths` (202–219) and the eligibility rules in `select` (499–510).
- `rg -n 'snapshotCheck|hasCheckedSnapshot' apps/portal/src` — inspection and the backup list arrive independently. `recovery-controller.ts:55` selects the restaurant when inspection finishes. `app.ts:204–214` can clear that selection when the list arrives without a checked copy. `recovery-screen.ts:19–25` also gates approval.

## Current design

Keep **Recover a Cloud backup** in Waitron `DESIGN.md:2362–2369`. One approval, cleared by the watcher on 27 December. Wording reviewed by lane P on 27–28 December. No owner drawing for this portal page.

Lane H watcher, `questions.md`, A2330, 29 December 03:51 — “Then its own small pull request in the portal, before weekly and monthly are ever switched on: a recovery can be approved when only months that can be checked are left, also while live storage is down; the page says they are not checked yet, never "no backups". Pictures to lane P. Write this order into part 5’s switch-on conditions.”

## Pieces used

In `apps/portal/src/recovery-screen.ts`, keep the restaurant selector, two confirmations, identity check, approval button and existing outage warning before and after approval. Reuse `recoveryBeforeApproval` from `apps/portal/src/locale.ts` for the loss warning. The replacement box chooses the month and requests its check. Keep `recovery-request.ts:63–73`, the signed selection and the read permission checks unchanged.

## One Cloud pull request after #1854

For each step, run the focused test first, observe the expected failure, make the smallest change and rerun.

- [ ] **Inspection and approval.** In `continuous-recovery.test.ts`, use `liveFixture` and the Paris-only setup from `recovery-v2.test.ts:387–389`. Test “only monthly backups remain” with and without a live storage outage. In `recovery.ts`, share the scheduled availability check between `snapshotCheck` and `approvalCopy`. Prefer live, then checked, then a new `months` status for an unchecked, checking or retryable failed month. Exclude damaged months. Preserve `liveUnavailable: true` during an outage and refuse the outage fallback when nothing qualifies. Check repeat approval preserves expiry. With only damaged months (recovery-v2.test.ts:521–542), expect none normally and unavailable with approval refused during an outage.
- [ ] **Portal.** Extend `SnapshotCheck` and `validRecoveryView` in `recovery-types.ts`, allowing the warning only for `checked` or `months`. In `recovery-controller.ts` and `app.ts`, treat matching `months` like `live` for restaurant selection in either arrival order. In `recovery-screen.ts`, allow approval without a default copy. Use `recoveryBeforeApproval` for months even without an outage and `recoveryBackupLoss` after approval while awaiting snapshot choice. Extend the live refusal at recovery-controller.ts:88 to months. In `locale.ts`, add “Monthly backups haven’t been checked for this box yet.” / “Las copias mensuales aún no se han comprobado para este servidor.” Show neither the empty nor checked message. Keep `defaultPointId` for verified copies only.
- [ ] **Browser proof.** Extend `recovery-snapshot-approval-browser.test.ts:101–202`. Use a monthly row with `defaultPointId: null`. Pair one reply order with each language and outage state. Check neither `noBackups` nor `recoveryNoCheckedSnapshots` appears. Exercise one 503 followed by inspection still awaiting approval, a visible refusal and a retry. Check the loss warning after success in both languages. Check both confirmations and successful approval with `source: 'snapshot'`, `venueId` and no `pointId`. Refresh to genuinely empty and check approval disappears. Preserve the existing no-grant test in `packages/account-http/test/recovery-v2.test.ts:284`.
- [ ] Build the portal and run the named files separately, headless, one run at a time. Use `--maxWorkers=2` where supported and `--test-concurrency=1` for Node’s test runner. Keep the full picture matrix outside the tests. Send lane P before and after approval pictures in English and Spanish in both themes at 390 and 1280. Update the integration contract (62–76) and backlog (443–444) with local results. Keep weekly and monthly copying off. Retain the part 5 condition in the backlog and rollout notes. Deploy the worker first, then the portal and server changes before either schedule starts. No live Cloud, Amazon, spending, desktop programs or database deletion.

```
Land-check:
product: 35-90
tests: 65-130
files:
- docs/superpowers/plans/2026-12-29-a2330-portal-months.md
- packages/backups/src/recovery.ts
- packages/backups/test/continuous-recovery.test.ts
- apps/portal/src/recovery-types.ts
- apps/portal/src/recovery-controller.ts
- apps/portal/src/app.ts
- apps/portal/src/recovery-screen.ts
- apps/portal/src/locale.ts
- apps/portal/test/recovery-snapshot-approval-browser.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
```
