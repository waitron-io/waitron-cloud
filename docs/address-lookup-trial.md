# Try address suggestions

## What the Mac trial measured

On 24 November 2026, the trial used Cloud’s Google client on a Mac. It asked for suggestions once per public address,
validated the first choice and compared every editable field with the independent
reference. It counted street and house number together as line 1. Case and spacing
were normalized, alternate spellings had to be listed before the run, and postcodes
had to match exactly. The 40 cases included 10 restaurants or shops, 6 registered
flats, 8 rural lodgings and 16 civic addresses including the Canaries and Ceuta.
Half of the queries omitted the postcode. The flat references cover the street
entrance. They have no apartment or floor numbers to check.

| Pass | Cases | Every field right | Draft with a mismatch | No draft | Suggest / validate |
| --- | ---: | ---: | ---: | ---: | ---: |
| First pass | 40 | 16 | 8 | 16 | 40 / 40 |
| Repeat the failed cases after the mapping fixes | 24 | 6 | 18 | 0 | 24 / 24 |
| Last result after the first two passes | 40 | 22 | 18 | 0 | 64 / 64 total across both passes |

The synthetic tests reproduce refusals for Spanish country names in Catalan and
Basque, and missing street and province fields when Google supplies them in its
structured postal address. The repeat pass produced drafts for all 16 cases that
had returned none. Its strict score recorded 14 street mismatches, 6 locality
mismatches, 2 postcode mismatches and 1 missing province. A draft can have more
than one mismatch. In Spain, Google uses the postal administrative area for the
province. [Google Address Validation reference](https://developers.google.com/maps/documentation/address-validation/reference/rest/v1/TopLevel/validateAddress#PostalAddress)

The follow-ups rechecked all 14 street mismatches against the reference. Twelve
had the same street and house number once spelling and formatting were normalized.
One of those drafts still had a locality mismatch. One first choice led to a
different street, locality and postcode. Another first choice named the expected
street, but validation returned a street outside the reference spellings at the
same house number and postcode. The earlier strict score also flagged its
locality. The field-only receipt leaves the street difference unresolved. Four
other cases had a mismatch outside the street line. Two had a wrong locality,
one had a wrong locality and postcode, and one lacked a province.

| Trial result | Cases |
| --- | ---: |
| Every field right on strict comparison | 22 |
| Every field right after accepting equivalent street spellings | 11 more |
| First choice still wrong | 7 |
| Wrong first choice recovered by the third suggestion | 1 |
| Other wrong first choices checked only at position one | 6 |

The strict score was **22 out of 40**. The spelling checks identified 11 more
complete cases by allowing accents, punctuation, articles, equivalent street
types and number order while requiring the same house number. Those checks
used fresh suggestions and validation replies. For six cases, they confirmed the
street and house number while the earlier strict pass supplied the other field
scores. Both lists checked at positions two and three had a complete third
choice. One of those rescued a wrong first choice.

The final adapter preserves the structured street when the postal line names a
different one. The first two passes recorded no draft that had a structured
street with a missing number component, the case affected by that review fix.

The first two passes ran at 20:26–20:28 UTC and used 128 requests. The follow-ups
at 21:18 and 21:22 UTC used 40 more, ending at 168 of the 170 authorized calls
(86 suggestion and 82 validation requests). All passes omitted the Google session
token. The owner’s billing report for 16 October and 24 November is needed to
confirm the billing category for validation without a session token.
[Google’s session pricing](https://developers.google.com/maps/documentation/places/web-service/session-pricing)

The [civic](evaluations/spanish-addresses.json) and [tourism-register](evaluations/spanish-residential-addresses.json)
references supply 30 cases. The other street references come from [Botín](https://botin.es/en/contacto-botin/),
[Casa Lucio](https://casalucio.es/contacto/), [Lhardy](https://lhardy.com/contacto/),
[Mercado de San Antón](https://www.esmadrid.com/compras/mercado-de-san-anton),
[7 Portes](https://7portes.com/es/7-portes-restaurant/localizacion-y-contacto/),
[Can Culleretes](https://culleretes.com/es/contacto/), [Arzak](https://www.arzak.es/en/contact-us/),
[Akelarre](https://akelarre.net/en/contact-and-location/), [Casa Carmela](https://www.casa-carmela.com/es/aviso-legal/)
and [El Rinconcillo](https://www.elrinconcillo.es/contacto/).

## Test the signed route

Run the signed test route against PostgreSQL and a simulated provider:

```sh
node scripts/test-postgres.mjs exec node --test packages/account-http/test/address-lookup.test.ts
```

Eligible test boxes can look up addresses at the same time. Cloud gets the owner
from the registered box. Start a fresh workflow after an ownership transfer.
Lookup is off by default. The configured service is available only to registered
test boxes. The [test Cloud settings](test-cloud.md#configure-address-lookup-for-test-boxes)
explain how to enable it for an approved rehearsal. The Mac trial above called
the provider directly. The four Waitron forms still need their connected-box check.

## Sign each request through the box's existing connection

POST `/api/installations/address-lookup` with the existing machine-v1
`{payload,signature}` envelope, action `address-lookup`, a fresh per-call
`operationId` and a live matching installation lease. Use no browser Origin
header, URL query, account selector or provider key. The normal installation
proof format is described in the [integration contract](waitron-integration-contract.md#existing-staff-v1-compatibility-facts).

When the form opens, send the signed body `{"version":1,"kind":"available"}`.
Show search when Cloud returns HTTP 200 with `{"available":true}`. This request uses
the ordinary installation request limits. It uses no address allowance and sends
nothing to Google. Keep manual entry available on any other reply.

Generate one lowercase UUID `workflowId` for the address you are looking up.
Sign a JSON.stringify body such as:

```json
{"version":1,"kind":"suggest","workflowId":"123e4567-e89b-42d3-a456-426614174001","query":"Calle de Prueba 12, Madrid","language":"es"}
```

A successful reply contains that `workflowId`, an ISO `expiresAt`,
`provider: "google"` and a list of candidates. Each candidate has `text` and may
include a Google `placeId`. Search by street or venue name, using `es` or `en`.
Google searches in Spain. If the first reply is lost, keep its workflow ID and
send a fresh operation ID. Each admitted suggestion counts, including one you
abandon. Cloud refuses repeated operation IDs.

When you choose a suggestion with a place ID, sign this body:

```json
{"version":1,"kind":"validate","workflowId":"123e4567-e89b-42d3-a456-426614174001","selectedPlaceId":"synthetic-place-id"}
```

Cloud looks up the place’s structured address, then sends it to Google Address
Validation within one five-second deadline. Ask the person to confirm or correct
the draft before saving. A suggestion without an ID, or a client that only reads
the text, uses `selectedText` in place of `selectedPlaceId`. That path sends the
text directly to Address Validation.

The reply contains `workflowId`, `expiresAt`, `provider` and editable `fields`:
`addressLine1`, nullable `addressLine2`, `postalCode`, `city`, `province` and
`countryCode: "ES"`. Missing fields are empty strings, except null line 2. If
the selected place only identifies a town or area, the street stays blank.
Resolve Google’s province label through your country pack and keep your
existing checks on Save.

Keep manual text editable and show Google Maps attribution. Choosing a suggestion
starts validation. Keep every field visible and editable so **Save** confirms the
address the person sees. Cloud records the call type, time, paid or free class,
and the account, venue, box, workflow and operation IDs for its limits. Cloud discards
queries, place IDs and drafts.

## How the limits work

A workflow lasts fifteen minutes from its first admitted suggestion. It allows
one selection. Cloud counts the selection before sending it, so a failed or
uncertain provider reply still counts. A place selection can make two provider
requests under that one selection. A suggestion needs room for one validation as well.
Another workflow can use that room first.

Alongside the configured venue or owner allowance, the test service applies daily
and monthly spend caps for all requests and a separate share for free accounts.
Daily and monthly periods start at midnight in Pacific time. Lookup attempts,
including refusals, have separate per-minute limits of 30 per box, 60 per network
and 60 per owner. Cloud charges the owner’s counter after the box’s check passes.

| Refusal | What you do |
| --- | --- |
| 400 invalid input | Correct the body; no provider attempt occurred. |
| 401 invalid proof, 403 revoked or permission denied | Restore the box's current authority. |
| 403 forbidden after an operator stop | Keep manual entry available until the operator resumes lookup. |
| 409 conflict | Use manual entry or start a fresh workflow. |
| 410 expired | Start a new workflow. Earlier calls stay counted. |
| 429 rate limited | Keep manual entry available and respect Retry-After. |
| 503 unavailable | Keep manual entry available; do not automatically resend. |

Provider errors include `dispatched`. `true` means Cloud attempted at least one provider request.
Google billing is reported separately. Cloud sends nothing when settings or the
key are missing, the box loses authority, or admission fails.

### Diagnose a provider refusal

If Google refuses a lookup, search the account log for `Google address lookup refused`.
The warning gives Google's HTTP status and any recognised error codes, such as
`INVALID_ARGUMENT` and `API_KEY_INVALID`. Its fields are limited to those codes to
keep keys and typed addresses out of the log.

## Stop or resume a test venue

In the LAN action demo, sign in as the configured operator and open
**Cloud actions → Find a venue**. Search by name, choose the venue, and select
**Stop address suggestions** or **Allow address suggestions**. Verify your
sign-in when prompted. The page records which venues you view and each change
you make. Allowing suggestions keeps the provider settings and usage limits in force.

Search for a full name of any length or enter at least three characters for
a partial match. Exact names come first. The venue page shows its ID to help
you distinguish venues with the same name.

### Database fallback

Use this fallback outside the LAN demo or when more than ten venues share
the exact name. A cap email in the LAN demo can also open the affected venue directly.

Connect to your test Cloud account database. If you need the venue ID, replace
`Café Lunar` with the name as saved and look it up. Compare the country and
organisation ID when several venues share the name.

```sql
SELECT v.id, v.display_name, b.country_code, v.organisation_id
FROM venues v
LEFT JOIN legal_businesses b ON b.id = v.legal_business_id AND b.organisation_id = v.organisation_id
WHERE v.environment = 'test' AND lower(v.display_name) = lower('Café Lunar')
ORDER BY b.country_code, v.organisation_id, v.id;
```

These commands leave no entry in the operator history. Replace the example ID
with the test venue's ID in each command. Use the first command to stop lookup.

```sql
INSERT INTO address_lookup_stopped_venues (venue_id)
SELECT id FROM venues WHERE environment = 'test' AND id = '11111111-1111-4111-8111-111111111111'
ON CONFLICT DO NOTHING;
```

`INSERT 0 1` means you stopped the venue. `INSERT 0 0` means it was already
stopped or the ID matched no test venue. Once the venue is stopped, Cloud
refuses new availability checks and lookups. Calls already admitted can finish.
Use this command to resume lookup with the venue's usage intact.

```sql
DELETE FROM address_lookup_stopped_venues
WHERE venue_id IN (SELECT id FROM venues WHERE environment = 'test' AND id = '11111111-1111-4111-8111-111111111111');
```

`DELETE 1` means you resumed lookup. `DELETE 0` means there was no stop for
that test venue, or the ID matched no test venue. After either command, check
the state. `t` means stopped, `f` means resumed, and no row means the ID matched
no test venue.

```sql
SELECT EXISTS (SELECT 1 FROM address_lookup_stopped_venues WHERE venue_id = venues.id) AS lookup_stopped
FROM venues WHERE environment = 'test' AND id = '11111111-1111-4111-8111-111111111111';
```

To stop lookup for every test box, remove
`CLOUD_ADDRESS_LOOKUP_SETTINGS` and rerun the deployment driver's `up` command so
it recreates the account process. See the [test Cloud settings](test-cloud.md#configure-address-lookup-for-test-boxes).

The first refusal for a cap, scope and period writes the cap and period to the
account log. It also queues a warning if the operator is configured and verified
at that time. If a cap for a given scope already refused a call this period,
setting up the operator later leaves that particular warning until next period.
Shared caps cover either all lookups or all free accounts.
In the LAN action demo, a cap warning for an individual venue links to that
venue's page. Outside the demo it includes the venue ID for the database
fallback. A venue that stops exactly at its limit sends no warning. The demo
captures the email in its private inbox. A deployment needs an operator and a
qualified relay to send it.

The account worker checks for old call records every minute. It deletes up to
1,000 per pass once they belong to a previous Pacific calendar month and are
more than 30 minutes old. The overlap gives a search that crosses midnight time
to finish and keeps a partly deleted workflow from regaining time. After its
last row is deleted, a fresh suggestion request can reuse its ID and counts
as a new call.
