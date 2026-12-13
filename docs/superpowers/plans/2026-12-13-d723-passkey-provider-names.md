# D723 Passkey provider names

Show the account owner one name per passkey in the existing list, using the password manager or device name when Cloud recognises it.

## Current design

- The watcher queued D723 at 09:52 CET on 13 December 2026 for the existing list with no layout change. Use `apps/portal/src/passkey-screen.ts` on Cloud main `189fcb49a` (13 December 2026) for the row and the [Cloud passkey section](../../product-and-platform.md#proposed-customer-and-identity-model) for context.
- Waitron’s root `DESIGN.md` covers its Dashboard and Till. Cloud’s current Account screen is the design reference for this row. The repository has no approved Cloud passkey drawing.
- Follow the copy in Waitron’s `apps/dashboard/src/screens/profile-screen.ts` and `apps/dashboard/src/i18n/strings.ts`. The 5 November 2026 revision `ccbec1f3c178` retains `Passkey {number}` in both languages. The 3 December 2026 revision `961c7f93c2` uses the provider as the title when known and falls back to that text, numbering from 1 in list order.

## Pieces used

- In `apps/portal/src/passkey-screen.ts`, put the name before the added date in the existing first detail line. Reuse the row, date and time formatters, `wt-button` and `wt-form-actions`. Keep the existing styles in `apps/portal/src/styles.css`.
- Copy Waitron’s `packages/identity/src/passkey-providers.ts` map verbatim into `packages/registration/src/passkey-providers.ts`. Keep the source attribution from `4ff93586171a` (30 September 2026), including `passkeydeveloper/passkey-authenticator-aaguids` revision `3ff200dcb39337279d19c52d05b2ce699fdbce38`. Use the exact names, including **Apple Passwords**, **iCloud Keychain (Managed)** and **Google Password Manager**.

## Test first, then build

1. In `packages/registration/test/passkey-provider-migration.test.ts`, write “Release 117 passkeys survive the upgrade without provider names”. Pin Cloud `189fcb49ae3eddcd9fb5202d7e7ba1fb4310da4e` in `packages/registration/test/fixtures/migration-release.ts`. Seed a passkey on 117, then check that upgrading appends only 118, preserves the earlier migration records and credential data, and lists the old passkey with a null name.
2. In `packages/registration/test/passkeys.test.ts`, write “Registration and list return the same provider name”. Reuse its registration verifier fixture with real PostgreSQL. Check that the identifier from verification is stored, known Apple and Google names round-trip in both replies, and omitted, all-zero and unknown identifiers yield null names.
3. Extend “HTTP passkey journey enrols, lists, authenticates once and removes with fresh authority” in `packages/account-http/test/passkeys.test.ts`. Assert that both replies expose `providerName` and omit `aaguid`. Keep every current authority assertion.
4. In `apps/portal/test/passkey-response-boundary.test.ts`, write “Passkey replies accept a name, null or omission”. Exercise both list and registration replies and reject other value types. In `apps/portal/test/passkey-retained-list-browser.test.ts`, add “Passkey rows show provider names and numbered fallbacks”. Check one title per row with a known name, a null name and an omitted name.
5. Run the new or extended cases before changing product code and confirm they fail on the missing behaviour. Use `scripts/test-postgres.mjs` for database cases and `--test-concurrency=1` when files share the database.
6. Add `packages/registration/migrations/118_passkey_aaguid.sql` after `117_refused_venue_views.sql` in `packages/registration/src/migrate.ts`. Add a nullable `aaguid` column to `cloud_passkeys`. In `packages/registration/src/passkeys.ts`, save the authenticator model identifier SimpleWebAuthn returns at successful registration. Use it only for display and leave the column null for existing credentials.
7. Return `providerName` as a name or null in the account-scoped summaries for `GET /passkeys` and `POST /passkeys/registration/verify`. The existing handlers in `packages/account-http/src/passkeys.ts` already send these summaries. Preserve all sign-in, session and removal checks.
8. In `apps/portal/src/passkey-types.ts`, accept a name, null or omission from an older server. In `apps/portal/src/passkey-screen.ts` and `apps/portal/src/locale.ts`, use the provider or the Waitron fallback in both languages.

## Migration checks and finish

- Advance only the current-release expectations to 118. Keep exact historical names, positions, counts and digests, including 117’s position. In `schema-compatibility.test.ts`, keep exact recovery-count checks and now require 117 to be rejected and 118 accepted.
- Under `packages/registration/test/`, update `fixtures/allowance-schema.ts` and `migration-history.test.ts`, `registration.test.ts`, `schema-compatibility.test.ts`, `relay-worker.test.ts`, `owner-transfer.test.ts` and `staff-problem-reports.test.ts`.
- In that same directory, update `billing-allowance-migration.test.ts`, `billing-migration.test.ts` (74 migrations after 44), `mail-handoff-migration.test.ts`, `mail-suppression-migration.test.ts`, `remote-name-records-migration.test.ts`, `ses-feedback-migration.test.ts`, `stable-remote-names-migration.test.ts` and `venue-service-migration.test.ts`. Update `packages/translation/test/result-storage-upgrade.test.ts` too.
- Rerun the named cases and migration checks, including “list and proof-confirmed removal stay account-scoped” in the store tests. Build the portal and inspect the names, dates and removal button in Chromium in English and Spanish, in light and dark themes, at 390 and 1280 pixels.
- Document the new row text in `docs/product-and-platform.md` and the response field in `packages/account-http/README.md`. Clear only provider-name display from `docs/backlog/identity-and-organisations.md`.

Keep browser credential sync, guessed names or backfills, icons, attestation changes, live lookups and a new shared package out of scope.

Allow roughly 110–150 product lines including the copied map and migration, plus 150–240 test lines including the migration expectation updates.
