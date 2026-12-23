# D756 · Return to Waitron after first Cloud sign-in

## Reuse search

`rg 'setupPairing|actionProof|wentLive|clipboard|saveBackupBlob|cooldown'` in portal, account-http and registration. Keep the original tab’s return (`links.ts:64–99`, `app.ts:716–774`). The tab clock starts on arrival. Only the box can sign a status request (`account-http/src/pairing.ts:61–118`).

**Current design.** Cloud lacks DESIGN.md. Waitron DESIGN.md lists no matching portal drawing or spec. Use main `1643c51eb` and A2297 B10/B12/B13/B14. Get owner approval of a drawing before changing the look.

**Pieces used.** `screens.ts` card, notices, inputs, buttons and `wt-form-actions` refusal line. Keep `account-action-proof-screen.ts` verification, `passkey-screen.ts` choice and `authenticator-screen.ts` QR and list. Extend `page-parts.ts:46` for countdown (`1:05`, Waitron Durations, 7 Dec).

## One Cloud PR · three hours · English and Spanish · outside the pilot

- **B3, findings 5/7/8.** App target **11 → 10 steps**, still three emails and three password entries. Combine steps 6–7 as **Verify and send setup code**. Send once after confirmed sign-in. Retry manually. **Set up authenticator** explains verification, focuses it and resumes like passkey setup on the same page and account (`app.ts:875–939`). Explain email first. The passkey path needs two password entries. Say “passkey” in Spanish. Download all ten codes on demand via `saveBackupBlob` (`backup-database-download.ts:81`). No clipboard, automatic saving or retrieval.
- **After signup** lead with “If you started in Waitron, sign in on the original tab” / «Si empezaste en Waitron, inicia sesión en la pestaña original». Keep ordinary sign-in. Never relay credentials between tabs.
- **Ten minutes from signed start.** Show time left throughout setup via rate-limited same-origin `POST /api/account/pairing/time`. Match enabled mode, request, state and challenge. Return seconds only. Refresh on reload and return. Keep Back to Waitron at expiry. No extension or approval.
- **D5, 9 → 8.** Show verification after inspection, saving the first Approve tap (`app.ts:571–581`). Keep both codes, explicit approval and box confirmation (`connection-proof.ts:11–32`). **HF11** keeps 403. Add `wentLive` only for valid code, authorised owner, matching organisation/business and test request against a live venue (`registration/src/pairing.ts:60–64,193–204`, `account-http/src/installations.ts:26`). “This venue is already live.” / «Este local ya está en producción». Otherwise stay generic.

**Open for watcher.** Ask the owner before dropping any password or code. Recommend keeping all under [D608](../specs/2026-11-07-cloud-single-owner-lifecycle-design.md). Signup verifies email and screens the password without signing in (`signup.ts:69–105`). Password plus email checks the new browser (`password-login.ts:81–98`). A separate one-use code permits security changes in that session (`account-action-proof.ts:80–107`). Activation consumes the app code and ends every session (`authenticator-factor.ts:152–174`). Returning requires fresh passkey sign-in or password plus unused app/recovery code. Keep session, credential and security revision checks, forgery protection, fixed return address and one-use 60-second code checked against the box’s secret (`setup-pairing.ts:195–229,266–287`).

**Box only.** Watcher to agree a signed availability signal before Waitron hides plan details or emergency start. A 503 can be temporary (`billing-display.ts:21`). No emergency display route found in `account-http/src/app.ts`.

**Focused tests first.** HTTP `pairing.test.ts` checks deadline, mismatch, cancellation, replay and owner isolation. Build portal. `pairing-browser` counts B3, checks expiry and fresh return. `pairing-choice-browser` checks D5/HF11. `authenticator-browser` checks download and clearing. Mask secrets. Both languages/themes at 390/1280. Lane P then owner. After green CI, report READY TO LAND (Cloud) to watcher. No landing request.

```text
Land-check:
product: 120-210
tests: 120-220
files:
- apps/portal/src/app.ts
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
- docs/authenticator-app.md
- docs/local-pairing.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d756-cloud-first-sign-in.md
```
