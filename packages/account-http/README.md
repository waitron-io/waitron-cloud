# Cloud account API

Use this package to create a Cloud account, sign in and recover a password independently
of a venue server. The JSON API wraps the existing PostgreSQL identity and registration
stores. The optional Lit portal uses the same origin. The pairing API supports the local integration described below. Public deployment
awaits ingress, service-adapter and deployment checks. The real Waitron administrator
adapter is included in the local integration proof.

Set `CLOUD_COUNTRY_CODE=ES` for Spain's account service. It defaults to `ES` and
requires two uppercase letters. A `POST /api/account/businesses` for a different country returns
HTTP 400 `{"error":"country_unavailable"}`. The **Add business** form always sends the
country this Cloud serves. Only `ES` is configured end to end.

## Run locally

You need Node.js 26+, pnpm 9.15.0, Docker for Mailpit, and a development PostgreSQL
database. Copy `.env.example` to `.env` if you do not already have one, then set:

```dotenv
DATABASE_URL=postgresql://cloud:replace-password@localhost:5432/cloud
CLOUD_PORTAL_ORIGIN=http://localhost:3000
CLOUD_EMAIL_ACTIVE_KEY_ID=local-v1
CLOUD_EMAIL_KEYS={"local-v1":"replace-with-64-hex-characters"}
CLOUD_HTTP_RATE_KEY=replace-with-a-different-64-hex-character-key
```

Generate each key separately with `openssl rand -hex 32` and save it in your ignored
`.env`. Keep the email key across restarts so the worker can decrypt queued messages.
The API and worker must use the same database and email key ring.

The packaged production server CLI requires `CLOUD_COMPROMISED_PASSWORD_CORPUS` to name an absolute
path to a locally supplied password corpus. Put one lowercase SHA-256 digest on each
line; blank lines and lines beginning with `#` are ignored. The server accepts a corpus
of at most 16 MiB during startup and refuses malformed, empty or
unreadable corpora. It keeps digests in process memory and never sends a password or
digest to an external service. Development may omit the setting, but then screening
is disabled; do not use that mode for public signup.

From the repository root, install dependencies, apply migrations, start the inbox,
then start the API:

```sh
pnpm install --frozen-lockfile
node --env-file=.env packages/registration/src/migrate-cli.ts
pnpm mail:up
pnpm account:serve
```

If you export `DATABASE_URL` in your shell, `pnpm db:migrate` applies the same migrations.
The server refuses startup unless every migration known to the registration package is
installed; it never applies migrations itself. Its default listener is `127.0.0.1:3000`.
Migration 020 assigns a distinct random ID to every existing session, so PostgreSQL rewrites and
exclusively locks `cloud_sessions` while it runs. Schedule that migration before starting the new
server rather than treating it as an online metadata-only change.

In another terminal, from the same directory:

```sh
pnpm mail:worker
```

Open [Mailpit](http://localhost:8125) to read messages. Use `pnpm mail:status` to inspect
queue counts. To open email links in the portal, run `pnpm portal:build`, set
`CLOUD_PORTAL_ASSETS_DIR=apps/portal/dist` and restart `pnpm account:serve`. The server
loads `index.html`, `app.js`, `app.css`, `backup-download-worker.js` and `venue-dns-pdf.js` at startup.
Use the complete build directory. You can omit the setting to run the API on its own.

The portal serves `/`, `/signup`, `/login`, `/forgot-password`, `/reset-password`
and the account pages. `/account` lists your venues, or opens your venue when you have one. A venue's
address is `/account/venues/<venue>`; its Backups, Remote access and other pages follow that address,
as in `/account/venues/<venue>/remote-access`. The older `/account/remote-access/<venue>` leads there.
Open `/account/business` to see your business or choose from a list. A business has its own
address at `/account/business/<business>`, where you can follow a link to each of its venues.
Open **Account settings** from the person button. You can link directly to **Sign-in** at
`/account/settings` or **Email alerts** at `/account/settings/alerts`. Close the window to return
to your first account page. Billing, when available, is at `/account/billing`.
An account page opened from a link while signed out opens again after signing in. Reloading
the sign-in page, or leaving it to sign up or reset the password, ends on `/account`.
Handover invitations open the public `/receive-business` page. Use `/connect` for
pairing and `/recover` for snapshot recovery. `/connect-box` asks for the owner's email while a new
box waits in the tab; without one it opens `/login`. `/report` and `/contact` are public and depend on
[their settings](#report-and-contact-forms).
Unknown paths still return 404, but browser requests receive a small English or Spanish
error page chosen from `Accept-Language`, where Catalan, Galician and Basque count as Spanish. Rejected query strings and methods similarly
retain their 400 or 405 status. Static GET/HEAD requests retain host checks
and connection limits but do not consume database counters or the eight account
operation slots. Rebuild and restart after frontend changes.

New email links carry their token and language in the URL fragment. The portal
removes them before rendering and sends a token only in the completion POST body.
Opening a link never completes signup, resets a password or changes your email automatically. Email-change links use a separate `change` fragment on `/account`, which leads to `/account/settings`, bound to the browser session that requested them. Previously
issued query-token links still work on the two completion pages; their initial HTTP
request contains the token, so do not log query strings at an ingress. Reloading a
scrubbed completion page requires reopening the email or requesting another link.

The API also exposes two unauthenticated, non-cacheable health routes. GET
`/api/health/live` returns `200 {"status":"live"}` without querying PostgreSQL. GET
`/api/health/ready` checks the database and every migration known to the running server,
then returns `200 {"status":"ready"}` or `503 {"status":"unavailable"}`. Readiness
shares the API's client-IP allowance, and each process admits only one readiness query at
a time; excess probes receive the normal 429 or 503 response. Liveness remains outside
database admission and rate counters. Health responses omit database details. See the
[operations status guide](../../docs/operations-status.md) for the aggregate operator
check and Prometheus export.

## Make an account request

Every POST requires `Content-Type: application/json` and an `Origin` header exactly
matching `CLOUD_PORTAL_ORIGIN`. Requests must reach that configured host and port.
There is no cross-origin credential access. For local development:

```sh
curl -i http://localhost:3000/api/account/signup/request \
  -H 'Origin: http://localhost:3000' \
  -H 'Content-Type: application/json' \
  --data '{"email":"owner@example.test"}'
```

The response is `202` with `{"status":"accepted"}`. Account existence and the
per-address email cooldown do not change this result. Delivery happens in the worker.

All paths below have the `/api/account` prefix. Examples use placeholders for emailed
tokens and generated IDs. Each body requires the listed string fields; activity
and logout take `{}`. Signup request and completion, the password after an emailed code, reset request and reset completion also accept
an optional `"locale":"en"` or `"locale":"es"`. Omission means English for email requests.
On account creation, omission leaves the email preference unset. Request
locale selects the link email; reset-completion locale selects the password-change
notification. Other fields and unsupported languages are rejected. API query
parameters remain rejected, so tokens belong only in completion bodies.

| Request | JSON body | Successful response |
| --- | --- | --- |
| POST `/signup/request` | `{"email":"owner@example.test"}` | 202 `{"status":"accepted"}` |
| POST `/email-code/request` | `{"email":"owner@example.test","setupPairing":{…}}`, and `token` when asking again | 202 with `token`, `expiresAt` and `resendInSeconds`; see [the contract](../../docs/waitron-integration-contract.md#asking-for-an-emailed-code) |
| POST `/email-code/check` | `{"token":"<token>","code":"123456","setupPairing":{…}}`; leave out `code` once it was accepted | 200 `{"email":"owner@example.test","account":false}`, or with `"account":true` also `"passkey":true` or `false`; see [the contract](../../docs/waitron-integration-contract.md#checking-the-emailed-code) |
| POST `/email-code/password` | `{"token":"<token>","password":"a long unique password","setupPairing":{…}}` | 201 for a new account or 200 for an existing one, with cookies, or 202 app or recovery-code challenge without cookies; see [the contract](../../docs/waitron-integration-contract.md#the-password-after-the-emailed-code) |
| POST `/signup/complete` | `{"token":"<emailed token>","password":"a long unique password"}` | 201 `{"accountId":"<uuid>"}` |
| POST `/login` | `{"email":"owner@example.test","password":"a long unique password"}` | 200 `{"accountId":"<uuid>"}` with cookies, or 202 app or email challenge without cookies |
| GET `/session` | No body; session cookie | 200 `{"accountId":"<uuid>","expiresAt":"<ISO timestamp>","email":"<the account's own email>"}` |
| POST `/session/activity` | `{}`, session cookie and `X-CSRF-Token` | 200 `{"accountId":"<uuid>","expiresAt":"<ISO timestamp>","email":"<the account's own email>"}` |
| GET `/sessions` | No body; session cookie | 200 with this account's live session IDs, creation, last-use and expiry times, current-session marker, and the optional [`device`](#the-device-of-a-sign-in) |
| POST `/sessions/revoke` | `{"id":"<session uuid>"}`, session cookie and `X-CSRF-Token` | 204 after an account-scoped revocation attempt; clears cookies when you revoke the current session |
| POST `/logout` | `{}`, session cookie and `X-CSRF-Token` | 204, clearing both cookies |
| POST `/security/password` | Fresh proof window, live session, CSRF, `{"password":"a different long password","locale":"en"}` | 204; ends sessions and clears cookies |
| POST `/security/email` | Fresh proof window, live session, CSRF, `{"email":"new@example.test","locale":"en"}` | 202 `{"status":"accepted"}`; queues verification when available |
| POST `/security/email/verify` | Original live session and CSRF, `{"token":"<email change token>"}` | 204; replaces the verified email, ends sessions and clears cookies |
| POST `/password-reset/request` | `{"email":"owner@example.test"}` | 202 `{"status":"accepted"}` |
| POST `/password-reset/complete` | `{"token":"<emailed token>","password":"a different long password"}` | 200 `{"status":"completed"}` |
| POST `/security-audit/read` | `{"organisationId":"<uuid>","limit":50,"cursor":"<optional next cursor>"}`, session cookie and `X-CSRF-Token` | 200 owner-scoped schema-v1 security event page. Activity history adds `"omitRenewals":true` to skip automatic renewals before paging. The default export includes them. |
| POST `/usage/read` | `{"organisationId":"<uuid>"}`, session cookie and `X-CSRF-Token` | 200 owner-scoped schema-v1 decimal-string usage totals and measurement freshness |
| POST `/diagnostics/read` | `{"installationId":"<uuid>"}`, session cookie and `X-CSRF-Token` | 200 owner-scoped schema-v1 redacted installation diagnostic |

Account business management uses the current session. Adding a business requires the
portal Origin and CSRF header. Both successful responses return
`organisations` (`id`, `name`, `canRegister`), `businesses` (`id`,
`organisationId`, `legalName`, `countryCode`, `taxNumber`),
`canStartOrganisation` and `countryCode`, the country this Cloud serves. Older records can have null names, country or tax details.

| Request | JSON body | Result |
| --- | --- | --- |
| GET `/businesses` | No body | 200 with your owned groups and their businesses |
| POST `/businesses` | `{"legalName":"Café Sol SL","taxNumber":"ES-0123","countryCode":"ES","organisationId":"<optional uuid>"}` | 200 with the saved list. Each new business has its own group. If you supply an ID, you must have registration rights for that group. |

An exact retry keeps the business in its original group even if you supply
a different eligible ID. See the [Account checks](test/account-businesses.test.ts).

Acceptance returns `409 duplicate_tax_number` if another business you own in
the same country already uses that tax ID. The offer stays pending.
See the [acceptance check](../registration/test/owner-transfer.test.ts).

Handover uses the current session and the shared ten-minute proof window. All
three writes require the exact portal Origin and CSRF header. Acceptance also
requires an enrolled app or passkey. Read the offer’s parties and expiry before
accepting; creating an offer grants the recipient no business access.

| Request | JSON body | Successful response |
| --- | --- | --- |
| GET `/owner-transfers` | No body; session cookie | 200 with your owned `organisations` and participating `offers`. Each offer includes its invitation date (`createdAt`). Live offers include `businessNames`, with an empty string for each unnamed business. |
| POST `/owner-transfers/create` | `{"organisationId":"<uuid>","email":"recipient@example.test","locale":"en"}` | 202 `{"status":"accepted"}` for every eligible-format address |
| POST `/owner-transfers/accept` | `{"id":"<offer uuid>"}` | 200 with the offer state; acceptance replaces the owner atomically |
| POST `/owner-transfers/cancel` | `{"id":"<offer uuid>"}` | 200 with the offer state; either participant may cancel |

One pending offer per organisation lasts 24 hours. For finished offers,
`organisationName` is empty unless you currently own the organisation. A repeated accept/cancel reads
its existing state; a cancelled offer cannot become accepted. Unavailable offers
and other people’s IDs return 404 `transfer_unavailable`; an unfinished recovery
returns 409 `recovery_in_progress`. Writes share limits of 10 per IP per minute
and 20 per account per five minutes. First-time recipients can use account-only signup, then enroll and verify before accepting.
See the [handover guide](../../docs/cloud-signup-implementation.md#hand-over-an-existing-business).

Passkeys are optional and use the same account sessions. Start a discoverable sign-in
with `POST /passkeys/authentication/options {}`, then send the browser result and
returned ceremony ID to `POST /passkeys/authentication/verify`. A verified response
sets the same session and CSRF cookies as password login. The challenge lasts five
minutes and the first completion attempt consumes it.

Use the six requests in two pairs plus the account list:

| Request | Authority | Result |
| --- | --- | --- |
| POST `/passkeys/authentication/options` | Exact `Origin` | Ceremony ID and browser request options |
| POST `/passkeys/authentication/verify` | Exact `Origin` and authenticator response | Account ID plus session and CSRF cookies |
| GET `/passkeys` | Live session | Account-scoped passkey row IDs, enrolment dates, nullable last-use times and `providerName` (null when unknown) |
| POST `/passkeys/registration/options` | Live session, CSRF and a fresh security-proof window, or this session's emailed code while a box request [covers a first method](../../docs/waitron-integration-contract.md#connecting-a-box-with-a-first-passkey-or-app) | Ceremony ID and browser creation options |
| POST `/passkeys/registration/verify` | Same live session and CSRF | New passkey row ID, enrolment date and `lastUsedAt: null` |
| POST `/passkeys/remove` | Live session, CSRF and a fresh security-proof window | 204 after an account-scoped removal attempt |

Configure `portalOrigin` to the one origin that serves both the portal and this API. The
server uses that full value for the WebAuthn origin and its hostname for the relying-party
ID. Do not configure an IP address as the relying-party ID. For local browser tests, use
`http://localhost:<port>`; browsers treat `localhost` as a secure-context exception.

An authenticated account can read `GET /passkeys`, begin enrolment with
`POST /passkeys/registration/options {}`, finish it at
`POST /passkeys/registration/verify`, and remove an account-scoped row with
`POST /passkeys/remove {"id":"<row uuid>"}`.
These mutations require the current session's CSRF header and the shared
ten-minute proof window described in the [authenticator guide](../../docs/authenticator-app.md#call-the-api).
An account's first passkey made for a waiting box can use that sign-in's emailed code instead.
Registration completion rechecks its original session and security revision; it
does not require that short window to remain fresh after authorisation. If you use a password
while a passkey is enrolled, sign-in also requires an emailed six-digit code or a saved recovery code; to connect a box, the emailed code comes first. With neither method enrolled, a new browser also needs the emailed code. Choose
**Remember this browser (30 days)** only on a browser you control to use your password
alone next time. The choice is unchecked by default; password reset forgets every
recognised browser. An active
authenticator app takes priority: its code or recovery code is required instead.
Email recovery remains available, and password reset does not delete enrolled passkeys.

Set `CLOUD_REQUIRE_ENROLLMENT=true` on every worker to require an app or passkey
for everyone using that country service. The default is off. Each account request
checks the current setting and enrollment, including sessions created before it
was enabled. Without a method, `GET /session` and `/session/activity` include
`enrollmentRequired:true`; ordinary account access is refused. For example,
`GET /sessions` returns 403 `enrollment_required`. You can still read setup status, enroll a passkey or app,
cancel app setup, and sign out using the existing session, Origin and CSRF rules.
Only verified enrollment lifts the restriction. Disabling the setting lifts it
on the next request without changing sessions or methods. No extra session state
or migration is needed.

`POST /login` accepts an optional `locale` (`en` or `es`). For the email step it returns
202 with `emailRequired:true`, `challengeToken` and `expiresAt`, without cookies.
Send `POST /login/email {"challengeToken":"<browser challenge>","code":"000123"}`
from the exact portal origin. A valid code returns 200 with the account ID and session
cookies. For a passkey fallback, send a saved code to `/login/recovery` with the same challenge and `code` fields instead. This never remembers the browser. A sign-in that [connects a box](../../docs/waitron-integration-contract.md#connecting-a-box-without-the-passkey) needs the emailed code first. To remember that browser, add `"rememberBrowser":true` to this completion.
The response sets a 30-day HttpOnly cookie, `__Host-cloud_browser` on HTTPS or
`cloud_browser` in local HTTP tests. It cannot replace an app code or passkey fallback's
email check. Cloud stores the cookie's hash with the account and expiry.
Remembering a browser again removes that account's expired hashes.
The email challenge includes `rememberBrowserAllowed:true` only for a password-only account;
passkey fallback neither offers the choice nor stores a new recognition cookie.
Codes keep leading zeroes, expire after five minutes and use the configured
`CLOUD_FACTOR_POLICY.challengeAttempts` limit and existing sign-in request budgets.
Keep the challenge in memory. The code row keeps a hash of the address; the recipient
stays in the existing credentials and encrypted outbox. No session exists until completion succeeds; replay,
password or email changes, password reset, disabled accounts and a newly active app
refuse the older code. Missing email keys or policy refuse a required email step with 503 `temporarily_unavailable`; direct passkeys
remain available. After reset forgets every browser, a password-only account needs the missing policy restored before signing in. The focused store and browser commands are:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/sign-in-check.test.ts
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test test/sign-in-check-browser.test.ts
```

The portal test drives the production bundle and server through Chromium's virtual
authenticator. It creates a resident, user-verified credential, signs out, signs in with
the discoverable credential, rejects a replay, proves another account cannot list or
remove it, and removes it without affecting password sign-in. Run it with:

```sh
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test --test-timeout=120000 test/passkey-browser.test.ts
```

Signup and ordinary password-reset completion issue no session: sign in afterwards. Reset ends all
existing sessions. A token works once; if a completion response is lost, try signing
in with your chosen password. Retrying the token cannot create another account or
session. See [signup and recovery rules](../registration/README.md#cloud-account-signup)
for password, token and account eligibility requirements.

## Recover lost sign-in methods

Open your reset-mail link and choose **Lost your sign-in method?** The country
Cloud needs its configured country code and lease issuer. Send POST requests with
its exact Origin to `/api/account/owner-recovery/`:

| Action | Body | Reply |
| --- | --- | --- |
| `begin` | `{token}` | Request ID, state and owned paired boxes |
| `select` | `{token,installationId}` | Frozen request for that box |
| `status` | `{token}` | `choose`, `pending`, `approved` or `refused` |
| `complete` | `{token,password,locale?}` | `{accountId,enrollmentRequired:true}` and session/CSRF cookies |

Check status explicitly after the local administrator decides; the portal does not
poll automatically. Status has its own 10-per-IP and 10-per-token allowance per
15 minutes. Begin, select and complete use the existing ordinary reset completion
budget, with the same limits. Status checks cannot exhaust that budget. Reset mail keeps its shared one-minute
cooldown and original 30-minute deadline. The mailbox token is never sent to the box.

The signed `/api/installations/owner-recovery-{read,approve,refuse}` routes use the
[agreed request and bodies](../../docs/superpowers/plans/2026-11-11-d631-owner-lifecycle-build.md#box-approval-contract-lane-f-and-cloud).
They reject browser Origin headers and retain the existing IP, authentication,
then installation-key limits. Recorded approvals retain their signature and lease
verification at acceptance time; completion still checks the current live pairing
and unchanged deadline. A different recorded decision returns 409 `conflict`.
An unavailable browser request returns 404 `recovery_unavailable`; an A-limited
account choosing B receives 403 `recovery_scope_limited`. Completing box recovery lifts that
limit. After fresh enrolment, your memberships determine which businesses you
can use and what you can do in each. See the [recovery checks](../registration/test/owner-recovery.test.ts).

Run `node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/owner-recovery.test.ts`
for the route/cookie checks, and the portal’s `test/owner-recovery-browser.test.ts`
for the journey, languages and layouts. These are local checks, not a production deployment.

## Browser sessions

On HTTPS, the server sets `__Host-cloud_session` with Secure, HttpOnly, SameSite=Lax
and Path=/, without Domain. Your portal cannot read this cookie. It can read the
separate `__Host-cloud_csrf` cookie and copy its value into `X-CSRF-Token` for activity
and logout. The server checks that proof against the current session, so a token from
another session does not work. Duplicate session cookie names are rejected.

Loopback HTTP development uses `cloud_session` and `cloud_csrf` without Secure.
Production requires HTTPS. Always serve the API and portal from the same configured
origin and let the browser send cookies; never put a session token in a URL or log.

GET `/session` does not extend the idle deadline. Send explicit activity when the
person is using the portal. Activity extends the 30-minute idle lifetime within the
12-hour absolute lifetime. Logout without a live session still clears the cookies;
a live session requires its CSRF proof. Background polling cannot keep it alive.

GET `/sessions` is passive too. It lists only unended sessions whose idle and absolute
deadlines are still live. POST `/sessions/revoke` accepts an opaque session UUID, not a
token hash. It checks the acting session and CSRF proof before and after any target-row
wait. Repeating a successful request, naming an ended row or naming another account's
row returns the same 204 response. Reload the list after an uncertain response instead
of replaying the write; the portal does this automatically.

### The device of a sign-in

Each way of signing in stores a short code, such as `safari/iphone`, from two headers of the
request that creates the session. [sign-in-device.ts](src/sign-in-device.ts) holds every code.

- `User-Agent` gives the browser and device. Its text is neither stored nor logged. Text over
  512 characters, or that matches no known browser, gives no code.
- `X-Waitron-Multi-Touch: true` says the device has more than one touch point. An iPad's browser
  can call itself a Macintosh, so the two together mean an iPad. Chrome on a large Android tablet
  calls itself Linux by default, so Chrome on Linux with more than one touch point means an Android
  device. Any other value counts as no.
  The portal's pages send it on every account request when `navigator.maxTouchPoints` is above 1.

GET `/sessions` returns the code as `device`, and leaves it out when there is none. The portal
shows its own words for the codes it knows and "Unknown device" for everything else, never the
code. The account server empties the code about a minute after the sign-in ends or runs out.

The name helps a person recognise a sign-in. It proves nothing and never decides access:

- The caller can send any text in both headers, and a stranger with the same kind of device gets
  the same name.
- Firefox on an iPad normally sends Safari's text, so it reads "Safari on an iPad".
- An iPhone that asks for the desktop page can read as an iPad, because it then calls itself a
  Macintosh and has more than one touch point.
- Chrome on a Linux laptop with a touch screen reads as an Android device, because it sends the same
  answers as a large Android tablet. Another browser on an Android device that asks for the desktop
  page can still read as a computer.
- Edge on an iPad that calls itself a Macintosh reads "Unknown device": no published example of
  that text was found.
- Another browser, or a page opened inside an app, that sends exactly Safari's or Chrome's text
  gets that browser's name.
- Sessions made before this was added have no code.

POST `/security-audit/read` is passive and owner-only. It returns at most 100 immutable
pairing, installation, recovery and replacement security events for one organisation.
The read adds the current venue name and whether the reader’s account acted.
Send `nextCursor` unchanged to read an older page. See the
[customer security audit guide](../../docs/security-audit.md) for the event inventory,
privacy boundary and retention limitation.

POST `/usage/read` is also passive and owner-only. It returns measured snapshot storage
and transfer, completed operations, monitoring probes and terminal service-alert outcomes
for one organisation. Totals are decimal strings, and `measuredThrough` remains `null`
until every durable reconciliation source has caught up. When present, it is the oldest
completed source scan, not an event-time completeness boundary. See the
[usage metering guide](../../docs/usage-metering.md) for event meanings, exclusions and
the operator command.

POST `/diagnostics/read` is passive and owner-only. It returns one installation's
access dates, service status, monitoring evidence, open incident kinds and snapshot
times. Evidence older than five minutes is reported as unknown. The response excludes
account and organisation details, email addresses, hostnames, provider details,
credentials, configuration and raw errors. The portal downloads the JSON with a
timestamped filename. See the [operations status guide](../../docs/operations-status.md)
for the full customer-facing redaction boundary.

## Read staff reports as a country operator

In a test Cloud with operator venue routes enabled, use the country operator's
session, `Origin` and `X-CSRF-Token` to POST `{ "environment": "test" }` to
`/api/account/operator/venues/reports/find`. The response contains up to 100 staff
reports, groups by code and version, and up to 100 automatic codes with restaurant
counts and last receipt times. Cloud records one Activity entry per box in the staff reports
before it returns the report content. A request with just `{ "venueId": "…" }`
continues to list up to ten report summaries for that venue. Production servers
keep the operator venue routes disabled. [Staff report command](../../docs/local-monitoring.md#inspect-staff-problem-reports)

To set bug status, send `venueId`, `installationId`, `reportId` and `status`
to POST `/api/account/operator/venues/reports/status` with the same headers and
fresh account action proof. Send `fixedVersion` only for `fixed`. The other
statuses are `open` and `in_progress`. The route is available in test Cloud for
staff reports visible to the venue’s current owner. Cloud records a status
change or a refusal after proof expires on a matched report in Activity.
[Bug status command](../../docs/local-monitoring.md#set-bug-status-on-a-test-report)

## Limits and errors

All responses disable caching and referrer forwarding, and set `nosniff`. Errors use
`{"error":"<code>"}` with fixed codes rather than database or submitted values:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_input`, `link_unavailable`, `password_compromised`, `setup_unavailable`, `factor_not_active`, `password_too_long` | Invalid shape, ambiguous cookies, unusable completion token, a password present in the configured corpus, or a refused authenticator change as described in the [authenticator guide](../../docs/authenticator-app.md#call-the-api) |
| 400 | `email_code_invalid`, `email_code_ended` | The emailed code is wrong or was not entered, or it is over and a new one is needed |
| 401 | `credentials_invalid`, `unauthenticated`, `session_expired` | Login failed, no usable session, or a previously live session reached its deadline |
| 403 | `forbidden`, `credentials_invalid`, `proof_required` | Wrong origin/host, missing/incorrect CSRF, refused authenticator management authority, or a missing fresh security proof |
| 404 / 405 | `not_found` / `method_not_allowed` | Unknown path or wrong method |
| 408 / 413 / 415 / 431 | `invalid_input` | Receive timeout, body too large, unsupported encoding/type or headers too large |
| 429 | `rate_limited` | Shared request allowance exhausted; obey `Retry-After` |
| 429 | `signup_rate_limited` | Connection limit reached. Hourly refusals include `Retry-After`. Daily refusals leave the verification link or emailed code's token usable until it expires. |
| 429 | `email_code_limited` | Daily limit of emailed codes reached for this connection and address, or for the address |
| 429 | `signup_domain_limited` | Daily private email domain limit reached. The verification link or emailed code's token remains usable until it expires. |
| 503 | `temporarily_unavailable`, `password_screening_unavailable` (credential password change only) | Database or password-screening failure, admission limit or shutdown; retry after the advertised delay |

Bodies are limited to 16 KiB, including streamed bodies, except for translation
submit below. Headers remain limited to 8 KiB and five seconds. Ordinary body
readers retain a five-second deadline even when translation enables the server's
longer request timeout. Each process permits 200 connections and eight simultaneous
ordinary account operations. Additional operations receive 503 with `Retry-After: 1`.

PostgreSQL counters apply across all API instances and survive restarts:

| Scope | Allowance |
| --- | --- |
| API routes except liveness, per client IP (verified box contact can continue below) | 120 per minute |
| Login and the password after an emailed code together, per IP / normalised email | 10 per minute / 30 per 15 minutes |
| Credential changes, per IP / account | 10 per minute / 20 per 5 minutes |
| Email-change delivery, per destination address | One per minute; wait before requesting another link to the same address |
| Sign-up email and emailed code requests together, per connection | 5 per hour |
| Password-reset email requests, per connection | 10 per 15 minutes |
| New accounts, per completing connection and per private email domain | 5 per UTC day each |
| Signup or reset completion, per IP and token | 10 per 15 minutes |
| Diagnostic export, per account | 30 per minute |
| Report form and contact form, per connection | 10 per 15 minutes each |
| Receipts for reports, per mailbox | 10 per day |
| Emailed codes, per connection and address | 3 new codes and 5 emails per UTC day |
| Emailed codes, per address | 10 emails per UTC day |
| Wrong tries, per emailed code | 10, from any connection |

Both successful and failed requests count against request limits. Three limits are exceptions: the tries for an emailed code count only wrong codes, the receipt limit counts only reports that were queued, and the daily emailed code limits do not count refused requests, or asking again with a code's token within 60 seconds of its last email. Daily account limits count committed sign-ups. Login checks the
IP limit first; requests it refuses do not consume the email allowance. This prevents
an already-blocked IP from spending another person's address allowance. Requests
admitted by IP limits can still exhaust that address allowance, so distributed
attacks also need the deployment's ingress controls. Login, email-request and emailed code responses wait at
least 300 ms after body reading. An emailed code call refused for its body, its browser check or an ended box request can answer sooner; none of these depends on the address. Busy database rows can still make replies slower. Load and timing checks under contention remain required.

A connection is an IPv4 address or IPv6 /64. The private-domain cap exempts `gmail.com`, `googlemail.com`, `outlook.com`, `outlook.es`, `hotmail.com`,
`hotmail.es`, `live.com`, `live.es`, `msn.com`, `yahoo.com`, `yahoo.es`, `icloud.com` and
`me.com`. The domain is the part after `@`, so each subdomain has its own allowance.
The connection cap still applies. By default, each address can receive three
sign-up emails per UTC day, with a five-minute wait between sends. The password-reset
email wait is one minute.

On the eleventh completed sign-up of a UTC day, the account log records the date and
threshold. Cloud queues an operator notice if `CLOUD_OPERATOR_ACCOUNT_ID` names an
enabled, verified account. The local inbox, SMTP and Amazon SES can deliver this
warning. The hosted SES pilot keeps it in the local inbox. Test Cloud supplies the
operator account in its action demo. Further sign-ups remain subject to their
usual connection and domain limits.

Set `CLOUD_SIGNUP_EMAIL` to accept sign-ups from one address only. Any other address that asks for a
sign-up link or an emailed code gets the same `202` and no email, and a link already sent to one is refused as invalid. An empty
or malformed value stops the service at start.

Set `CLOUD_CONTACT_EMAIL` to the public address a venue's owner can write to. The portal
shows it with the reasons for a menu block, and leaves it out when the setting is empty. A
malformed value stops the service at start. The [menu block command](../../docs/menu-blocks.md),
run in the account container, refuses to block without it. The same command uses
`CLOUD_OPERATOR_ACCOUNT_ID` to choose who is told when an owner's email cannot be delivered. The
report and contact forms use it the same way. It also receives guest gateway capacity warnings and the
[backup problems emails](../../docs/authenticated-captures.md#get-told-about-backup-problems).

`CLOUD_CONTACT_EMAIL` also turns on the public `/report` and `/contact` pages and receives what is
sent through them. Without it, both pages and their API paths return 404. The contact page shows
`CLOUD_COMPANY_NAME`, `CLOUD_COMPANY_ADDRESS`, `CLOUD_COMPANY_TAX_NUMBER` and
`CLOUD_COMPANY_REGISTER_ENTRY`. Set all four or none. A partial set, or a value with `[` or `]`, stops
the service at start and names the setting. In production without them, `/contact` and
`POST /api/contact` return 404 and the start log warns once.

Set `CLOUD_SIGNUP_LIMITS` as a JSON object to override limits for a synthetic fixture.
The JSON below shows the default for each key.

```json
{"requestsPerHour":5,"accountsPerConnectionPerDay":5,"accountsPerDomainPerDay":5,"emailsPerAddressPerDay":3,"resendSeconds":300,"operatorWarningThreshold":10}
```

Use positive whole numbers. Keep the default mail settings for the public portal's
three-email message and five-minute resend countdown. The test-only recovery
observer and service-stop rehearsal use 20 requests per hour to leave room for
retries throughout each stop’s recovery window.

A bounded local contention run on an 18-core Apple M5 Pro admitted exactly 10 of 12
same-IP logins and exactly 30 of 31 same-address logins across two API instances. The
last request used the correct password and was still refused, which demonstrates the
targeted lockout trade-off rather than a quota bypass. Across two isolated runs, eight
concurrent password hashes took 23 to 52 ms each. Known and unknown failed-login
responses took 314 to 327 ms and 315 to 326 ms respectively, so both stayed above
the response floor. These are local measurements, not deployment capacity or timing
promises.

Rate identities are HMAC digests, a keyed hash of the scope and IP, email or token.
Use one persistent `CLOUD_HTTP_RATE_KEY` across all instances. Cloud also works out
each emailed code for connecting a box from this key and the browser's token. After a
change, asking again sends a new code. Keep it as secret as the email keys: whoever has it can work out
the code for any address they ask about. Changing the key creates
new allowances immediately; coordinate changes across instances and do not treat
rotation as seamless counter preservation. The CLI deletes up to 1,000 expired
counters each minute without overlapping cleanup runs.

### Report and contact forms

These two paths need the exact portal `Origin` and no session. They read no cookie.

| Request | JSON body | Successful response |
| --- | --- | --- |
| POST `/api/report` | `address`, `explanation`, `childAbuse` (boolean), `goodFaith` (`true`), `locale`, and `name` and `email` unless `childAbuse` is true | 202 `{"status":"accepted"}`, with `menuUrl` when the address has a menu's shape on a public host in Cloud's records and that venue's menu is not blocked |
| POST `/api/contact` | `message`, `email`, `locale` | 202 `{"status":"accepted"}` |

An address can have 2,000 characters, a name 200, and an explanation or message 5,000. An address,
name or email with a line break is refused. Each form accepts 10 requests in 15 minutes from one
connection. One mailbox gets 10 receipts a day, ignoring anything from `+` to `@` in its address. A later
report is accepted without a receipt. The [menu block guide](../../docs/menu-blocks.md#reports-and-contact-messages)
says how the emails arrive and what happens when one cannot be delivered.

### Turnstile for account email requests and public forms

Set `CLOUD_TURNSTILE_SITE_KEY` and `CLOUD_TURNSTILE_SECRET_KEY` together for the
account service to require a browser check for sign-up and password-reset emails and
emailed codes, including resends, and for the report and contact forms. Local Stack and Test Cloud pass these settings to the account
service. With neither set, Cloud keeps its existing limits. One key alone prevents
startup.

With both keys set, send the browser's proof as `turnstileToken` in the JSON body
with the email and optional locale. The account service sends only the secret
and proof to Cloudflare Siteverify. It checks the reply's hostname and form
action, and claims the proof once across account processes before spending a mail
allowance. A connection can start up to 20 checks in 15 minutes for the three account
email requests together, and another 20 for the two forms together. Requests above
that limit return HTTP 429 and a retry wait. Each account process can run four
verifications at once, which leaves room for sign-in while Cloudflare responds.
A missing, expired or refused proof returns `{"error":"browser_check_failed"}`.
A busy account process can return the same error with HTTP 503. These failures
spend no mail allowance or resend wait. For the three account email requests, the 300 ms
response floor still applies after successful verification.

If Cloudflare is down or blocked, sign-up, reset and code email requests, reports and contact messages stop until the
browser check works again. Existing links and sign-in still work. See the
[Turnstile plan](../../docs/superpowers/plans/2026-11-25-signup-turnstile.md) for
the widget settings and checks to complete before public enablement.

## Deploy behind a proxy

Set `NODE_ENV=production`, an HTTPS `CLOUD_PORTAL_ORIGIN`, the database and both key
settings. The Node listener serves HTTP; terminate TLS at your ingress and protect
the ingress-to-API connection according to your deployment. `CLOUD_HTTP_HOST` and
`CLOUD_HTTP_PORT` override the loopback defaults. Changing the bind address does not
change the trusted public origin.

By default, only the socket peer determines the rate identity; forwarded headers
are ignored. Set `CLOUD_HTTP_TRUSTED_PROXY_IPS` to a comma-separated list of exact proxy
peer IPs only when that proxy replaces `X-Forwarded-For` with one validated client
address. Lists, malformed values and missing values from a trusted peer are rejected.
Wildcards, network ranges and multi-hop chains are unsupported. IPv4-mapped IPv6 is
normalised, and IPv6 clients share an allowance within each /64 network.

The local ingress test runs two account instances behind a streaming reverse proxy.
It proves that the proxy overwrites caller-supplied forwarding data, both instances
share the same PostgreSQL rate allowance, HTTPS cookies retain their `__Host-` and
`Secure` attributes, and Origin, CSRF, size and slow-request checks survive the proxy.
This does not verify your production proxy, TLS configuration or bot controls. Repeat
those checks against the selected deployment before public use.

The CLI pool permits ten clients, waits up to five seconds for a connection and
limits SQL statements to ten seconds. SIGINT or SIGTERM stops admission and allows
up to ten seconds for HTTP connections to drain, then closes remaining connections.
Portal requests already admitted when draining begins receive the bilingual 503 page;
new connections may instead fail at the ingress, which must provide any deployment-wide
outage page you require.
The CLI has an eleven-second hard shutdown deadline if database work still prevents
exit. A client disconnect does not prove a transaction rolled back: recover a lost
response through the normal signup/reset login or retry rules.

Before public use, complete live provider and sender verification, delivery-event handling, corpus sourcing and update operations,
MFA policy, ingress bot controls, production secrets, retention rules and deployment
load/timing checks. The [backlog](../../docs/backlog.md) tracks these separately from
Waitron pairing and shared UI extraction, which are now unblocked by SQLite.

## Verify changes

```sh
pnpm typecheck
node scripts/test-postgres.mjs --filter @waitron-cloud/account-http test
ABUSE_RECEIPT=/tmp/cloud-abuse-boundaries.json pnpm test:abuse
node scripts/verify-cloud-abuse-receipt.mjs /tmp/cloud-abuse-boundaries.json
pnpm test
```

These commands use disposable PostgreSQL and Mailpit containers. Tests complete the
account journey through captured email, exercise shared counters across connections,
and send real slow, oversized and interrupted HTTP requests. API tests inspect HTTPS
cookie attributes and use explicit Cookie headers. The portal suite adds real browser
cookie/session journeys over loopback HTTP, active-session revocation with lost-reply
recovery, English and Spanish phone/desktop layouts, both themes and accessibility.
Production TLS ingress and browser cookie behavior at the deployed HTTPS origin still
need deployment verification.

The abuse run stays on disposable local services. It records the repository state,
hardware, quota outcomes and timing ranges in JSON. The verifier rejects incomplete
receipts and impossible relationships. Do not point this command at a public or
customer service.

## Pair a venue

The [version 3 pairing contract](../../docs/waitron-integration-contract.md#pairing-version-3-and-managed-stream-version-2)
binds an installation key, requested Cloud venue, environment and chosen Cloud business.
Use this for local integration testing. Cloud verifies signatures and Cloud permission.
The Waitron adapter checks a local administrator before starting and
before signing completion.

Before approving in Cloud, enrol an app or passkey and open the shared ten-minute
verification window. Cloud saves the approving session and its security revision.
The first local completion rechecks enrollment, permission, sign-out and security
changes, keeping the existing absolute session and request expiry. Browser-idle
and proof-window expiry do not block it. The independent local confirmation and machine messages
stay the same. Completed replies keep their installation/key checks and no longer
depend on the approving browser session. Historical schemas retain their trusted
adapter behavior.

Machine POSTs use `/api/pairing/start`, `/api/pairing/status` and
`/api/pairing/complete`. Send only `payload` and `signature`, encoded as base64url,
without an Origin header. Generate the Ed25519 key on the installation; sign the
canonical bytes from `pairingPayload` with Node's `sign(null, bytes, privateKey)`.
Never send the private key. The signature covers the Cloud origin, action, request UUID,
public key, requested venue UUID, environment, matching code or chosen business, current
time and a display name supplied at start. Send an empty string for the name on status
and completion.

After successful pairing, `GET /api/account/installations`
includes the signed name as `overview.venueName` for that venue. Only preparation venues
include `overview.preparation`, set to `true`. A retry or a
pairing without a name keeps the name already saved, and so does [replacing a box that is
still registered, or connecting one that takes over a removed box's printed address](../../docs/waitron-integration-contract.md#pairing-version-3-and-managed-stream-version-2). Older pairings may omit it.
The signature is accepted within 60 seconds; retry later with a fresh signature over
the same request. Start accepts `test` or `production` environment.

The signed start supplies an eight-digit random matching code, which Waitron displays
locally. Cloud stores its digest. From a signed-in Cloud browser, use:

| Request | Body | Result |
| --- | --- | --- |
| GET `/api/account/pairing/businesses` | Session cookie | `{businesses:[{organisationId,organisationName,legalBusinessId,legalBusinessName,countryCode}]}` |
| POST `/api/account/pairing/inspect` | `requestId`, `code` | Requested venue and current approval state |
| POST `/api/account/pairing/approve` | `requestId`, `code`, `organisationId`, `legalBusinessId`; `replacingInstallationId` when replacing a registered box, and when repeating that approval | Enrolled app/passkey and fresh session proof; approval bound to the current account and chosen business |

Both browser POSTs require the exact portal Origin, session cookie and its
`X-CSRF-Token`. Their replies include `venueName` when the first signed start supplied
a name. An owner replacing a registered box gets Cloud's saved name and `replacing` instead,
and approval must send back its `installationId` as `replacingInstallationId`. A repeated approval sends
the same ID, even if that box has ended since and the reply no longer has `replacing`.
When the old box has ended but the venue still has its printed address, an owner gets Cloud's saved name
and that address as `keptAddress`.
A member of the organisation that holds the requested venue gets `preparation: true` when that venue is in
preparation, also after the box has connected. A Go live request never carries it.
They do not renew the session. Start and approval do not create an
installation. Waitron polls signed status, shows the selected names locally and requires
local administrator confirmation before signing complete with the selected IDs.
Completion returns `registration` and state `complete`; services remain unconfigured.
The same request returns that registration on retry, including after expiry, unless
the installation has been revoked. A different key or business cannot take it over.

Pairings expire after ten minutes. Five wrong codes close browser confirmation of
that request, including completed requests. For unfinished pairing, start a new UUID/code.
The authenticated machine can still retrieve its completed registration. Existing approval cannot change account or
business. Account permission is checked again before linking. The five-attempt count
is shared across processes and IPs. Additional allowances are ten starts per 15 minutes
per IP and key, 60 status/completion calls per minute per IP and key, and 30 browser
pairing calls per minute per account, inside the overall API limit.
Unsigned start attempts also consume their IP allowance. Venues sharing an internet
address share that limit; an untrusted forwarding proxy can collapse customers into
one address. A one-second status poll uses half the overall per-IP minute allowance,
so prefer explicit refresh or a slower interval.

The local abuse experiment starts 12 distinct venues concurrently behind one address.
Exactly 10 start and two receive 429, including when two API instances race. Five
guesses using unrelated request UUIDs leave the real request's failure count at zero.
Five concurrent wrong codes against a known UUID serialize to exactly five and close
that request. This prevents unlimited code guesses but lets someone who learns a
pending UUID deny that one pairing. Keep the UUID out of logs and choose ingress or
request-reissue mitigation before changing the five-attempt rule.

Invalid signatures return 401 `invalid_proof`; missing permission returns 403
`permission_denied`. Unavailable requests, mismatched bindings, absent approval and
registration conflicts return 400 with fixed codes. Database failures return 503.
None of these replies echoes request bodies. Keep request bodies, codes and signatures
out of ingress logs. This slice issues no renewable machine credentials; those follow
in the installation lifecycle task.

## Installation access and status

Pairing registers the installation. To enable its control API, set
`CLOUD_INSTALLATION_ISSUER_KEY` to an Ed25519 private key in PKCS8 DER, encoded as
unpadded base64url. Generate a separate key and keep it in your ignored configuration:

```sh
node --input-type=module -e 'import {generateKeyPairSync} from "node:crypto"; console.log(generateKeyPairSync("ed25519").privateKey.export({type:"pkcs8",format:"der"}).toString("base64url"))'
```

Keep this key across API restarts and use the same key on every API instance. Omitting
it leaves pairing available but makes installation routes return 503, except the billing
display and emergency handover, which return 404 when this Cloud does not offer them. Rotation needs
a coordinated trust-key rollout. Set `CLOUD_INSTALLATION_TRUSTED_KEYS` to a JSON array
of additional Ed25519 public keys in unpadded base64url form. The active issuer is
always trusted. Add the new public key first, switch every signer while both public
keys remain trusted, restart every API instance, wait until the last possible one-hour
old lease expires, and only then remove the old public key. See
[the outage and rotation drill](../../docs/control-plane-outages.md).

Machine POSTs to `/api/installations/renew`, `/configuration`, `/report` and `/revoke`
carry the signed envelope defined in the
[installation contract](../../docs/superpowers/specs/2026-09-24-installation-lifecycle-design.md).
They have no browser Origin or session cookie requirement. Cloud checks the stored
installation key before charging its allowance: 30 requests per minute per installation,
60 verified calls per address across these four actions. The ordinary address counters
still count attempts. When either fills, only an active box with a valid signature
can proceed. Cloud allows 300 preliminary signature checks per address per minute.
A caller who knows a box ID can exhaust those checks. A one-hour lease also binds
configuration and report requests to the venue, environment and control audience.
Renewal and revocation use the installation key directly, so an expired lease does
not prevent either operation. Revocation refuses subsequent renewals. A replaced box whose venue is now live is
[told so in that refusal](../../docs/waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks).

Signed `/api/installations/error-report` and `/api/installations/release-held` POSTs
use separate actions and rate scopes for registered installations, including free
ones. See the [box report contract](../../docs/box-error-reports.md) for the bounded
fields, retry rules and synthetic-only version holds.

For a test venue, Cloud saves the exact body of an automatic report for the
owner at first acceptance when the signed report time falls within their
current ownership. Cloud keeps that copy across retries. In **Sent reports**,
the current owner can open their copy if its signed time still falls within
their current ownership. The box supplies the automatic reporting choice.

From the account portal, you can inspect your organisation's installations. The
account API provides GET `/api/account/installations`. POST
`/api/account/installations/revoke` stops the Cloud connection. POST
`/api/account/installations/remove` stops the connection if active and records the
time it was hidden from the account's list of venues. Both writes take
`{"installationId":"<uuid>"}`. The list and removal reply include
`portalRemovedAt`, which is null on a listed connection you can still see.
Removed venues remain available in Recovery.

All three routes require a live customer membership. The writes also require
ownership, the exact Origin and an anti-forgery token (CSRF). Account routes
allow 30 requests per minute per account and return status without installation keys,
lease signatures or adapter configuration. Revocation records the actor, time, reason
and result while keeping the venue and service records.

The original three service states begin unconfigured. Translation starts ready, but only
the exact signed version-2 configuration request reveals it; see the
[translation contract](../../docs/waitron-integration-contract.md#seeing-the-service). Internal provisioning can advance a
configuration revision. Installation reports cannot configure services, and a report
for an old revision is refused. Health becomes unknown after five minutes without a
fresh observation. A healthy report is not proof of a restorable backup. The local
integration runner exercises the protocol with synthetic observations; the next service
adapters must supply actual measurements and separately scoped authority.

## Browse backups

If you own the organisation, open the venue and choose **Backups** to see them, newest first. The page shows seven,
or more if it takes more to reach the newest checked one. Choose **Show more** for the rest.
The page shows at most the newest 400.
After go-live, look under **Preparation backups** for files from practice sales.
Choose **Download** on the row with the time you need. **Live backup**, on the venue's own page,
shows how far you could recover and has no download button.
Where the list says `deletionAvailable:true`, **Select** opens the whole list and the preparation backups, and gives
each one a tick box. **Select** is not there while a download runs, when no backup can be ticked, or when the venue has
more than 400. **Delete** asks before it deletes. A backup being deleted, or in use by a recovery, cannot be ticked.
Switching organisation or account clears the open catalogue.

POST `/api/account/backups/list` accepts `{"venueId":"<uuid>"}` and an optional
`"cursor":"<nextCursor>"` from the preceding response. Send the session cookie, exact
Origin and CSRF token. This read does not renew your session. The list, deletion and download requests except range reads share
30 requests per account per minute across API workers. A cursor belongs to one venue,
even if the backup at the end of the previous page has since been deleted.

The response contains `venueId`, `points`, `nextCursor`, `defaultPointId` and
`continuousRecovery` (null or the latest recoverable time, time checked and source node ID).
Test venues with downloads enabled receive `exitDownloadAvailable:true` while the lifecycle allows downloads.
Once service has ended, the list also includes `exitRecovery` with `effectiveEndAt` and `deadlineAt`
in UTC and an `expired` boolean. The deadline is fixed at 90 days after service ended.
Ordinary cleanup stops starting daily and monthly backup deletions at recorded service end in
both test plan modes. An available verified backup can outlast its `expiresAt`.
The dates remain visible after expiry. While a venue is being purged or has been purged,
the response omits the dates and download flags. Each point includes `id`, `capturedAt`,
`verification`, `retention`, `expiresAt` and `protection`, plus `practiceUntil` for a kept preparation backup
and `deleting:true` for one being deleted. Protection is `fallback`,
`recovery` or null; `recovery` takes precedence when both protections apply. It describes retention. `fallback` follows the backup's latest check; `verification` can also return to `pending` when the checker changes.
The catalogue omits archive locations and keys.
The list holds up to 400 backups in one answer, preparation backups included. It leaves out deleted ones
and any that an unfinished clean-up is hiding. An unprovisioned venue has an empty list.

With storage and a private staging directory (`CLOUD_BACKUP_STAGE_ROOT`) configured, the list includes
`exportAvailable:true` while downloads are open. As the venue owner, confirm your
sign-in and POST `venueId` and `pointId` to `/api/account/backups/export` with
the same browser credentials as the list. A browser without disk storage sends
`maxBytes` as a decimal string. If the finished file exceeds it, Cloud returns
413 before recording a download or queuing email. You can save an encrypted practice or
real backup even if verification failed or is pending. A copy without a usable
restore key returns `restore_key_unavailable`. Cloud records the download and
queues the owner email before sending the attachment. Cloud waits up to 180 seconds
for storage to supply the copy. Each check of your access and the copy has its own ten-second limit.
Until the file or a refusal is ready, Cloud sends an interim `102 Processing` answer every
ten seconds, so a proxy that allows 60 seconds of silence keeps the request open.
If the browser goes away before Cloud records the download, Cloud stops and records nothing. See the
[route checks](test/backups.test.ts).

Cloud keeps preparation backups for 30 days after go-live. Each backup’s
`practiceUntil` replaces its ordinary expiry. Until then, as the venue owner
you can list these backups and confirm your sign-in to download one.
The list shows `failed` for a failed check and `pending` otherwise.
You cannot use a preparation backup for Cloud restore.

To delete backups for good, POST `venueId` and `pointIds`, a list of 1 to 400 different
backup ids, to `/api/account/backups/delete` with the same browser credentials as the list.
Only the venue's owner can, with a sign-in check made in this session in the last ten minutes.
Cloud orders every backup in the list or none, and answers 204. It adds one history
line for each backup and queues one email to that owner. Repeating a request adds neither.
A refusal deletes nothing: `backup_in_use` (409) means a restore is using one of them,
`unavailable` (410) that an id is not a scheduled backup of this venue, and
`proof_required` (403) that the check is missing or too old. A request held up for
12 seconds returns 503.
An ordered backup stays in the list with `deleting:true` until the backup worker has
emptied both storage places. You cannot download or restore it, and it is never the `defaultPointId`.
Its `verification` returns to `pending`, unless a kept preparation backup failed its check. Deleting the last listed backup also
orders any backup the list was hiding because its cleanup had not finished, if one of the backups just ordered had passed
its check; those then appear with `deleting:true`.
The list says `deletionAvailable:true` only when the account server itself has a usable second storage place:
`CLOUD_BACKUP_SECOND_ENDPOINT` and `CLOUD_BACKUP_SECOND_REGION`, both set, the region not the first place's own.
Stand-in storage (region `local`, neither one set) counts too. No deployment file gives the account server the two settings.
The field is for the portal: the delete request does not look at it, and without it the page shows no way to delete.
See the [deletion checks](test/backup-deletion.test.ts) and the [settings check](../backups/test/capture-config.test.ts).

On test Cloud, POST to `/api/account/backups/download` to save a currently verified
encrypted backup up to 16 MiB. POST to `/api/account/backups/download-key` to save its
matching recovery key. POST to `/api/account/backups/download-manifest` to save a JSON
file with `archiveManifestVersion`, `capturedAt`, `archiveSha256` and `laterChanges`
(`unknown`). The manifest identifies the qualified encrypted archive and leaves the key
in its separate file. All three accept `venueId` and `pointId` and require the same browser
credentials as the list, plus fresh confirmation from an enrolled account owner. The
server matches the archive to the stored checksum and rechecks authority and the deadline
after reading the archive. At the deadline, all three routes return HTTP 410 with `{"error":"unavailable"}`.
An archive transfer the server already approved can finish. All three responses are attachments
with `Cache-Control: no-store`. Test mode and test venue ownership are required on all three routes.

Daily backups have 30-day ordinary retention and monthly backups have 12 calendar
months, calculated in UTC for both display and cleanup, from the later of the box's date and the day Cloud received
the backup. Cleanup deletes no expired backup unless another one stays that passed its latest check and is stored in
both places. Preparation backups go 30 days after go-live regardless. `protection: "fallback"` marks the backup this screen and cleanup put first. Active,
unexpired recovery operations also prevent deletion. Expiry dates do not guarantee
when deletion occurs. The owner can delete backups in this screen only where the list offers it, as above.

Continuous backups normally provide the newest recovery point. If continuous
data is lost, you can use a scheduled backup. To start recovery from
one of these backups, open the `/recover` link from the
replacement server and enter its matching code. The local test flow authorises a
verified backup and lets Waitron download, validate and stage its existing cold
restore. Complete continuous server replacement and production activation still
require the remaining Waitron contract.

## Service alert preferences

`GET /api/account/alerts` returns your current `{enabled, locale}` preference (enabled
by default). New accounts start with the language the portal sends when you set your password.
Without a saved preference, service alerts use Spanish. Other emails that use this
preference default to English. `POST` accepts exactly `{enabled: "on" | "off", locale: "en" |
"es"}` with the current session, exact Origin and CSRF proof. Both share a 30-request
per-account, per-minute allowance and do not renew passive sessions. Venue overview
responses include bounded monitoring evidence for your current organisation memberships.
If you own the organisation, `overview.latestSnapshotVerification` gives the newest
kept backup’s current check result (`pending`, `verified` or `failed`), or `null` if
none remain. A newer failed copy leaves the older verified time visible. With no
verified copy, `verificationOverdue` appears once the oldest kept copy’s Cloud
capture is over 24 hours old. `needsPlan` appears when the plan excludes backups
and remote access. When the current guest domain points away from Cloud,
`remoteTrouble` flags the problem even during setup. Once the guest address
has opened, a failed check also raises this warning unless the front page
returned 404, as it does when you switch off the last menu. For that response
at the current address, the owner sees `guestMenuOff` during setup. A moved
domain still takes precedence. `charges` tells the owner whether removing the venue
leaves something to pay: `now` for a paid plan that is neither cancelled nor lapsed, or
`after_trial` for an active trial at a business with a payment method, when the plan was
chosen for that venue or the business pays for another venue. It is left out otherwise,
and always for a venue in preparation. The other flags appear only when true. See the
[installation tests](test/installations.test.ts).
See [local monitoring](../../docs/local-monitoring.md) for thresholds and delivery rules.

## Translation consent

Use `GET /api/account/translation-consent` to list the consent state of every venue
you own, including venues without an installation. `POST` records your choice:

```json
{"venueId":"11111111-1111-4111-8111-111111111111","choice":"agree","consentVersion":"providers-2027-01-01"}
```

Use your venue's id. To withdraw, send the same id with `"choice":"withdraw"` and
omit `consentVersion`. Both methods return a `consents` array with each venue's
`venueId`, `consented` and `consentedAt`. Withdrawal returns `false` and `null` for
the last two fields and preserves the old
agreement in history. Only a current, enabled, email-verified owner can change it.
Unknown fields, an old provider version or a version attached to withdrawal return
400 `invalid_input`; another organisation's venue returns 403 `forbidden`.

Writes need the exact portal Origin and your live session's CSRF token. Reads need
only the session cookie. Reads and writes share 30 requests per minute per account,
across client addresses, and never renew passive activity. The session is checked
before charging and before and after the database change, so expiry during a lock
wait rolls the change back. Bodies retain the ordinary 16 KiB, five-second reader.
You can manage consent while the machine routes are off; doing so does not enable
them. The installation entry in the portal provides the owner consent control. See the
[request and reply example](../../docs/waitron-integration-contract.md#consent).

## Translation machine routes

The five POST routes under `/api/installations/translation-` are `submit`, `status`,
`collect`, `release` and `abandon`. They use installation signatures and current leases, reject
browser Origin headers, and retain the account API's request allowances and security
headers. See the [wire contract](../../docs/waitron-integration-contract.md#translate-all-version-1)
for request fields, cursor paging and refusals.

Translation is off by default, returning 503 on all five routes. The account command
accepts only `CLOUD_TRANSLATION=0` or `1`; enabling requires
`CLOUD_INSTALLATION_ISSUER_KEY`. Keep it off until the remaining runtime and joint
qualification are complete. Submit accepts up to 2,113,536 UTF-8 request bytes within
60 seconds, so an escaped 1 MiB job fits inside its signed envelope. Status, collect, release
and abandon keep 16 KiB and five seconds. Submit has four simultaneous places per
process, at most one per client address, outside the eight ordinary account places.
An additional submit receives 503 with `Retry-After: 1` before its body is read or
its rate allowance is spent. Address grouping follows the existing trusted-proxy,
IPv4 and IPv6 rules. Collect returns the same compact JSON that the page builder sizes, bounded to
16,777,216 UTF-8 bytes. Collect retains results; release deletes them after your
caller has durably stored every page. To discard work before or after it finishes, send
abandon with the original submit operation ID. Cloud returns an untouched allowance
if no worker has leased the job.

With `CLOUD_TRANSLATION=1`, the account command sweeps retained menu text at startup and
every minute, including when no translation worker runs. Startup cleanup failure refuses
listening; later failures retry while serving and print
`Account server translation cleanup failed`. See the
[worker and retention guide](../translation/README.md#spending-and-retained-text)
for the bounded cleanup and its remaining qualification. The Compose account service
receives the switch, default `0`, without receiving the provider key.

## Installation snapshot delivery

The optional [authenticated capture adapter](../../docs/authenticated-captures.md) adds
`backup-reserve` and `backup-publish` machine endpoints. Configure its storage authority
explicitly; customer browser sessions cannot obtain upload grants.

## Guided snapshot recovery

The configured capture adapter also supplies temporary recovery read authority. Owner
POST routes under `/api/account/recovery/` require the same live session, exact Origin
and CSRF proof as other account changes. `inspect` and `close` accept `requestId` and
`code`; `approve` also accepts `pointId`, `oldServerUnavailable:"true"` and
`acceptDataLoss:"true"`. The browser receives status and snapshot identifiers only. Before
`approve`, enrol an app or passkey and open the shared ten-minute proof window.
On `/recover`, verification asks for a separate approval click and keeps your
selected source. Passive inspection and cancellation need no fresh proof.
The recovery operation retains the approving session. Credential delivery
rechecks that session, enrollment, security revision and venue permission before
and after provider work. Its browser idle deadline and short proof window do not
cancel accepted work; sign-out, absolute session expiry or a security change can.
An older operation without a saved session cannot release credentials until you
authorise it again.

Replacement POST routes under `/api/recovery/` require signed fresh-key proof and reject
browser Origin headers. `start` and `status` carry matching request proof; `info`, `read`
and `restored` carry operation proof. A version-2 box can also use signed `points`
and `select` with the same limits as `info`. Owner approval may name only the venue
with `source: "snapshot"` and `venueId`. See the [copy selection contract](../../docs/waitron-integration-contract.md#choosing-a-checked-snapshot-on-the-box)
for reply bounds, selection and refusal codes. New requests allow ten calls per fifteen minutes
per IP and proven key. Other machine calls share 120 per minute per IP and proven
key; owner calls allow 120 per minute per account. The global allowance of 120 per minute
per IP, shared with other API routes, also applies.
Execution rechecks authority after any provider wait. Expiry uses the database clock.
If the approving sign-in has ended or expired, machine `read` and `restored`
return `403 {"error":"proof_required"}`. Authorise the same pending recovery
again on `/recover` with fresh proof and both confirmations before retrying.

Each time Cloud releases a snapshot to a box, the account log records
`Cloud recovery copy released`, the request ID and the snapshot ID. A box can download
several copies under one approval, and its `backup_recoveries` row names only the last one
chosen. Find the venue in that table, where `id` is the request ID. The one-host stack
keeps at most about 10 MB of this log and loses it when the account container is
replaced, so save the lines you need before an update. Continuous recovery writes no such
line.

Recovery has the same measured shared-address and known-ID trade-offs as pairing.
Twelve concurrent fresh-key starts behind one address admit 10 and refuse two. Random
UUID guesses do not spend a real request's code budget, while five concurrent wrong
codes against its known UUID close it and refuse the subsequent correct code. Issue a
fresh recovery request after that refusal; do not raise the guess allowance without a
deployment threat assessment.

See the [wire contract](../../docs/superpowers/specs/2026-09-24-customer-recovery-design.md)
and [local walkthrough](../../docs/local-backups.md#recover-a-venue-from-cloud).
These endpoints refuse a production venue unless customer snapshot settings are on. For
[live recovery](../../docs/waitron-integration-contract.md#requesting-a-live-copy-in-local-recovery-a2330),
the venue also needs live access and the replacement must request it in version 2. Recovery reports do
not enrol a replacement, change routing or establish permission to trade.

## Optional authenticator app

See the [authenticator guide](../../docs/authenticator-app.md) for enrolment, second-step
password sign-in, account controls, separate factor keys, explicit shared limits, rotation
and recovery. A 202 password reply is a challenge rather than a session; only successful
`POST /api/account/login/factor` sets cookies. Password reset keeps the factor and unused
codes. Successful factor changes end all sessions, except that a first app that connects a box
keeps the session that added it; passkeys remain independent.


When you enable translation, the account server also expires retained menus and results.
It sweeps up to 100 jobs before listening and every minute thereafter, even if no translation
worker runs. Finished jobs become eligible 24 hours after completion; queued and running
jobs become eligible 24 hours after submission. Cleanup keeps accounting and usage records.
A failed scheduled pass prints `Account server translation cleanup failed` and retries on the
next pass. The worker runs the same sweep; `--once` sweeps before taking one job.

Cleanup must succeed before the enabled account command listens. If that startup pass fails,
the command exits with its fixed configuration failure message, so the portal is unavailable.
The continuous worker also pauses new translation jobs while cleanup is failing. It prints
`Translation worker cleanup failed; retrying`, waits one minute and retries until cleanup
succeeds or you stop it. Stopping interrupts that wait. A failed cleanup in `--once` exits 1.

## Try Connected on a synthetic account

You can start the existing 30-day Connected trial from the account portal without
pairing an installation first. Keep this chooser limited to synthetic accounts:
set `CLOUD_VENUE_SERVICE_LEVELS=test`, `CLOUD_TEST_SERVICE_PLANS=0`, and
`CLOUD_BILLING_ACCOUNT_TEST_IDS` to their comma-separated account UUIDs. Leave the
last setting unset to keep the feature off. Startup rejects it outside test mode.
Programmatic servers pass `billingAccount: {accountIds: [...]}` with
`planMode: 'test-venue-levels'`.

The successful session and session-activity replies include
`billingTrialAvailable: true` only for an account on that list. The portal reads
billing only when it receives this hint, so ordinary accounts send no billing
request. The hint grants no access: each billing route still checks the session,
verified email, ownership and test scope. The server sends true or omits the field;
a false or malformed value makes the portal treat the session reply as unavailable.
Remove this temporary hint with the synthetic-account allowlist rather than
extending it to advertise other features.

Sign in as a verified owner and open **Billing**. Choose your
venue, then **Start free trial**. The screen shows the current plan and **Trial ends**.
That date is the day before the stored exclusive `endsOn` date. You need no
card. A venue that has already trialled or paid for Connected cannot start another
trial, and production venues cannot start one here.

To see the price on a throwaway Cloud, publish a price effective today or earlier
through `BillingPriceStore.publish()`. For example, use 1,000 Connected monthly
cents and 2,100 VAT basis points (21%). When your venue can start a trial or is
already on one, Billing lists the four services. It shows **€10.00/month + VAT (€12.10)**
until the last week. In that week it explains what stops after the last free day
and keeps the price visible when you can choose the paid plan or have already chosen it. You can start the trial without a card or a published price.
See the [trial browser checks](../../apps/portal/test/billing-browser.test.ts).

The browser sends same-origin, CSRF-protected POST requests to
`/api/account/billing/read` with `{}` and `/api/account/billing/start-trial` with
`{"venueId":"11111111-1111-4111-8111-111111111111"}`. Each returns
`{"venues":[{"venueId":"11111111-1111-4111-8111-111111111111","level":"registered","trial":null,"canStartTrial":true,"taxProfile":{"legalName":null,"address":null,"taxNumber":null}}]}`
when reading an eligible synthetic venue before starting. A named venue also carries
`venueName`, the display name shown under **Venues**. These views omit venues
whose current installation was removed from the portal. Removing a venue keeps
any existing trial and its end date. If a price is effective
on the database's UTC day, the test venue also carries
`"connectedPrice":{"currency":"EUR","netCents":1000,"grossCents":1210}`.
Reads do not create billing state. A refused start rolls its writes back; a conflict returns the
current venue view. Starting a trial from a tab that still shows a removed venue
returns that conflict. If a write reply is lost, the portal reads the current plan
before offering another choice, because the write may have committed.

After a Connected trial reaches its end date without conversion, the read
returns `trial: null` and `endedTrialLastDay`, the last free day in UTC. During the final seven days of an active Connected trial the venue carries `lastTrialWeek: true`.
For example, a trial with `endsOn` set to `2020-01-31` has a last free day of
`2020-01-30` (see the expired trial case in `test/billing-account.test.ts`).

With exit downloads configured, the Billing API returns `backupEnd` for a test venue with
an eligible Connected trial or a schedule still in force. It includes `effectiveEndAt`,
`deadlineAt` and `scheduled`. To confirm the preview, send a POST to
`/api/account/billing/schedule-test-backup-end` with `venueId` and the exclusive
`trialEndsOn` date from the preview. In addition to the Billing checks, this
request needs fresh verification and an enrolled factor. Saving the schedule
clears the venue’s plan choice. While that schedule applies, an identical authorised
confirmation returns the same `venueId`, `effectiveEndAt` and `deadlineAt` even
after the trial ends. See the [Test Cloud walkthrough](../../docs/test-cloud.md).

Run the focused API checks with `node scripts/test-postgres.mjs exec pnpm --dir
packages/account-http exec node --test --test-timeout=60000 test/billing-account.test.ts`.
These checks cover real PostgreSQL lock waits, expiry, ownership changes, concurrent
starts and rollback. This piece sets no renewal anchor and makes no charge or
provider request. Paid-plan changes and production billing remain separate work.

## Test tax details

Tax details use the same synthetic-account allowlist and test mode, independently
of payment-method settings. POST `/api/account/billing/tax/save` with the string
fields `venueId`, `legalName`, `address` and `taxNumber`, using your existing
session, origin and CSRF proof. Use synthetic values only. The server trims each
field, rejects control characters and Unicode line/paragraph separators, and bounds
name, address and tax number to 200, 600 and 32 characters using JavaScript string length.
For a business whose saved country is Spain, the server checks the tax number's
format and check digit. Use the number without an `ES` prefix. A failed check
returns `400 invalid_input` and leaves the saved details intact. A successful save
keeps the trimmed number as entered. If another business you own in the same
country already uses the number, [saving returns](test/billing-account.test.ts)
`409 duplicate_tax_number` and your previous details stay in place.

A business sharing any non-test venue has no tax profile and cannot be changed.
The response and `/billing/read` include optional `taxProfile` with `legalName`,
`address` and `taxNumber` as strings or null. The business country is unchanged.
With test payment methods enabled, if the business has no billing address,
`taxProfile.address` suggests this venue’s setup address on one line. Reading
the suggestion leaves the business record unchanged. When you save the tax
details, they apply to every venue sharing the business. Billing keeps the tax form hidden while
payments are off. Spanish tax-number
validation applies only to this save. Older numbers can still come from account
business creation or box pairing.

## Test payment-method routes

To exercise saved cards and direct-debit setup with synthetic accounts, enable the
chooser settings above and set `CLOUD_BILLING_METHODS_MODE=test`. Supply
`CLOUD_BILLING_STRIPE_TEST_ACCOUNT`, `CLOUD_BILLING_STRIPE_TEST_KEY`,
`CLOUD_BILLING_SUMUP_SANDBOX_MERCHANT` and `CLOUD_BILLING_SUMUP_SANDBOX_KEY` through
your private environment. The default is `off`. These routes require a Stripe test
key and read both providers' account identities before writing; SumUp must report
the configured merchant with `extdev: true`. Keep real account data out of this test.

POST `/api/account/billing/method/start` with
`{"venueId":"11111111-1111-4111-8111-111111111111","kind":"card"}` or
`kind: "direct_debit"`, using the same origin, session cookie and CSRF header as the
chooser. Cards return a `checkoutId` for SumUp's widget; direct debit returns a
`url` restricted to `https://checkout.stripe.com`, which returns to `/account/billing`.
The client requests a zero-value checkout for card setup. The earlier
[provider test](../../docs/billing-provider-test.md#run-1-sumup-saved-card-and-unattended-charge)
used €1. Zero-value setup still needs a sandbox run.
Before starting, enroll a passkey or authenticator app and verify it’s you in the
shared ten-minute window. With test methods enabled and a published price,
you can choose a payment method in the paid-plan steps and change it in Billing
after choosing the plan.
Use the route tests below to check the server with local provider substitutes.
A pending or failed setup keeps your previous method selected. If a reply is lost,
check the saved method before starting again.

You can sign out while the bank confirms a direct debit. Sign back in as the
owner who started it, for the same business. A replacement owner cannot finish
your setup. Each request needs a current sign-in. Ending the original session
from another device cancels its authority to complete setup, including a direct
debit (see “a remotely ended session” in `test/billing-method-routes.test.ts`).

For a card, signing out or reaching the original session’s expiry also stops
confirmation. For both methods, the ten-minute proof window and browser idle
timeout can pass during accepted work. If your credentials or security change,
you remove enrollment or Cloud has deleted the original session record, you
need to start setup again. Reading a completed result skips the original session check.

POST `/api/account/billing/method/verify` with only the venue ID. The server reads
the saved setup rather than accepting a customer, token or checkout reference from
your browser. The response is `{"state":"pending"}`, `{"state":"failed"}` or
`{"state":"verified"}`. The existing method stays selected until verification
succeeds. Starting again replaces the pending setup; a late response cannot select
the replaced method. An uncertain provider write is never automatically repeated.

To save a plan choice during a Connected trial, POST `/api/account/billing/start`
with `venueId` and `dueNowCents` and the same session and CSRF header. You must own the venue.
Show the amount from `billing/read` and send that number of cents as a decimal string,
including `"0"` when nothing is due. If the amount changes before reservation, Start
returns 409. Show the updated amount and wait for another press.
Enable test methods, publish a price, verify a method and save tax details first.
Use a business with test venues only. Saving the method alone chooses no plan.
Read `planChosen` on each test venue in the reply or through `billing/read`.
During a trial, Start requests the first test payment now. The paid month begins
on `trial.endsOn`, the first day after the free days. Cancel paid plan keeps the paid month,
and Keep paid plan undoes the cancellation without a second payment. After the trial, Start uses
today as the first paid day. See “Start bills only the chosen venue” and “the
trial quote” in `test/billing-start.test.ts`.
While the payment is pending, pressing Start again keeps the same attempt.
Use `billing/read` to check either payment. A card starts service on confirmation.
Cloud looks up a missing card reply by checkout reference. For a missing debit reply, it
looks up the attempt among the customer's latest 100 payments. If it finds no
match, the attempt stays pending. Read the amount in cents from
`firstPayment.grossCents` and the result from `firstPayment.state`.
A pending attempt can still be waiting for the provider's first reply.
For a pending card, Start and Refresh can return `firstPayment.bankStep`.
The local “Start and Refresh offer the same bank form” test in
`test/billing-start.test.ts` uses a simulated bank. Refresh reads the checkout
again and drops the form when payment succeeds. An unsupported form gives
`bankStep: "unavailable"` while the payment stays pending. The portal uses the
embedded form when offered and otherwise opens a browser-only form in the same
tab. Only the test return page at `/account/billing/bank-return` allows the
portal to frame it. The [browser checks](../../apps/portal/test/billing-steps-browser.test.ts)
exercise both returns offline.
For a pending direct debit with a provider reference, `debitSentOn` gives
the UTC date of the original attempt, even if Refresh found the payment later.
It adds no paid days (see “Refresh resolves a missing debit reply” in
`test/billing-start.test.ts`).
Refresh shares an 11-second limit across provider calls. If it runs out, the
reply keeps the original pending view. A definite invalid request refusal
before payment creation has no payment reference and you can retry it.
If the venue has no recorded exit, service starts when the bank begins processing
the first debit. A refusal during the trial keeps your free days and clears the
plan choice (“refusal preserves trial” in `test/billing-start.test.ts`).
After the trial a refusal ends service. For a failed first payment, `planEnded: true`
means that attempt had already started service before the refusal
(`test/billing-start.test.ts`, “only a debit refused after service started”).
During an active first billing period, the owner can POST `{venueId}` to
`/api/account/billing/stop` and undo it with `/api/account/billing/keep`.
Read `stoppingOn` for the last included day of a scheduled cancellation. Once the cancellation
has taken effect, `stoppedLastDay` gives that day even if processing ran late
(“a scheduled stop” in `test/billing-start.test.ts`, which calls the renewal
operation directly). While the bank
processes the first debit, `debitLastDay` is the last day the payment would cover
if successful. Neither action collects payment
(“Stop and Keep while the first debit is sent” in `test/billing-start.test.ts`).
If a second venue joins the business’s paid month for free, use `sharedLastDay`
for the last day in the cancellation question. The second venue has no paid day of its own.
For Cancel and Keep, that month still counts if the paying venue leaves. Cancel and Keep
leave the paying venue unchanged (“a saved choice can start for zero” in the same file).
After service ends for a first payment refusal, restarting requires confirmation.
Before you pay during the trial, `quotedLastDay` gives the last day the quoted amount would cover.
`lastPaidDay` gives the last included day of the Connected month, including one paid for during a trial.
When `planChangeUnavailable` is true, omit Cancel paid plan and Keep paid plan.
If another venue is still on the plan and has paid for your first paid day, Start connects
your venue for the rest of that period at no extra charge. While the other payment
is pending, Start saves your choice. Confirmation connects your venue.
When another venue’s pending payment brings the amount due to zero,
`billing/read` includes `paymentPending: true`. A zero amount alone can also mean
the business has already paid.

You can press Start even after the 90-day download window closes. If the end
of an unpaid trial was never recorded, Start then uses the original trial end.
A refused payment leaves the expired download window closed.
If you cancel while payment is pending, press Start again to resume service.
If your venue has already paid for today, Start
uses that payment. See the winter cases in [the Start tests](test/billing-start.test.ts).

Automatic renewal is still [open](../../docs/backlog/billing.md).
When you hand the business over, acceptance clears its selected method, pending
setup and venue choices. The method history stays with the business.

With methods enabled, `billing/read` includes `paymentMethods` on test venues.
When available, `lastFour` holds the final four digits of the selected card or bank
account. A method without those digits can look like this

`{"selected":"card","setup":{"kind":"direct_debit","state":"pending"}}`.
This view contains no private provider references. Read state is derived from the
saved binding and completed method row; a provider refusal appears in the verify
reply. A local read reports any unconfirmed setup as pending; it cannot distinguish
a provider still working from a refused or interrupted setup. Use verify for a
current provider result. Each provider request rechecks authority, and the final transaction checks it
again before returning setup details or selecting a method. Both method routes share
the chooser's limit of 30 requests per account per minute. They leave renewal dates
and paid periods unchanged.

Run `node scripts/test-postgres.mjs exec node --test --test-timeout=30000
packages/account-http/test/billing-method-routes.test.ts` for the route checks with
fake providers and real PostgreSQL. The provider client checks use local HTTP servers:
`node --test packages/account-http/test/billing-method-client.test.ts
packages/account-http/test/billing-method-config.test.ts
packages/account-http/test/billing-methods.test.ts`. These checks do not call either
provider. Run `node --test apps/portal/test/billing-methods.test.ts
apps/portal/test/billing-methods-browser.test.ts
apps/portal/test/billing-steps-browser.test.ts
packages/account-http/test/billing-method-csp.test.ts` for the portal and security-policy
checks. The browser checks cover hidden controls, method setup and Start with simulated providers.
See the [provider
receipt](../../docs/billing-provider-test.md) for the separate sandbox runs. Live
qualification remains open.

With test methods enabled, portal documents, assets and errors allow the same
test hosts except for the backup worker, bank return and its script. Script loading is restricted to
`gateway.sumup.com`; frames can also use `api.sumup.com`, `eu-test.oppwa.com`,
`test.oppwa.com` and `test.ppipe.net`. Connections can reach `api.sumup.com`,
`gateway.sumup.com` and `js.sumup.com`; images can use `static.sumup.com`. The sandbox run in the receipt observed these hosts through card confirmation.
The test policy allows forms to submit to Cloud and `https://eu-test.oppwa.com`.
With test methods off, forms can submit only to Cloud. See
[`billing-method-csp.test.ts`](test/billing-method-csp.test.ts) for the headers.
The [browser test](../../apps/portal/test/billing-steps-browser.test.ts) intercepts
the test bank form locally. Closing it reads the payment status. You can reopen
it with **Confirm payment** if the bank still offers the check. Changing account, venue or page removes the card widget and discards its
late replies.
