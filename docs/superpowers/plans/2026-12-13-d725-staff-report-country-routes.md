# D725 · Staff reports through signed-in country routes

## Reuse search

- `rg -n 'reports/find|staffProblemReports|staff_reports_(read|listed)' packages` found #1660’s route and the two-query reader. Extend the route and reuse the reader and both Activity events. [Route](../../../packages/account-http/src/operator-venues.ts#L56) · [Reader](../../../packages/operations/src/staff-problem-reports.ts#L9)
- `rg -n 'login/(email|factor)|getSetCookie' packages/account-http apps/portal scripts` found password and code sign-in. Reuse the endpoints, cookie names and synthetic outbox fixture. [Sign-in](../../../packages/account-http/src/app.ts#L287) · [Fixture](../../../packages/account-http/test/fixtures.ts#L41)

On 8 November 2026 at 14:28 CET the watcher recorded the owner’s “approved” on D609 (#1091 at `34bde31d3d`). On 13 December at 15:12 CET the watcher asked for full reports on the existing route, then a signed-in command with today’s output and production selection. “No owner-email reveal” applies to D725. [D609 design](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) · [D724 plan](2026-12-13-d724-operator-search.md)

## 1. Serve the full read

- Extend `POST /api/account/operator/venues/reports/find` with `{environment: "test" | "production"}` for full reports. Keep `{venueId}` returning the ten test-venue summaries with existing order, fields and history for D724. Wire `CLOUD_OPERATOR_FULL_REPORTS=1` (default off) through `packages/account-http/src/{server-cli,server,app,operator-venues}.ts` for the full request. The demo guard still covers summary, search and email. Reuse the configured operator session check, exact `Origin`, `X-CSRF-Token`, rate limits and no-store response.
- Move the reader to `packages/registration/src/staff-problem-reports.ts` and export it from `index.ts`. Join box, venue and legal business for the configured country in the rows and both counts. Exclude missing or unknown country links. Filter by saved report environment so promotion preserves older reports. Return the existing `{environment,reports,groups}`, including later descriptions, details, sorted distinct codes and reports without logs. Keep 100 rows, latest received first with box and report IDs ascending on ties. Order groups by code and numeric version. For code/version pairs in the displayed rows, count distinct staff reports across matching retained history and sum automatic occurrences as decimal strings.
- Run at most two payload queries in a read-only, repeatable-read transaction with a ten-second statement limit. In the history transaction, check the session, then lock organisations, venues and boxes by ID at each level, then reports by box and report ID. Cleanup takes the organisation lock before clearing its country link. Refuse if any selected report’s environment, box, venue, organisation or country changed or vanished. Record `installation.staff_reports_read` once per displayed box with the signed-in actor. Recheck the session and release data only after history commits. [Cleanup lock order](../../../packages/registration/src/data-lifecycle.ts#L89)

## 2. Switch the command

In `packages/operations/src/staff-reports-cli.ts`, require `--country-origin` and `--environment test|production`. Use HTTPS, allowing HTTP on loopback for proof. Prompt on a terminal with password and codes hidden. Use `/api/account/login`, then `/api/account/login/email` or `/api/account/login/factor` when challenged. Keep the session and verification cookies in memory and send the verification value as `X-CSRF-Token`. Refuse redirects, bound request time and response size, validate the full reply, and attempt `/api/account/logout` on exit. Remove the database and actor inputs. Keep terminal-escaped JSON on stdout after success. On refusal or failed history, exit 1 with empty stdout and a fixed error on stderr.

## Checks and size

- In `operator-venues.test.ts` keep the summary checks. Add switch and production isolation, authorisation and malformed-request refusals, mixed-country and unlinked rows and counts, a scope change during a lock wait, and failed history with no data or partial entries. Keep the receiver’s late-description and group assertions through the scoped reader.
- Move the operations test’s two-query, write-refusal and 200,000-report deadline checks to the route and reader. Preserve ties, older totals, missing logs and terminal escaping. Use the existing synthetic account fixture and injected terminal input to check both environments, including populated production output. Exercise argument and no-terminal refusals, failed sign-in before report access and empty stdout on refusal. Run new cases red then green. Delete each new guard in a disposable copy to prove its check fails. List replaced checks in the PR.

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 \
  packages/account-http/test/operator-venues.test.ts \
  packages/account-http/test/staff-problem-reports.test.ts \
  packages/operations/test/staff-problem-reports.test.ts
pnpm typecheck
```

Update `docs/{local-monitoring,security-audit,backlog}.md` (item 6) and `packages/account-http/README.md`. Use disposable PostgreSQL and synthetic accounts. Live deployment stays open. Estimate 210–280 product and 250–330 test lines for stage 1, then 120–170 product and 90–140 test lines for stage 2. If stage 1 exceeds about 1,000 added lines, land it separately and move the command in stage 2.
