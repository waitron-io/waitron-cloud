# D691 · A way forward after a Cloud portal refusal

Lane G’s queue assigns the Cloud parts of R2 and R3. Explain what happened, what each choice does and which sign-in you need, as required by Waitron `CLAUDE.md` §3. [Cloud audit](../../refusal-self-service-audit.md) · [D254 backlog](../../backlog.md#a-way-forward-after-every-refusal-d254)

Three independently usable PRs. Get Claude’s plan review and watcher clearance, then start each slice with a failing behaviour test. Keep existing checks and get two Claude run-it reviews per PR. Build the portal and inspect English and Spanish, light and dark, at 390 and 1280 pixels. Update the audit and remove the completed text from the backlog in each PR.

## 1 · Explain an unreadable request (R2, 2½ hours, 70–110 code lines, 95–145 test lines)

You can tell when Cloud could not read your submission and retry the visible action. For passkeys you can use your password to sign in or check your current keys before another change.

In `packages/account-http/src/app.ts`, reuse Billing’s `400 invalid_input` with `reason: malformed_json` for parser failures from `request.ts` on the audited browser account POSTs. Preserve Billing, field validation, GETs, background activity and machine responses. In `apps/portal/src/`, reuse `api.ts`, `body-refusal.ts` and `locale.ts`, plus the existing actions in `app.ts`, `passkey-controller.ts`, `passkey-screen.ts`, `authenticator-screen.ts` and `translation-consent-screen.ts`. Preserve any existing status checks before another write.

HTTP `test/account-http.test.ts`, `test/passkeys.test.ts` and `test/pairing.test.ts` cover syntax versus field errors and the machine boundary. Portal `test/billing-api.test.ts` covers the widened POST scope and wrong replies. `test/session-http-boundary.test.ts` and `test/passkey-refusal.test.ts` cover session and ceremony handling. The sign-out focus and passkey failure browser tests cover the visible actions. Leave the unrelated passkey list and reconnect checks open.

## 2 · Find the recovery that blocks yours (R3, 2½ hours, 100–145 code lines, 100–145 test lines)

After an approval is blocked, you can check your earlier recovery’s stage and expiry without its link. Keep the old box stopped and start a fresh request on the replacement box once the earlier recovery closes.

Add a read-only `POST /api/account/recovery/blocker` in `packages/account-http/src/recovery.ts` using current origin, session, cross-site request token and rate checks. In `packages/backups/src/{recovery-request,recovery}.ts`, verify the current request and code and venue-owner authority. Return only stage and expiry for the signed-in account’s single unexpired blocker. Keep the existing approval conflict reply and early-close authority. In `apps/portal/src/{api,recovery-types,recovery-controller,recovery-screen,locale}.ts`, add **Check open recovery** and clear its result on request, venue or account changes. Ask the watcher whether status and expiry satisfy this slice.

HTTP `test/recovery-v2.test.ts` covers account and venue boundaries, wrong codes and expiry. Portal `test/recovery-guidance.test.ts` covers clearing stale replies. Its browser counterpart covers the new action without replaying approval.

## 3 · Show source compatibility before approval (R3, 2¾ hours, 120–170 code lines, 110–155 test lines)

You can see which source works for the request and whether Cloud has a snapshot checked for this replacement box.

In the same server files, add a read-only `POST /api/account/recovery/sources` behind request-code, venue-owner and plan checks. Reuse `currentStream` for fresh continuous recovery on version 1 and `checkedRecoveryPoints` with the stored target digest on version 2. Distinguish an unavailable check from zero matches. Preserve venue-only approval with selection on the box, both confirmations and the final authority and compatibility checks. Use the same portal files plus `app.ts` to refresh on venue change and discard late replies. Backups and HTTP `test/recovery-v2.test.ts` own compatibility and admission respectively. `test/recovery-snapshot-approval-browser.test.ts` covers the visible choices and preserves the approval checks. [Approval and copy checks](../../../packages/backups/src/recovery.ts#L208)

Reuse the current schema. Keep original links, manual codes, keys and other accounts’ operation details private. The watcher places Waitron’s box button to set aside an unreadable reconnection request.
