## Reuse search

`git show --stat f664b5454` and `rg -n 'openAction|requireActionProof|accountActionProofScreen|downloadProof|renewProof' apps/portal/src` traced #1867 and all four callers. `rg -n 'actionProofCode|action-proof-heading|\.action-proof|proof_required' apps/portal/test` found the checks that depend on today's screens.

Use #1867’s `openAction` and `proveInWindow` with `proof: 'enrolled'` for each press. Extend the window for a paused transfer. Retire the separate panel here because it loses the original press on three pages. Leave operators, enrolment, /connect-box, recovery replacement, deletion and server permissions alone.

**Current design.** Use [Asking for the code](../specs/2026-12-28-portal-layout-design.md#asking-for-the-code) (owner, 28 December) and Lane P’s d812-verify drawing with the owner’s 29 December changes over the older board. The watcher assigned these pages at 19:51 on 29 December.

**Pieces used.** Keep the modal, field, buttons, red action row and keyboard return in `action-window.ts`, the payment example in `app.ts`, existing warnings in the screens below and English and Spanish in `locale.ts`. A recent check skips verification. Otherwise open the passkey immediately where available, with retry and the existing app or recovery code choice. Never offer email.

## Four customer actions

In `apps/portal/src/app.ts` and the files below, finish each action once after verification. First see the relevant browser test fail in `apps/portal/test`, then make it pass. Keep the same account, page and choice through the check. Closing forgets the code.

1. **End test backups.** Today you verify, press Schedule again and confirm. In `screens.ts`, `billing-screen.ts` and `billing-controller.ts`, confirm the venue, UTC dates and finality warning first, then verify and schedule. Keep the reread after a lost reply. Billing browser tests cover cancellation and expiry, billing methods cover email refusal and payment setup, and account fencing covers a venue change.
2. **Connect or replace a box.** Approve or Replace needs a second press today. Keep inspection, selection and warnings in `pairing-screen.ts`. Continue for the same request, business and old installation only. Keep the final confirmation on the box. Pairing choice and replacement tests check one exact approval. Retain the lost-reply case without a second write.
3. **Approve recovery.** Both first and renewed approval wait for another press. In `recovery-screen.ts` verify after both acknowledgements. Recheck request, venue, source, point, acknowledgements and expiry before `RecoveryController.approve()`. Keep its inspection after an uncertain reply. The recovery action proof tests check both bodies and no write on cancellation or a changed choice.
4. **Download.** Today page callbacks resume the selected file. In `backup-screen.ts` and `backup-controller.ts` keep the failed-copy warning first, deadlines and key name. Bind the check to the venue, list, backup and file. Release the window as transfer starts. Replace the global callbacks in `app.ts`. When the worker asks again, show “Download paused” with the same verification step. Only this transfer’s check escapes cancellation at `action-window.ts:134`. Cancel stops it. Success resumes at the refused byte. Keep the worker’s stop on repeated refusal there. Backup browser tests check saved bytes, resume, cancellation, an unrelated check and deadlines. List, dates and deletion cases retain warning order, focus and code clearing.

Build the portal and run the named files below serially, plus accessibility and sign-in-session-race. Typecheck. Update guides and backlog. Inspect all four and the pause at 390 and 1280 in both languages and themes. Lane P reads pictures before push. Two Claude reviews and one read of fixes. List changed checks in the PR.

Land-check:
product: 160-320
tests: 260-480
files:
- apps/portal/src/action-window.ts
- apps/portal/src/app.ts
- apps/portal/src/backup-controller.ts
- apps/portal/src/backup-screen.ts
- apps/portal/src/billing-controller.ts
- apps/portal/src/billing-screen.ts
- apps/portal/src/locale.ts
- apps/portal/src/pairing-screen.ts
- apps/portal/src/recovery-screen.ts
- apps/portal/src/screens.ts
- apps/portal/src/styles.css
- apps/portal/test/action-window-browser.test.ts
- apps/portal/test/backup-browser.test.ts
- apps/portal/test/backup-delete-browser.test.ts
- apps/portal/test/backup-list-browser.test.ts
- apps/portal/test/billing-account-fencing.test.ts
- apps/portal/test/billing-browser.test.ts
- apps/portal/test/billing-methods-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/pairing-choice-browser.test.ts
- apps/portal/test/pairing-replacement-browser.test.ts
- apps/portal/test/recovery-action-proof-browser.test.ts
- apps/portal/test/red-line-browser.test.ts
- docs/backlog.md
- docs/local-backups.md
- docs/local-pairing.md
- docs/test-cloud.md
- docs/superpowers/plans/2026-12-29-d812-portal-verification.md