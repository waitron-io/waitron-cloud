# D724 · Country operator search

In the country action demo, find a venue by name, then find its owner account and recent staff reports. **Show email** reveals the verified sign-in address after Activity history records the display. Changing country clears the search.

## Current design

- The owner approved [D609, Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) at 14:28 CET on 8 November 2026, recorded in Lane G's archived questions. The operator signs in on each country's own site. Worldwide handles health and deployments. [Country boundary](../specs/2026-10-22-cloud-production-deployment-design.md#4-the-shape-countries-a-global-layer-cells-machines)
- The current screen is [the venue page on main](../../../apps/portal/src/operator-venues-screen.ts#L28) at `2745deaaa7e3`. The Cloud tree and Waitron's `DESIGN.md` Current drawings have no matching frame. The proposed controls and rows need a drawing under the owner's 7 December rule for undrawn screens. Obtain approval for the drawing before code.

## Pieces used

- Reuse the search form, input, help, results list, status and alert lines, and shared `wt-button` from `apps/portal/src/operator-venues-screen.ts`. Use the report date and version format from `sent-reports-screen.ts` and `dates.ts`, and the actor, action, time and scope row from `staff-history-screen.ts`.
- Reuse the country operator sign-in, request verification token, origin check, limits, transaction and refusal handling in `packages/account-http/src/operator-venues.ts`. Keep the test-only gate in `app.ts` and use the D721 history writer and owner feed.

## Build

- **First cut.** Extend `/operator/venues` under the existing demo gate. The queue names authenticated routes that the CLI already calls. `staff-reports-cli.ts` opens PostgreSQL directly and has no Cloud sign-in. Recommend that the watcher confirm a country portal cut followed separately by moving the CLI to the country routes. Preserve the existing maintenance command pending that cut. Production activation, grants, issue links and comments stay open. [CLI](../../../packages/operations/src/staff-reports-cli.ts#L10) · [Run instructions](../../local-monitoring.md#inspect-staff-problem-reports)
- **Read.** Keep the current venue search. Add `owner-account/read`, `owner-account/reveal-email` and `reports/find` under `/api/account/operator/venues/`. Scope by selected venue, configured country and test environment. Find its current owner and return the account ID. Return up to ten recent staff report summaries with sending box ID, report ID, date and version, including reports with no logs. Contents and older-report lookup stay open.
- **Record.** Find the owner through `organisation_memberships` and bind email reveal to the venue and expected owner. Recheck ownership and authority after waits. Use the existing organisation-before-venue lock order. Commit separate history actions for account views, report lists and email displays before returning the corresponding data. On history failure, return a temporary error with no data. Record refusals after rollback when Cloud knows the customer. Save actor, action, time and scope. Add event labels in `locale.ts` and `staff-history-screen.ts`, and register the event shapes in `packages/registration/src/security-audit.ts` and a new migration listed in `migrate.ts`.
- **Clear.** Validate replies in `apps/portal/src/api.ts`. Keep input and results in memory in the venue controller and screen. In `app.ts`, clear both on each departure, including after a browser history restore, and discard late replies from the previous page. Reuse the existing cache and referrer headers.

## Checks

- In `packages/account-http/test/operator-venues.test.ts`, use real PostgreSQL to prove **configured operator finds only country test rows**, **account and report reads commit history**, and **email reveal returns no email after handover or history failure**. Keep the existing venue checks and update the latest-migration pins.
- In `apps/portal/test/cloud-actions-journey.test.ts`, prove **operator finds all three kinds** and **switching country and returning clears results**, including a late reply. Extend `staff-history-browser.test.ts` to prove **the owner sees the email display without its contents**. Inspect both languages and themes at 390 and 1280 pixels.
- Run each new case red before implementation and green after. In a disposable copy remove each lookup and disclosure guard in turn and check the matching assertion fails. Narrow `docs/backlog.md` item 6 and update `docs/security-audit.md`. Estimate 430 product and 425 test lines. If the estimate exceeds 1,000 added lines, propose venue and owner search with audited email first.
