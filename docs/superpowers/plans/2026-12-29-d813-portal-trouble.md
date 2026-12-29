# D813 · Venue trouble and Activity history

## Reuse search

- `rg 'maskPlan|venueOverview|current_verification' packages` — extend the installation read. Follow `catalogue.ts:281,320` for check results and ties. Monitoring excludes production (`venue-overview.ts:20`).
- `rg 'venueChoiceLabels|SecurityAuditStore|backupOverdue|remoteFaults' apps/portal packages` — extend the owner’s history query. Skip the chooser formatter because it adds ID fragments. Share both alert checks.
- `rg -i 'continuous copy|copia continua' apps packages docs` — reuse recovery’s wording. Shared email comes from Waitron’s `boxEmailMessage` (`relay-staff-notices.ts:38–40`). Coordinate with H, never fork it.

## Current design

The owner approved the [design](../specs/2026-12-28-portal-layout-design.md) on 28 December 2026 at 18:06 (“y”). This plan awaits clearance. Use Venues, One venue, Backups and Activity history over round seven’s `home`, `venue-ok`, `venue-off`, `venue-none` and `backups` frames (28 December board, `mock.ts:53–102`). Discard earlier rounds. History keeps its existing layout.

## Pieces used

`installation-screen.ts` supplies venueRow, dashboard-status-dot, wt-card, refresh and Preparation. Keep `backup-screen.ts` times (formatRecentMinute), `staff-history-screen.ts` rows, empty states and paging, and `dates.ts` timestamps. Share `page-parts.ts` footer links, `remote-screen.ts` trial link and `billing-screen.ts` price.

## One pull request after D812 PR 1 reaches Cloud main

Based on `952bdd312`. For each task see the named tests fail first, implement and rerun. Use disposable PostgreSQL and `pnpm --dir apps/portal build` before browser runs.

1. **installations.test.ts** — derive needsPlan alongside maskPlan in listWithSession. In venueOverview recheck ownership before returning needsPlan and latestSnapshotVerification for the newest remaining snapshot, excluding deletions in progress. Test failed over older verified, pending, absent and non-owner. Validate both fields.
2. **account-pages-browser, recovery-select-browser** — group all unremoved venues by legalBusinessId, headings only for multiple businesses. Remove only the list chooser. Preserve Recovery selection. Rank once by stopped, blocked, disconnected/never, remote, live, stale lease, failed/overdue, absent, then “No problems”. Sort ties by name. Test competing faults, five minutes and two/eight days. Show amber beside trouble and one matching instruction from “One venue” above existing cards. Test block/remote destinations, verified time and local-box reassurance. Offer Contact where served except on the plan offer. With no backups, distinguish Dashboard setup from needing Connected. Load Billing only for eligible owners there. Require matching canStartTrial for price and trial. Hide access expiry.
3. **security-audit, staff-history-browser** — in SecurityAuditStore.page match venues within organisation, compare account actors with session, validate replies in staff-history-types.ts. Test older pages without Billing or installations, “Unknown venue” only for missing venues, “Venue” for unnamed, no ID fragments, approved introduction and You/Another owner/Waitron/The box.
4. **backup-list-browser, installation-browser** — match A2596 “Live backup” / “Copia en directo”. Show recoverable time or unknown, Checking, Checked and Failed its check. Preserve downloads.

Inspect English/Spanish, light/dark, 390/1280. Update guides and backlog. List changed checks. Leave routing and permissions alone. Request landing through the watcher with lane P’s picture report.

```
Land-check:
product: 170-330
tests: 180-360
files:
- packages/registration/src/installations.ts
- packages/registration/src/security-audit.ts
- packages/account-http/src/venue-overview.ts
- packages/account-http/test/installations.test.ts
- packages/account-http/test/security-audit.test.ts
- apps/portal/src/installation-*.ts
- apps/portal/src/staff-history-*.ts
- apps/portal/src/alert-screen.ts
- apps/portal/src/backup-screen.ts
- apps/portal/src/remote-screen.ts
- apps/portal/src/billing-screen.ts
- apps/portal/src/page-parts.ts
- apps/portal/src/app.ts
- apps/portal/src/locale.ts
- apps/portal/src/styles.css
- apps/portal/test/account-pages-browser.test.ts
- apps/portal/test/installation-*.test.ts
- apps/portal/test/recovery-select-browser.test.ts
- apps/portal/test/staff-history-browser.test.ts
- apps/portal/test/backup-*-browser.test.ts
- packages/account-http/README.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-29-d813-portal-trouble.md
```
