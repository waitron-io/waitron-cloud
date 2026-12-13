# D722 Refused venue views

An owner can see when operator staff tried to view their venue and Cloud refused the read. Build the refused-view half of the 13 December 2026 09:52 CET Lane G queue item from [the backlog](../../backlog.md#launch-platform-work-in-priority-order). Base is D721 (#1657), `4ae2e96d9956357a7581ed6fa3d32d3be183d011`. Email displays wait for the console screen that first shows an address. This work adds one event to the existing screen and makes no new claims about unidentified lookups.

**Current design**

- The owner replied “approved” to D609’s [Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) at 14:28 CET on 8 November 2026, recorded in Lane G’s `archive/questions-to-2026-11-08.md:205–206`. This is the design approval. The driver owns plan review and handoff.
- Use the current D701/D721 owner Activity history on Cloud main as the drawing for this row.

**Pieces used**

- Reuse the Activity row, shared date and time formatting, short venue and staff references, organisation picker, buttons and loading and empty states. In `apps/portal/src/staff-history-screen.ts` and `apps/portal/src/locale.ts`, add “Venue view refused” and “Consulta del local rechazada” to the existing layout.
- Reuse the D721 audit writer, owner feed and rollback-before-recording pattern. Keep the existing route and demo, country, session, operator and request guards.

**Build**

- In `packages/account-http/src/operator-venues.ts`, collect refusal events only for the rows the existing by-ID or name read would return after its scoped lookup and result-size filter. Let the D721 `recordRefusal` helper take that list. Put the pending `venue.viewed` inserts and the final authorisation check inside its savepoint. If the check refuses, undo all pending views, write one refusal per selected venue in the existing organisation order, then commit before `afterCommit` sends the original error. Expiry returns the guarded 401 without venue data. A failed audit write returns the existing 503 without data or partial history. Early refusals, empty results and over-limit results keep their existing responses.
- In `packages/registration/src/security-audit.ts`, add `venue.view_refused` with the venue’s organisation, venue as subject, the initially authenticated staff account as actor, a fresh source UUID per row and the existing event time. The [fixed SQL list](../../../packages/registration/migrations/116_staff_history_coverage.sql#L1-L24) requires `packages/registration/migrations/117_refused_venue_views.sql` and an entry in `packages/registration/src/migrate.ts`. Preserve migration 116 and earlier rows.
- Pin the D721 base in `packages/registration/test/fixtures/migration-release.ts`. Update the current release pins in `packages/registration/test/fixtures/allowance-schema.ts` and the registration `.test.ts` files named `billing-allowance-migration`, `billing-migration`, `mail-handoff-migration`, `mail-suppression-migration`, `migration-history`, `owner-transfer`, `registration`, `relay-worker`, `remote-name-records-migration`, `schema-compatibility`, `ses-feedback-migration`, `stable-remote-names-migration`, `staff-problem-reports` and `venue-service-migration`. Update `packages/translation/test/result-storage-upgrade.test.ts` too. Keep historical pins and assertions.

**Focused proof**

- `packages/account-http/test/operator-venues.test.ts` — Reuse the search lock test’s PostgreSQL setup to hold a history insert past the session deadline. Cover a direct read and an over-limit search narrowed to exact matches. In the search, block the second organisation’s insert so the first view is pending. Assert `401 session_expired` with no venue data and exactly one refusal per selected venue with the expected actor and no success rows from the attempt. Reject the second refusal insert in a separate case and assert 503 with no data or partial batch. Keep the existing success, scope and limit checks.
- `packages/registration/test/security-audit.test.ts` — Upgrade from 116, preserve existing events and read the new fixed event through the owner feed. `apps/portal/test/staff-history-browser.test.ts` — Check the bilingual refusal row, time, venue and staff references. Build the portal and inspect both languages in light and dark at 390 and 1280 pixels.
- Run the named cases to see the intended failures first, then rerun the named files after the fix. Use `scripts/test-postgres.mjs` for database tests with `--test-concurrency=1` when sharing a database.

Update `docs/security-audit.md` and the `docs/backlog.md` sentence in the same PR, leaving email displays open. Estimate 150–200 product lines and 150–200 test lines, including pin updates.
