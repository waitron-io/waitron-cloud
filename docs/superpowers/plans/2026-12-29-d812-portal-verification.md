## Reuse search

`git show --stat f664b5454` and `rg -n 'openAction|requireActionProof|accountActionProofScreen|downloadProof|renewProof' apps/portal/src` traced #1867 and all four callers. `rg -n 'actionProofCode|action-proof-heading|\.action-proof|proof_required' apps/portal/test` found the checks that depend on today's screens.

Use #1867’s `openAction` and `proveInWindow` with `proof: 'enrolled'` for each press. Keep a paused transfer in its file row. Retire the separate panel here because it loses the original press on three pages. Leave operators, enrolment, /connect-box, recovery replacement, deletion and server permissions alone.

**Current design.** Use [Asking for the code](../specs/2026-12-28-portal-layout-design.md#asking-for-the-code) (owner, 28 December) and Lane P’s d812-verify drawing with the owner’s 29 December changes over the older board. The watcher extended this pattern to the four actions on 29 December at 19:51. The spec excludes billing pages and does not list connect or recover here.

**Pieces used.** Keep the modal, field, buttons, red action row and keyboard return in `action-window.ts`, the payment example in `app.ts`, existing warnings in the screens below and English and Spanish in `locale.ts`. A recent check skips verification. Otherwise open the passkey immediately where available, with retry and the existing app or recovery code choice. Never offer email.

## Four customer actions

In `apps/portal/src/app.ts` and the files below, finish each action once after verification. First see the relevant browser test fail in `apps/portal/test`, then make it pass. Keep the same account, page and choice through the check. Closing forgets the code.

1. **End test backups.** Today you verify, press Schedule again and confirm. In `screens.ts`, `billing-screen.ts` and `billing-controller.ts`, confirm the venue, UTC dates and finality warning first, then verify and schedule. Keep the reread after a lost reply. Billing browser tests cover cancellation and expiry, billing methods cover email refusal and payment setup, and account fencing covers a venue change.
2. **Connect or replace a box.** Approve or Replace needs a second press today. Keep inspection, selection and warnings in `pairing-screen.ts`. Continue for the same request, business and old installation only. Keep the final confirmation on the box. Pairing choice and replacement tests check one exact approval. Retain the lost-reply case without a second write.
3. **Approve recovery.** Both first and renewed approval wait for another press. In `recovery-screen.ts` verify after both acknowledgements. Recheck request, venue, source, point, acknowledgements and expiry before `RecoveryController.approve()`. Keep its inspection after an uncertain reply. The recovery action proof tests check both bodies and no write on cancellation or a changed choice.
4. **Download.** Today page callbacks resume the file. Replace `pendingDownload` and `resumeDownloadProof` with one enrolled request in `backup-screen.ts` and `backup-controller.ts`. Ask first in that request only for a failed copy. Keep the venue, list, backup, file, deadline and key name. Close as transfer starts.
   - When the worker needs another check, show Download paused, Cancel download and Continue in the file row. Continue opens `openAction` with `ask:false, proof:"enrolled"`. Its `run` resumes at the refused byte. Remove the automatic cancellation in `action-window.ts`. Closing the check leaves the transfer paused. Cancel download, choosing another file, reloading the list or leaving the venue stops it. Cloud also closes the held copy after ten minutes without a read (`packages/backups/src/catalogue.ts:500–509`). Test Continue after that pause with HTTP 410 (`catalogue.ts:586`, `packages/account-http/src/backups.ts:144`). Show the continuation failure beside an available Download button and check that a new download can start.
   - On final refusal (including initial export or the same byte twice), clear `downloadProof`. Show the reason beside Download, link to Account security for enrolment and check afresh on retry. Backup browser tests cover saved bytes, resuming at the refused byte, staying paused after closing the check, Continue after Back and return, row cancellation and retry. Preserve the transport test’s enrolment event and reason, replacing the panel flag assertion with the available row and link in the browser.

For 1–3 return `proof` for `billingBackupProof`, `actionProofUnavailable` and `recoveryProofRequired` respectively. After a reread replaces the choice, finish the window and focus the page error. Remove those four panel calls, their error clearing, “choose again” wording and the old prepare/cancel backup confirmation state.

Remove four backlog rows and correct the separate-check claim and billing methods test. Update guides. Build, typecheck and run the listed tests serially plus pairing (browser, refusal, retry clock, whitespace), recovery (snapshot approval, select, guidance, scope server), backup deletion controller, worker, accessibility and sign-in-session-race. Inspect all four and the pause at 390 and 1280 in both languages and themes. Lane P before push, two Claude reviews and one read of fixes. List changed checks in the PR.

Build 1–3 first, then Download. If Download still fails at three hours, open the pull request for 1–3 only. Keep the download panel and its backlog row, narrow the file list and estimates below and finish Download separately.

## Words reviewed by Lane P on 29 December

| English | Spanish |
| --- | --- |
| Verify it’s you to schedule the end of test backups | Verifica que eres tú para programar el fin de las copias de prueba |
| Verify it’s you to approve this venue | Verifica que eres tú para aprobar este local |
| Verify it’s you to replace the box | Verifica que eres tú para sustituir el servidor |
| Verify it’s you to authorise recovery | Verifica que eres tú para autorizar la recuperación |
| Verify it’s you to download the backup | Verifica que eres tú para descargar la copia de seguridad |
| Verify it’s you to download the database | Verifica que eres tú para descargar la base de datos |
| Verify it’s you to download the backup manifest | Verifica que eres tú para descargar el manifiesto de la copia |
| Verify it’s you to continue the download | Verifica que eres tú para continuar la descarga |
| Download paused | Descarga en pausa |
| Cancel download · Continue | Cancelar descarga · Continuar |
| The download could not be continued. | No se ha podido continuar la descarga. |
| Your identity could not be verified. | No se ha podido verificar tu identidad. |

Land-check:
product: 160-320
tests: 260-480
files:
- apps/portal/src/account-action-proof-screen.ts
- apps/portal/src/installation-screen.ts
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
- apps/portal/test/backup-transport-boundary.test.ts
- apps/portal/test/billing-account-fencing.test.ts
- apps/portal/test/billing-browser.test.ts
- apps/portal/test/billing-methods-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/pairing-choice-browser.test.ts
- apps/portal/test/pairing-replacement-browser.test.ts
- apps/portal/test/recovery-guidance-browser.test.ts
- apps/portal/test/recovery-action-proof-browser.test.ts
- apps/portal/test/red-line-browser.test.ts
- docs/backlog.md
- docs/local-backups.md
- docs/local-pairing.md
- docs/test-cloud.md
- docs/superpowers/plans/2026-12-29-d812-portal-verification.md
