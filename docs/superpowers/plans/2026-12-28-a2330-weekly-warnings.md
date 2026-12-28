# A2330 · Cloud PR 09b · Warn when a weekly backup is late

## Reuse search

- `rg -n 'weeklyServiceSql|172800000|snapshotStaleSeconds|snapshot_stale' packages apps/portal` found the schedule check in `packages/backups/src/catalogue.ts:243–244`. Export it for the venue overview. Use the existing service row in operations.
- `packages/registration/src/monitoring.ts:46–60,84` already gives weekly backups eight days and daily backups 48 hours. Keep its incident and email rules. The separate operator alarm in `packages/account-http/src/backup-alarm.ts:89` measures arrivals and stays unchanged.
- `apps/portal/src/backup-screen.ts:38–43,85` can supply a newer verified file than the overview. Venue details uses the venue’s verified date. Operations checks the latest file per installation. A single server answer would require changing those reads. Use the watcher’s permitted weekly flag and share one age check between the screens.

## Current design

- Waitron `DESIGN.md`, Formats, Patterns and Current drawings, has no matching Cloud portal drawing or approved specification. Keep Backups and Venue details as built on Cloud `main`. Keep the daily words. Weekly warnings name eight days.

## Pieces used

- Keep the `wt-banner` in `apps/portal/src/alert-screen.ts:26`, the paragraph in `apps/portal/src/installation-screen.ts:122`, the existing file rows and `apps/portal/src/dates.ts` formatters.
- In `apps/portal/src/locale.ts` use “No verified backup in eight days” and “Sin copia verificada en ocho días” on the banner, “This verified backup is more than eight days old.” and “Esta copia verificada tiene más de ocho días.” in details. Use the incident text from `packages/registration/src/account-mail.ts:360,370` in English and Spanish. No next-step sentence.

## One Cloud pull request · `feat/h-a2330-weekly-warnings`

The watcher cleared this order on 28 December 2026 at 16:40, “The two screens and the operations count come next, in one Cloud PR of their own (PR 09b), straight after 09.” Follow PR 09. Weekly stays off by default and through PRs 11 and 12. No new setting, migration or email.

- [ ] **Account.** Add “venue overview reports only the configured weekly schedule” to `packages/account-http/test/installations.test.ts`. Return `overview.weekly?: true` from `packages/account-http/src/venue-overview.ts:15–41` for the current configured installation. Omit it for daily and unconfigured service. Keep settings private. Validate the optional flag in `apps/portal/src/installation-types.ts` and test malformed values.
- [ ] **Portal.** Add “weekly backup warnings agree on Backups and Venue details” to `apps/portal/test/installation-browser.test.ts`. Use its verified file fixture at six days and 193 hours. Expect neither warning, then both with eight-day text, including an open incident. In `apps/portal/test/backup-list-browser.test.ts` hold the overview at 193 hours and show a newer listed copy clears the banner. Share the age comparison in `alert-screen.ts`. Keep the daily comparison, listed-file precedence, unverified fallback, open incident, stopped-access suppression and verified-only details check.
- [ ] **Operations.** Add “storage follows each installation’s schedule unless explicitly overridden” to `packages/operations/test/status.test.ts`. Check six days healthy, 193 hours stale, the same six-day copy stale after switching to daily and an explicit override in both directions. In `packages/operations/src/status.ts:46,79–91`, use 691,200 seconds weekly or 172,800 daily when no override was supplied. After changing capture time, renew the check with `admitPointFixture`. Document that a replacement has no file in this count until its first upload. Preserve current verification, deletion, pending, failed and missing rules.
- [ ] **Mail.** For eligible test installations only, extend “weekly backups warn once after eight days and recover on a checked replacement” in `packages/registration/test/monitoring.test.ts:115–131` with six days and an empty outbox. This is evidence for existing behaviour. State in the PR and rollout notes that Live owner mail is outside this monitor. Retain the 191/193-hour checks, one warning, both languages and recovery.
- [ ] Watch each changed behaviour fail before implementation, then pass. Build the portal and rerun the named files individually through `scripts/test-postgres.mjs`, including `apps/portal/test/backup-list-browser.test.ts:186` and `apps/portal/test/account-pages-browser.test.ts:1010–1046`. Run `pnpm typecheck`. Update the guides below with local results and remaining rollout conditions.
- [ ] Show Lane P both ages in English and Spanish, light and dark, at 390 and 1280 pixels, using headless Chromium. After Lane P passes the current change and Cloud CI is green, report `READY TO LAND (Cloud)` to the watcher. No landing request or lane merge.

```text
Land-check:
product: 20-45
tests: 55-100
files:
- packages/backups/src/catalogue.ts
- packages/account-http/src/venue-overview.ts
- packages/account-http/test/installations.test.ts
- packages/operations/src/status.ts
- packages/operations/test/status.test.ts
- packages/registration/test/monitoring.test.ts
- apps/portal/src/locale.ts
- apps/portal/src/installation-types.ts
- apps/portal/src/alert-screen.ts
- apps/portal/src/installation-screen.ts
- apps/portal/test/installation-controller.test.ts
- apps/portal/test/backup-list-browser.test.ts
- apps/portal/test/installation-browser.test.ts
- docs/local-monitoring.md
- docs/operations-status.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/backlog/data-lifecycle.md
- docs/superpowers/plans/2026-12-28-a2330-weekly-warnings.md
```