# D609 Sent feature suggestions for test venues

The watcher assigned the Sent reports slice to Lane J at 07:35 on 2 December. The owner said
“approved” to the design on 8 November at 14:28 (Lane G `archive/questions-to-2026-11-08.md`,
lines 205–206). Claude reviewed the plan and the watcher cleared implementation at 07:50 on 2 December. [Approved design](../specs/2026-11-07-cloud-operator-console-support-design.md#see-what-leaves)

In one PR, let the eligible test venue owner reopen the exact title and description in **Sent reports**
after the existing signed box submission. Estimate 220–350 production lines and 230–400 test lines.
The box form, public feature list changes, staff moderation, votes, automatic reports, privacy and
retention policy, and production rollout are outside this local, synthetic slice.

1. **Keep the first receipt.** Extend `packages/account-http/test/country-feature-requests.test.ts`.
   Check that a fresh-proof retry, including after handover, leaves the original owner, body and times.
   In `packages/registration/src/box-error-reports.ts`, save `externalBody` exactly as verified with the
   owner snapshot, first signed proof time and database receipt time in one insert under the installation
   lock. Preserve the existing reply, attachment hash and byte checks, and trimmed public projection.
   Append `packages/registration/migrations/104_sent_feature_requests.sql` in `src/migrate.ts` with
   nullable receipt fields. Receipt owner can be null. Advance only current migration pins. Upgrade
   with an existing feature row and check that an identical retry leaves all its receipt fields null.
2. **List and open.** Extend `packages/account-http/test/sent-reports.test.ts` with mixed paging at
   tied times, metadata-only list, feature-specific scope refusals, replaced-box history and omission of earlier rows.
   Keep bugs visible and readable with the feature gate off. A proof signed before the new owner’s
   recorded `owner_since` yields no receipt for that owner even if the body arrives after handover.
   In `packages/account-http/src/{app,sent-reports}.ts`, reuse browser proof, rate limit, live owner,
   recovery scope and final session recheck. For list, cursor and by-ID feature read require the matching
   venue, test gate and country, exact body, receipt owner and current tenure at first proof time.
   Page by database receipt time using the existing cursor. Tag feature summaries and details with
   `kind: 'feature-request'`. Preserve bug shapes and return the exact feature body in detail.
3. **Show the text.** Extend `apps/portal/test/sent-reports-{boundary,browser}.test.ts` to prove the
   new response shape and a signed send that opens the original fields, including whitespace, Unicode
   and literal markup. Check the same suggestion appears trimmed in the country list in one assertion. Use
   `apps/portal/src/{sent-reports-types,sent-reports-screen,locale}.ts` and the existing controls.
   Label the entry as a feature suggestion. Read the title and description from the exact attachment
   and display both as literal text. Update `docs/backlog.md` and `docs/box-error-reports.md`.

Observe each new check fail before writing its change. Run the focused PostgreSQL files serially with
`scripts/test-postgres.mjs`. Build the portal before Chromium, run `pnpm typecheck` and inspect
English and Spanish, light and dark, at 390 and 1280 pixels.
