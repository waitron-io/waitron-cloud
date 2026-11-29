# D663 Resolve a selected place to a Spanish address

On a registered test box, search by venue name or street and choose a suggestion to get an editable Spanish address with the street name and number, postcode, city and province.
Keep manual entry available when Google supplies only part of the address. Live completeness remains unmeasured. See D663 in Lane J’s `queue.md`.

## Signed route and Lane E handoff

In `packages/account-http/src/address-lookup.ts`, reuse signed version 1 on `POST /api/installations/address-lookup`. Add optional `placeId` beside `text` in each candidate, using Google’s `placePrediction.placeId` when safe. Keep other suggestions and their text if a single ID is missing or unusable. Keep text validation during rollout for older Cloud and Waitron clients.

Accept exactly `version`, `kind`, `workflowId` and one of `selectedPlaceId` or `selectedText` for `kind: "validate"`. Reject both, neither, extra fields and unsafe IDs before reserving provider usage.
Use the same lease, workflow, fresh operation ID, admission and single validation slot for either choice.

Give Lane E (A1662 part 2) this format through the watcher. Preserve optional `placeId` through the Waitron server, whose current parser reads only `text` and accepts extra candidate keys. Pass IDs through the country-pack adapter and send `{"version":1,"kind":"validate","workflowId":"…","selectedPlaceId":"…"}` when present. Keep `selectedText` for text-only candidates.
Read the existing `workflowId`, `expiresAt`, `provider` and `fields` (`addressLine1`, nullable `addressLine2`, `postalCode`, `city`, `province`, `countryCode: "ES"`). Keep the draft editable and retain country-pack checks on save.

## Provider request and address fields

In `packages/account-http/src/address-lookup-google.ts`, keep the Spain filter, `es`/`en` and five-result limit. Autocomplete already searches names and streets. Accept 1–2,048 ASCII letters, digits, hyphens or underscores in suggestions and selections. This Cloud limit fits the signed body and covers Google’s published long IDs. Encode the ID as one path segment. [Google Autocomplete](https://developers.google.com/maps/documentation/places/web-service/place-autocomplete) · [Google place IDs](https://developers.google.com/maps/documentation/places/web-service/place-id)

Send one `GET https://places.googleapis.com/v1/places/{placeId}?languageCode=es` with the key header, no body and `X-Goog-FieldMask: addressComponents,postalAddress` (both Essentials). Reuse the five-second deadline, 64 KiB limit, redirect refusal and fixed errors. Exclude retries, fallback requests, place ID storage, database changes and production enablement. [Google Place Details](https://developers.google.com/maps/documentation/places/web-service/place-details)

Decode Details separately because its top-level Place uses component `types`, `longText` and `shortText`. Reuse the defensive readers and reply shape. Keep the text decoder.
Require `ES` from `postalAddress.regionCode` or `country.shortText`. Build line 1 from `route` and the supplied `street_number` when present. Use `subpremise` or null for line 2.
Read `postal_code`, `locality` and `administrative_area_level_2`, with `postalAddress.postalCode`, `.locality` and `.administrativeArea` as fallbacks. Google documents the last field as Spain’s province. [Google Place schema](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places#PostalAddress)
Return the existing partial draft when Google omits fields. Use empty strings for missing fields and keep a supplied street even without a number. Reserve sanitized `malformed` with `dispatched: true` for bad shape, conflicting duplicate components, or missing, foreign or contradictory country evidence.

## Calls, price and trial cap

A completed lookup uses one Autocomplete call per search request while you type, plus one Details call for selection. At five searches per lookup, the 15-search cap covers three completed lookups. Attempted calls count even when replies fail. Availability and refusals before admission use zero calls and zero address allowance.

At Google’s first paid global tier, Autocomplete costs $2.83 per 1,000 and Details Essentials $5 per 1,000, each with 10,000 free monthly. The full 15 + 15 costs $0.11745 at those rates outside the free caps, before tax. Keep per-request pricing for this trial. An Essentials session still bills its first 12 searches. [Google session pricing](https://developers.google.com/maps/documentation/places/web-service/session-pricing)
The text path still calls Address Validation at a listed $17 per 1,000 for Pro or $25 per 1,000 for Enterprise, with actual billing unverified. [Google pricing](https://developers.google.com/maps/billing-and-pricing/pricing)

Keep the approved private trial settings at 15 suggestions and 15 validations. Keep the configured unit prices of 3,113 and 18,700 millionths of a euro and the €0.327195 budget ceiling (15 of each at those prices). The admission budget keeps the higher text-validation rate for both paths. The call limits apply independently of Google’s invoice. [Test Cloud settings](../../test-cloud.md#configure-address-lookup-for-test-boxes)
Bring the price and billing category change, test key eligibility and permission to keep a confirmed Places address to the watcher now. Use simulated replies. Any live trial needs separate clearance. [Address lookup scope](../../address-lookup-scope.md#google-can-propose-an-address-you-must-confirm-what-you-keep)

## Tests and size

- Start with failing checks in `packages/account-http/test/address-lookup-google.test.ts`. Fake fetch to pin name and street requests, candidate IDs, the single GET and exact field mask, structured mapping and postal fallbacks. Exercise partial results, foreign replies and a text-only candidate alongside a valid ID. Check that the business label stays out of line 1. Preserve text and transport checks.
- In `packages/account-http/test/address-lookup.test.ts`, use signed requests, PostgreSQL and fake fetch. Check old text selection, the ID reply shape, one dispatch and debit per admitted call, and the shared validation slot. At a small cap, verify zero dispatch or debit for availability, cap refusals, unsafe IDs and mixed inputs. Check that call rows omit the address and ID.
- Run `pnpm --dir packages/account-http exec node --test test/address-lookup-google.test.ts` and use the Lane J test-box helper for `node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/address-lookup.test.ts`. Observe the new checks fail before the change and pass after it.
- Update `docs/address-lookup-trial.md` with the wire contract and manual path and `docs/backlog.md` under Free services for open-source Waitron with simulated evidence and open live billing and storage checks. Estimate 75–105 production lines and 80–110 test lines.
