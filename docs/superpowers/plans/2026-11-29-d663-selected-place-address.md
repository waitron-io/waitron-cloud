# D663 Resolve a selected place to a Spanish address

On a registered test box, search by venue name or street and choose a suggestion to get an editable Spanish address with the street name and number, postcode, city and province.
Keep manual entry available when Google supplies only part of the address. Live completeness remains unmeasured. See D663 in Lane J’s `queue.md` and the owner’s 29 November setup note, “also, we can autocomplete on the venue's name as well, not just the street”.

## Signed route and Lane E handoff

In `packages/account-http/src/address-lookup.ts`, reuse signed version 1 on `POST /api/installations/address-lookup`. Add optional `placeId` beside `text` in each candidate, using Google’s `placePrediction.placeId` when safe. Keep other suggestions and their text if a single ID is missing or unusable. Keep text validation during rollout for older Cloud and Waitron clients.

Accept exactly `version`, `kind`, `workflowId` and one of `selectedPlaceId` or `selectedText` for `kind: "validate"`. Reject both, neither, extra fields and unsafe IDs before reserving provider usage.
Use the same lease, workflow, fresh operation ID, admission and single validation slot for either choice.

Give Lane E (A1662 part 2) this format through the watcher. Preserve optional `placeId` through the Waitron server, whose current parser reads only `text` and accepts extra candidate keys. Pass IDs through the country-pack adapter and send `{"version":1,"kind":"validate","workflowId":"…","selectedPlaceId":"…"}` when present. Keep `selectedText` for text-only candidates.
Read the existing `workflowId`, `expiresAt`, `provider` and `fields` (`addressLine1`, nullable `addressLine2`, `postalCode`, `city`, `province`, `countryCode: "ES"`). Keep the draft editable and retain country-pack checks on save. A partial reply must reach the form. In Waitron, retain the place ID as the suggestion ID when supplied.

## Provider request and address fields

In `packages/account-http/src/address-lookup-google.ts`, keep the Spain filter, `es`/`en` and five-result limit. Autocomplete already searches names and streets. Accept 1–2,048 ASCII letters, digits, hyphens or underscores in suggestions and selections. This Cloud limit fits the signed body and covers Google’s published long IDs. Encode the ID as one path segment. [Google Autocomplete](https://developers.google.com/maps/documentation/places/web-service/place-autocomplete) · [Google place IDs](https://developers.google.com/maps/documentation/places/web-service/place-id)

Send one `GET https://places.googleapis.com/v1/places/{placeId}?languageCode=es` with the key header, no body and `X-Goog-FieldMask: addressComponents,postalAddress` (both Essentials). Accept `ES` from the postal region or the country component’s `shortText`. Reject missing, foreign or conflicting country evidence. Build the postal address from the street, number, unit, postcode, locality and province. Use `longText` except for the country code and use postal fallbacks for postcode, locality and province. Ignore shared tags such as `political` when checking for conflicting components. [Google Place schema](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places#PostalAddress)

Send that address to Address Validation and use its existing decoder for the editable draft. Google’s street autocomplete exception excludes point-of-interest lookup, and the Places terms do not clearly cover keeping its structured fields. Address Validation terms cover replacing cached fields with the person’s confirmation or correction. Exclude retries, ID or draft storage, database changes and production enablement. [Places policy](https://developers.google.com/maps/documentation/places/web-service/policies#autocomplete_for_end_user_addresses) · [Google EEA service terms](https://cloud.google.com/terms/maps-platform/eea/maps-service-terms)

## Calls, price and trial cap

Each search uses one Autocomplete request. An admitted place selection uses up to one Details Essentials and one Address Validation request. Text selection still uses one Address Validation request. The signed workflow has one selection slot and availability uses no provider calls. Share the existing five-second deadline across the selection and keep the response limit for each request.

At the published first paid global tier, 15 searches and 15 selections by place ID cost $0.37245 before tax if the free allowances are exhausted and validation bills at Pro ($0.49245 at Enterprise). The per-1,000 rates are $2.83 for Autocomplete, $5 for Details Essentials and $17 for Address Validation Pro ($25 for Enterprise). [Google pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
Keep the existing per-request billing for the trial. Google’s session model can waive searches and an interim Essentials call when a session ends with Address Validation Enterprise. Compare that route during billing qualification. [Google session pricing](https://developers.google.com/maps/documentation/places/web-service/session-pricing)

The owner’s 18:23 answer in `desk/done/20261129-1821-J-a1662-private-test-cloud.md` capped the earlier private trial at 15 searches and 15 validations. Its private settings used 3,113 and 18,700 millionths of a euro and a €0.327195 budget ceiling. The watcher’s 22:42 decision keeps the approved ceiling and uses the combined selection price in the existing meter. The ceiling can end the trial before its call limits. Confirm actual billing and key access before seeking separate live-trial clearance. This work uses simulated replies.

## Tests and size

- Start with failing checks in `packages/account-http/test/address-lookup-google.test.ts`. Use simulated replies to check candidate IDs, the exact Details GET and field mask, and the structured validation request and postal fallbacks. Exercise partial results, foreign replies and a text-only candidate alongside a valid ID. Check that the business label stays out of line 1. Preserve text and transport checks.
- In `packages/account-http/test/address-lookup.test.ts`, use signed requests, PostgreSQL and fake fetch. Check old text selection, the ID reply shape, one Details request followed by one Validation request, one debit per selection and the shared validation slot. At a small cap, verify zero dispatch or debit for availability, cap refusals, unsafe IDs and mixed inputs. Check that call rows omit the address and ID.
- Run `pnpm --dir packages/account-http exec node --test test/address-lookup-google.test.ts` and use the Lane J test-box helper for `node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/address-lookup.test.ts`. Observe the new checks fail before the change and pass after it.
- Update `docs/address-lookup-trial.md` with the wire contract and manual path and `docs/backlog.md` under Free services for open-source Waitron with simulated evidence and open live billing and box qualification. Estimate 75–105 production lines and 80–110 test lines.
