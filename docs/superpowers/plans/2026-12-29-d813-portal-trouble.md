# D813 · Venue trouble and Activity history

## Reuse search

- `rg 'maskPlan|venueOverview|current_verification' packages` — extend existing reads. Use catalogue.ts:281,320 for pending checks and ties.
- `rg 'venueChoiceLabels|SecurityAuditStore|backupOverdue|remoteFaults' apps/portal packages` — extend history and reuse alerts. Skip chooser labels with IDs.
- `rg -i 'continuous copy|copia continua' apps packages docs` — reuse recovery wording. D813 leaves email untouched. Lane H’s A2596 ships the shared words in Waitron and updates Cloud’s dependency and email checks (relay-staff-notices.ts:3–5).

## Current design

Owner approved the [design](../specs/2026-12-28-portal-layout-design.md) on 28 December 2026 at 18:06 (“y”). Venues, One venue, Backups and Activity history override round seven’s home, venue-ok/off/none and backups drawings. Use the 28 December board (mock.ts:53–102). Keep history layout. Ledger F3/6/11/28/35/53–56/62.

## Pieces used

Keep installation-screen.ts venueRow, dashboard-status-dot, wt-card, refresh and Preparation, backup-screen.ts formatRecentMinute, staff-history-screen.ts rows, empty states and paging, dates.ts timestamps. Share page-parts.ts contact, remote-screen.ts trial link and billing-screen.ts price.

## One PR after D812 PR 1 lands

Rebased onto #1862. Run named tests red then green with disposable PostgreSQL. Rebuild portal before browser tests.

1. **installations** — derive needsPlan alongside maskPlan in listWithSession. In venueOverview return it and latestSnapshotVerification only after rechecking ownership. Validate both. Test newest remaining snapshot failing over older verified, pending, absent and deleting. Nonowners retain current summaries without advice.
2. **account-pages-browser, recovery-select-browser** — group by legalBusinessId, excluding removed venues. Use headings for multiple businesses. Keep Recovery’s chooser only. Rank once per design lines 110–117, worst then name. Test competing faults, five minutes and remoteFaults. Extend account-pages-browser.test.ts:1010–1046 with connected production venues without monitoring (venue-overview.ts:21). Separately show Remote access and Live backup failures from service state or fresh failed/degraded health. Test checkGuestReadiness on a production venue, working then failing. Watcher, 29 December 09:48 — remember a front-page 404 on a failed check and omit the warning for it. Keep readiness unchanged. Test a switched-off menu, timeout and reopening. Count provisioning for a previously opened current address and a moved domain record (opened_names and record_moved_at). Exclude initial setup. Live backup is unavailable at real venues (D779, note in backlog). Add no signal. No backups means none left or service off. With no verified backup, show Checking until the oldest kept copy exceeds 24 hours by Cloud creation time (backup-alarm.ts:29), then No verified backup even with a five-hour-old upload. Use backupOverdue for verified copies. Keep open verification warnings.
3. **installation-browser, backup-list-browser** — show the worst problem with an amber dot in each owner’s row. Reserve “No problems” for clear venues. Show one matching step above the cards (design lines 132–149). Assert it appears once. Mark secondary trouble with an amber dot only. Remove the Backups warning banner and Remote access fault lines from the owner’s summary. Keep dates, check results, service status and reasons on the linked pages. Test remote/block links, verified time, local reassurance, Contact and setup versus Connected. Load Billing for eligible owners only. Check venue canStartTrial before price/trial. Hide access expiry. Use Live backup / Copia en directo throughout recovery too, recoverable time or unknown, Checking, Checked and Failed its check. Preserve downloads.
4. **security-audit, api-transport, staff-history-browser** — SecurityAuditStore.page matches venues within organisation and compares account actors with session. Validate exact keys in staff-history-types.ts. Test paging without Billing/installations, Unknown venue only when missing, Venue when unnamed, approved introduction and You/Another owner/Waitron/The box. Keep subject labels, number duplicate organisations, hide IDs.

J checks Spanish and English, light/dark, 390/1280. Update guides/backlog. Preserve routes and permissions. Seek lane P review.

```
Land-check:
product: 190-360
tests: 210-400
files:
- packages/remote-access/src/guest-readiness.ts
- packages/remote-access/src/probe.ts
- packages/remote-access/test/probe.test.ts
- packages/registration/src/installations.ts
- packages/registration/src/security-audit.ts
- packages/registration/test/security-audit.test.ts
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
- apps/portal/test/api-transport.test.ts
- apps/portal/test/installation-*.test.ts
- apps/portal/test/recovery-select-browser.test.ts
- apps/portal/test/staff-history-browser.test.ts
- apps/portal/test/backup-*-browser.test.ts
- packages/account-http/README.md
- docs/security-audit.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-29-d813-portal-trouble.md
```
