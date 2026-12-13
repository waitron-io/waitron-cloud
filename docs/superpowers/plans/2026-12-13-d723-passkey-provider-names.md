# D723 Passkey provider names

Show one name per passkey in the existing account list. Newly added passkeys show the password manager or device when Cloud recognises its identifier. Existing passkeys and keys with an unknown identifier show a numbered name.

## Current design

- The watcher queued D723 at 09:52 CET on 13 December 2026 for the existing list with no layout change. Use `apps/portal/src/passkey-screen.ts` on Cloud main `189fcb49a` (13 December 2026) for the row and the [Cloud passkey section](../../product-and-platform.md#proposed-customer-and-identity-model) for context.
- Waitron’s root `DESIGN.md` covers its Dashboard and Till. Cloud’s current Account screen is the design reference for this row. The repository has no approved Cloud passkey drawing.
- Follow Waitron’s `apps/dashboard/src/screens/profile-screen.ts` and `apps/dashboard/src/i18n/strings.ts` at `ccbec1f3c178` (5 November) and `961c7f93c2` (3 December). The fallback is `Passkey {number}` in English and `Passkey {number}` in Spanish. Count all rows from 1 in list order, so numbers can change after removal.

## Pieces used

- In `apps/portal/src/passkey-screen.ts`, use the `<strong>` title from `account-security-screen.ts` inline before the added date in the existing first detail line. Reuse the row, date and time formatters, `wt-button`, `wt-form-actions` and `styles.css`.
- Copy Waitron’s 80-line `packages/identity/src/passkey-providers.ts` into `packages/registration/src/passkey-providers.ts` with its source attribution from `4ff93586171a` (30 September 2026).

## Test first, then build

1. In `packages/registration/test/passkey-provider-migration.test.ts`, write “Release 117 passkeys survive the upgrade without provider names”. Pin Cloud `189fcb49ae3eddcd9fb5202d7e7ba1fb4310da4e` in `packages/registration/test/fixtures/migration-release.ts`. Seed a passkey on 117, then check that upgrading appends only 118, preserves the earlier migration records and credential data, and lists the old passkey with a null name.
2. In `packages/registration/test/passkeys.test.ts`, write “The list names supported providers from enrolled passkeys”. Give the registration verifier fixture an identifier per test. With real PostgreSQL, check that `fbfc3007-154e-4ecc-8c0b-6e020557d7bd`, `dd4ec289-e01d-41c9-bb89-70fa845d4bf2` and `ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4` give **Apple Passwords**, **iCloud Keychain (Managed)** and **Google Password Manager** respectively. Check that the store saves all-zero and unknown identifiers and lists them with null names.
3. Extend “HTTP passkey journey enrols, lists, authenticates once and removes with fresh authority” in `packages/account-http/test/passkeys.test.ts`. Assert that the list exposes `providerName` and omits `aaguid`. Keep all authority assertions.
4. In `apps/portal/test/passkey-response-boundary.test.ts`, test that the list accepts a name, null or an omitted field, and refuses malformed names. In `apps/portal/test/passkey-retained-list-browser.test.ts`, verify the exact titles `Apple Passwords`, `Passkey 2` and `Passkey 3` for rows with known, null and omitted names.
5. Run the new or extended cases before changing product code and confirm they fail on the missing behaviour. Use `scripts/test-postgres.mjs` for database cases and `--test-concurrency=1` when files share the database.
6. Append `118_passkey_aaguid.sql` in `packages/registration/migrations/` and `packages/registration/src/migrate.ts`. Add nullable `cloud_passkeys.aaguid` of type `uuid`. In `packages/registration/src/passkeys.ts`, save the model identifier SimpleWebAuthn returns at successful registration, including all-zero and unknown IDs. PostgreSQL gives the lookup its canonical lowercase value. Use the identifier only for display.
7. Add `providerName` to the account-scoped summaries sent by the existing `GET /passkeys` handler. In `apps/portal/src/passkey-types.ts`, accept a nonblank name of up to 80 characters, null or omission. Render the name or the Waitron fallback in `passkey-screen.ts` using `locale.ts`.

## Migration checks and finish

- Advance only the current-release expectations to 118. Keep exact historical names, positions, counts and digests, including 117’s position. In `schema-compatibility.test.ts`, keep exact recovery-count checks and now require 117 to be rejected and 118 accepted.
- Under `packages/registration/test/`, update `fixtures/allowance-schema.ts` and `migration-history.test.ts`, `registration.test.ts`, `schema-compatibility.test.ts`, `relay-worker.test.ts`, `owner-transfer.test.ts` and `staff-problem-reports.test.ts`.
- In that same directory, update `billing-allowance-migration.test.ts`, `billing-migration.test.ts` (74 migrations after 44), `mail-handoff-migration.test.ts`, `mail-suppression-migration.test.ts`, `remote-name-records-migration.test.ts`, `ses-feedback-migration.test.ts`, `stable-remote-names-migration.test.ts` and `venue-service-migration.test.ts`. Update `packages/translation/test/result-storage-upgrade.test.ts` too.
- Rerun the named cases and migration checks, including “list and proof-confirmed removal stay account-scoped” in the store tests. Build the portal and inspect the names, dates and removal button in Chromium in English and Spanish, in light and dark themes, at 390 and 1280 pixels.
- Document the existing-key fallback in `docs/product-and-platform.md`, the list field in `packages/account-http/README.md` and the map source in `docs/identity-upstream-review.md`. Clear provider-name display from `docs/backlog/identity-and-organisations.md`.

Keep browser credential sync, guessed names or backfills, icons, attestation changes, live lookups and a new shared package out of scope.

Allow roughly 110–150 product lines including the copied map and migration, plus 150–240 test lines including the migration expectation updates.
