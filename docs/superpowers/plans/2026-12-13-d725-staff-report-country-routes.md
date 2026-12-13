# D725 · Staff reports through signed-in country routes

## Reuse search

- `rg -n 'reports/find|staffProblemReports|staff_reports_(read|listed)' packages` found #1660’s route and the two-query reader. Extend the route and reuse the reader and both Activity events. [Route](../../../packages/account-http/src/operator-venues.ts#L56) · [Reader](../../../packages/operations/src/staff-problem-reports.ts#L9)
- `rg -n 'login/(email|factor)|getSetCookie' packages/account-http apps/portal scripts` found password and code sign-in. Reuse the endpoints, cookie names and synthetic outbox fixture. [Sign-in](../../../packages/account-http/src/app.ts#L287) · [Fixture](../../../packages/account-http/test/fixtures.ts#L41)

On 8 November 2026 at 14:28 CET the watcher recorded the owner’s “approved” on D609 (#1091 at `34bde31d3d`). On 13 December at 15:12 CET the watcher asked for full reports on the existing route, then a signed-in command with today’s output and production selection. “No owner-email reveal” applies to D725. [D609 design](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) · [D724 plan](2026-12-13-d724-operator-search.md)

## 1. Serve the full read

- Extend `POST /api/account/operator/venues/reports/find` with `{environment: "test"}` on the existing demo route. Keep the existing `{venueId}` ten-summary contract for D724. Reuse operator sessions, `Origin`, `X-CSRF-Token`, rate limits and no-store responses. The watcher cleared the plan on 13 December at 15:27 CET with the existing production refusal and no new switch. At 15:45 CET the watcher also cleared the refusal of the `production` selector on the demo route.
- Move the reader to `packages/registration/src/staff-problem-reports.ts` and export it from `index.ts`. Scope rows and both counts through box, venue and legal business, matching the venue’s organisation and the server’s country. Keep the database reader’s existing environment filter for later production activation. The demo route supplies `test` so promotion preserves earlier test reports. Return `{environment,reports,groups}` with later descriptions, details, sorted distinct codes and reports without logs. Keep the latest 100, with box and report IDs breaking ties. For displayed code/version pairs, retain sorted groups with distinct staff report counts and decimal automatic totals across retained country history.
- Run at most two payload queries in a read-only repeatable-read transaction with a ten-second limit per statement. In the history transaction, lock organisations, venues and boxes in ID order, then reports by box and report ID. Refuse if selected scope changed or vanished. Attribute `installation.staff_reports_read` once per box to the signed-in operator. Recheck that session inside the transaction after the waits and writes, then release data after commit. [Cleanup lock order](../../../packages/registration/src/data-lifecycle.ts#L97)

## 2. Switch the command

In `packages/operations/src/staff-reports-cli.ts`, require an HTTPS `--country-origin` (loopback HTTP for proof) and `--environment test|production`. The `production` choice exits with a refusal before sign-in. Prompt on a terminal with password and code hidden. Use `/login` and `/login/email` or `/login/factor` under `/api/account`, as challenged. Send `Origin` on every POST, keep cookies in memory, and send `X-CSRF-Token` for the read and logout. Refuse redirects, cap sign-in and reads at 45 seconds per call and the full reply at 2 MiB, and allow three seconds for logout. Verify the reply and print terminal-escaped JSON. Refusal exits 1 with empty stdout and fixed stderr. Replace database and actor inputs with the Cloud sign-in.

## Checks and size

- In account-http’s operator venue tests, keep the production refusal and summary checks, and cover access and input refusals, country-scoped rows and counts, and failed scope or history with no disclosure or partial entries. Keep the receiver’s assertions in `staff-problem-reports.test.ts`.
- Move operations’ two-query, writable-pool probe and 200,000-report/800-code deadline checks to the scoped reader and route. The writable-pool probe replaces the database URL override check. Preserve ties, older totals, empty logs and terminal escaping. Use `main(io)` with injected terminal input to check hidden prompts, both environments and full-size replies. Check real no-terminal refusal, failed sign-in, and empty stdout for a signed-in non-operator or failed history. Run with unusable database settings and inspect CLI imports for SQL access. Run red then green, prove guards by deletion in a `mktemp -d` copy, and list replaced checks in the PR.

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 \
  packages/account-http/test/operator-venues.test.ts \
  packages/account-http/test/operator-full-reports.test.ts \
  packages/account-http/test/staff-problem-reports.test.ts \
  packages/registration/test/staff-problem-reports-reader.test.ts \
  packages/operations/test/staff-problem-reports.test.ts
pnpm typecheck
```

Update `docs/{local-monitoring,security-audit,backlog}.md` (item 6) and `packages/account-http/README.md`. Explain country scope, which omits reports without a matching business country, and password and code sign-in. Qualify against disposable PostgreSQL and synthetic accounts. Live deployment requires separate authority. Estimate product/test additions of 210–280/250–330 lines for the route and 120–170/90–140 for the command. Split if the total passes about 1,000 added lines.
