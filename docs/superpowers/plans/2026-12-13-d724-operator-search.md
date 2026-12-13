# D724 · Country operator search

In the country action demo, find a venue by name, then find its owner account and recent staff reports. **Show email** reveals the verified sign-in address after Activity history records the display. Changing country clears the search.

## Current design

- The owner approved [D609, Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) at 14:28 CET on 8 November 2026, recorded in Lane G's archived questions. The operator signs in on each country's own site. Worldwide handles health and deployments. [Country boundary](../specs/2026-10-22-cloud-production-deployment-design.md#4-the-shape-countries-a-global-layer-cells-machines)
- The current screen is [the venue page on main](../../../apps/portal/src/operator-venues-screen.ts#L28) at `2745deaaa7e3`. The Cloud tree and Waitron's `DESIGN.md` Current drawings have no matching frame. The proposed controls and rows need a drawing under the owner’s 7 December rule. Ask the watcher to name who draws it and to obtain the owner’s approval before code.

## Pieces used

- Reuse the search form, input, help, results list, status and alert lines, and shared `wt-button` from `apps/portal/src/operator-venues-screen.ts`. Show report dates with `apps/portal/src/dates.ts`’s `formatDateTime` and versions as returned. On the owner side, add labels to the existing `staff-history-screen.ts` row for actor, action, time and scope.
- Reuse the country operator sign-in, request verification token, origin check, limits, transaction and refusal handling in `packages/account-http/src/operator-venues.ts`. Keep the gate in `packages/account-http/src/app.ts` and use the existing history writer and owner feed.

## Build

- **First cut.** Extend `/operator/venues` under the existing demo gate. The queue names authenticated routes that the CLI already calls. `staff-reports-cli.ts` opens PostgreSQL directly and has no Cloud sign-in. Recommend that the watcher confirm a country portal cut followed separately by moving the CLI to the country routes. Preserve the existing maintenance command pending that cut. Production activation, grants, issue links and comments stay open. [CLI](../../../packages/operations/src/staff-reports-cli.ts#L10) · [Run instructions](../../local-monitoring.md#inspect-staff-problem-reports)
- **Read.** Keep venue name search. When the operator opens a result, use the existing recorded by-ID read to include the current owner’s account ID from `organisation_memberships`. Add `owner-account/reveal-email` and `reports/find` under `/api/account/operator/venues/`. Use the same configured country and test-venue checks. Query at most ten recent staff report summaries by venue and sending box, including reports with no logs. Return box and report IDs, date and version. Report contents and older lookup stay open.
- **Reveal.** Bind the button to the venue and expected owner. Recommend the same operator session and request verification as venue reads. Follow the organisation-before-venue lock order. Recheck the owner and operator after waits. Refuse when the owner changed or `cloud_credentials.email_verified_at` is missing. Return the address only after history commits. A history failure returns a temporary error with no data.
- **Record.** Keep `venue.viewed`. Add `account.email_displayed` with the account as subject and `installation.staff_reports_listed` with the sending box as subject, once per displayed box. Track `venue.account_email_refused` and `venue.staff_report_list_refused` after rollback for identified venues. All four require venue scope. Use `packages/registration/src/security-audit.ts`, a new migration listed in `migrate.ts` for event types and the account subject, and `locale.ts` and `staff-history-screen.ts` for labels. History contains actor, action, time and scope only.
- **Clear.** Validate replies in `apps/portal/src/api.ts`. Keep input and results in memory in the venue controller and screen. Clear both on every departure in `apps/portal/src/app.ts`, including after a browser history restore. Discard late replies. Reuse the headers in `packages/account-http/src/portal.ts`.

## Checks

- In `packages/account-http/test/operator-venues.test.ts`, use real PostgreSQL to prove **configured operator finds only country test rows**, **venue and report reads commit history**, and **email reveal withholds the address after handover, missing verification or history failure**. Keep the existing venue checks and update the latest-migration pins.
- In `apps/portal/test/cloud-actions-journey.test.ts`, prove **operator finds all three kinds** and **switching country and returning clears results** by navigating between two country origins and restoring the first page with Back, including a late reply. Extend `staff-history-browser.test.ts` to prove **the owner sees the email display without its contents**. Inspect both languages and themes at 390 and 1280 pixels.
- Run each new case red before implementation and green after. Use `mktemp -d` for a disposable copy. Remove each lookup and disclosure guard in turn and check the matching assertion fails. Narrow `docs/backlog.md` item 6 and update `docs/security-audit.md`. Estimate 430 product and 425 test lines. If the estimate exceeds 1,000 added lines, propose venue and owner search with audited email first.
