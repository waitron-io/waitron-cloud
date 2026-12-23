# D756 · Return to Waitron after first Cloud sign-in

## Reuse search

`rg 'setupPairing|actionProof|wentLive|clipboard|saveBackupBlob|cooldown'` in portal, account-http and registration. Keep the original tab’s return (`links.ts:64–99`, `app.ts:716–774`). The tab clock starts on arrival. Only the box can sign a status request (`account-http/src/pairing.ts:61–118`).

**Current design.** Cloud lacks DESIGN.md. Waitron DESIGN.md lists no matching portal drawing or spec. Use main `1643c51eb` and A2297 B10/B12/B13/B14. The proposed phone drawing is in lane E receipts/d756/drawing.md. Get owner approval before changing the look.

**Pieces used.** `screens.ts` card, notices, inputs, buttons and `wt-form-actions` refusal line. Keep `account-action-proof-screen.ts` verification, `passkey-screen.ts` choice and `authenticator-screen.ts` QR and list. Extend `page-parts.ts:46` for countdown (`1:05`, Waitron Durations, 7 Dec).

## One Cloud PR · three hours · English and Spanish · outside the pilot

- **B3, findings 5/7/8.** App target **11 → 10 steps**, still three emails and three password entries. For setup email challenges with rememberBrowserAllowed only, combine steps 6–7 as **Verify code** / **Verificar código**. Only the separate send tap goes. It requested mail and proved nothing. Send once after confirmed sign-in to the same account with email verification available. Retry manually. **Set up authenticator** explains verification, focuses it and resumes like passkey setup on the same page and account (`app.ts:875–939`). Explain email first. Lead with passkey enrolment where supported to avoid installing an app and typing the third password. Keep “llave de acceso” pending a shared wording decision. Download all ten codes on demand via `saveBackupBlob` (`backup-database-download.ts:81`). Keep manual selection. An explicit download lets the owner choose to keep a sensitive file without putting codes on the shared clipboard.
- **After signup** lead with “If you started in Waitron, go back to the tab where you left off.” / «Si empezaste en Waitron, vuelve a la pestaña donde lo dejaste.». Keep ordinary sign-in. Never relay credentials between tabs.
- **Phone preview, awaiting owner review.** On the original tab during box setup, omit the spam reminder and daily registration email limit text. Keep the sending limit. Use the existing change-address label and prefill the sign-in email. Show the passkey first above the app, both full width. **Back** / **Volver** cancels only authenticator setup and returns to that choice with the connection intact. **Cancel and return to Waitron** ends the connection and signs out on the protection page.
- **Ten minutes from signed start.** Show time left throughout setup via rate-limited same-origin `POST /api/account/pairing/time`. Match enabled mode, request, state and challenge. Return seconds only. Refresh on reload and return. Use a quiet timer with a single expiry announcement. Distinguish the sign-in code’s own expiry. Keep Back to Waitron at expiry. No extension or approval.
- **D5 stays at nine steps** including the warning and explicit approval. **HF11** keeps 403. Add `wentLive` only for valid code, authorised owner, matching organisation/business and test request against a live venue (`registration/src/pairing.ts:60–64,193–204`, `account-http/src/installations.ts:26`). “This venue is already live.” / «Este local ya está en vivo.». Check at approval where the business is known. Otherwise stay generic.

**Removal choices for the watcher.** Signup verifies email and screens the password without signing in (`signup.ts:69–105`). Keep password entry 2 so a signup link grants no session. The login email checks the new browser (`password-login.ts:81–98`). A separate one-use code permits security changes in that session. Counting ordinary login would reverse D631 line 37 (`account-action-proof.ts:80–107`). Activation consumes the app code and ends every session (`authenticator-factor.ts:152–174`). Returning requires fresh passkey sign-in or password plus unused app/recovery code. Keep session, credential and security revision checks, forgery protection, fixed return address and one-use 60-second code checked against the box’s secret (`setup-pairing.ts:195–229,266–287`).

**Excluded by the watcher on 23 December at 17:22.** An unchecked 30-day Remember option at signup would replace the new-browser email with the verified link in that same browser only. Another browser still needs the code. This changes shared-device trust. #1364 (`2af67c849`, account-only signup plan line 19) removed it. `signup.ts:69–72` returns only the account ID and `sign-in-check-browser.test.ts:47–54` requires no cookie.

**Outside this Cloud PR.** Both failing cards remain. Ask the watcher to assign the Waitron change and settle how Cloud reports service availability. A 503 can be temporary (`billing-display.ts:21`). No emergency display route found in `account-http/src/app.ts`.

**Focused tests first.** HTTP `pairing.test.ts` checks deadline, mismatch and cancellation. Registration `pairing.test.ts` distinguishes live, wrong business and non-owner. Build portal. `pairing-browser` counts B3, checks expiry and fresh return. `pairing-choice-browser` checks D5/HF11. `authenticator-browser` checks download and clearing. Mask secrets. Both languages/themes at 390/1280. Lane P then owner. After green CI, report READY TO LAND (Cloud) to watcher. No landing request.

```text
Land-check:
product: 120-210
tests: 120-220
files:
- apps/portal/src/app.ts
- apps/portal/src/authenticator-controller.ts
- apps/portal/src/api.ts
- apps/portal/src/screens.ts
- apps/portal/src/locale.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/authenticator-screen.ts
- apps/portal/src/account-action-proof-screen.ts
- apps/portal/src/pairing-controller.ts
- apps/portal/test/pairing-browser.test.ts
- apps/portal/test/pairing-choice-browser.test.ts
- apps/portal/test/authenticator-browser.test.ts
- packages/account-http/src/pairing.ts
- packages/account-http/test/pairing.test.ts
- packages/registration/src/setup-pairing.ts
- packages/registration/src/pairing.ts
- packages/registration/src/index.ts
- packages/registration/test/pairing.test.ts
- docs/authenticator-app.md
- docs/local-pairing.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d756-cloud-first-sign-in.md
```
