# D691 · A way forward after a Cloud portal refusal

Lane G’s queue assigns the Cloud parts of R2 and R3. Explain what happened, what each choice does and which sign-in you need, as required by Waitron `CLAUDE.md` §3. [Cloud audit](../../refusal-self-service-audit.md) · [D254 backlog](../../backlog.md#a-way-forward-after-every-refusal-d254)

Three independently usable slices. Get Claude’s plan review and watcher clearance for each, then start with a failing behaviour test. Keep existing checks and get two Claude run-it reviews per PR. Build the portal and inspect English and Spanish, light and dark, at 390 and 1280 pixels. Update the audit and remove the completed text from the backlog in each PR.

## 1 · Explain an unreadable request (R2, 2 hours, 45–80 code lines, 70–115 test lines)

You can tell when Cloud could not read a submission and use the action already on screen. Get watcher clearance for feedback on the D254 account forms where a plain 400 blames the input or hides the next step. The normal portal builds valid JSON with `JSON.stringify`.

In `packages/account-http/src/app.ts`, reuse Billing’s parser reason on `/api/account/` POSTs, excluding background session activity. In `apps/portal/src/api.ts`, keep `invalid_input` and expose the reason to `body-refusal.ts` and `locale.ts`. Start with account forms in `app.ts`, `authenticator-controller.ts` and `account-security-controller.ts`. Preserve Billing’s mapping and all field, session and write checks. HTTP `test/account-http.test.ts` and `test/pairing.test.ts` cover syntax versus field errors and the exact machine reply. Portal `test/billing-api.test.ts` and `test/body-refusal.test.ts` cover status, method and reason. `test/signup-reset-acknowledgement-browser.test.ts` covers a visible next step. Leave the unrelated passkey list and reconnect checks open.

## 2 · Find the recovery that blocks yours (R3, watcher decision)

The portal already shows the expiry. Drop the proposed status endpoint. The useful next step is to identify your own earlier approved recovery in the existing `recovery_active` reply and let you close that specific recovery from this screen. The watcher must settle whether closure is in scope. Keep the existing expiry and wait guidance when a co-owner started the recovery. If closure is out of scope, ask whether adding its stage to the existing reply is enough to finish the backlog row.

For the proposed `POST /api/account/recovery/close-blocker`, reuse `packages/account-http/src/recovery.ts` and `packages/backups/src/{recovery-request,recovery}.ts`. Require the current request ID and code, the selected venue, the exact offered operation, current venue ownership and fresh security proof. Recheck under the usual locks that it is the signed-in account’s unexpired blocker. Reuse the portal’s recovery controller, status display and close action with an explicit confirmation and a safe way to stop. HTTP `test/recovery-v2.test.ts` owns authority, changed blockers and expiry. Portal `test/recovery-guidance-browser.test.ts` owns finding, confirming and checking the outcome without replaying approval. Provisional size 2¾ hours, 100–145 code lines and 100–145 test lines.

## 3 · Show source compatibility before approval (R3, 2¾ hours, 120–170 code lines, 110–155 test lines)

You can see which source works for the request and whether Cloud has a snapshot checked for this replacement box.

In the same server files, add `POST /api/account/recovery/sources` with `{requestId, code, venueId}`. Reuse inspect’s code validation and attempt counter plus the existing venue-owner, plan and test-venue checks. Version 1 uses `currentStream` and its checked time. Version 2 uses `checkedRecoveryPoints` with the stored target digest. Label the result as current evidence, with the final check at approval, and distinguish zero matches from an unavailable check. Preserve venue-only approval with selection on the box, both confirmations and final checks.

In `apps/portal/src/{api,recovery-types,recovery-controller,recovery-screen,locale,app}.ts`, validate the new reply before the general recovery view, reuse the source choices and dates, and discard late replies. Backups and HTTP `test/recovery-v2.test.ts` own compatibility and admission. `test/recovery-snapshot-approval-browser.test.ts` covers the visible choices and keeps approval checks. [Approval and copy checks](../../../packages/backups/src/recovery.ts#L208)

Reuse the current schema. Keep original links, manual codes, keys and other accounts’ operation details private. The watcher places Waitron’s box button to set aside an unreadable reconnection request.
