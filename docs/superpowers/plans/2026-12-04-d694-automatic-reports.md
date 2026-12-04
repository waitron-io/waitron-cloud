# D694 Automatic reports in Sent reports

A test venue can turn on automatic error reports in Waitron and open the exact body of each new accepted send in Cloud’s **Sent reports**. [Waitron #4025](https://github.com/clintongormley/waitron/pull/4025) already provides the default-off choice, field explanation and paired sender. Cloud will use that choice. D609 also calls for a real report example beside the switch. That example belongs in Waitron’s Setup and Cloud services screens. Ask the watcher to route it to a Waitron lane, using a report actually emitted in a synthetic run. The Cloud receipt can work on its own with the released sender.

## Save and open the receipt

1. Add migration `108_automatic_report_receipts.sql` and list it in `packages/registration/src/migrate.ts`. Add nullable `automatic_receipt_owner_id` and `automatic_report_body` to `installation_error_reports`. Leave earlier rows alone because they lack the original bytes. In `packages/registration/src/box-error-reports.ts`, capture the exact validated signed JSON and the venue’s last committed owner on the first insert for a test venue with an owner. Reuse the staff report’s owner lookup without taking a membership lock after the venue lock. An identical retry keeps the original row, body and owner. Keep the receiver’s proof, validation, replies and release-hold calculations.
2. In `packages/account-http/src/sent-reports.ts`, add an automatic row to the same query used for list, page anchors and detail. Require a test report and test venue, the first receipt’s account and the existing `reported_at >= owner_since` check. Keep the current owner, venue and account recovery checks. Continue to show staff and feature receipts through their existing response formats. Add `kind: 'automatic'` with version in the summary and exact body in the detail.
3. In `apps/portal/src/{sent-reports-types,sent-reports-screen,locale}.ts`, accept the new response and show **Automatic report** with the version. Open the saved body in the existing plain-text view. The build covers synthetic venues and leaves production data handling, hosted service telemetry and the rest of the operator console to their existing work.

## Focused checks

- `packages/account-http/test/box-error-reports.test.ts` proves that a signed send stores one exact body and first owner, a retry after ownership changes keeps both, and production reports gain no receipt. Run the existing release-hold cases as written.
- `packages/account-http/test/sent-reports.test.ts` proves that the owner can list and open the receipt across a mixed page. Direct reads and lists exclude foreign and earlier-owner reports, delayed reports dated before ownership, and old rows without an exact body.
- `apps/portal/test/sent-reports-{boundary,browser}.test.ts` checks the new reply shape and opens a signed automatic report from a venue card. Build the portal and inspect English and Spanish in light and dark at 390 and 1280 pixels. Reuse the existing browser fixture and its screenshot switch.
- Run each new behaviour red then green. Use the PostgreSQL wrapper for the signed send and reads. Update the migration inventory expectations in the affected tests, preserving their earlier assertions. Update `docs/box-error-reports.md`, `docs/backlog.md` and `packages/account-http/README.md` to show the tested scope and the remaining switch-on example.

Estimated additions are 60–95 product lines and 90–140 test lines, plus the pinned migration updates and documentation.
