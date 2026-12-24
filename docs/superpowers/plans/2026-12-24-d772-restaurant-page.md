# D772 · Remove usage figures and put service emails in Account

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
3. Move the preference read (app.ts:294), pending and retry handling with the form to Account.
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
- apps/portal/test/usage-*.test.ts
- apps/portal/test/*-browser.test.ts
- apps/portal/test/api-transport.test.ts
- apps/portal/test/account-permission-guidance.test.ts
- apps/portal/test/accessibility.test.ts
- apps/portal/test/locale.test.ts
- docs/usage-metering.md
- docs/refusal-self-service-audit.md
- docs/backlog/portal-panel-waits.md
- docs/backlog.md
```

## Remaining design, outside this build

Plan each part separately after the watcher settles shared controls and More.
Start with account navigation, then restaurant selection, box and remote status,
More, and backups. Keep the six existing sections intact pending that decision.
