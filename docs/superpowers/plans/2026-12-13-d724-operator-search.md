# D724 · Country operator search

In the country action demo, find a venue by name, then find its owner account and recent staff reports. **Show email** reveals the verified sign-in address after Activity history records the display. Changing country clears the search.

The watcher cleared the country routes and their PostgreSQL checks as the first pull request on 13 December 2026 at 12:57 CET. Cloud #1660 landed those routes and Activity entries. This cut builds the find screen and its browser checks. Cloud #1661 moved the staff report command to the signed-in country route separately.

## Reuse search

- `rg -n 'operatorVenue|OperatorVenue|operator-venues' apps/portal/{src,test}` found the existing venue search, controller, link and browser journey. Extend them for the detail read and reuse the country sign-in and venue controls.
- `rg -n 'operatorVenues|countryCode' packages/account-http/src` found the signed-in Cloud actions response and the configured country. Use the existing response to supply the country shown on the drawing. Reuse the name formatter in `apps/portal/src/screens.ts`.
- `rg -n 'formatDateTime|staffHistoryFailed|refreshSentReports' apps/portal/src` found the report date format, failure text and Refresh button. Use them with the existing Sent reports list spacing and Activity row.

## Current design

- The owner approved [D609, Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) at 14:28 CET on 8 November 2026, recorded in Lane G's archived questions. The operator signs in on each country's own site. Worldwide handles health and deployments. [Country boundary](../specs/2026-10-22-cloud-production-deployment-design.md#4-the-shape-countries-a-global-layer-cells-machines)
- The owner chose “Build it as drawn (Recommended)” at 16:17 CET on 13 December 2026, quoted in Lane G's questions at 16:25. The approved frames are in Lane G's `receipts/d724-operator-search/drawing/revision-2/README.md` (search, venue, email) and `revision-3/README.md` (report failure). Use Refresh only on failure and the Activity action **Sent reports listed**.

## Pieces used

- Reuse the search form, results list, status, alert and buttons in `apps/portal/src/operator-venues-screen.ts`. Use its Cloud card and UI Core’s outlined `wt-input` search pattern from Waitron’s DESIGN.md. Show report dates with `apps/portal/src/dates.ts`’s `formatDateTime` and versions as returned. On the owner side, add labels to the existing `staff-history-screen.ts` row for actor, action, time and scope.
- Reuse the country operator sign-in, request verification token, origin check, limits and transaction handling in `packages/account-http/src/operator-venues.ts`. Keep the gate in `packages/account-http/src/app.ts` and use the existing history writer and owner feed.

## Build

- **Server first, landed in #1660.** The country routes sit under the existing demo gate. Production activation, refused-read history, grants, issue links and comments stay open.
- **Read.** Keep venue name search. When the operator opens a result, use the existing recorded by-ID read to include the current owner’s account ID from `organisation_memberships`. Add `owner-account/reveal-email` and `reports/find` under `/api/account/operator/venues/`. Use the same configured country and test-venue checks. Query at most ten recent staff report summaries by venue and sending box, including reports with no logs. Return box and report IDs, date and version. Report contents and older lookup stay open.
- **Reveal.** Bind the button to the venue and expected owner. Use the same signed-in country operator check and request verification as venue reads (`authorize` in `operator-venues.ts`). Follow the organisation-before-venue lock order. Recheck the owner and operator after waits. Refuse when the owner changed or `cloud_credentials.email_verified_at` is missing. Return the address only after history commits. A history failure returns a temporary error with no data.
- **Record.** Keep `venue.viewed`. Add `account.email_displayed` with the account as subject and `installation.staff_reports_listed` with the sending box as subject, once per displayed box. Both new events require venue scope. Use `packages/registration/src/security-audit.ts`, a new migration listed in `migrate.ts` for event types and the account subject, and `locale.ts` and `staff-history-screen.ts` for labels. History contains actor, action, time and scope only.
- **Clear.** Validate replies in `apps/portal/src/api.ts`. Keep input and results in memory in the venue controller and screen. Clear both on every departure in `apps/portal/src/app.ts`, including after a browser history restore. Discard late replies. Reuse the headers in `packages/account-http/src/portal.ts`.

## Checks

- In `packages/account-http/test/operator-venues.test.ts`, use real PostgreSQL to prove **configured operator finds only country test rows**, **venue and report reads commit history**, and **email reveal withholds the address after handover, missing verification or history failure**. Keep the existing venue checks and update the latest-migration pins.
- In `apps/portal/test/cloud-actions-journey.test.ts`, prove **operator finds all three kinds** and **switching country and returning clears results** by navigating between two country origins and restoring the first page with Back, including a late reply. Extend `staff-history-browser.test.ts` to prove **the owner sees the email display without its contents**. Inspect both languages and themes at 390 and 1440 pixels.
- Run each new case red before implementation and green after. Use `mktemp -d` for a disposable copy. Remove each lookup and disclosure guard in turn and check the matching assertion fails. Update `docs/security-audit.md` and narrow `docs/backlog.md` item 6. Keep production use, account search outside a venue and history for refused email displays or report lists open by name. The original estimate for both slices was 430 product and 425 test lines. If the estimate exceeds 1,000 added lines, propose venue and owner search with audited email first.
