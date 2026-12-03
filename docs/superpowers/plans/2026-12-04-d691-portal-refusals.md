# D691 · A way forward after a Cloud portal refusal

Lane G’s queue assigns the Cloud parts of R2 and R3. Explain what happened, what each choice does and which sign-in you need, as required by Waitron `CLAUDE.md` §3. [Cloud audit](../../refusal-self-service-audit.md) · [D254 backlog](../../backlog.md#a-way-forward-after-every-refusal-d254)

Three independently usable slices. Get Claude’s plan review and watcher clearance for each, then start with a failing behaviour test. Keep existing checks and get two Claude run-it reviews per PR. Build the portal and inspect English and Spanish, light and dark, at 390 and 1280 pixels. Update the audit and remove the completed text from the backlog in each PR.

## 1 · Explain an unreadable request (R2, 2 hours, 45–80 code lines, 70–115 test lines)

You can tell when Cloud could not read a submission and use the action already on screen. The portal builds valid JSON with `JSON.stringify`. Ask the watcher whether to close this row in the audit or give targeted feedback on forms where a plain 400 blames the input or hides the next step.

In `packages/account-http/src/app.ts`, reuse Billing’s parser reason on `/api/account/` POSTs, excluding background session activity. Billing keeps its `malformed_json` client code. Other routes keep `invalid_input`, with the reason exposed through `api.ts` to `body-refusal.ts` and `locale.ts`. Start with account forms in `app.ts`, `authenticator-controller.ts` and `account-security-controller.ts`. Preserve Billing’s mapping and all field, session and write checks. HTTP `test/account-http.test.ts` and `test/pairing.test.ts` cover syntax versus field errors and the exact machine reply. Portal `test/billing-api.test.ts` and `test/body-refusal.test.ts` cover status, method and reason. `test/signup-reset-acknowledgement-browser.test.ts` covers a visible next step. Leave the unrelated passkey list and reconnect checks open.

## 2 · Find the recovery that blocks yours (R3, watcher decision)

Approval already shows the blocker’s deadline, at most an hour away. Recommend keeping that path and closing the row in the audit if the watcher accepts waiting in place of finding the earlier request. Other choices are adding its stage to the existing reply, or letting you close the recovery you started even if you lost its link.

If cleared, add `POST /api/account/recovery/close-blocker` in `packages/account-http/src/recovery.ts` and reuse `packages/backups/src/{recovery-request,recovery}.ts`. Include the exact blocking operation ID in the 409 only for its approving account. Verify the current request ID and code, selected venue, current ownership, fresh security proof and an exact match to the signed-in account’s unexpired blocker under the usual locks. Co-owners keep the existing reply. Reuse the portal’s recovery controller, status display and checkbox-and-button confirmation. HTTP `test/recovery-v2.test.ts` owns authority, changed blockers and expiry. `test/recovery-guidance-browser.test.ts` owns finding, confirming and checking the outcome without replaying approval. Provisional size 2¾ hours, 100–145 code lines and 100–145 test lines.

## 3 · Show source compatibility before approval (R3, 2¾ hours, 85–135 code lines, 95–145 test lines)

Before approving, you can see which source your request accepts and whether Cloud has checked a snapshot for your replacement box.

In `packages/account-http/src/recovery.ts` and `packages/backups/src/{recovery-request,recovery}.ts`, add the accepted source to the existing inspect reply. Version 1 reuses the continuous availability and dates already on screen. For an unapproved version 2 request, add a snapshot check using `{requestId, code, venueId}` and the stored target digest with `checkedRecoveryPoints`. Reuse the inspect transaction and code-attempt counter. Check current venue ownership with session authority, plan and test-venue scope in the existing lock order before reading snapshots. Distinguish zero matches and an unavailable check from an expired request. Preserve both confirmations, selection on the box and final approval checks.

In `apps/portal/src/{api,recovery-types,recovery-controller,recovery-screen,locale,app}.ts`, validate the new reply, reuse the source choices and dates, and discard late replies. Backups and HTTP `test/recovery-v2.test.ts` own compatibility and admission, including five wrong codes exhausting the same request. `test/recovery-snapshot-approval-browser.test.ts` covers visible choices and keeps approval checks. [Approval and copy checks](../../../packages/backups/src/recovery.ts#L208)

Reuse the current schema. Keep original links, manual codes, keys and other accounts’ operation details private. The watcher places Waitron’s box button to set aside an unreadable reconnection request.
