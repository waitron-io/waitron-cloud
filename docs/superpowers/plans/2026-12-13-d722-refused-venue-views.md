# D722 Refused venue views

An owner can see when operator staff tried to view their test venue and Cloud refused the read. The existing operator venue route is available in the LAN action demo. Build the refused-view half of the 13 December 2026 09:52 CET Lane G queue item from [the backlog](../../backlog.md#launch-platform-work-in-priority-order). Base is D721 (#1657), `4ae2e96d9956357a7581ed6fa3d32d3be183d011`. Email displays wait for the console screen that first shows an address.

**Current design**

- The owner replied “approved” to D609 at 14:28 CET on 8 November 2026. The [design's opening note](../specs/2026-11-07-cloud-operator-console-support-design.md#d609-support-and-the-operator-console) records that approval, and [Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) covers customer-linked refusals. The original decision is in Lane G’s `archive/questions-to-2026-11-08.md:205–206`.
- Use the existing D701 owner Activity history as the drawing, with the D721 labels on Cloud main.

**Pieces used**

- Reuse the Activity row, shared date and time formatting, short venue and staff references, organisation picker, buttons and loading and empty states. In `apps/portal/src/staff-history-screen.ts` and `apps/portal/src/locale.ts`, add “Venue view refused” and “Consulta del local rechazada” to the existing layout.
- Reuse the D721 audit writer, owner feed and rollback-before-recording pattern. Keep the existing route and demo, country, session, operator and request guards.

**Build**

- In `packages/account-http/src/operator-venues.ts`, let D721’s `recordRefusal` helper take a list. Use only the venues the existing lookup and result-size filter select for the reply. Put the pending `venue.viewed` inserts and final authorisation check inside its savepoint. On a refusal from that check, undo all pending views and write one refusal per selected venue in the same organisation order. Commit before `afterCommit` sends the usual error, including `401 session_expired` on expiry. An audit database failure returns 503 without venue data or partial history. An early refusal or a lookup with no selected venues adds no customer entry.
- In `packages/registration/src/security-audit.ts`, add `venue.view_refused` with the venue’s organisation, venue as subject, the initially authenticated staff account as actor, a fresh source UUID per row and the existing event time. The [fixed SQL list](../../../packages/registration/migrations/116_staff_history_coverage.sql#L1-L24) requires `packages/registration/migrations/117_refused_venue_views.sql` and an entry in `packages/registration/src/migrate.ts`. Preserve migration 116 and earlier rows.
- Pin the D721 base in `packages/registration/test/fixtures/migration-release.ts`. Update the current release pins in `packages/registration/test/fixtures/allowance-schema.ts` and the registration `.test.ts` files named `billing-allowance-migration`, `billing-migration`, `mail-handoff-migration`, `mail-suppression-migration`, `migration-history`, `owner-transfer`, `registration`, `relay-worker`, `remote-name-records-migration`, `schema-compatibility`, `ses-feedback-migration`, `stable-remote-names-migration`, `staff-problem-reports` and `venue-service-migration`. Update `packages/translation/test/result-storage-upgrade.test.ts` too. Keep historical pins and assertions.

**Focused proof**

- `packages/account-http/test/operator-venues.test.ts` covers a direct read with the synthetic session deadline set before the request. Wait for PostgreSQL to confirm the history insert is blocked, then release it after the database clock passes the deadline. Expect `401 session_expired`, no venue data and just the refusal with its actor and venue. Reuse the two-organisation search setup to prove both pending views become refusals. Reject the second refusal insert in a separate case and expect 503 with no data or partial batch. Keep the existing success, scope and limit checks.
- Extend the upgrade case in `packages/registration/test/security-audit.test.ts`. Keep its release 115 fixture and assertions, apply pinned 116, then move to 117 with existing history. Check the new event through the owner feed. In `apps/portal/test/staff-history-browser.test.ts`, add the event to the examples and check both labels with the existing time, venue and staff references. Build the portal and inspect both languages in light and dark at 390 and 1280 pixels.
- Run the named cases to see the intended failures first, then rerun the named files after the fix. Use `scripts/test-postgres.mjs` for database tests with `--test-concurrency=1` when sharing a database.

Update `docs/security-audit.md` and the `docs/backlog.md` sentence in the same PR, leaving email displays open. Estimate 50–70 product lines and 100–150 test lines, including pin updates.
