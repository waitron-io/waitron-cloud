# D772 · Check a restaurant and download a backup

## Reuse search

`apps/portal/src/app.ts:174–183,293–303,398,475` ties reads and waits to pages. Move both together. Reuse business selection (`installation-controller.ts:13–25`), venue links (`links.ts:51–59`) and identity checks (`app.ts:601–622`). Keep Recovery’s selection and paging unchanged (`app.ts:164–169`).

## Current design

- Owner, 24 Dec 2026 15:55, “Yes, without usage figures (Recommended)” (lane E `questions.md:641–642`). Use the SVGs in `~/waitron-campaign-e/receipts/d772/round4/` and `inventory.md` § What the status words can promise. These replace rounds 1–3 and D769’s layout.
- Waitron `DESIGN.md` has no portal frame. Apply Formats and Patterns (one-of-each, 2 Dec), “backup” / “copia de seguridad”, no grey explanations.

## Pieces used

- Cloud logo and links in `page-parts.ts`, shared cards, buttons, spinners and errors in `screens.ts:17–21`, `permission-actions.ts`, `account-action-proof-screen.ts` and absolute times in `dates.ts`.
- **Before PRs 2–4** coordinate Waitron exports and [Cloud adoption](../../shared-ui-release.md) with the watcher. UI Core 0.2.163 lacks these exports (`apps/portal/node_modules/@waitron-io/ui-core/package.json:5–100`). Use these sources as references. Reuse existing Cloud controls and native links where they fit. Ask the watcher before adding any shared exports.

<details><summary>Waitron sources</summary>

- `apps/dashboard/src/` — `account-menu.ts`, `widgets/title-row.ts`, `widgets/status-dot.ts`.
- `packages/ui/src/` — `row-activate.ts`, `first-read.ts`, `first-read-notice.ts`, `empty-read-message.ts` and `components/` files `wt-icon.ts` (missing marks), `wt-icon-button.ts`, `wt-language-chooser.ts`, `wt-disclosure.ts`, `wt-lozenge.ts`, `wt-banner.ts`.
- `packages/shared/src/date-time.ts:174` — `formatRecentMinute` for local Today and Yesterday.

</details>

## PR 1 · Manage service emails in Account

Remove usage figures, refresh, reads and waits across owner pages. Check sign-out and business changes in `usage-browser.test.ts`. Preserve server metering, billing and permission checks. Move `alertScreen` to Account with language, save and retry (`alert-save-unchanged-browser.test.ts`). Keep incidents on Venues.

<details><summary>Files and added lines</summary>

```
Land-check:
product: 5-65
tests: 40-180
files:
- apps/portal/src/app.ts
- apps/portal/src/screens.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/usage-screen.ts
- apps/portal/src/usage-controller.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- apps/portal/test/usage-browser.test.ts
- apps/portal/test/usage-counts-browser.test.ts
- apps/portal/test/usage-headings-browser.test.ts
- apps/portal/test/usage-read-message-browser.test.ts
- apps/portal/test/usage-retry-clock-browser.test.ts
- apps/portal/test/usage-shared-countdown-browser.test.ts
- apps/portal/test/usage-counts.test.ts
- apps/portal/test/usage-format.test.ts
- apps/portal/test/usage-controller.test.ts
- apps/portal/test/usage-retry-clock.test.ts
- apps/portal/test/usage-account-fencing.test.ts
- apps/portal/test/usage-response-boundary.test.ts
- apps/portal/test/usage-transport-boundary.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/account-permission-guidance-browser.test.ts
- apps/portal/test/alert-preferences-activity-browser.test.ts
- apps/portal/test/alert-save-unchanged-browser.test.ts
- apps/portal/test/alert-retry-clock-browser.test.ts
- apps/portal/test/monitoring-browser.test.ts
- apps/portal/test/current-session-signout-browser.test.ts
- apps/portal/test/signout-passkey-startup-browser.test.ts
- apps/portal/test/translation-consent-activity-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/account-permission-guidance.test.ts
- apps/portal/test/accessibility.test.ts
- apps/portal/test/locale.test.ts
- docs/usage-metering.md
- docs/refusal-self-service-audit.md
- docs/backlog/portal-panel-waits.md
- docs/backlog.md
```

</details>

## PR 2 · Navigate every signed-in account page

Match `live` at 1280 (left sidebar) and 390 (two-row header and drawer). Put language and sign out under the account icon. Keep conditional Billing and footer links. Check keyboard, Back and reload in `account-pages-browser.test.ts`, visible errors in `signout-failure-focus-browser.test.ts`.

<details><summary>Files and added lines</summary>

```
Land-check:
product: 90-220
tests: 40-160
files:
- apps/portal/src/app.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/screens.ts
- apps/portal/src/styles.css
- apps/portal/src/locale.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/brand-logo-browser.test.ts
- apps/portal/test/current-session-signout-browser.test.ts
- apps/portal/test/pending-session-signout-browser.test.ts
- apps/portal/test/signout-failure-focus-browser.test.ts
- apps/portal/test/signout-passkey-startup-browser.test.ts
- apps/portal/test/stale-signout-focus-browser.test.ts
- apps/portal/test/account-security-browser.test.ts
- apps/portal/test/account-retry-clock-browser.test.ts
- apps/portal/test/staff-history-browser.test.ts
- apps/portal/test/account-permission-guidance-browser.test.ts
- apps/portal/test/accessibility.test.ts
- docs/backlog.md
```

</details>

## PR 3 · Choose a restaurant and check its box

Open a sole venue directly. Otherwise offer sorted links and return to the same business. In `installations.test.ts` check only `venue_kind='preparation'` sets the overview’s Preparation flag. In `installation-browser.test.ts` check list and page agree after refresh on stopped, waiting, offline after five minutes with last contact, stale lease and connected.

Keep View backups usable. Open this venue’s Remote access. In `monitoring-check-status-browser.test.ts` require a healthy, configured service reported within five minutes for Working. Surface faults, moved addresses and menu blocks. Under More show only permitted links from `more-en-light-390.svg`. Keep all six destinations unchanged, errors visible and removal behind confirmation.

<details><summary>Files and added lines</summary>

```
Land-check:
product: 180-370
tests: 100-300
files:
- packages/account-http/src/venue-overview.ts
- packages/account-http/test/installations.test.ts
- packages/account-http/README.md
- apps/portal/src/installation-types.ts
- apps/portal/src/installation-controller.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/alert-screen.ts
- apps/portal/src/app.ts
- apps/portal/src/links.ts
- apps/portal/src/screens.ts
- apps/portal/src/styles.css
- apps/portal/src/locale.ts
- apps/portal/test/links.test.ts
- apps/portal/test/installation-response-boundary.test.ts
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/account-permission-guidance-browser.test.ts
- apps/portal/test/installation-browser.test.ts
- apps/portal/test/installation-pending-browser.test.ts
- apps/portal/test/installation-refused-refresh-browser.test.ts
- apps/portal/test/installation-stop-browser.test.ts
- apps/portal/test/monitoring-browser.test.ts
- apps/portal/test/monitoring-check-status-browser.test.ts
- apps/portal/test/monitoring-action-guidance-browser.test.ts
- apps/portal/test/monitoring-regions-browser.test.ts
- apps/portal/test/remote-record-moved-browser.test.ts
- apps/portal/test/translation-consent-activity-browser.test.ts
- apps/portal/test/translation-consent-alert-browser.test.ts
- apps/portal/test/translation-consent-browser.test.ts
- apps/portal/test/translation-refresh-pending-browser.test.ts
- apps/portal/test/sent-reports-browser.test.ts
- apps/portal/test/country-feature-requests-browser.test.ts
- apps/portal/test/diagnostic-error-venue-browser.test.ts
- apps/portal/test/panel-retry-clock-browser.test.ts
- apps/portal/test/backup-browser.test.ts
- apps/portal/test/backup-qualification-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/accessibility.test.ts
- docs/backlog.md
```

</details>

## PR 4 · See both times and save the chosen file

Automatically load the chosen venue’s backups for owners. Other members see overview dates only. Continuous copy shows fresh `recoverableAt` or its setup or unavailable state, never Download. Hide it on stopped access or expired downloads. Put both UTC dates and fiscal warning above files at service end. At expiry show Downloads have ended and remove actions.

In `backup-controller.test.ts` check the newest ordinary file stays above Older backups across pages. Fold `practiceUntil` files separately with one deadline and failed badges only. In `backup-browser.test.ts` check empty versus retry, last verified and the 48-hour warning. Replace the numbered picker with dated daily/monthly actions. Check live sales cutoff, cancel, one save of the pressed row despite an older default, focus and retry on that row. Preserve database, manifest and key safeguards.

<details><summary>Files and added lines</summary>

```
Land-check:
product: 140-310
tests: 90-260
files:
- apps/portal/src/app.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/backup-controller.ts
- apps/portal/src/backup-screen.ts
- apps/portal/src/dates.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- apps/portal/test/backup-controller.test.ts
- apps/portal/test/backup-browser.test.ts
- apps/portal/test/backup-qualification-browser.test.ts
- apps/portal/test/backup-retry-clock-browser.test.ts
- apps/portal/test/installation-browser.test.ts
- apps/portal/test/installation-pending-browser.test.ts
- apps/portal/test/account-permission-guidance-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/monitoring-action-guidance-browser.test.ts
- apps/portal/test/monitoring-check-status-browser.test.ts
- apps/portal/test/monitoring-regions-browser.test.ts
- apps/portal/test/translation-consent-activity-browser.test.ts
- apps/portal/test/accessibility.test.ts
- scripts/test-cloud-integration.mjs
- packages/account-http/README.md
- docs/test-cloud.md
- docs/backlog.md
```

</details>

**Each PR** · Watch the named cases fail first, then pass. Rebuild with `pnpm --dir apps/portal build` before browser runs. Compare headless English and Spanish pictures in light and dark at 390 and 1280 with lane P. Show the owner the built page.
