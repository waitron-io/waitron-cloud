# D841 · Account settings and Business · Part 2

## Reuse search

Search results from `rg "openAction|businessLabels|wt-tabs"` in the portal and Node’s import resolution for `@waitron-io/ui-core/wt-tabs` guide reuse. Use D812’s `openAction` (`apps/portal/src/action-window.ts:129`) for a separate verification step in the same window. Waitron UI 0.2.203 exports `wt-modal` but no tabs (`apps/portal/package.json:13`, installed `dist/types/index.d.ts`). The queue asks for shared tabs. The watcher cleared two local tabs with arrow keys on 31 December at 08:48. [Match the Dashboard locally](../specs/2026-12-28-portal-layout-design.md#left-to-the-builder).

## Current design

Lane G, [step 3](../specs/2026-12-28-portal-layout-design.md#build-order). See the design checkout at `cloud-design-cloud-portal/docs/handoffs/2026-12-28-cloud-portal-board/portal-mockups-7.html`. Use the round seven [Business](../specs/2026-12-28-portal-layout-design.md#business) and [Account settings](../specs/2026-12-28-portal-layout-design.md#account-settings) drawings. The owner approved the design in chat on 28 December 2026 at 18:06 (“y”) and corrected [d812-verify](../specs/2026-12-28-portal-layout-design.md#asking-for-the-code) on 29 December at 15:44 (“passkey opens at once”). Build locally on part 1 including #1898 (watcher, 08:33). Keep shared names and renaming off screen (owner, 31 December 00:50).

## Usable result

**2a.** **Business** or **Businesses** replaces Account in the menu. Include Add business and transfers. Account settings stays a page.

**2b.** The person menu opens **Account settings** in a shared `wt-modal` over the first page, full screen on phones. Its Close button and `wt-close` use the same exit. Resolve the first venue or list behind it. Close to `/account` and focus the person button. Switch tabs with local state and replace the address without running page navigation. Keep typed fields and pending setup. Hide the settings window while D812 owns the dialog, then restore the row and its focus. Keep the countdown active.

## Pieces used by file

- **Navigation** — `links.ts`, `app.ts`, `screens.ts` and account-http’s `portal.ts` handle `/account/business`, `/account/business/<business>`, `/account/settings` and `/account/settings/alerts`. Keep Back, sign-in returns, `/receive-business`, conditional Billing and full-page required setup. Strip `#change` from `/account` immediately. Finish in Email only in the requesting session.
- **Account** — In `account-security-screen.ts`, reuse the passkey and authenticator screens. Use `factRow` in `page-parts.ts` with a second line for “Last used today”. Give each **Sign-in** row one button for its step. Show Email, Password (including Forgot), Passkeys (Add beside heading, Remove per key with confirmation), Authenticator app (Replace or confirm removal), Recovery codes left with replacement for both app and passkey users, then Signed-in devices. Keep transfer warnings. Use `alert-screen.ts` for **Email alerts**, with two rows, “On / Turn off” and “Language / Change”, then Close.
- **Business** — `account-businesses-screen.ts` opens one directly or lists several. Match owned IDs only. Show NIF then venue links. Open Add business here and from eligible `/connect` links in `pairing-screen.ts`. Ask for legal name and NIF. Show Spain as text. When several sets qualify, ask which one. Name each by its businesses using Transfer’s `businessLabels` and `businesses.names`. Skip the question for one set. Replace the first-set expectation in `venue-fit-browser.test.ts:173` and retain the Enter check (watcher 08:48). Direct missing-business links here and security links to settings.
  - For one empty set show “No businesses yet”. If several or all are empty, use `businessLabels` to show “No businesses yet · 1”, “No businesses yet · 2” and so on.
- **Transfers** — `owner-transfer-screen.ts` and `app.ts:1653–1705` offer **Transfer business** or **Transfer all businesses** by group size. Type the recipient in the window before confirmation. Recheck and list every business and venue. Confirm recipient, lost access and clearing each venue’s email address and domain settings. Enter cannot send. Load the business count with the menu. Show sent offers with deadlines and Cancel on the business list or sole business, including folded Past transfers even with zero businesses. Keep Accept and Refuse atop Home. Acceptance requires an enrolled method. Keep existing checks for sending, refusing and cancelling.

Leave stored names, server rules, partial transfers, billing and staff addresses alone. Update the guides below and D814.

## Focused tests by layer

Start with failing checks. Build before browser tests. Names omit `.test.ts`.

- **Routes** — `portal`, `links`, `old-addresses-browser`, `return-after-sign-in-browser`. Check signed in and out, reload, malformed paths, foreign IDs and email link secrecy.
- **Controllers** — `account-security-controller`, `owner-transfer-controller`. Ignore late replies after account changes. After lost replies reread available state without repeating writes.
- **Windows** — `action-window-browser`, `account-action-proof-browser`. Check recent verification, immediate passkey and retry, app or recovery codes and email only where allowed. A wrong code stays marked on the field. Other errors appear above the buttons. Success runs the action once. Closing clears codes and restores focus.
- **Screens** — `account-pages-browser`, `account-security-browser`, `account-businesses-browser`, `owner-transfer-browser`. Check keyboard tabs, alert saves, zero to many businesses, single and multiple sets, lost access, transfer scope and expiry. Preserve security assertions. List changed checks under “Changed test checks”.
- **Pictures** — `venue-fit-browser` checks both tabs and Business with one venue fit 390 × 844. Lane P compares English and Spanish, light and dark, at 390 and 1280 wide with the drawings. Show new screens to the owner before landing.

## Estimates

81 portal test and helper files mention `/account/settings` or `openAccountSettings` (`rg -l`). Reuse the menu helper. Check `venue-menu-browser`, `red-line-browser` and `passkey-remove-password-browser` in particular. Estimated additions follow.

## 2a Business and transfers

```text
Land-check:
product: 250-400
tests: 200-350
files:
- apps/portal/src/app.ts
- apps/portal/src/links.ts
- apps/portal/src/screens.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/account-businesses-screen.ts
- apps/portal/src/owner-transfer-screen.ts
- apps/portal/src/pairing-screen.ts
- apps/portal/src/permission-actions.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- packages/account-http/src/portal.ts
- packages/account-http/test/portal.test.ts
- apps/portal/test/links.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/account-action-proof-browser.test.ts
- apps/portal/test/venue-menu-browser.test.ts
- apps/portal/test/venue-fit-browser.test.ts
- apps/portal/test/red-line-browser.test.ts
- apps/portal/test/old-addresses-browser.test.ts
- apps/portal/test/return-after-sign-in-browser.test.ts
- apps/portal/test/account-businesses-browser.test.ts
- apps/portal/test/owner-transfer-browser.test.ts
- apps/portal/test/pairing-no-business-browser.test.ts
- apps/portal/test/open-account-menu.ts
- apps/portal/test/venue-pages.ts
- apps/portal/test/owner-transfer-controller.test.ts
- apps/portal/test/accessibility.test.ts
- README.md
- packages/account-http/README.md
- docs/local-remote-access.md
- docs/cloud-signup-implementation.md
- docs/local-pairing.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d841-account-business.md
```

## 2b Account settings

```text
Land-check:
product: 250-400
tests: 250-450
files:
- apps/portal/src/account-tabs.ts
- apps/portal/src/remote-screen.ts
- apps/portal/src/recovery-screen.ts
- apps/portal/src/cloud-actions-screen.ts
- apps/portal/src/app.ts
- apps/portal/src/links.ts
- apps/portal/src/screens.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/account-security-screen.ts
- apps/portal/src/passkey-screen.ts
- apps/portal/src/authenticator-screen.ts
- apps/portal/src/alert-screen.ts
- apps/portal/src/permission-actions.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- packages/account-http/src/portal.ts
- packages/account-http/test/portal.test.ts
- apps/portal/test/links.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/account-action-proof-browser.test.ts
- apps/portal/test/venue-menu-browser.test.ts
- apps/portal/test/venue-fit-browser.test.ts
- apps/portal/test/red-line-browser.test.ts
- apps/portal/test/old-addresses-browser.test.ts
- apps/portal/test/return-after-sign-in-browser.test.ts
- apps/portal/test/account-security-browser.test.ts
- apps/portal/test/account-recovery-codes-browser.test.ts
- apps/portal/test/passkey-remove-password-browser.test.ts
- apps/portal/test/open-account-menu.ts
- apps/portal/test/venue-pages.ts
- apps/portal/test/account-security-controller.test.ts
- apps/portal/test/accessibility.test.ts
- README.md
- packages/account-http/README.md
- docs/local-remote-access.md
- docs/authenticator-app.md
- docs/cloud-signup-implementation.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d841-account-business.md
```
