# Receive box error reports and read version holds

You can rehearse Cloud's receiver with signed synthetic reports from registered
installations. Waitron supplies the default-off setting and sender. You can turn
on automatic error reports from the paired box. The box's example at switch-on
is tracked in Waitron. The report contract follows [monitoring section 10](superpowers/specs/2026-10-24-cloud-monitoring-alerting-status-design.md#10-error-reports-from-boxes).

Run the signed route and database cases with Node 26, pnpm 9.15.0 and Docker:

```sh
node scripts/test-postgres.mjs exec node --test packages/account-http/test/box-error-reports.test.ts packages/registration/test/box-error-reports.test.ts
```

The fixtures create their own PostgreSQL schemas and installation keys. They submit
reports through the account application's real routes, inspect stored counts and
read the resulting holds. They send no real email or provider requests.

## Send a report

POST `/api/installations/error-report` with the existing installation envelope
`{"payload":"…","signature":"…"}`. Its signed action is `error-report`, its origin
is the account service's configured origin, and its lease is current. The body is
compact JSON with exactly these fields:

```json
{"code":"storage.disk_full","source":"packages/storage/src/archive.ts#write","version":"1.10.0","time":1700000000000,"count":3,"logs":[{"level":"error","code":"storage.disk_full","source":"packages/storage/src/archive.ts#write"}]}
```

The response is `{"accepted":true}`. Registered free installations qualify. Cloud
checks the current installation key, venue, environment, lease and revocation under
locks. The installation comes from the signature; the body has no venue name or ID.
An identical operation ID and body counts once, including concurrent deliveries.
A changed body under that ID returns HTTP 409 with `{"error":"conflict"}`.

`count` is an incremental batch count from 1 through 1,000,000, and `time` is the last
occurrence in that batch, in Unix milliseconds. It can be old for an offline batch,
but cannot exceed Cloud's current time by more than 60 seconds. Do not resend the
same occurrences under a fresh operation ID. Renew the signed request for a retry
without changing its operation ID or body.

Codes use lowercase letter/digit/underscore components separated by dots, up to
128 characters, matching Waitron's declared codes. Sources are relative code paths
with an optional `#function`, up to 160 characters. They allow ASCII letters,
digits, underscore, dot, dollar and hyphen; absolute paths, parent/dot segments,
empty segments, URLs and backslashes are refused. Versions are stable numeric
`X.Y.Z` with no leading zeros and components at most 2,147,483,647. This is the
contract for A1048 to adopt, including the report fields and source grammar;
prereleases and a release catalogue are outside this receiver.

Logs contain at most eight objects with exactly `level`, `code` and `source`.
Levels are `debug`, `info`, `warn` and `error`. Cloud refuses log text, details,
unknown fields, duplicate keys and noncompact JSON. The signed body is bounded at
4,096 bytes. Real masked text waits for Waitron's sender and its A980 O9 masking.
Identifier syntax cannot establish that a sender used an honest code or source;
never put private content in either. Stored reports have no AI consumer.

The receiver stores each report and its logs separately. Group by error code and
version, summing `occurrences` and taking the minimum/maximum `reported_at` for
batch times. A moved source stays the same error. Each row keeps its authenticated
environment, so test reports cannot become production history if a venue changes
environment. Accepted reports remain after revocation; revoked installations cannot
submit or read. Reports and held reads write neither customer usage operations nor
installation contact times.

## New codes

Cloud checks retained automatic reports for the same code, business country
and environment across all versions. With a verified, enabled operator configured,
the first new code queues an email immediately. Later new codes share a message
scheduled an hour after the last scheduled message. Other operator mail does
not count. The message lists only countries, environments and codes.
A dash marks an unknown country. Those codes are absent from the country
command. Cloud does not send a notice for a code already on file when you
set up or re-enable the operator.

Production reports also queue notices. The pilot captures them locally. Nobody
receives them until live operator mail is approved. If queuing fails, Cloud logs
a warning and keeps the report. That notice is lost.

## Read whether a version is held

POST `/api/installations/release-held` with action `release-held`, the same signed
credential rules, and body `{"version":"1.10.0"}`. The response is exactly
`{"version":"1.10.0","held":true}` or the same object with `held:false`; it exposes
no installation IDs, reports or log samples. This query writes no operation row.

Within the caller's authenticated environment, Cloud chooses the greatest numeric
lower version reported by at least two installations. Without that predecessor,
or without reports for the requested version, the answer is false. With one,
Cloud holds an error when at least two installations reported it and its total
count is at least five, except that codes starting with `fiscal.unreadable_reply.`
cannot trigger a hold. Boxes reporting only those codes still count when Cloud
chooses the predecessor and compares reporting rates. A code absent from the predecessor then qualifies; an
existing code must also have at least twice the predecessor's count per reporting
installation. The denominator is all installations reporting any error in that
version. Both numerical boundaries are inclusive. One database statement reads the
comparison, and later predecessor reports can change the result. The query first
chooses a qualifying predecessor, then aggregates only those two versions through
an index that also holds the fields needed for counting. Reports within either version still contribute to read cost.
The query skips the comparison when the requested version has no reports, and
skips that version's reports when no earlier version qualifies. The numerical
hold rule stays the same.

These are lifetime counts from error-reporting boxes. Older versions have longer
to accumulate errors, which can delay a hold on a young release. Fixing other
errors can shrink the denominator and inflate the remaining error's ratio; wider
mild failures can remain hidden. Two installations can belong to one venue, and
one box can supply most occurrences. Supplied versions are signed claims, not a
release catalogue. A false answer proves no fleet health or release safety. Assess
matched-window error shares once real reports exist; the current rule has only
synthetic evidence.

Reports allow ten requests per minute per installation, held reads thirty, and the
two routes together sixty per IP. These use separate scopes from renewal's
installation allowance. Every request still shares the account API's 120-per-minute
IP limit. Batch counts rather than sending once per occurrence. At the report
limit, payload growth is bounded at 14,400 × 4,096 bytes per day per installation,
before database overhead; this is not a production capacity qualification.

Paging, the investigator, release waves, Waitron's staff problem-report form and
its sender/updater remain separate work.

## Receive a staff problem report

You can receive structural error attachments before an administrator sends a
description. An unsent draft stays on the box. Cloud does not enforce the box's
administrator role; Waitron's sender must send typed text only after that
administrator sends it. Staff submissions need no automatic-error opt-in.

POST `/api/installations/staff-report` with exactly `payload`, `signature` and
`body`, all strings. Sign action `staff-report` using a current installation lease.
The external `body` string contains JSON like this:

```json
{"version":"1.2.3","time":1700000000000,"logs":[{"level":"error","code":"storage.disk_full","source":"packages/storage/src/archive.ts#write"}],"details":{"device":"till","equipment":["printer"],"upgradedAt":null,"hosting":"unknown"}}
```

The signed machine body contains `{"version":1,"bodySha256":"…","bodyBytes":123}`.
Compute the SHA-256 hex digest and byte count from the exact UTF-8 external string.
The software version is separate from this fingerprint's schema version. Keeping
the attachment outside the signed envelope preserves the shared envelope limits.
Cloud verifies the digest and replies `{"received":true}` after committing.

Set `time` from the box clock when you build the report preview. Freeze it in the
body before sending. A retry preserves the body and operation ID while renewing
the proof and lease.

Use at most eight structural log objects with the automatic report's code,
source and level rules. Empty logs are accepted. Details have exactly four fields:
`device` is `till`, `dashboard`, `setup`, `server` or `unknown`; `equipment` holds
at most sixteen `printer`, `card_reader` or `other` values; `upgradedAt` is a Unix
millisecond timestamp or null; `hosting` is `hosted`, `on_prem` or `unknown`.
Hosting is an unverified sender claim. Equipment names, serials, addresses and log
text are refused. Timestamps may be old but not over 60 seconds ahead of Cloud.

Include `description` only if the administrator has sent it. Its maximum is 2,000
Unicode codepoints and 8,192 UTF-8 bytes. Malformed Unicode and control characters
are refused, except newline and tab in descriptions. Senders convert Windows
`\r\n` line endings to `\n` before signing, because a carriage return is refused.
The decoded body is limited to 16,384 bytes; the outer request to 65,536 bytes
and five seconds. Both signed staff requests require unique JSON field names and
refuse unknown fields. Each staff action has ten requests per minute per installation,
sharing the existing report IP and account IP limits. Renewal is unchanged.

## Attach a description later

POST `/api/installations/staff-description`, signed as `staff-description`, with
the same outer format and a fingerprint of this external `body`:

```json
{"reportId":"00000000-0000-4000-8000-000000000001","description":"The printer stopped after the upgrade.","time":1700000001000}
```

`reportId` is the original staff submission's operation ID. The description request
has its own operation ID. Set `time` when you create the description, using Unix
milliseconds from the box clock. Keep it in the signed body across retries. Cloud
uses the first successful receipt time when an older sender omits it. Cloud must
accept the field before a box starts sending it. If the report has not arrived, retry later: HTTP 404
`{"error":"report_not_found"}` inserts nothing. A foreign installation or
environment, or an automatic report, has the same response. A description is
write-once. Retry its identical operation and body for `{"received":true}`;
changed descriptions and operation IDs used by another report action return HTTP
409 `{"error":"conflict"}`. This also applies to concurrent deliveries.

Cloud derives the venue from the authenticated installation. The receiver rechecks
the key, venue, environment, lease, revocation and proof expiry around database
waits. Staff rows never supply automatic error counts or release-hold predecessors.
Neither report kind writes usage operations or contact times. Report retention and
the A1047 box sender remain separate work.

## Send a feature request from a paired test box

Use the staff-report route and envelope above, with action `staff-report` and
the signed descriptor `{"version":1,"kind":"feature-request","bodySha256":"…","bodyBytes":123}`.
Hash and count the exact UTF-8 external `body` string. It is a JSON object with
exactly two nonempty strings, `title` and `description`. The title has at most
120 Unicode code points. The description has at most 2,000 code points and
8,192 UTF-8 bytes. Convert line endings to LF. Only the description allows
newlines and tabs. Cloud rejects malformed Unicode, other control characters,
text direction controls, invisible-only text, duplicate fields and extra fields.
Leave personal details out of both strings.

Use a fresh proof and the same operation ID and exact body on retries. A
successful send or identical retry from a still eligible box returns
`{"received":true}`. Changing the body or reusing an operation ID from a bug report
returns HTTP 409
`{"error":"conflict"}`. Cloud trims the displayed strings and stores requests
separately from error reports. You can send five requests per installation
per ten minutes, alongside the shared IP limits. The staff report allowance
is separate.

Only a current, paired test venue in this Cloud's country can send when test
venue levels are on and production mode is off. Cloud uses the country saved
when the legal business was created. Setup and billing can update its other
details while keeping that country. A valid feature send outside that scope
returns HTTP 403 `{"error":"feature_requests_unavailable"}`.

In test venue levels, choose **Feature requests** under **More** on your venue page. You can
vote once per organisation. Your other venues and a successor owner see the
same vote. The list shows the newest 50 visible requests in your country.
Choose **Comments** to read or post. The shared list shows the newest 50
visible comments without names or venue details. You can post without voting.

For a synthetic check, POST `{"venueId":"…"}` to
`/api/account/country-feature-requests/list` with your owner session cookie,
same origin and CSRF token. Each entry has `id`, `title`, `description`,
`voteCount` and `voted`. To vote, POST `{"venueId":"…","requestId":"…"}` to
`/api/account/country-feature-requests/vote`. Use the same body at
`/api/account/country-feature-requests/comments/list` and add `text` at
`/api/account/country-feature-requests/comments/post`. Cloud trims the text
and accepts up to 2,000 characters. Use LF for line breaks in API requests.
The post returns `{id,text}`.
The list returns those entries under `comments`. The four routes share 30
requests per account per minute. Voting and comment actions return 404 for a
missing, foreign or hidden request.

With the test operator console and country list enabled, choose **Feature
requests** on **Find a venue**. Choose **Hide suggestion**, then confirm and
verify your sign-in if prompted. The shared list removes that submission, and
the original sender keeps the exact private receipt under **Sent reports**. A
new submission with the same text can still appear in the shared list.
To moderate a comment, open **Comments**, choose **Hide comment**, and confirm.
The hide clears the text and removes it from both shared lists. The request and
its votes stay visible. A private source venue link supports the hide audit.
If you hide the whole suggestion, its comments disappear from the shared lists.
Their text stays in the disposable demo database until teardown.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/country-feature-requests.test.ts
```

## See what your venue sent

Sign in to Cloud, open **Restaurants**, and choose **Sent reports** under **More** on your venue page.
Open a report to see what the box sent. A staff description sent separately
appears below its report. Choose **Older reports** to continue through the list.

For a test venue, open **Automatic report** to see the exact body of a new send.
Cloud saves it on first acceptance when the report time falls within the owner's
current tenure. For a batch of errors, the signed time is the last occurrence in
the batch. A retry keeps the original copy and owner. Earlier automatic reports
lack a saved copy. Exact automatic copies are limited to test venues.

For an eligible test venue, open a **Feature suggestion** to see its original
title and description, including spacing. **Feature requests** shows the
country list with surrounding whitespace trimmed.

Staff bug reports received while a venue is marked test show **Open**, **Being worked on**
or **Fixed in version X** as long as it stays marked test. A report starts open.
Choose **Refresh** to read the latest status saved by the country demo operator.
[Activity history](security-audit.md) shows the status and any fix version
for changes during your current ownership. It also shows a refusal if the operator’s proof expires after Cloud
finds the report. [Staff instructions](local-monitoring.md#set-bug-status-on-a-test-report).

Cloud checks both the owner who held the venue when the report arrived and when
the box made it. Reports from before your current ownership stay out of the list,
even if they arrived later. A description sent separately must arrive under the
same owner as the original, and its own time must fall within your current
ownership. Reports stored before the Sent reports upgrade lack an exact copy and
stay out of this view. For existing owners the cutoff starts at migration time.
For feature suggestions, Cloud uses the time of the first accepted signed proof
and keeps its receipt through retries. Suggestions stored before migration 104
appear only in the country list.

The cutoff compares the signed box time with the database time of the ownership
write, which precedes the transfer commit. A fast box clock can date a delayed report or
description from before a handover after the cutoff. A slow box clock can date a new report
before the cutoff, so the receiver can confirm storage and the owner view can
still hide it.

Run the synthetic loopback HTTP, database wait, migration and owner-reader cases:

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 packages/account-http/test/staff-problem-reports.test.ts packages/account-http/test/sent-reports.test.ts packages/account-http/test/country-feature-requests.test.ts packages/registration/test/staff-problem-reports.test.ts packages/operations/test/staff-problem-reports.test.ts packages/account-http/test/box-error-reports.test.ts packages/registration/test/box-error-reports.test.ts
```

## Measure storage and reads before sizing a service

Run the volume measurement through the throwaway PostgreSQL wrapper:

```sh
node scripts/test-postgres.mjs exec node packages/registration/scripts/measure-box-error-reports.mjs
```

The runner creates and removes its own schema using the real migrations. It loads
1,000 installations, 20 equally represented releases and five error codes with a
60/20/10/7/3 percent spread. The 10,000-row sample has 500 reporting installations;
the larger samples have 1,000. Each report has one source, two structured log
entries and one to five occurrences. Bulk loading includes foreign keys, indexes
and commit time, but excludes signing and HTTP. The runner then submits signed
reports, retries one and reads the latest, first and absent versions through the
real HTTP routes. Each request captures and explains eight separate reads with
`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. `BOX_REPORT_COST` contains the full plans.
Cloud looks up the owner for an automatic receipt inside the write that saves it.

On 7 November 2026, this command used PostgreSQL 18.6 on the Debian x86 test
box with four CPUs and Node 26.11.1. Sizes below include table overhead and
indexes; one MiB is 1,048,576 bytes.

| Reports | Table MiB | Index MiB | Total MiB | Bulk insert seconds |
| --- | --- | --- | --- | --- |
| 10,000 | 4.38 | 1.70 | 6.09 | 0.607 |
| 100,000 | 43.45 | 16.47 | 59.92 | 6.226 |
| 1,000,000 | 434.18 | 152.05 | 586.23 | 67.088 |

These are PostgreSQL execution milliseconds after `VACUUM ANALYZE`, with cached
reads and no competing requests. Shared lookup rows show the largest observation
across the five request probes; the hold rows show their individual comparison.
Report deduplication includes the duplicate retry. Plans are replayed after the
request commits, so even the first submission's replay finds its stored row.

| Read | 10,000 | 100,000 | 1,000,000 |
| --- | --- | --- | --- |
| Shared IP allowance | 0.128 | 0.066 | 0.104 |
| Error-route IP allowance | 0.116 | 0.062 | 0.062 |
| Installation authentication | 0.097 | 0.061 | 0.056 |
| Installation allowance | 0.111 | 0.074 | 0.062 |
| Installation binding | 0.090 | 0.053 | 0.048 |
| Venue shared lock | 0.117 | 0.061 | 0.060 |
| Installation update lock | 0.113 | 0.071 | 0.057 |
| Report deduplication | 0.102 | 0.046 | 0.052 |
| Latest hold comparison | 4.476 | 34.598 | 342.624 |
| First version, no predecessor | 0.397 | 0.436 | 0.384 |
| Absent requested version | 0.382 | 0.374 | 0.384 |

The original query at commit `4d0eb9a5e` scanned report history even when one
side was missing. At one million reports, the earlier run on the same test box
measured 91.409 ms without a predecessor and 99.024 ms for an absent version;
the final run with both existence probes measured 0.384 ms for each. The latest
comparison measured 325.450 ms before and 342.624 ms after, so these runs
establish no improvement for that case. Its cost still grows with reports in
the two compared versions. The focused test checks that missing comparisons
avoid history scans, including rows that PostgreSQL reads and discards.

Use these as local synthetic measurements, not a production capacity limit or a
concurrent throughput estimate. A different version distribution, longer sources,
eight log entries, cold storage, waiting locks, transport and concurrent writes
can change the result. Table size excludes WAL, backups and replicas. Assess
matched-window error shares after real reports exist; this experiment changes no
retention or reporting policy.
