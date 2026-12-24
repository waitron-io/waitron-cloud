# D772 · Remove usage figures and put service emails in Account

## Reuse search

I searched apps/portal/src for `alertScreen`, `AlertController`, `usage` and `alerts`.
Move the call to alertScreen from installation-screen.ts to screens.ts and move its
AlertController loading and waits with it. Keep one controller. In app.ts, check business
changes (174–183), page reads (294–303), retry waits (397–398) and entry checks (475).

## Current design

The owner chose “Yes, without usage figures (Recommended)” on 24 December 2026 at 15:55.
The combined question in `~/waitron-campaign-shared/desk/done/20261224-1513-e-d772-cloud-page.md` includes navigation on all account pages.
Use lane E’s receipts/d772/round4/live-en-light-{390,1280}.svg and inventory.md
(What is there today, usage and service email rows), replacing rounds 1–3 and D769’s layout.
This first change keeps the current account frame and existing preference controls.

## Pieces used

- Keep the existing Account and Venues containers in screens.ts and installation-screen.ts.
- Move the whole alert-screen.ts preference form with its language choice, save button,
  progress, result, refusal and retry. Keep the existing UI Core controls and permission-actions.ts.
  Follow Waitron DESIGN.md Formats and Patterns. No new controls or formats.

## PR 1 · Manage service emails in Account

1. In usage-browser.test.ts check that opening Venues and switching businesses show no usage
   panel or refresh and make no usage read. Observe through completed venue loads. In
   alert-save-unchanged-browser.test.ts check direct Account entry, language, save and retry.
   Keep tests for permission changes, concurrent work and sign-out using remaining requests.
   Build with `pnpm --dir apps/portal build` before browser runs and watch the cases fail first.
2. Remove the portal usage panel, its client, translations and waits, including sign-out
   (app.ts:174–183,303,398,475,981). Leave the server read route, permissions, metering and
   billing intact. No owner screen calls the route after this change. Update docs/usage-metering.md.
3. Place service emails after Account security and before ownership transfer (screens.ts:97).
   Move the preference read (app.ts:294) and pending state with the form. Include
   alerts.waiting in the Account retry wait (app.ts:397) and remove it from Venues.
   Preserve its scope across all owned venues. Keep incidents on Venues. Retire only checks
   specific to removed behaviour. List changed checks and their replacements in the PR.
4. Run all changed surviving tests. Check both pages in English and Spanish, light and dark,
   at 390 and 1280 in headless Chromium. Send pictures to lane P and show the owner the build.

```
Land-check:
product: 5-65
tests: 40-180
files:
- apps/portal/src/app.ts
- apps/portal/src/api.ts
- apps/portal/src/screens.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/usage-*.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/account-permission-guidance-browser.test.ts
- apps/portal/test/account-retry-clock-browser.test.ts
- apps/portal/test/account-security-browser.test.ts
- apps/portal/test/alert-preferences-activity-browser.test.ts
- apps/portal/test/alert-retry-clock-browser.test.ts
- apps/portal/test/alert-save-unchanged-browser.test.ts
- apps/portal/test/backup-retry-clock-browser.test.ts
- apps/portal/test/current-session-signout-browser.test.ts
- apps/portal/test/dates-browser.test.ts
- apps/portal/test/fiscal-registry-removed-browser.test.ts
- apps/portal/test/home-heading-browser.test.ts
- apps/portal/test/installation-pending-browser.test.ts
- apps/portal/test/monitoring-action-guidance-browser.test.ts
- apps/portal/test/monitoring-browser.test.ts
- apps/portal/test/monitoring-check-status-browser.test.ts
- apps/portal/test/monitoring-regions-browser.test.ts
- apps/portal/test/panel-retry-clock-browser.test.ts
- apps/portal/test/pending-session-signout-browser.test.ts
- apps/portal/test/required-enrollment-browser.test.ts
- apps/portal/test/signout-failure-focus-browser.test.ts
- apps/portal/test/signout-passkey-startup-browser.test.ts
- apps/portal/test/stale-signout-focus-browser.test.ts
- apps/portal/test/translation-consent-activity-browser.test.ts
- apps/portal/test/translation-consent-alert-browser.test.ts
- apps/portal/test/translation-refresh-pending-browser.test.ts
- apps/portal/test/usage-account-fencing.test.ts
- apps/portal/test/usage-counts.test.ts
- apps/portal/test/usage-transport-boundary.test.ts
- apps/portal/test/usage-format.test.ts
- apps/portal/test/usage-response-boundary.test.ts
- apps/portal/test/usage-retry-clock.test.ts
- apps/portal/test/usage-controller.test.ts
- apps/portal/test/usage-browser.test.ts
- apps/portal/test/usage-counts-browser.test.ts
- apps/portal/test/usage-headings-browser.test.ts
- apps/portal/test/usage-read-message-browser.test.ts
- apps/portal/test/usage-retry-clock-browser.test.ts
- apps/portal/test/usage-shared-countdown-browser.test.ts
- docs/superpowers/plans/2026-12-24-d772-restaurant-page.md
- apps/portal/test/api-transport.test.ts
- apps/portal/test/account-permission-guidance.test.ts
- apps/portal/test/accessibility.test.ts
- apps/portal/test/locale.test.ts
- docs/usage-metering.md
- docs/refusal-self-service-audit.md
- docs/backlog/portal-panel-waits.md
- apps/portal/src/alert-screen.ts
- apps/portal/test/portal-trace.ts
- docs/backlog/service-candidates.md
- docs/backlog/portal-lost-reply-ordering.md
- docs/backlog.md
```

## Remaining design, outside this build

Plan each part separately with its page addresses. Keep Preparation beside the restaurant
name. Separate selection from status work. Each More link opens its existing section
unchanged with Back to the restaurant. Adopt shared controls when first needed.
