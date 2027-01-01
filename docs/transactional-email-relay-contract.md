# On-prem transactional email relay

Version 1 was scoped on 2026-09-30. Signed admission, the encrypted queue, the worker
and the operator's stops are built. Only Test Cloud starts them; its [service controls](test-cloud-service-controls.md)
name the setup. Normal startup exposes no relay routes. Real sending stays off until the
[decisions below](#decisions-before-production) are made and the owner switches it on.

A connected restaurant needs no price plan to send email. The relay accepts a fixed
set of messages from its box. Cloud owns delivery;
Waitron still owns the account action and decides whether its code works.

## What exists today

These are source observations, not executed relay guarantees. The grant/admission work builds on Cloud
base `7483d6f1010663878076d00dfe7f2dcdcb5db6c7`; the inspected Waitron base is
`0fbcde00151f47b5e300d4adad8d297f92d3bed3`. No provider terms or location claims are
made here. The [account SMTP guide](production-email-implementation.md) describes
the existing transport. The owner approved the [SES feedback design](superpowers/specs/2026-11-01-ses-feedback-design.md)
on 2026-11-01 and later authorised its local code and tests; provider qualification and production relay
enablement remain separate gates.

| Boundary | Current consumer and gap |
| --- | --- |
| Waitron caller | [`management-api.ts`](https://github.com/clintongormley/waitron/blob/0fbcde00151f47b5e300d4adad8d297f92d3bed3/apps/server/src/management-api.ts) builds `/manage/account?token=…&purpose=…` and an email fragment for invitations/resets. [`me-api.ts`](https://github.com/clintongormley/waitron/blob/0fbcde00151f47b5e300d4adad8d297f92d3bed3/apps/server/src/me-api.ts) sends email-change codes with the profile URL. Both call `AccountEmailSender`, returning `Promise<void>`; neither result is a durable Cloud delivery receipt. |
| Waitron transport | [`boot.ts`](https://github.com/clintongormley/waitron/blob/0fbcde00151f47b5e300d4adad8d297f92d3bed3/apps/server/src/boot.ts) wires both callers through [`resolveEmailDelivery`](https://github.com/clintongormley/waitron/blob/0fbcde00151f47b5e300d4adad8d297f92d3bed3/apps/server/src/email-delivery.ts): configured SMTP, practice/development capture, or unconfigured. [`account-email.ts`](https://github.com/clintongormley/waitron/blob/0fbcde00151f47b5e300d4adad8d297f92d3bed3/apps/server/src/account-email.ts) renders invitation, password-reset and email-change templates. A durable Cloud client and explicit transport selection are missing. |
| Machine identity | [`installation-proof.ts`](../packages/registration/src/installation-proof.ts) signs origin, action, installation, operation ID, time, lease and body. The action list now includes the three explicit email operations. [`installations.ts`](../packages/registration/src/installations.ts) separates preliminary authentication from a transaction that locks and rechecks authority. Preliminary signature verification alone is insufficient for relay admission. |
| Cloud queue | [`email-outbox.ts`](../packages/registration/src/email-outbox.ts) encrypts payloads with separately supplied keys and leases worker claims. Its verification/reset liveness queries read Cloud account tables; they cannot validate an on-prem token. The existing `sent` result means transport acceptance, not inbox delivery. |
| Usage | [`usage-metering.ts`](../packages/registration/src/usage-metering.ts) records organisation-scoped observations. It does not supply a free-service account balance. The [address scope](address-lookup-scope.md#the-cloud-account-owns-the-allowance-provider-calls-remain-separate) proposes a separate, explicit Cloud account attribution shared by installations. |

Keep Cloud account recovery and service alerts separate from this new relay. They
have different authority and liveness checks.

The [test Cloud free-service proof](test-cloud.md#check-free-services-locally)
now exercises both free and pretend-paid organisations with PostgreSQL and Mailpit.
It checks that a box can send during setup and after it with nothing agreed. These
local checks do not enable normal relay startup.

## A connected box may send

The owner's rule, for live and practice restaurants (26 December 2026, 11:55): "either
they provide their own smtp server or they use waitron cloud, simple."

Nobody agrees to, ticks or approves anything in Cloud. Cloud takes an email while the box
is connected ([`relay-connection.ts`](../packages/registration/src/relay-connection.ts)):

- the box has not been removed or replaced, and its pass has not run out;
- its restaurant is live or practice, not a Demo, and its email has not been
  [stopped by the operator](#stop-and-resume-the-local-relay);
- the organisation's owner has an enabled Cloud account with a verified email address.

A new email also needs the address the box last [stated](#what-the-box-is-told).
Cloud finds these facts in its own records, never in the email.

Cloud checks the connection when an email arrives, again just before sending, and again
after waiting for a lock. If the box is no longer connected just before sending, the worker
cancels the email. Status, cancel and an exact retry from a box that is not connected are
refused too. If Cloud cannot read the connection, it tries the email again until the email's
own deadline.

A new owner does not stop the email. Waiting emails leave, and their retries and status
questions still answer. Each record keeps the account that owned the restaurant when Cloud
took the email. A transfer clears the saved sending and reply addresses.

Going live retires the practice box and creates a live one, so waiting practice emails are
cancelled. As with [the main stop](#stop-and-resume-the-local-relay), an email whose handover
to the mail server has begun can still arrive afterwards. The live box starts without
practice's [pause](#handle-a-paid-venue-pause) or
[failure list](#read-paid-delivery-failures-in-test-cloud), and practice emails do not count
towards a later pause.

Limits:

- Until a box has stated a usable address, it hears that email is off and its new emails are
  refused. An unusable address, such as a public one or one without HTTPS, never replaces
  [the last usable one](#what-the-box-is-told). A box that moves to an unusable address still
  hears that email is on, but Cloud refuses an email that links to the new address with
  `400 invalid_message`, unless it is the box's [remote Dashboard name](#version-1-account-actions).
- A development box connected to Test Cloud sends through it, to the test inbox, once it has
  stated a usable address.
- A box still being set up may send once it has a pass and has stated its address.
- The read-only, purging and purged states in `data_lifecycles` do not stop a restaurant's
  email. Nothing in the product sets them today.
- An email's link does not prove that its reader can reach the box: a private address opens
  only on the restaurant's own network.

## Version 1 account actions

Version 1 allows `invitation`, `password_reset` and `email_change`. Each request has
one recipient and structured template fields. Reject arbitrary subject/body/HTML,
attachments, CC/BCC, caller-selected headers, envelope sender, reply-to, provider
credentials and marketing, receipts or bulk notices. Version 2 defines separate
schemas for the five staff notices.

Cloud controls the sender address and template revision, validates text lengths and
escapes display names. It uses a verified Cloud sender domain. In the Connected and
Hosted test setup, an owner can save a reply address. Test Cloud's venue-level mode then
uses that address for Reply-To and the venue name as the display
name when available, also after the venue drops to Registered. Clearing the address or
accepting an ownership transfer restores the standard sender. The box supplies the template fields. Cloud reads the sender
settings separately. An invitation shows the six digits as a temporary
password. You can enter it on your till or in **Password** at the linked Dashboard
address. You can ignore an unexpected invitation. The password reset
email shows the temporary password and its expiry. Code expiry times include the venue’s time zone. The PIN recovery
email names **Forgot PIN?** on the till and never links to the Dashboard.

Cloud leaves the venue’s privacy link out of code emails because it cannot verify that address.

For a Dashboard login code, check for `signInCode: true` on the enabled grant.
Send `class: "password_reset"` with `purpose: "sign_in"` and the six-digit code.
Set `dashboardOrigin` to `https://` followed by the remote staff name Cloud assigned
to this box. Cloud refuses the local address, a missing address or another box’s
name. The email shows the verified link and warns the recipient if they did
not sign in. You can use all five languages.

For a forgotten password, send the box’s own Dashboard address in `dashboardOrigin`.
Cloud accepts only the exact HTTPS origin it holds for that box. It refuses an
empty value, a path or a different address, including the remote Dashboard name.
With the field, the email links to the Dashboard.
When a box omits the field, the email ends at the expiry and has no link.

Email change carries a code and opens Account settings at `/profile`
at the same address. Cloud refuses caller-provided
action URLs. Cloud must not fetch message-supplied links.

These links open the address the box last stated. When the grant has `remoteLinks: true`,
an email may use the box's remote Dashboard name instead: put `https://` and that name in
`dashboardOrigin` of an `invitation` or `email_change`, or use it for `salesUrl`,
`hoursUrl` or `backupsUrl`. Cloud accepts only the staff name it gave this box, while the
box's remote access is set up. Any other address returns `400 invalid_message`. An email keeps
the link it was accepted with.

Waitron checks the local actor, recipient and action before creating a request. It
retains single-use, expiry and supersession checks when the action is consumed.
Cloud cannot independently prove that an authenticated but compromised venue really
requested a password reset. Fixed templates, narrow origins and bounded recipient
traffic reduce that abuse; they do not eliminate it. When you detect it,
[stop that restaurant's email](#stop-and-resume-the-local-relay).

## What the box is told

The box sends the existing signed `configuration` action to
`POST /api/installations/configuration` with the exact body `{"servicesVersion":2}`.
When the answer is on, the reply includes:

```json
{"emailRelay":{"version":1,"grant":{"id":"<installation id>","revision":1,"expiresAt":"9999-12-31T23:59:59.999Z","enabled":true,"paid":true,"collectionMail":true,"bookingMail":true,"dailyReportStuckOrders":true,"invoiceBranding":true,"remoteLinks":true,"signInCode":true}}}
```

`grant` is an old name: it records no agreement. `id` is the box's own installation ID, and
`revision` and `expiresAt` never change. Every new email carries that ID and revision 1.
The flags name what this Cloud accepts: `paid` ([restaurant emails](#paid-venue-notices-in-test-cloud)),
`collectionMail` ([collection emails](#collection-order-emails)), `bookingMail` ([booking emails](#booking-emails)), `dailyReportStuckOrders`
and `invoiceBranding` ([reports and invoices](#daily-reports-and-invoices)), `remoteLinks`
([remote Dashboard links](#version-1-account-actions)) and `signInCode` (Dashboard login codes).

| Answer | Meaning |
| --- | --- |
| `enabled: true` with all flags | The box is connected and has stated a usable address. |
| The same `id`, `revision` and `expiresAt` with `enabled: false`, and no flags | The operator has stopped all relay email, or the box has not stated a usable address. |
| `grant: null` | The box is not connected, the operator has stopped this restaurant's email, the restaurant is a Demo, or this Cloud is not set up to send. |

The box states its address with this signed body, keys in this order. The answer has
the same shape and already counts this address.

```json
{"servicesVersion":2,"managementOrigin":"https://waitron.local:3000"}
```

Cloud saves the address for the links in later emails. It must be an HTTPS origin at a
`.local` name or a private IPv4 address (10.0.0.0/8, 172.16.0.0/12 or 192.168.0.0/16).
Any other address counts as none stated: the last usable one stays. State it again
whenever it changes. An exact repeat of an earlier request does not bring its address back.

Until the box has stated a usable address the answer is `enabled: false`, and its new emails
are refused: with `403 grant_unavailable`, or `403 relay_disabled` during
[the main stop](#stop-and-resume-the-local-relay). State the address without waiting for an
`enabled: true` answer, which cannot come first. A replacement box, and the live box made by
going live, start with no address and must state their own.

Read this answer before each submit. It is a hint: Cloud checks each email again. A failed
read is unavailable and does not mean that email is off. It fails the whole configuration
reply, so do not submit until a fresh read succeeds. Repeating a configuration request reads
the current answer; `emailRelay` is outside the service array and is never stored with the
operation's result. A body of `{}` and ordinary renewal keep their existing shapes.

## Proposed wire exchange

The proposed routes are `POST /v1/installations/email/submit`, `/status` and `/cancel`.
They are installed only when you inject local-proof relay configuration into the
account app/server. The machine catalogue includes `email-submit`, `email-status`
and `email-cancel`, with negative cross-action tests. They reuse the
signed `waitron-cloud-machine-v1` envelope over HTTPS and its current time window,
key-bound lease and origin checks. Status, cancel and all replies use version 1.
Submit uses version 1 for account actions or version 2 for the notices below.
Unsupported versions and unknown fields fail before queueing.

For `locale`, send `en-GB`, `es-ES`, `ca-ES`, `ca-ES-valencia` or `gl-ES`.
Cloud also accepts `en` and `es` for every class, `en-US` for all except
`collection_ready` and booking emails. Only those classes accept `ca` and `gl`.
For a password reset without `dashboardOrigin`, use only `en`, `en-GB`,
`en-US`, `es` or `es-ES`. PIN recovery accepts all five languages without an address.

Persist a UUID `messageId` with the local action before the first network attempt.
For submit, use it as the signed `operationId`. The box submits at most once per
mail claim. After a lost reply or an abandoned claim, reconcile status without
resubmitting; if delivery remains unknown, end that claim as unknown. A person can
request a fresh invitation, reset or email change. Status/cancel
have separate operation IDs and identify the message in their signed bodies. The
idempotency key is `(installationId, messageId)`, scoped to the authenticated
installation; a different body under that key returns `409 message_conflict`.

This illustrative decoded body uses synthetic values, not a runnable request:

```json
{
  "version": 1,
  "messageId": "09aac7cc-d729-465d-96bc-88c2dd9f087b",
  "grantId": "f4ce07b9-0126-4a5f-a77a-704d9351e259",
  "grantRevision": 1,
  "class": "password_reset",
  "recipient": "ana@example.test",
  "displayName": "Ana",
  "locale": "es-ES",
  "timeZone": "Europe/Madrid",
  "expiresAt": "2026-10-01T10:15:00.000Z",
  "code": "012345"
}
```

Each class accepts only the following fields in addition to the signed envelope.
Send codes as strings of six ASCII digits, keeping any leading zero. For a
`password_reset` without a `purpose`, send the temporary password in `code` as
three groups of four uppercase letters or digits separated by hyphens, for
example `K7MQ-4XPD-9RTW`. Leave out `0`, `O`, `1`, `I` and `L`. Cloud also accepts
six digits from older boxes.

Upgrade all mail workers first, then the API, then the boxes. A box checks
`signInCode` only for login codes. It has no separate signal for grouped
temporary passwords. Keep Cloud on a release that accepts both forms while
any box can submit them. Before reverting Cloud, follow the
[rollback steps](#upgrade-and-check-paid-mail) to stop the account service
and drain the queue. Resume only once all boxes send formats the older
Cloud accepts. Earlier versions refuse both new forms and cannot deliver
them from the queue.

| Class | Exact additional fields |
| --- | --- |
| `invitation` | `code` and optional `greetingName`, `roles` and [`dashboardOrigin`](#version-1-account-actions). |
| `password_reset` | `code` with optional `dashboardOrigin`, `code` with `purpose: "pin_recovery"`, or `code` with `purpose: "sign_in"` and required `dashboardOrigin`. You can include `greetingName` with a Dashboard address or PIN recovery. |
| `email_change` | `code`, `codeExpiresAt` and optional `dashboardOrigin` and `greetingName`. The earlier code or action deadline controls delivery. |

A new `invitation` or `password_reset` with the older link `token` returns
`400 invalid_message`. Cloud still recognises a signed repeat of an earlier request.
The worker refuses a queued link without sending it and records `failed` with reason `refused`.

**Before deploying this release**, wait until the following count is zero.
The encrypted payload hides whether an email contains a link, so this check
includes codes too. New requests expire within a day of issue
([`relay-messages.ts`](../packages/registration/src/relay-messages.ts)).

```sql
SELECT count(*) FROM relay_messages
WHERE class IN ('invitation', 'password_reset') AND state IN ('queued', 'sending');
```

For emails with a greeting, put the venue in `displayName` and the person in `greetingName`.
Use a nonblank name on one line, up to 80 Unicode code points, without angle brackets
or control or format characters. For invitations, you can include a `roles` array with each of
`staff`, `supervisor`, `manager` and `admin` at most once. Cloud translates the roles
in the order you send them. Leave `roles` out if the venue named any of the person’s roles. Without `greetingName`,
put the person in `displayName`.

Waitron issues and redeems the codes. Put the deadline in `expiresAt` for
invitation, password reset, Dashboard login and PIN recovery codes. Cloud prints that deadline in the supplied language and time zone
and uses it to stop delivery.

Proposed protocol bounds: at most 4,096 UTF-8 bytes for the serialized body within
the current machine-envelope limit; one normalised email up to 254 bytes; display
name up to 200 Unicode code points. Code lengths are fixed as above.
Reject controls in all header-relevant fields. Reject past expiries and
expiries over 24 hours after the signed request time. That time must pass the
existing 60-second proof window. The queue deadline is capped at 24 Cloud hours,
so a slightly fast venue clock can submit a 24-hour invitation without extending
Cloud retention. The encrypted action keeps its original expiry for the template;
the earlier queue or action deadline controls handoff. A shorter action deadline always wins.

Commit the message, keyed body fingerprint and its [two records](#limits-records-and-abuse) together.
Use a separately keyed fingerprint because a plain hash of a six-digit code
would permit guessing from a database copy. Bind encrypted content to the message,
installation, grant revision and class. Return `202` only after durable commit:

```json
{"version":1,"messageId":"09aac7cc-d729-465d-96bc-88c2dd9f087b","state":"queued","statusRevision":1}
```

After rechecking current authority, a matching replay returns the same message identity
and current state (`200`), with
no second queue row or reservation. A signed status request contains only version
and message ID. Respond with state, monotonically increasing status revision,
expiry, a bounded retry delay where relevant and fixed reason code; never echo
recipient, token, code or raw provider response. Cancel has the same body as status;
an exact cancel retry returns the current state without repeating a transition.
Cancel moves only unstarted work to `cancelled`; otherwise return the observed state.
Refuse unauthorised reads before
revealing whether the message exists. Proposed errors: `400 invalid_message`,
`401 invalid_proof`, `403 relay_disabled` or `grant_unavailable`, `409 message_conflict`,
`429 rate_limited`, and `503 relay_unavailable`. Give bounded
`Retry-After` guidance for status polling or a fresh action after definite refusal;
it does not permit resubmitting the original mail claim. A missing status is not proof that a
concurrent submit failed. Keep the result unknown and reconcile status; never
resubmit that claim or fall back to direct SMTP.

## Version 2 account notices

Use the same `email-submit` action and path. The signed JSON body has exactly
`version` (2), `messageId`, `grantId`, `grantRevision`, `class`, `recipient`,
`displayName` (the venue name), `locale`, `timeZone`, `expiresAt` and `facts`.
The common fields use the version 1 bounds. Each `at` is a UTC ISO timestamp
with milliseconds, as produced by `Date#toISOString()`. The box sets `expiresAt`
to the earlier of its notice deadline and 24 hours after signing.

| Class | Exact facts |
| --- | --- |
| `email_changed` | `editorName`, `at`. Send to the old address. |
| `security_change` | `change`, `at` (when the box queued the notice). Use `password_changed`, `passkey_added`, `passkey_removed`, `authenticator_set_up`, `authenticator_removed`, `recovery_codes_regenerated`, `email_changed`, `google_connected` or `google_disconnected`. |
| `security_change` for a manager replacing an existing PIN | `change: "pin_changed_by_manager"`, `editorName`, `at`. The email names the manager. The schema has no field for the PIN or code. |
| `role_membership_changed` | `change` (`added` or `removed`), `editorName`, `at`, and exactly one of `builtInKey` (`staff`, `supervisor`, `manager`, `admin`) or `roleName`. |

Editor and custom role labels must be nonblank, single-line strings of at most
80 Unicode code points. A role can include angle brackets or emoji with joiners.
Cloud writes these labels literally in the plain-text part and escapes them in
the HTML part. Cloud writes the subject and message in the requested language and
shows account notice times in the venue's time zone. For security changes other
than a manager replacing a PIN, the email asks the recipient to remove
unrecognised login methods, change their password or request a reset if locked out.
The old-address warning has no field
for the new address, and Cloud adds no action link. All kinds share the
[hourly limits](#limits-records-and-abuse), so a burst of notices can delay a password
reset until the next hour.

### Box alerts and certificate reminders

| Class and code | Exact facts |
| --- | --- |
| `box_alert`, `storage.space_low` or `storage.disk_full` | `code` alone. |
| `box_alert`, `backup.archives_deleted` | `code`, positive safe integer `count`, `date` (oldest backup), `lastDate` (newest backup). |
| `box_alert`, `backup.run_stopped` | `code`, nonnegative safe integers `neededBytes` and `availableBytes`. |
| `box_alert`, `backup.downloaded` | `code`, `editorName` (who downloaded it, within the account notice label bounds), UTC ISO `downloadedAt` with milliseconds, `downloadedAtOffset` (whole minutes from -840 to 840). |
| `box_alert`, `backup.overdue` | `code`, `backupsUrl`, `failing` (at least one entry) and `others` (can be empty). Each `failing` entry has `place` and exactly one of `lastGood` or `failingSince`, and can add `refused: true` when the storage refused the box access. Each `others` entry has `lastGood` and a `place` other than `spare` or `stream`, or is `{place: "spare", upToDate: true}` or `{place: "stream", upToDate: true}`. |
| `box_alert`, `backup.resumed` | `code`, `backupsUrl`, `working` (at least one entry, each with `place` and `day`) and `failing` (can be empty, each with `place` alone). |
| `box_alert`, `upgrade.rolled_back` | `code`, `fromVersion` (restored version), `toVersion` (attempted version). Waitron release versions use `major.minor.patch` and may have an `-alpha.n`, `-beta.n` or `-rc.n` suffix, up to 50 characters. |
| `box_alert`, `clock.corrected` | `code`, UTC ISO `before` and `after` with milliseconds, `beforeOffsetMinutes` and `afterOffsetMinutes` (whole minutes from -840 to 840), signed safe integer `stepMs`, `source` (`admin`, `staff` or `setup`), boolean `unverified`. Verified corrections may have a `person` label. Verified staff corrections may also have a `device` label. Both use the account notice label bounds. |
| `certificate_reminder` | `date`, `stage` (`due` or `expired`), and nonnegative safe integer `daysLeft` for `due` only. Zero means expiry is later today. |

Use real calendar days in `YYYY-MM-DD` format. Cloud displays the stated day.
For a clock correction, send the rounded measured step, which excludes elapsed
time, with the offset recorded at each reading. Cloud displays each reading, and
the time of a backup download, in its recorded offset. Send warning and urgent certificate reminders as `due`
with the venue-local expiry day and calendar days left. Send an expired
certificate as `expired` with the same date.

The backup places are `folder`, `off_box`, `cloud`, `spare` (the copy on the spare
box) and `stream` (the live backup). A place can appear once in the whole message. `lastGood`
is the day of the last good backup. Send `failingSince`, the day of the first
failure, when no good backup is known. `day` is the day of the backup that worked
again. All three are days in the venue's time zone.

`backup.overdue` and `backup.resumed` carry `backupsUrl`: the box's stated address
or its [remote Dashboard name](#version-1-account-actions), followed by exactly `/backup`. Any other address returns
`400 invalid_message`.
The email ends with a link to Backups in the selected language. A box sends it whatever its address: a `.local` address opens only on the
venue's own network.

A venue without a mail server gets no email when the box clock is unusable.
A box with that clock cannot sign within Cloud's existing 60-second window.
In this pilot, the box sends a full-disk warning only through its saved mail
server. Cloud accepts the code so it shares the same wire shape as low space.

On test Cloud, apply migrations 081 and 082, upgrade the email workers, then
upgrade the HTTP API before the box starts sending these classes. A new alert
code such as `backup.overdue` or `backup.resumed` needs no migration of its own.
Apply any that the release brings, then use the same order before a box sends the
code. A release that brings migration 135 or 138 is the exception:
[stop both first](test-cloud.md#upgrade-the-shared-test-cloud-image).
The box sender and setup wording ship in Waitron. The box uses its existing certificate reminder job to supply the facts.
Before rolling workers back, stop sending classes, codes or fields the old workers cannot
read and let their queued messages finish or cancel them. An older worker can fail
such a message as `payload_unavailable` after Cloud has accepted it. An
older API returns `400 invalid_message` for classes, codes or fields it cannot read and
records nothing. Check each new class, code or field against the synthetic test inbox
before widening use.

### Paid venue notices in Test Cloud

"Paid" is the protocol's old name for a group of emails, not for a price plan: the notices
below, `invoice`, `daily_report`, `collection_ready` and [booking emails](#booking-emails). Every connected box may send them.
The [failure list](#read-paid-delivery-failures-in-test-cloud) and the
[pause](#handle-a-paid-venue-pause) cover this group alone.

Require an enabled grant with `paid: true` in the [configuration answer](#what-the-box-is-told).
Use the version 2 signed submit with these exact facts.

| Class or alert code | Facts |
| --- | --- |
| `attendance_question` | `businessDay` as YYYY-MM-DD and `missing` as `in`, `out` or `both`. Cloud uses the envelope’s `displayName` for the venue. |
| `monthly_hours_reminder` | `periodStart` as YYYY-MM-DD, `scheduledCloseAt`, positive whole `count` and `hoursUrl`. Send the box’s stated address or its remote Dashboard name, followed by either `/hours` or `/hours/month/YYYY-MM`. The year and month must match `periodStart`. |
| `box_alert` / `start.unplanned_stop` | `code`, `lastRunningAt` and `lastRunningOffsetMinutes`. |
| `box_alert` / `start.shutdown_paused` | `code` and `errorCode`. |
| `box_alert` / `start.shutdown_upload_stalled` or `start.selling_unconfirmed` | `code` alone. |
| `box_alert` / `venue.bank_account_changed` | `code`, nullable `editorName`, nullable `previousAccount` and `newAccount`, `changedAt` and `changedAtOffset`. For an account, send a spaced IBAN mask with only the first and last four characters visible. A bank name in parentheses is optional. |

Use UTC timestamps with seconds or milliseconds for the three paid time fields.
Both offsets are whole minutes from −840 to 840. The caller still has the
4,096-byte signed-body limit.

Deployed test workers send these emails to loopback capture, including when a provider trial
is configured. The offline TLS qualification opts into the pinned provider path
in the test worker. There is no deployment setting for that option.

### Read paid delivery failures in Test Cloud

When Cloud is set up to send, the box can sign the same
configuration action with the exact body `{"servicesVersion":2,"paidMailFailures":true}`.
Read `emailRelay.paidFailures.entries` for up to 100 paid messages with provider
feedback in the last 31 days, newest first. Each entry contains `messageId`,
`class`, UTC `failedAt` and `reason` (`hard_bounce`, `complaint` or `provider_suppressed`).
For several failures with the same message ID in the venue, Cloud returns the latest one.
`olderCount` counts the additional messages in the window. Replaying a signed request reads
the current list. A replacement box can read the venue’s recent history, except across
[going live](#a-connected-box-may-send).
Read message status for terminal handoff refusals. The state is `failed` and the
reason is `recipient_refused` when the reply to the SMTP recipient command
identifies a permanent problem with that address. Other terminal handoff
refusals use `refused`.

The box needs its own message-to-recipient map for this list. The response omits
addresses and message contents. The offline checks cover provider feedback and
the signed read. The Waitron reader and live paid delivery need later releases.

After [paid retention cleanup](history-cleanup.md#paid-venue-mail), a status or
cancel request for a pruned message returns `grant_unavailable`. Replaying its
original submit returns `relay_unavailable`. Keep the outcome unknown on the box
and avoid resending that message. Cloud retains the email's
[two records](#limits-records-and-abuse).

### Retry a typed address in the offline paid test

When the same configuration request returns `emailRelay.paidFailures.typedRetry: true`,
the box can send a new paid version 2 submit with `typedRetry: true` in the signed body.
Have staff type the full address, regenerate the message and use a fresh message ID.
An exact replay returns the stored status and sends nothing more.

Cloud can lift the venue’s own hard bounce for that venue’s paid messages. A bounce from a
send made after the lift blocks the address again. If there is no remaining block, a typed
request records no new lift.
A surviving shared, legacy or complaint block returns `409 retry_blocked`. A recorded
Amazon block returns `409 provider_suppressed`. The operator handles these blocks.
If a new lift would be needed within 30 days of the last one, Cloud returns
`429 retry_cooldown` with `Retry-After` in seconds.
Cancellation keeps any lift and its cooldown.
The capability is enabled by constructor injection in offline tests. The Waitron
screen and live Amazon checks still follow.

### Handle a paid venue pause

The pause policy covers live and practice restaurants. Each pause stops one venue.
It uses the venue's bound paid sends from the last seven days.
It counts each hard bounce or complaint once per send. A hard bounce rate of
2% with at least two bounces can pause the venue. A complaint rate of 0.05%
with at least two complaints can also pause it. Late feedback can still block an address
after its send ages out of the pause rate.

A fresh paid submit refused by this policy returns HTTP 403 with
`{"error":"paid_mail_paused"}`. Keep the message on the box for staff to review.
Cloud queues nothing and keeps no record or typed-address lift from that submit.
Status, cancel and exact replays of already admitted messages follow the
ordinary connection checks. Work already sending can settle. A paid message still
queued at handoff during the pause, or queued at or before the latest pause,
returns `cancelled` with reason `paid_mail_paused`. Keep the original message ID for status or exact
replay. To resend after the pause is lifted, submit with a new message ID. Any
typed-address lift and cooldown continue to apply. Other emails, such as
staff invitations, and Cloud's own account mail keep working.

On signed version 2 configuration, a connected box can read
`emailRelay.paidPause` with `pauseId` and `operatorRequired` while the pause
is active. To resume, sign a configuration request with the exact body
`{"servicesVersion":2,"resumePaidMail":"<pauseId>"}` using the active ID and
a fresh operation ID. A stale or foreign pause ID returns `400 conflict`.
While the [answer](#what-the-box-is-told) is off it carries no pause, and the resume request
returns `403 permission_denied`.
For a second pause within 30 days of the previous pause's start, the box sees
`operatorRequired: true` and the resume request returns `403 permission_denied`.
A successful resume omits the pause. Replaying a successful operation reads
the current configuration and leaves any later pause in place. Address blocks
remain and only sends admitted after resume count towards a new pause.

When separately enabled for the Stockholm trial, the scoped `--test-venue`
feedback reader saves the test venue’s pause in the same database transaction
as the feedback, before it acknowledges the queue message.

When its settings file includes restaurant mail, the standard feedback reader needs an encrypted
outbox and an operator account. A pause then queues notices for the venue owner and that operator,
if their accounts are active and their addresses verified. The email worker sends them through the
mail service it uses: the local test inbox, an ordinary relay or Amazon. In the one-mailbox Amazon
trial it sends neither. Just before sending, it checks that the notice describes the latest pause and the recipient still qualifies.
If the pause has already been lifted, the notice still tells the recipient it occurred.

In the test operator console, open the venue and choose **Resume paid mail**.
Verify your sign-in if prompted. The request names the exact pause and
returns HTTP 409 if that pause has changed. Production refuses that page, so there the operator
ends a pause with [one command](../deploy/one-host/README.md#end-a-restaurants-pause).
Both box and operator resumes record the actor, venue and pause ID in the security audit. Using
Waitron's pause controls on a live box, live Amazon qualification and a notice sent through real Amazon remain open.

<a id="full-reports-and-invoices"></a>

### Daily reports and invoices

Use version 2 for `invoice` and `daily_report`. Keep the signed JSON body within
4,096 bytes.

| Class | Signed body | Outer field |
| --- | --- | --- |
| `invoice` | Put `invoiceNumber`, `invoiceType`, decimal-string `total`, `duplicate` and optional `privacy` in `facts`. Privacy carries nullable `privacyNoticeUrl` and `privacyEmail`, and boolean `taxRecord`. Put `filename`, `contentType: "application/pdf"`, `length` and lowercase hex `sha256` in the signed `attachment` object. | Put the PDF in `attachment` as standard base64. Use a single ASCII PDF filename and send at most 1,048,576 decoded bytes. |
| `daily_report` | Put `businessDay`, `salesUrl` and `totals` in `facts`. Totals carry `received`, `deferredPayments`, `billsClosed` with count and total, `tips` and `gross`. Use decimal strings for money. The signed `salesUrl` must be the box’s stated address or its remote Dashboard name, followed by `/sales/daily-report/<businessDay>`. | None. |

Upgrade the workers before the API, or
[stop both first](test-cloud.md#upgrade-the-shared-test-cloud-image) if the release brings
migration 135 or 138. An older API refuses `stuckOrders` with
`400 invalid_message`. Drain reports containing it before rolling
workers back.

When `emailRelay.grant.dailyReportStuckOrders` is true and the box could not close
orders for that day, include `facts.stuckOrders`. Send the lowest four order numbers
(or all if fewer) as `numbers` in strictly increasing order and the remaining count
as `more`. Use positive safe integers for numbers and a nonnegative safe integer
for the count. Otherwise omit the field. After an uncertain reply keep the same facts
and message ID. If an older API explicitly refuses the first submission with
`400 invalid_message`, retry without `stuckOrders` under the same ID. A refusal
on a later attempt does not settle an earlier uncertain one. Check the status
or retry the unchanged body with the field still present.

Keep invoices within 1,572,864 bytes, including the envelope. Daily reports,
other submits, status and cancel keep the 16,384-byte limit. The request reader
has five seconds. A 1 MiB invoice needs roughly 2.3 Mbit/s of sustained upload
just for the request body. If the deadline expires, the reader returns
`408 invalid_input`. Cloud checks the detached PDF against the signed length and
hash on submit, replay and before handoff. The queue clears ciphertext when
delivery reaches a terminal state.

When `emailRelay.grant.invoiceBranding` is true, you can send either or both of these fields.

- Set `facts.privacy.issuerName` to the company printed on the invoice. The privacy
  notice uses that name. Omit it to use the sender’s display name.
- Put `length` and lowercase hex `sha256` in the signed `logo` object and send
  the PNG as standard base64 in a separate `logo` field alongside `attachment`.
  Cloud checks the length and hash at the same points as the PDF. It checks the PNG
  signature and header dimensions (2–448 pixels wide and 2–72 high) without decoding
  the image. Send at most 98,304 bytes before encoding. The inline image displays at
  half size, rounded down. The sender’s name stays in the text.

At both limits the two base64 strings together take 1,529,176 bytes in the queue
before message metadata and encryption overhead. Omit the logo first when space is tight.
If the grant lacks this flag, omit both fields and send the PDF as usual.
When you retry the same message ID, repeat the original signed body and attachment
bytes, including any issuer name and logo. Changing the body returns
`409 message_conflict` even if the venue has since changed its logo.

The daily email shows gross sales first, then the missing orders if any, bills closed (count and total),
payments received, tips and deferred payments. It always includes the dated link.
The link carries no token and has no separate expiry. The box serves the
current report for that date and checks sign-in and `report.view` each time
someone opens it.

### Collection order emails

Read `emailRelay.grant.collectionMail` before each send. When it is `true`, this
Cloud accepts the two additions below. An older Cloud never sends it: leave out
`orderUrl` and do not send `collection_ready` there, because it refuses both with
`400 invalid_message` and records nothing.

| Class | Addition |
| --- | --- |
| `invoice` | Optional `facts.orderUrl`, the address of the customer’s order. |
| `collection_ready` | Version 2 and paid. `facts` holds only `orderNumber`, a whole number of 1 or more. Use `en-GB`, `es-ES`, `ca-ES`, `ca-ES-valencia` or `gl-ES` for `locale`. Ready also accepts `en`, `es`, `ca` and `gl`. A field with a link is refused like any other extra field. |

For a cancelled collection order, include `facts.cancellation` on the corrective
invoice (`R1`, `R4` or `R5`) to show the cancellation above the receipt.
Send exactly two fields together, for example `{"number":42,"amount":"12.50"}`.
Use a positive safe integer for the order number and a positive decimal string
for the refund. Cloud refuses this field on `F1` and `F2`.
The `collectionMail` flag alone does not establish support for cancellation.
An older Cloud can reject the entire invoice with `400 invalid_message`.
Verify the new Cloud release before sending this field.

`orderUrl` must be `https://`, the venue’s current public name in Cloud,
`/_order/o/` and a key of 16 to 512 letters, digits, `.`, `_` or `-`:

```text
https://cafe.example.test/_order/o/order-key_1234.ABCD
```

Within the signed-body limit, no value of `orderUrl` makes an invoice invalid.
Cloud drops any other value before queueing, including one with the staff name, a
replaced name, a port or a query, and sends the invoice without a link. The reply
does not say that the link was dropped. A link Cloud keeps adds its length to the
encrypted queue, so a nearly full queue can answer `429 rate_limited` to an invoice
that would just fit without one. An exact retry still matches the first submit. The
worker checks the address’s shape again before sending.

Cloud sends both plain text and HTML for invoices and `collection_ready`.
When Cloud keeps your order link, the invoice shows it below the total in the selected language. The plain text gives the address and the HTML shows a button.
Any privacy notice follows the link. Without a link, both versions omit the order action.

For `collection_ready`, the plain text repeats the subject followed by `displayName`.
The HTML highlights the pickup number under the venue name and the ready message.

Once a restaurant has used half of its hourly limit, rounded down, on any
mail, Cloud refuses new booking and `collection_ready` messages with `429 rate_limited`, so
invoices can use the rest. These messages share the hourly limit per recipient, the
queue’s size limit and the paid-mail pause, so
`collection_ready` can still use up an invoice’s place there.

### Booking emails

Upgrade the worker and account service with migration 148 before a box uses
`emailRelay.grant.bookingMail`. When the flag is true, use signed version 2 and
the same languages as `collection_ready`. Choose the venue language if the guest
language is unavailable, or English if neither language is available. Send one of `booking_confirmed`, `booking_changed`,
`booking_requested`, `booking_declined`, `booking_missed`, `booking_cancelled` or
`booking_reminder`. Both cancellation sources use the same message.

In `facts`, send `businessDay` (YYYY-MM-DD), `arrival` (UTC), `party` (positive
whole number), `holdMinutes` (zero or more whole minutes), `guestName`,
`venueAddress` and `venuePhone`. Include `until` only for a later end time,
`changeUntil` for the deadline (both UTC), and `area` when known. Only a decline
accepts `message`, up to 200 Unicode characters of plain text. Keep the guest’s
phone, email and allergies out of the facts. Limit the name to 100 characters on the
booking form. Cloud removes control and direction characters, `://` and `www.` from the guest
name and replaces remaining slashes with spaces. It adds a space after dots between
letters or digits, except before a final ª or º as in “M.ª José”.
It shows at most 100 characters to discourage
automatic links in mail readers. The encrypted message holds the name
and recipient together. The worker clears the payload on a terminal result.

You can supply `bookingUrl` for the private page (`/_book/b/<key>`) and
`bookAgainUrl` for the public page (`/_book/<address>`). Each needs HTTPS on a
current public host of this venue. Send both links without a query string.
Cloud refuses malformed links. At submission and again before delivery, it
drops links to other hosts and keeps the email. When writing the email, Cloud
adds `?lang=<locale>` to the private link using the message’s `locale`. Without
that link, the email omits the deadline for changes. Cancellations
and declines use the public link. A missed request has no link. Other messages
use the private link. A reminder expires by arrival, even if its signed
expiry is later. The usual 24-hour limit applies.

Local check in `packages/account-http/test/relay-paid-capture.test.ts`
(“Booking”). Real sending waits for D102.

### Upgrade and check paid mail

**Live Cloud.** Upgrade Cloud before boxes start sending the new languages,
greetings, roles, reset addresses or cancellation details. The flags above do
not identify this release. Before rolling back, stop the account service to
block new submissions. Leave the current email workers running. Avoid
`relay:control --stop` here because it also stops workers claiming queued mail.
Wait until `SELECT bytes FROM relay_queue_bytes WHERE singleton;` returns zero,
then switch the service and workers together. Resume only with boxes sending
fields and languages the older Cloud accepts.

Before upgrading or rolling back on Test Cloud, use the Compose helper in the
next section, with the Amazon override on Amazon Test Cloud. Stop the account
service while the email worker drains the relay queue.

```sh
test_cloud_compose stop account
test_cloud_compose exec -T postgres psql -U cloud -d cloud -v ON_ERROR_STOP=1 \
  -c 'SELECT bytes FROM relay_queue_bytes WHERE singleton;'
```

Wait for the remaining messages to settle or expire if the query returns a
nonzero value. Once it returns zero, run `test_cloud_compose stop email-worker`
and switch both services to the same release before restarting. Before retiring
report uploads, finish retries of old submissions and switch the box to signed
totals. If an old upload is still eligible to send after the switch, the worker
ends it as `payload_unavailable`. Keep a rollback build that accepts signed totals and matches the applied
migration ledger.

Use the disposable PostgreSQL and Mailpit check to exercise the daily report, the
invoice and the collection order emails through HTTP and the worker. It checks the downloaded PDF hash, the captured
daily summary and dated link, and the cleared queue.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/relay-paid-capture.test.ts
```

The fixture gives Mailpit a 16 MB limit and the encrypted queue a 10,000,000-byte
budget. After the invoice is queued, the small preceding message and the invoice
together use between 1,000,000 and 2,000,000 bytes. The captured invoice message
is under 2,000,000 bytes. Test Cloud sets the queue budget to 2,000,000
bytes when venue-level relay is enabled. The Amazon override raises the private
Mailpit limit to 2 MB. LAN and Kubernetes local-checks Mailpit use 1 MB, which
is too small for this invoice. Start the paired invoice check with an empty
relay queue. Two maximum-size invoices cannot wait in that queue together.

### Update an existing Test Cloud queue

Apply this update to an existing Amazon or LAN Test Cloud database with the old
venue-level relay policy. Verify a private backup of the database and relay keys
before you stop the account and email services. Save the SQL below as
`queue-policy.sql` and run these commands from the deployment checkout. The
PostgreSQL container stays running. On Amazon, use your deployment’s origin and
certificate settings and add `-f deploy/test-cloud/compose.amazon.yaml` before
`"$@"` in the helper. PostgreSQL’s port stays private.

```sh
test_cloud_compose() {
  docker compose --project-name waitron-cloud-test --env-file deploy/test-cloud/test.env \
    -f compose.yaml -f deploy/test-cloud/compose.yaml "$@"
}
test_cloud_compose stop account email-worker
test_cloud_compose exec -T postgres psql -U cloud -d cloud -v ON_ERROR_STOP=1 < queue-policy.sql
```

The transaction takes the same lock as relay admission and changes only the
queue cap for the exact previous Test Cloud policy. An empty table is seeded by
the next admission. An unexpected policy aborts the transaction so you can
inspect it before starting the services. Starting the new service against the
old saved policy returns `503 relay_unavailable` on submit.

```sql
BEGIN;
SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext('relay-admission-bounds'));
DO $$
DECLARE
  old_policy constant jsonb := '{"version":"local-v1","epoch":"2026-01-01T00:00:00.000Z",
    "windowSeconds":3600,"recipientLimit":100,"grantLimit":100,
    "queuedPayloadBytes":1000000,"maxCounterRows":1000}';
  new_policy constant jsonb := jsonb_set(old_policy, '{queuedPayloadBytes}', '2000000');
BEGIN
  UPDATE relay_bounds_policy SET definition = new_policy
  WHERE singleton AND definition = old_policy;
  IF EXISTS (SELECT 1 FROM relay_bounds_policy WHERE singleton AND definition <> new_policy) THEN
    RAISE EXCEPTION 'Unexpected Test Cloud relay bounds policy';
  END IF;
END $$;
COMMIT;
```

Apply the same step after restoring a database with the old policy. Bring the
services back through the [coordinated upgrade](test-cloud.md#configure-a-separate-https-test-name)
with the new image and Compose settings. Recreating Mailpit clears the private inbox
and restarts the email and monitor workers. Check that the paired box's
[answer](#what-the-box-is-told) is enabled before you send.

For rollback, stop the account service and let the email worker drain the relay
queue. Check that `SELECT bytes FROM relay_queue_bytes WHERE singleton;` returns
zero through the same `psql` connection, then stop the email service. With the
same lock and transaction, swap `old_policy` and `new_policy` in the `UPDATE` and
the final comparison, then restart with the old image and settings. This keeps
the saved counters and keys through upgrade, restore and rollback.

## Queueing and uncertain delivery

Waitron needs a durable local submission record tied to its account action. Never
hold its database write lock across a Cloud call. After a crash it must recover the
same identity, stop locally expired work and reconcile Cloud status without
resubmitting. It need not retain the sensitive submit payload for a retry.
Treat the old `Promise<void>` success and UI `emailVerificationSent` semantics as a
migration dependency: accepted into a queue must be labelled “Queued”, not “Delivered”.
An uncertain Cloud reply must not trigger automatic direct-SMTP fallback or a new ID.

Reuse the Cloud queue's encryption, separate key ring, bounded leases, cancellation
signal and TLS adapter patterns through a distinct relay payload and liveness path.
Do not insert on-prem tokens into Cloud signup/reset tables. Missing encryption keys
must fail closed. Keep recipients, tokens, codes and rendered content encrypted at
rest, including local durable storage and backups; keep keys outside database
backups. Clear ciphertext at terminal completion. Choose metadata retention before
production, and keep deduplication tombstones for the full accepted-message/retry
window so cleanup cannot allow the same live request twice. Cloud still rejects a
changed body under an existing identity and handles exact duplicates defensively;
that does not require or authorise the box to send a second submit. Fingerprint-key rotation
must retain verification for that window too.

Proposed states are `queued`, `sending`, `accepted`, `uncertain`, `failed`, `expired`
and `cancelled`. Provider acceptance is terminal for sending; it means the relay
accepted the message, not that it reached an inbox. A bounce or complaint is a
separate, authenticated delivery outcome, never an instruction to resend. The
customer view may say “Accepted by mail service”, “Delivery could not be confirmed”,
“Expired” or “Could not send”, with English and Spanish wording and a next action.
Public password-reset responses stay generic and reveal neither account existence
nor relay status. Owners see only their current venues' summaries.

Before handoff, recheck lease/claim ownership, the connection, suppression and
message deadline. Retry known pre-acceptance connection failures or temporary SMTP
refusals using the existing bounded policy as a starting point: eight attempts,
30-second exponential delays capped at 900 seconds, within expiry. Test the existing
15-second adapter / 20-second worker / 60-second lease ordering for this payload.
Permanent refusal ends the message. A timeout/disconnect after DATA, or a worker
crash after provider acceptance but before recording it, is `uncertain`. Default to
no automatic resend of uncertain work unless a selected provider offers a proven
idempotent submission/query mechanism. An expired `sending` claim is conservatively
uncertain unless durable evidence establishes that no handoff began.

This differs from the current Cloud worker, which may retry an ambiguous failure.
A stable Message-ID helps investigation but does not guarantee deduplication.
Reconcile only with authenticated provider evidence bound to that message. A later
user-requested resend uses a new local action and message ID, invalidates the old
action where appropriate, and warns that the first message may still arrive.
Revocation/cancel prevents unstarted work, but cannot recall an in-flight message;
retain its uncertain or accepted outcome. A signed cancellation of a sending
message takes effect if the worker would otherwise queue another attempt. The
eighth expired claim before SMTP handoff ends the message as `payload_unavailable`
and frees its queue space. Cloud cannot synchronously revalidate a token on an offline venue. Expiry and a
best-effort cancel suppress stale mail; Waitron's consume check remains decisive.

## Limits, records and abuse

No monthly allowance limits email. With each new email, Cloud writes one row in
`relay_reservations` and one spent unit for that restaurant and month in
`billing_allowance_reservations` (`recordMail`), in the same transaction as the queue row.
A refused email writes neither, and an exact retry adds nothing. Both rows stay whatever
happens to the email. They recognise a retry and count what was sent. If the monthly row is
missing or does not match, Cloud refuses the retry, the status question, the cancel and the
handoff. Only a staff email accepted before migration 135 may lack it.

What limits email is [counted by the hour](#exercise-shared-admission-bounds): for each
restaurant, so a replaced box gets no new allowance, and for each recipient across all
restaurants. Test Cloud allows 100 of each. The queue's size, the request limits and four
sends at once also apply. A person who reaches a limit waits for the next hour, also for a
password reset. The production numbers are not decided.

Use keyed recipient identities for short-lived abuse counters, never raw addresses
or unkeyed address hashes in metrics. Apply pre-authentication limits without letting a
forged installation ID spend that installation's budget. Authenticate bounce/complaint
events, deduplicate them, suppress affected destinations and keep operator diagnostics free
of message content. Metrics use fixed classes/outcomes, not recipient or message-ID labels.
Keep Cloud account recovery independent, so a venue at its limit cannot lock its owner out
of Cloud.

## Ownership and bounded implementation slices

| Slice | Owner and required proof before proceeding |
| --- | --- |
| 1. Connection rule and records | Cloud: PostgreSQL tests for two owners, a new owner, a removed or replaced box, going live and duplicate admission. |
| 2. Version 1 admission and status | Cloud: signed actions/routes, encrypted relay records, keyed replay checks and access-filtered status. Real HTTP tests for bad versions/keys/actions, stale leases, foreign IDs, exact retry and lost response after commit. |
| 3. Relay worker | Cloud: bounded claims, expiry, suppression, accepted/uncertain outcomes and safe diagnostics. Local SMTP fixture tests for permanent/temporary refusal, post-DATA disconnect, process death, key rotation and two-worker fencing. No live delivery. |
| 4. Durable caller and screens | Separate Waitron item: local action/outbox boundary, explicit Cloud transport, action-to-template mapping, cancellation, safe error handling, restart and bilingual status. Preserve existing local-capture and configured-SMTP choices. Test both management and profile callers, including an offline venue and expired action. |
| 5. Joint local receipt | Both repositories: two installations/accounts, cross-tenant refusals, lost replies, limit contention, revocation racing handoff, link/code consumption and complete fixture cleanup. No activation of paid services. |
| 6. Production enablement | Owner and Cloud operations: resolve the decisions below and run a separately authorised provider proof, then a capped opt-in rollout with rollback. |

For every slice, start with failing behaviour tests and preserve the existing account
mail tests. Adversarial cases must include header/HTML injection, a phishing origin,
reused operation ID with a new recipient, database-only guessing of a short code,
forged account attribution, restored old installation credentials, payload-key loss,
and abuse by a valid compromised installation. Delete critical guards in disposable
checkouts to show those tests fail. These cases
are acceptance requirements for their owning slices, not completed relay proofs.

The Waitron profile caller currently logs raw exception text in its email-send catch
(`me-api.ts` at the pinned revision above), while management logs fixed fields. Before
wiring relay errors, replace that path with bounded diagnostics under a separately
authorised Waitron change and test with a secret-bearing exception. This is a source
finding; actual sensitive-log exposure has not been reproduced in this scope.

## Check the connection rule locally

An ordinary startup installs no way to send. The signed routes exist only when relay
settings are passed to the account server, and no command or environment variable does that
outside Test Cloud.

`reserveRelay` needs an open transaction, or it refuses with `transaction_required`. The
caller has already checked the box's signature and holds the message's lock. `reserveRelay`
locks the owner's account, credential and membership, then the restaurant, then the box, and
reads the connection again. If the owner changed meanwhile, it releases those locks and
starts again with the new one. Take no stronger lock on the restaurant afterwards in that
transaction. A changed body, grant ID or revision under the same message ID conflicts.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node \
  --test --test-concurrency=1 --test-timeout=120000 \
  test/relay-connection.test.ts test/relay-connected-sends.test.ts \
  test/relay-configuration.test.ts test/billing-allowance-relay.test.ts
```

`packages/account-http/test/relay-disabled.test.ts` starts the normal server and checks
that the relay routes return 404.

## Exercise signed admission locally

You can inject `relay: {mode: 'local-proof', payloadKeys, replayKeys, bounds}` into
`startAccountServer`, with a lease issuer. Both key rings use `{activeKeyId, keys}` with
separately supplied 32-byte
hex keys. There is no CLI/environment enablement switch. The test fixture in
`packages/account-http/test/fixtures/relay.ts` supplies synthetic accounts, boxes
and keys; it is not production configuration.

Run the real HTTP/PostgreSQL proof from the repository root:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node \
  --test --test-timeout=30000 test/relay-messages.test.ts test/relay-disabled.test.ts
```

Submit is `202` after commit and `200` for an exact replay. Each successful reply
contains only version, message ID, state, status revision, effective expiry and a
fixed reason (initially `null`). The status and cancel routes use the same shape.
Missing and foreign IDs both return `403 grant_unavailable`. The tests exercise
all three classes, a lost connection, concurrent hourly limits, rollback, a new
process, key rotation/loss and cancellation. No SMTP call is made.

Recipients, names, codes and the box's address are encrypted
with AES-256-GCM. Authentication binds ciphertext to installation, message, grant ID,
revision, class and encryption key ID. Replay fingerprints use HMAC with a separate
key ring and include the complete signed body. Keep old payload and fingerprint
keys until all corresponding records and retry tombstones can be retired. Missing
keys and invalid ciphertext fail closed with `503 relay_unavailable`; status never
returns plaintext. Cancellation still clears unreadable queued content.

Cancellation and observed expiry clear queued ciphertext and advance the status
revision once. They keep the original reservation and replay tombstone. Cancellation
cannot change `sending` or later states. Cloud provides an operator command for
[paid retention](history-cleanup.md#paid-venue-mail). Set the retention policy for the other
emails before production and retain its tombstones throughout the accepted retry window. The local worker handles unattended expiry and delivery states when explicitly configured.

The local routes share the existing machine counters: 60 requests/minute per source
and 30/minute per authenticated installation across relay and lifecycle endpoints.
Only the four [box contact actions](../packages/account-http/README.md) can continue
after the source limit fills. Forged proofs cannot spend another installation's request limit.
These fixture bounds are not an
approved production abuse policy. Shared recipient, restaurant and retained-payload-byte
mechanisms are proved locally below; production budgets, authenticated suppression
events and provider spending controls remain prerequisites.

## Exercise shared admission bounds

Different restaurants can target the same address, and delayed mail still occupies
storage. Supply explicit `bounds` with `version`, `epoch`, `windowSeconds`,
`recipientLimit`, `grantLimit`, `queuedPayloadBytes`, `maxCounterRows` and separate
`recipientKeys: {activeKeyId, keys}`. The local fixtures supply synthetic keys and
budgets; no production defaults exist.

Recipient counts combine all message classes across restaurants. `grantLimit` counts by
restaurant, across its boxes. Cloud refuses booking and `collection_ready` messages once the
restaurant's count reaches half of `grantLimit`, rounded down. PostgreSQL serializes reservations within
fixed windows and pins one recipient key per live window, so changing the active
key does not replenish a budget. Keep every live pinned key available with its
original material. Missing keys or a mismatched policy return `503 relay_unavailable`.
Changing the persisted policy is outside this mechanism.

A new admission reserves both counts and actual ciphertext bytes in the same
transaction as its records. Exhaustion returns `429 rate_limited` with
`Retry-After: 60`. The box may start a fresh action after this definite refusal;
it does not resubmit that mail claim. Cloud defensively handles exact duplicates
without reserving extra. Cancellation and delivery
release payload bytes but do not refund counts. Sending, delayed and unreadable
payloads count until cleared. The byte ceiling includes the encrypted JSON's
28-byte nonce and authentication tag, but excludes indexes and other mail queues.

Migration 034 backfills existing bytes while consumers are stopped. An existing
queue above your cap can drain, but cannot grow. Admission checks its signed proof,
lease, connection and message deadlines after both the bounds-lock and
byte-tally waits. If its counter window ends during the final wait, the whole
admission rolls back with `503 relay_unavailable` and `Retry-After: 1`. This is a
definite refusal: the box ends that mail claim and may create a fresh action after
the wait. It does not send another submit for that claim. Workers never acquire
the bounds lock.

Run the local PostgreSQL and independent HTTP-process proofs:

```sh
node scripts/test-postgres.mjs --dir packages/registration exec node --test \
  --test-timeout=30000 test/relay-bounds.test.ts test/relay-bounds-migration.test.ts \
  test/relay-worker.test.ts
node scripts/test-postgres.mjs --dir packages/account-http exec node --test \
  --test-timeout=120000 test/relay-admission-bounds.test.ts \
  test/relay-messages.test.ts test/relay-disabled.test.ts
```

These checks cover shared limits, exact-cap and one-byte-over cases, rotation,
retries, forgery, database rollback, deadline waits, worker contention and populated
upgrades. The upgrade proof also restores a pre-upgrade backup separately with
external keys and leaves the upgraded source intact. `RelayBounds.status()` returns
only aggregate retained bytes and the combined window/counter row count. Admission
prunes expired counters; enable `relayAdmissionCounters` in your
[history cleanup policy](history-cleanup.md) to clean idle windows without deleting
messages or replay records.

## Exercise the local worker

An interrupted SMTP send may already have reached the receiving server. You need to
keep that uncertainty instead of sending the same action again. `RelayWorker` records
`sending` durably before calling SMTP. An expired `sending` lease, a worker deadline,
an unknown transport failure or a disconnect after DATA becomes `uncertain`; the
worker never sends that record again. `accepted` means the SMTP fixture accepted it,
not that a recipient read it.

Run the worker proof from the repository root:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node \
  --test --test-timeout=30000 test/relay-worker.test.ts
```

The proof uses disposable PostgreSQL, loopback SMTP servers and synthetic addresses.
It covers two accounts and workers, all three templates, revocation racing handoff,
expiry, cancellation, suppression, key rotation/loss, temporary and permanent refusals,
post-DATA disconnect and a killed process. Existing account mail has separate tests
and retains its existing transport and retry policy.

For an explicit local harness, construct `new RelayWorker(pool, config)` from
`@waitron-cloud/registration`. Its configuration is `{mode: 'local-proof',
payloadKeys, suppressionKeys, smtpPort}`. Reuse the admission payload ring; supply a separate suppression key ring with `{activeKeyId, keys}`.
`runOnce()` handles at most one message and returns whether it handled work. You can
use the existing `runWorkerLoop` with concurrency four to schedule it. Without a
configuration, `runOnce()` returns false and leaves the queue unchanged. The
[test email entrypoint](../deploy/test-cloud/email-worker.mjs) starts its local
capture worker only in test-venue-levels mode; production startup remains off.

The default adapter connects only to `127.0.0.1` at the supplied disposable capture port.
It uses `relay@example.test` as the sender address, no credentials and plain SMTP
for that loopback fixture. In `test-venue-levels` mode it applies the
same saved reply address and venue display name as the TLS relay. In mode `existing`
the worker does not read them. It does not provide production TLS delivery. To select the existing SES adapter
inside the worker, also supply `ses: {config, recipientKeys}` and
`sesSmtp: {smtp, trust?}`. The worker constructs that sender from its own validated
venue-email admission configuration, passes its committed attempt and saves the
optional provider receipt after settling the queue outcome. Invalid SMTP settings
refuse construction as `relay_unavailable`. These internal settings are not selected
by the test email entrypoint yet. Version 1 emails include plain text
and HTML in English, Spanish, Catalan, Valencian or Galician. Password resets
without a Dashboard address still use plain text in English or Spanish.
The version 2 sections above describe the other emails.

Claims last 60 seconds and at most four can be live across worker instances in one
Cloud schema. The capacity and suppression locks are scoped to that schema, so a
separate Cloud database schema does not share their lock waits. SMTP
has a 15-second total deadline inside the worker's 20-second deadline. Known negative
SMTP replies and refused TCP connections may retry: eight attempts, 30-second
exponential delays capped at 900 seconds, with no retry scheduled beyond expiry.
A permanent reply to `RCPT TO`, the command that supplies the recipient, ends as
`failed/recipient_refused` if the enhanced SMTP code identifies a destination
address problem. Without an enhanced code, replies 551, 553 and 556 identify
the address. Other terminal SMTP refusals, local suppression and exhausted
attempts end as `failed/refused`. These fixed reasons keep the
suppression list and raw SMTP responses private. Deadlines are conservatively uncertain
even if they fire during connection setup: this adapter does not prove SMTP phase
at timeout, so it trades automatic recovery for avoiding duplicate delivery.
A leased queued row has not crossed handoff
and can still be cancelled or reclaimed after a crash.

The handoff transaction rechecks the original reservation, the
[connection](#a-connected-box-may-send) and deadlines. The link uses the address sealed in
the email, not the box's present one. It serializes
against cancel and the trusted local `suppress(recipient)` operation. Revocation or
suppression committed before handoff prevents the send. Once `sending` commits,
cancel returns that state and later revocation cannot recall the message. Authority
or database read errors leave unstarted work deferred; they do not authorise sending.

Suppression stores only a keyed recipient fingerprint. Keep every historical
suppression key while its rows exist; losing one stops handoff rather than silently
ignoring its entries. A failed handoff retains its unstarted 60-second claim; missing
keys can therefore occupy all four slots until the leases expire. Restore the key
ring before expecting progress. Payload-key loss terminates unreadable mail as
`failed/payload_unavailable`. Expiry still clears ciphertext if a suppression key is
missing. Terminal messages retain their reservation and replay fingerprint while
clearing ciphertext. The [paid retention command](history-cleanup.md#paid-venue-mail)
preserves the original reservation when it removes the terminal queue row. The other
emails' tombstones outlive the accepted retry window until you choose a policy.

`status()` returns fixed state counts and a total attempt count, with no recipients,
tokens, account IDs or message IDs. Migration 033 checks state/reason pairs and claim
metadata. Its scheduling default preserves existing queued ciphertext without
rewriting the message table. A manually created pre-worker `sending` row has no
claim and fails the new constraint; inspect such experimental data before applying
033. The normal admission slice does not create sending rows.
Suppression is currently a trusted local administration API; authenticated
provider event ingestion remains open. Waitron's durable caller, the joint local
proof, production abuse bounds, policy and provider selection are still required.

## Stop and resume the local relay

When you need to pause relay mail, use the trusted database command. It changes a
stored flag across running API and worker instances without restarting them:

```sh
pnpm --silent relay:control --stop
# {"stopped":true}
pnpm --silent relay:control --status
# {"stopped":true}
pnpm --silent relay:control --resume
# {"stopped":false}
```

To stop one restaurant, pass its venue ID. Other restaurants keep sending:

```sh
pnpm --silent relay:control --stop-venue 11111111-1111-4111-8111-111111111111
# {"venueId":"11111111-1111-4111-8111-111111111111","stopped":true}
pnpm --silent relay:control --list
# {"stopped":false,"venues":[{"venueId":"11111111-1111-4111-8111-111111111111","stoppedAt":"2026-12-26T14:35:00.000Z"}]}
pnpm --silent relay:control --resume-venue 11111111-1111-4111-8111-111111111111
# {"venueId":"11111111-1111-4111-8111-111111111111","stopped":false}
```

`--list` shows the main switch and the stopped restaurants, the longest stopped first. The
restaurant's box hears `grant: null`. Its new emails, exact retries, status and cancel
requests get `403 grant_unavailable`, and the worker cancels a waiting email when it reaches
it. The stop waits for a submission or handoff in progress. It outlives a replaced box and
going live, and resuming does not bring a cancelled email back. An unknown venue ID fails.
`--resume-venue` ends only this stop. To end a [pause after returned mail](#handle-a-paid-venue-pause),
use [`--resume-paused`](../deploy/one-host/README.md#end-a-restaurants-pause).

The rest of this section describes the main switch.

Supply your existing `DATABASE_URL`. The command checks every migration name and
SQL digest before acting; it neither migrates nor starts delivery. A missing row,
incompatible release or failed database operation exits with a fixed error and no
success JSON. Status reports only the stored flag. It does not report readiness or
enable relay configuration. Ordinary startup still leaves relay routes and delivery off.
If a command fails or its reply is lost, use `--status` to check the stored flag
before deciding what to do next. A failed acknowledgement does not prove that its
database write rolled back. You can repeat stop or resume without changing their effect.

Stop waits for admission and worker transactions already holding the control lock
to commit or roll back. Its success line acknowledges the committed stop. From that
point, new message IDs receive `403 relay_disabled` and record nothing, and queued
work cannot acquire a claim or enter sending. Exact retries, status and cancellation
still check the connection. A worker stopped between claim and handoff releases
only its own queued claim, preserving content, attempts and counts.

The worker also leaves expired queued messages unchanged while stopped. An
authenticated status or cancellation request still enforces expiry and clears
their ciphertext. Resuming lets the worker process queued expiry again.

Sending is the point at which the worker commits its intent to hand mail to SMTP.
If that commit happens first, its SMTP connection may begin after stop succeeds.
Stop cannot recall it. Accepted, refused, delayed and uncertain results remain
truthful, and expired sending leases still become uncertain. Cloud verification,
password reset and venue alerts remain independent of the relay flag.

The flag survives restart and is captured in backups. A stopped backup restores
stopped; a release-35 backup initializes not-stopped when upgraded. An earlier backup
cannot recover a later stop. If you need a restored relay paused, run stop before
starting an explicitly configured relay. Keep payload, replay, suppression and
recipient-counter keys outside the backup and restore their retained versions.
See the [upgrade and recovery rehearsal](database-recovery.md#rehearse-the-relay-stop-upgrade).

## Decisions before production

Keep the relay disabled by default, including after upgrades
and restores. Local proof mode may send only to disposable capture fixtures. An
operator kill switch stops new admissions and unstarted work, preserves truthful
in-flight outcomes and leaves Cloud account recovery independent. Enablement needs:

- A selected provider, verified sender, authenticated delivery-event contract and
  evidence for ambiguity handling, suppression and disabled tracking/link rewriting.
- An approved processing and storage location, subprocessors, transit/recipient
  boundaries, queue/audit/deduplication retention and account-deletion handling.
  Spain is the stated preference, not a claim of legal sufficiency or provider choice.
- The hourly limits for a restaurant and a recipient, provider budgets, and a usable
  recovery alternative when a password reset meets a limit.
- Key custody/rotation, tested rate and worker bounds, owner-visible status, abuse
  response, and the joint Cloud/Waitron compatibility receipt on pinned revisions.

Cloud owns this contract and its backlog. Waitron must link it when its separately
queued caller work begins; this document does not authorise edits to that repository.

## Internal SES adapter boundary

The `createSesRelaySender` adapter sends fixed relay templates through
certificate-verified, authenticated TLS with a 15-second total budget. It uses
only qualified configuration and the committed opaque attempt for SES headers,
and returns an outcome separately from optional provider acceptance metadata.
`settleSesRelayReceipt` binds accepted metadata to the original attempt without
changing the queue, records or outcome. Lost post-DATA acknowledgements
remain uncertain; malformed optional IDs do not turn acceptance into a retry.
Authentication and certificate/TLS configuration faults before DATA are temporary,
so you can repair settings within the existing retry window: the worker retains
the payload for up to eight attempts or the message’s expiry, whichever comes
first. Exhausting that bound still ends delivery and clears the payload.
A recipient’s explicit 550 refusal remains permanent.
These local fixtures establish no live provider qualification. Normal startup
still exposes no production relay path, and `RelayWorkerConfig.mode` remains
`local-proof`. A later enabling change must meet every existing relay gate.


## Offline SES policy qualification

The [offline qualification guide](ses-feedback-qualification.md) checks exact
publisher, queue, redrive, encryption and identity documents without enabling the
relay. Stockholm is the configured default; Stockholm and Paris are both approved
choices subject to explicit regional qualification. Account-only evidence cannot
qualify venue mail, and a second country on the account remains refused pending
approved isolation/sharing. Passing synthetic checks neither adds normal relay
routes nor composes a production worker path. The recovery, limit, abuse, key-custody and
compatibility gates above remain open.
