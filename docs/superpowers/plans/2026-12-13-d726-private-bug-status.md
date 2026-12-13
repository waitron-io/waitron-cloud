# D726 · Private bug status

## Reuse search

`git log --all --oneline --grep='D651\|private bug\|bug status'` found landed D651 (#1479, `15eb314ec`). Searching `bugStatus`, `parseBoxReportVersion` and `staff_reports_listed` found the list, version validator and Activity pattern. `staff-bug-status` writes directly without Activity. Migration `093_staff_bug_status.sql` requires an issue link to save status.

### Current design

Owner approved D609 on 8 November 2026 at 14:28 CET (“approved”, Lane G `archive/questions-to-2026-11-08.md:205–206`). Watcher assigned D726 on 13 December at 16:09. Test venue owners see **Open**, **Being worked on** or **Fixed in version X**, with Activity for staff changes. Searches of Cloud and Waitron `DESIGN.md`’s Current drawings found no separate approved Sent reports drawing. Lane G sent the shipped list and Activity row to Lane P at 16:32 CET in English and Spanish, light and dark, at 390 and 1280 pixels. Get the drawing review before building. [D609, Report from the box](../specs/2026-11-07-cloud-operator-console-support-design.md#report-from-the-box) · [See what leaves](../specs/2026-11-07-cloud-operator-console-support-design.md#see-what-leaves) · [Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible)

### Pieces used

Keep `apps/portal/src/sent-reports-screen.ts`’s shipped list, formatting, labels and exact details. Reuse `staff-history-screen.ts`’s Activity row. Add “Bug report status changed” and “Estado del informe de error actualizado” in `locale.ts`. Preserve owner scope on all reads, including tenure in `packages/account-http/src/sent-reports.ts`. Reuse D724’s operator and audit paths and D725 (#1661)’s `packages/operations/src/staff-reports-cli.ts` identity triples and terminal sign-in, HTTP and sign-out flow.

## Build after clearance

1. In `packages/account-http/src/operator-venues.ts`, add one demo POST at `/api/account/operator/venues/reports/status` with `venueId`, `installationId`, `reportId` (operation ID), `status` (`open`, `in_progress`, `fixed`) and `fixedVersion`. Require configured country/operator, origin, CSRF, rate limits and fresh action proof. Lock organisation, venue, installation and report in order. Hold country scope and recheck proof and eligibility after waits. Require a test venue and test staff report with a stored body. Reuse `parseBoxReportVersion` from `packages/registration/src/box-error-reports.ts` for `fixed`, with null otherwise. Commit actual changes with a venue-scoped `installation.bug_status_changed` event through `packages/registration/src/security-audit.ts`, using the box as subject. The event carries actor, time and scope. Treat unset status as Open and return the saved status and version after commit.
2. Register `packages/registration/migrations/120_private_bug_status.sql` in `migrate.ts`. Allow status with an absent or complete valid issue pair. Extend the audit event allowlist. Preserve existing links, statuses and migration files.
3. **Watcher decision.** Replace `packages/operations/src/staff-bug-status-cli.ts` in place with a signed-in manual command. The old writer bypasses Activity. Share D725’s flow and use existing `/api/account/action-proof` email or authenticator steps. Clear the cutover and check replacements before build. Defer GitHub linking and refresh. Keep `staff-bug-status.ts` and its tests as reference for the work label and validated release marker. Closure alone has no effect. Keep GitHub links and text server-side. No new table, provider call or operator screen.

## Checks and size

- `packages/registration/test/staff-problem-reports.test.ts` checks legacy linked and unlinked rows. Add acceptance for status with both issue fields empty and retain the existing malformed-pair refusals. Advance current migration pins. `packages/account-http/test/operator-venues.test.ts` checks all three states, valid and invalid versions, origin, CSRF, permission, exact scope and proof after waits, event counts and audit failure rollback.
- Keep `packages/account-http/test/sent-reports.test.ts` owner and non-disclosure checks. Switch the writer fixture in `apps/portal/test/sent-reports-browser.test.ts` and keep its assertions. `apps/portal/test/staff-history-browser.test.ts` checks the bilingual Activity label without private payloads. Replace fake-GitHub workflow checks in `packages/operations/test/staff-bug-status-cli.test.ts` with signed-in proof, exact request, refusal and sign-out. List replacements in the PR.

Run checks red then green with disposable PostgreSQL. Build before browser tests and run `pnpm typecheck`. Update `docs/backlog.md`, `docs/local-monitoring.md`, `docs/box-error-reports.md` and `docs/security-audit.md`. Estimate 200–260 new product lines and 230–320 test lines, plus 70–95 product lines moved from D725.
