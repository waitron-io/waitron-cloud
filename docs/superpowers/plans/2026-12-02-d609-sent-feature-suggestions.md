# D609 Sent feature suggestions for test venues

The watcher assigned the Sent reports slice to Lane J at 07:35 on 2 December. The owner said
“approved” to the design on 8 November at 14:28 (Lane G `archive/questions-to-2026-11-08.md`,
lines 205–206). [Approved design](../specs/2026-11-07-cloud-operator-console-support-design.md#see-what-leaves)

In one PR, let the eligible test venue owner reopen the exact title and description in **Sent reports**
after the existing signed box submission. Estimate 220–350 production lines and 230–400 test lines.
The box form, public feature list changes, staff moderation, votes, automatic reports, privacy and
retention policy, and production rollout are outside this local, synthetic slice.

1. **Keep the first receipt.** Extend `packages/account-http/test/country-feature-requests.test.ts`.
   After a fresh-proof retry, assert one row with the original body, time and owner. In
   `packages/registration/src/box-error-reports.ts`, save the checked attachment on first insert under
   the installation lock. Reuse the staff owner snapshot and preserve the reply and trimmed public text.
   Append `packages/registration/migrations/104_sent_feature_requests.sql` in `src/migrate.ts` with
   nullable exact body, receipt owner, first signed proof time and database receipt time. Leave earlier
   rows as they are because Cloud never saved their exact body. Advance only current migration pins.
2. **List and open.** Extend `packages/account-http/test/sent-reports.test.ts` with mixed paging at
   tied times, metadata-only list, scope refusals, replaced-box history and omission of earlier rows.
   In `packages/account-http/src/{app,sent-reports}.ts`, reuse browser proof, rate limit, live owner,
   recovery scope and final session recheck. For list, cursor and by-ID read require the matching venue,
   test gate and country, exact body, receipt owner and current tenure at first signed proof time.
   The proof dates the first accepted send. Order by database receipt time using the existing cursor.
   Give feature summaries `kind: 'feature-request'` with no bug version or status. Preserve bug shapes
   and reuse the exact-body detail reply with `descriptionBody: null` for a suggestion.
3. **Show the text.** Extend `apps/portal/test/sent-reports-{boundary,browser}.test.ts` to prove the
   new response shape and a signed send that opens the original fields, including whitespace, Unicode
   and literal markup. Use `apps/portal/src/{sent-reports-types,sent-reports-screen,locale}.ts` and the
   existing Sent reports controls. Label the entry as a feature suggestion. Read the title and description
   from the exact attachment and display both as literal text with the existing focus and close behavior.
   Update `docs/backlog.md` and `docs/box-error-reports.md` with what the slice proves.

Observe each new check fail before writing its change. Run the focused PostgreSQL files serially with
`scripts/test-postgres.mjs`, including an upgrade with existing feature rows. Build the portal before
Chromium, run `pnpm typecheck` and inspect English and Spanish, light and dark, at 390 and 1280 pixels.
