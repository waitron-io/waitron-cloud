# D676 staff-only trial use

The trial usage reader will count a day when staff use remote access. Customers can visit the menu and availability pages without adding trial days. Traffic reporting still includes both channels. The watcher settled this slice at 16:13 CET on 1 December in Lane J `questions.md`, applying the owner-approved [Waitron customer-menu design §7](https://github.com/clintongormley/waitron/blob/6fff9efdbb9d1f9dd304d67ca8781f7f76978f6b/docs/superpowers/specs/2026-11-24-customer-menu-design.md#L248-L250), after Cloud PR #1545.

1. In `packages/registration/test/billing-trial-usage.test.ts`, use the stored `processId:sequence:installationId:channel` reference format in the fixture, with staff as the default. Keep every existing assertion. Add three public-only dates to the case with complete coverage and assert zero trial days. In the distinct-date case, also put public traffic on the third date. Assert two days until staff use remote access on that date, then three. Run the registration command before implementing the filter and check that public traffic caused both wrong counts.
2. In `packages/registration/src/traffic-days.ts`, add an optional final `channel?: 'staff'` argument to `readTrafficDays`. When present, match the exact `:staff` suffix in the existing positive-event query before grouping by UTC date. The suffix is generated in `packages/registration/migrations/048_billing_allowances_traffic.sql:136` and copied onto positive ledger events in `packages/remote-access/src/traffic-store.ts:91–97`. This also filters events already recorded for open trials. Pass `'staff'` only from `packages/registration/src/billing-trial-usage.ts` within the existing repeatable-read transaction. The coverage and completeness checks still use both channels. `TrafficStore.days` continues to use the unfiltered call.
3. In `packages/remote-access/test/traffic-days.test.ts`, use the existing signed traffic fixture to show that `TrafficStore.days` returns a public-only date and sums both channels on a shared date. This check is expected to pass before and after the filter. Run the focused commands and repeat the trial regression in a disposable copy with the filter removed. Restore the filter and confirm the tests pass.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/billing-trial-usage.test.ts test/billing-trials.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/remote-access exec node --test --test-concurrency=1 test/traffic-days.test.ts test/traffic-store.test.ts
pnpm typecheck
```

Use the Lane J test-box wrapper for the PostgreSQL commands. Update the D676 sentence in `docs/backlog.md` and clarify the three-day rule in §4 and the acceptance example in `docs/superpowers/specs/2026-10-29-cloud-billing-design.md`. Keep the paired-box checks, four-phone exercise and rollout open. The trial threshold, translation and solver checks, gateway configuration and stored data stay as they are. Automatic trial decisions and production switch-on are separate work.

**Estimate.** Add 5–10 production lines and 20–35 test and fixture lines, with small documentation edits.
