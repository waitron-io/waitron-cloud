# On-prem transactional email relay

Version 1 was scoped on 2026-09-30. The internal local-proof grant, reservation,
signed admission and encrypted queue are implemented.
A separate local capture worker is implemented but is not wired into normal startup. Normal startup exposes no relay routes. Production remains disabled until the decisions and proofs
below are complete. The [version 2 test pilot](#version-2-account-notices) adds
three account notices, box alerts and certificate reminders.

You should be able to send ordinary Waitron account emails after connecting a free
Cloud account, without buying remote access or backups. The relay accepts a fixed
set of staff messages from an authorised installation. Cloud owns delivery;
Waitron still owns the account action and decides whether its token or code works.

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
have different authority and liveness checks and must not consume an on-prem grant.

The [test Cloud free-service proof](test-cloud.md#check-free-services-locally)
now exercises both free and pretend-paid organisations with PostgreSQL and Mailpit.
It checks that account mail needs no venue relay grant, while local relay capture
requires separate consent and fixture-bound HTTPS origin evidence. Revocation
cancels queued relay mail before handoff. These local checks do not enable normal
relay startup or provide a Waitron relay transport. Waitron's inspected commit
`e2ca1ca487412a2bb7ef1277e48c6adad6068c85` still selects SMTP, local capture or
unconfigured delivery in `apps/server/src/email-delivery.ts`.

## Authority belongs to an installation and a consenting account

Propose a versioned `transactional_email` grant issued through an authenticated Cloud
session, with the normal Origin and CSRF protections. The consenting, verified,
enabled Cloud account must currently own the installation's organisation in version
1. This owner-only default needs approval before enablement; broader membership
policy remains a separate decision. The grant binds account, organisation, venue,
installation, environment, revision, permitted message classes, verified management
origin and expiry. Cloud derives these identifiers from its records, not the request.
A local staff ID or matching recipient email never substitutes for Cloud identity.

All grants charged to one account share its allowance, across venues and
installations. Re-pairing, a second installation or changing the request's account ID
cannot reset that balance. A new owner needs fresh consent; historical charges keep
their original account attribution. A live restaurant's emails are recorded by
restaurant and use none of that shared allowance. Reject owner removal, account disablement,
installation revocation/replacement, grant expiry and old grant revisions. Recheck
these under the same database locks as admission and allowance reservation, and
again before provider handoff. If authority cannot be read, defer within the message
expiry; do not assume permission. Never grant email because a paid service is active.

A free email grant needs an independently verified management origin, including a
customer-managed endpoint when the venue has no paid Cloud route. Domain control
and an HTTPS endpoint check must be part of grant setup. The owner of a practice or live restaurant may instead
approve the private origin stated by the paired box in its signed
configuration request, under its current key-bound lease. A production Cloud
offers no such approval to either kind yet. Only RFC 1918 IPv4
addresses or names ending in `.local` qualify; loopback, link-local and public
addresses do not. This statement proves the paired box made the claim, not domain
control or public reachability. Remote access is not a prerequisite, and delivery does not prove the recipient
can reach the venue. The setup screen must explain that local access may be needed.

A live restaurant is a venue whose stored environment is `production`. One grant
covers every email its box can send through Cloud, with no paid level or monthly limit. The grant has no end date:
`expiresAt` is `9999-12-31T23:59:59.999Z`, because the field needs a date.
Revoking it or accepting an ownership transfer ends it. The `test-free-paid` and
`test-venue-levels` plan modes refuse live restaurants.

## Version 1 account actions

Version 1 allows `invitation`, `password_reset` and `email_change`. Each request has
one recipient and structured template fields. Reject arbitrary subject/body/HTML,
attachments, CC/BCC, caller-selected headers, envelope sender, reply-to, provider
credentials and marketing, receipts or bulk notices. Version 2 defines separate
schemas for the five staff notices.

Cloud controls the sender address and template revision, validates text lengths and
escapes display names. It uses a verified Cloud sender domain. In the Connected and
Hosted test setup, an owner can save a reply address. When sending existing staff
mail, Cloud uses that address for Reply-To and uses the venue name as the display
name when available. Clearing the address or accepting an ownership transfer
restores the standard sender. The box supplies the template fields. Cloud reads the sender
settings separately. For legacy invitation and password reset tokens, Cloud builds
the `/manage/account` link on the grant's verified management origin, with the class
as purpose and recipient in the fragment. The invitation code email shows the
[Dashboard address](#choose-the-address-a-link-opens) as plain text. It labels the code as a temporary password and
tells you to enter the six digits on your till, or to sign in to the Dashboard with your
email and the temporary password in the **Password** field. The Dashboard then asks you
to choose your own password. You can ignore an unexpected invitation. The password reset
email also labels the six digits as a temporary password and names the Dashboard’s
**Password** field. Code and link expiry times include the venue’s time zone. The PIN recovery
email names **Forgot PIN?** on the till. Password reset and PIN recovery code emails
contain no address. Email change carries a code and uses `/`
on the Dashboard address. Cloud refuses any other caller-provided
action URL. An optional privacy link must come from reviewed grant configuration.
Cloud must not fetch message-supplied links.

Waitron checks the local actor, recipient and action before creating a request. It
retains single-use, expiry and supersession checks when the action is consumed.
Cloud cannot independently prove that an authenticated but compromised venue really
requested a password reset. Fixed templates, narrow origins and bounded recipient
traffic reduce that abuse; they do not eliminate it. Suspend the grant when detected.

## Discover the grant over the existing configuration request

Send the existing signed `configuration` action to
`POST /api/installations/configuration` with the exact body `{"servicesVersion":2}`.
Its reply includes `emailRelay: {version: 1, grant: null}` or a grant with
`id`, `revision`, `expiresAt`, `enabled`, optional `paid: true` and, only beside it,
`collectionMail: true` ([collection emails](#collection-order-emails)),
`dailyReportStuckOrders: true` ([daily reports](#daily-reports-and-invoices)) and
`invoiceBranding: true` ([invoice emails](#daily-reports-and-invoices)). An enabled
grant also carries `remoteLinks: true`: this Cloud accepts
[links to the box's own remote address](#choose-the-address-a-link-opens).
The service array keeps its existing
version-2 meaning; `emailRelay` is outside that array. A body of `{}` and ordinary
renewal keep their existing shapes.

When the test venue-level paid capture is configured, the current installation
with a matching grant also receives `emailRelay.consent` and `emailRelay.sender`.
Read `consent: true` as the owner's saved choice. `consent: false` means no
consent is saved. If these fields are missing, treat consent as unknown.
A saved choice can survive a stop or downgrade.

Use the paid capture only when the grant is enabled and has `paid: true`. Then
`sender` gives the From `address`, display `name` and `replyTo`. A null
`replyTo` means the email has no Reply-To header. When the enabled paid grant is
unavailable, Cloud returns `sender: null`. The advertised sender reflects current
signing at configuration time. Cloud checks again when it hands off the
email. If you have saved your own mail server, use it first.

A live restaurant's enabled grant has `paid: true` without a paid level or a saved
choice. Its reply leaves out `consent` and `sender`.

For private-origin approval, the box signs the canonical body
`{"servicesVersion":2,"managementOrigin":"https://waitron.local:3000"}`
(keys in that order) on the same endpoint. Configuration authenticates the signed
statement and returns the same version-2 reply; it does not turn email on. A live
box may also state a public HTTPS origin. It gets the ordinary reply, without
`staffEmailApproval`. A practice box that states one gets `401 invalid_proof`.

Cloud answers a message that states a private address once. While Cloud keeps its
record, the same operation ID again gets `400 conflict`, also when the box signed it
afresh, so whoever copies the message reads nothing with it. Use a fresh operation ID for each such request.

A live owner approves on the [Cloud page](#enable-staff-email-after-setup). The
trusted owner tool below refuses a live restaurant. The box-side helper must submit that request and hand the same current statement and operation
to the trusted owner tool through private standard input (for example over the
owner’s SSH session); Cloud offers no endpoint to retrieve it. This handoff is
part of the unbuilt box/tool integration. It must finish while the machine proof is fresh (within 60 seconds of signing);
otherwise obtain a fresh proof. The trusted owner tool supplies the envelope as
the fourth argument to `RelayGrantStore.approve`, with `testOrigin` configured
with environment `test`, the Cloud origin and its trusted lease keys. The normal
owner session, consent, installation authority, grant revision and expiry checks
still apply. Approval requires the matching existing configuration operation digest, refuses
a statement the owner already agreed to on the Cloud page, and
checks the current signature and lease again after lock waits. The action, body and operation ID must match; lease renewal and re-signing
may retain that operation identity for this tool. An unrecorded statement is refused. The existing grant expiry is the owner-selected end of this test exception;
no HTTPS challenge is claimed. No public approval route or normal-startup wiring
is added. A box-side caller and the owner service command remain separate work.

Read this hint before each submit. While the grant's date is in the future, Cloud returns
`enabled: false` when:

- the grant is revoked or the relay is stopped;
- the person who agreed is no longer an owner, their Cloud account is disabled or
  its email address is unverified;
- they agreed to an older version of the agreement;
- the restaurant is live and this Cloud has no sending service configured.

`grant: null` means there is no grant, its date has passed, the box's lease has
expired, or the box's key, venue or environment no longer matches it. A failed read is unavailable. Neither
null nor a failed read means the owner explicitly switched email off. A hint-read
failure fails the whole version-2 configuration reply and rolls back its
acknowledgement. The configuration outcome is unknown; treat the relay as
unavailable and do not submit until a fresh hint read succeeds. An enabled hint is not
sending authority: consent, policy, allowance and queue checks still happen at submit.
Except for a message that states a private address, configuration replay reads the current hint without changing the service revision
or storing the hint in its durable operation result. These local capabilities do
not install owner commands or SES startup.

## Choose staff email in test setup

Send your choice when you save the email step on a configured test box. Get the
grant before sending signed complete to file the venue. Leave the box unticked
to keep your mail server and skip the grant request. Version 1 covers
staff invitations, password resets and email-change codes. For the version 2 test
pilot, the updated setup choice names the old-address warning, security changes,
role changes, box alerts and certificate reminders. Test with freshly opted-in
synthetic venues that see the updated choice. The relay accepts both versions with a `local-v1` grant.
Wider rollout needs a separate consent decision. Adding guest email would
require another consent version.

After [setup pairing version 5](waitron-integration-contract.md#test-box-sign-in-before-the-venue-form)
returns a provisional installation, renew its lease if needed. A new account
can get a provisional installation during setup. If you register the business
with its tax number on **Account** first, use manual mail during setup.
Use the shared
`encodeMachine` from `@waitron-io/contract@0.2.42` and sign with the installation key.
Name the Cloud origin, action `configuration`, installation ID, operation ID,
current issue time and serialized lease. The signed body uses these keys in order.

```json
{"purpose":"waitron-cloud-setup-email-consent-v1","requestId":"a826821a-36c3-4b94-b15c-b09ab11cf54d","consent":true,"consentVersion":"local-v1"}
```

Send the envelope `{payload,signature}` as JSON to `POST /api/pairing/email-grant`
from the box backend, without browser Origin or cookies. On 200, the response is
`{emailRelay:{version:1,grant:{id,revision,expiresAt,enabled:true}}}`. The grant
uses the private HTTPS origin of the configured callback. A new grant ends on
the pilot date. If Cloud returns a matching live grant, use the expiry in that
reply. The grant can send after you sign out, subject to the usual relay checks.

- With venue setup still open, `400 pairing_unavailable` means you need a fresh
  setup sign-in. After you file the venue, use the Cloud approval once your
  box has the Waitron email control.
- `403 relay_disabled` or `403 grant_unavailable` means you can choose manual mail.
  If the box's own lease has expired and Cloud returned `grant_unavailable`,
  renew it and retry once with a fresh signature.
- `409 grant_conflict` means a live grant already exists with a different owner,
  box key, origin or consent version. The operator can inspect and change it
  through the existing relay controls.

If the response is lost, read the grant through signed configuration before trying
again. An exact consent retry can return the same live grant. The operator can
revoke it. Changing the box's mail choice later does not revoke a grant in Cloud.

### Enable staff email after setup

The box controls for this flow are part of Waitron A1652. Once your paired
test box has them, open **System → Email → Enable Cloud staff email**.
Sign in to Cloud as the venue owner. If Cloud says the page is no longer valid,
reopen it from the box. Check the venue, read what Cloud will send and approve.
Back on the box, choose **Check Cloud staff email**. If you leave your mail
server settings blank, Waitron uses Cloud for the covered staff messages.

To open the page, your box sends this signed version 2 configuration body
with the current lease and a fresh operation ID.

```json
{"servicesVersion":2,"managementOrigin":"https://waitron.local:3000"}
```

If the reply has top-level `"staffEmailApproval": true`, open
`/account/staff-email#payload=<payload>&signature=<signature>` at the paired
Cloud origin in a tab without an opener. Use the two base64url values from
the configuration request. Cloud clears the fragment and holds the proof in
memory while the owner signs in. Reloading the page, opening another page, signing
out or signing in with another account drops it.

The proof counts for 15 minutes from the moment Cloud recorded the box's request,
by Cloud's clock. Signing the same operation ID again does not extend it while Cloud
keeps the record, which is at least those 15 minutes. Cloud
checks the signature and the lease as of that moment, and checks now that the box
is still connected. Agreeing uses the proof up; a refused agreement does not. Agreeing
also ends every proof the box requested earlier. While the permission is withdrawn,
Cloud refuses a proof requested before the withdrawal. A late, used or older proof returns `400 origin_unverified`. Reopen the page from
the box for a fresh one. After you approve or lose the approval reply,
check the grant with fresh signed `{"servicesVersion":2}` configuration. The
response reports it in `emailRelay.grant`.

The flag is present for an authenticated, completed test installation with a
private HTTPS origin, a configured test relay and a pilot end date in the
future. For a live restaurant the pilot end date does not matter. A production
Cloud never sends the flag. When the flag is absent, use your mail server. Cloud checks owner
authority, the relay stop switch and, for practice, the pilot end date when you preview and
approve.

A live restaurant uses the same page. It asks the owner to agree to every email
of the restaurant, including invoices and messages to guests, and shows no end date.
Live has its own agreement version, `liveConsentVersion` in
`packages/registration/src/relay-grants.ts`. Change it whenever the live wording
changes: each live restaurant then reads `enabled: false` until its owner agrees
again. Practice grants keep the configured version.

If a former owner gave the live grant, the current owner can agree in their
place. This raises the grant's revision. For a practice restaurant, another
account's unexpired grant still returns `409 grant_conflict`.

## Proposed wire exchange

The proposed routes are `POST /v1/installations/email/submit`, `/status` and `/cancel`.
They are installed only when you inject local-proof relay configuration into the
account app/server. The machine catalogue includes `email-submit`, `email-status`
and `email-cancel`, with negative cross-action tests. They reuse the
signed `waitron-cloud-machine-v1` envelope over HTTPS and its current time window,
key-bound lease and origin checks. Status, cancel and all replies use version 1.
Submit uses version 1 for account actions or version 2 for the notices below.
Unsupported versions and unknown fields fail before queueing.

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
  "token": "synthetic-action-token"
}
```

Each class accepts only the following fields in addition to the signed envelope.
Every code is a string of six ASCII digits, including any leading zero.

| Class | Exact additional fields |
| --- | --- |
| `invitation` | `code` with optional `dashboardOrigin`, or the legacy `token` (32 bytes in canonical 43-character base64url). |
| `password_reset` | `code`, `code` with `purpose: "pin_recovery"`, or the legacy `token` in the same format as an invitation. |
| `email_change` | `code`, `codeExpiresAt` and optional `dashboardOrigin`. The earlier code or action deadline controls delivery. |

Cloud refuses `token` from a live restaurant with `400 invalid_message`, so no
secret travels in its links.

### Choose the address a link opens

A link opens the grant's verified management origin unless the message asks for
the box's own remote address. That address is `https://` followed by
`configuration.staffHostname` from the `remote_access` service in the box's own
configuration. Read `remoteLinks: true` on the grant before you use it.

- For `invitation` and `email_change`, put the address in `dashboardOrigin`.
- For `daily_report`, `monthly_hours_reminder`, `backup.overdue` and
  `backup.resumed`, start `salesUrl`, `hoursUrl` or `backupsUrl` with it. The path stays the same.

Cloud accepts those two addresses only. Any other address, a remote name
the box was not given, or remote access in state `unconfigured` returns
`400 invalid_message` and queues nothing. A queued email keeps the address it was
accepted with.

Waitron issues and redeems the codes. Put the recipient's name in `displayName`
and the code's deadline in `expiresAt` for invitation, password reset and PIN
recovery codes. Cloud prints that deadline in the supplied language and time zone
and uses it to stop delivery. These are free staff emails.

Proposed protocol bounds: at most 4,096 UTF-8 bytes for the serialized body within
the current machine-envelope limit; one normalised email up to 254 bytes; display
name up to 200 Unicode code points. Token and code lengths are fixed as above.
Reject controls in all header-relevant fields. Reject past expiries and
expiries over 24 hours after the signed request time. That time must pass the
existing 60-second proof window. The queue deadline is capped at 24 Cloud hours,
so a slightly fast venue clock can submit a 24-hour invitation without extending
Cloud retention. The encrypted action keeps its original expiry for the template;
the earlier queue or action deadline controls handoff. A shorter action deadline always wins.

Commit the message, keyed body fingerprint and one allowance reservation together.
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
`429 rate_limited` or `allowance_exhausted`, and `503 relay_unavailable`. Give bounded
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
the HTML part. Cloud writes the subject and message in English or Spanish and
shows account notice times in the venue's time zone. The old-address warning has no field
for the new address, and Cloud adds no action link. The test pilot allows
three messages per account per hour across both versions. A burst of notices
can use the remaining allowance and delay a password reset until the next hour.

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
box) and `stream` (the continuous copy). A place can appear once in the whole message. `lastGood`
is the day of the last good backup. Send `failingSince`, the day of the first
failure, when no good backup is known. `day` is the day of the backup that worked
again. All three are days in the venue's time zone. Every class and code
in this table is free.

`backup.overdue` and `backup.resumed` carry `backupsUrl`: the grant's verified
management origin, or the box's [remote address](#choose-the-address-a-link-opens),
followed by exactly `/backup`. Any other address returns
`400 invalid_message`.
The email then ends with “Open Backups” or “Abre Copias de seguridad” and the
link. A box sends it whatever its address: a `.local` address opens only on the
venue's own network.

A free venue without a mail server gets no email when the box clock is unusable.
A box with that clock cannot sign within Cloud's existing 60-second window.
In this pilot, the box sends a full-disk warning only through its saved mail
server. Cloud accepts the code so it shares the same wire shape as low space.

On test Cloud, apply migrations 081 and 082, upgrade the email workers, then
upgrade the HTTP API before the box starts sending these classes. A new alert
code such as `backup.overdue` or `backup.resumed` needs no migration of its own.
Apply any that the release brings, then use the same order before a box sends the
code. The box sender and setup wording ship in Waitron. The box uses its existing certificate reminder job to supply the facts.
Before rolling workers back, stop sending classes, codes or fields the old workers cannot
read and let their queued messages finish or cancel them. An older worker can fail
such a message as `payload_unavailable` after admission has charged for it. An
older API returns `400 invalid_message` for classes, codes or fields it cannot read before
charging allowance. Check each new class, code or field against the synthetic test inbox
before widening use.

### Paid venue notices in Test Cloud

If you own a Connected or Hosted test venue, open **Remote access** and save
the **Waitron sends venue email** choice. The choice works without DNS setup.
Keep your own SMTP server in the box settings when you want it to send your
venue mail. The existing staff relay consent is separate. A new owner must
choose paid sending again after a transfer.
If your venue drops to Registered, paid sending pauses. You can still turn off
your saved choice in **Remote access**, including after you remove the last paired
box. You can turn it on at Connected or Hosted with a paired box.

For the templates below, require an enabled grant with `paid: true` in the
existing version 1 configuration response. Cloud includes that flag when the
venue has consent, a current paid level or trial, local capture and a configured
allowance. Use the version 2 signed submit with these exact facts.
In a local Test Cloud process, set `CLOUD_TEST_ALLOWANCES=1` and
`CLOUD_ALLOWANCE_CALENDAR=UTC` on the account and email workers, and publish
the test allowance before sending paid mail.

| Class or alert code | Facts |
| --- | --- |
| `attendance_question` | `businessDay` as YYYY-MM-DD and `missing` as `in`, `out` or `both`. Cloud uses the envelope’s `displayName` for the venue. |
| `monthly_hours_reminder` | `periodStart` as YYYY-MM-DD, `scheduledCloseAt`, positive whole `count` and `hoursUrl`. Send the grant’s verified HTTPS origin, or the box's [remote address](#choose-the-address-a-link-opens), followed by exactly `/hours`. |
| `box_alert` / `start.unplanned_stop` | `code`, `lastRunningAt` and `lastRunningOffsetMinutes`. |
| `box_alert` / `start.shutdown_paused` | `code` and `errorCode`. |
| `box_alert` / `start.shutdown_upload_stalled` or `start.selling_unconfirmed` | `code` alone. |
| `box_alert` / `venue.bank_account_changed` | `code`, nullable `editorName`, nullable `previousAccount` and `newAccount`, `changedAt` and `changedAtOffset`. For an account, send a spaced IBAN mask with only the first and last four characters visible. A bank name in parentheses is optional. |

Use UTC timestamps with seconds or milliseconds for the three paid time fields.
Both offsets are whole minutes from −840 to 840. The caller still has the
4,096-byte signed-body limit.

Cloud checks paid consent and authority at submit, including exact retries, and
again before handoff. Each admitted paid message uses one unit from the venue's
monthly mail allowance until the worker cancels it because of a paid-mail pause.
Existing staff mail at the same paid venue shares that
monthly allowance and can run out of units. The separate free account period
cap still counts only free mail. You can still read status or cancel an existing message under the
ordinary grant checks after you withdraw the paid choice. The worker cancels
queued paid mail that loses authority and clears its encrypted payload. Deployed
test workers send paid mail to loopback capture, including when a provider trial
is configured. The offline TLS qualification opts into the pinned provider path
in the test worker. There is no deployment setting for that option.

### Read paid delivery failures in Test Cloud

When paid capture is configured, the venue’s current box can sign the same
configuration action with the exact body `{"servicesVersion":2,"paidMailFailures":true}`.
Read `emailRelay.paidFailures.entries` for up to 100 paid messages with provider
feedback in the last 31 days, newest first. Each entry contains `messageId`,
`class`, UTC `failedAt` and `reason` (`hard_bounce`, `complaint` or `provider_suppressed`).
For several failures with the same message ID in the venue, Cloud returns the latest one.
`olderCount` counts the additional messages in the window. Replaying a signed request reads
the current list. A replacement box can read the venue’s recent history.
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
and avoid resending that message. Cloud retains the original reservation and
billing debit.

### Retry a typed address in the offline paid test

When the same configuration request returns `emailRelay.paidFailures.typedRetry: true`,
the box can send a new paid version 2 submit with `typedRetry: true` in the signed body.
Have staff type the full address, regenerate the message and use a fresh message ID.
An exact replay returns the stored status and spends no additional allowance.

Cloud can lift the venue’s own hard bounce for that venue’s paid messages. A bounce from a
send made after the lift blocks the address again. If there is no remaining block, a typed
request uses the usual paid allowance and records no new lift.
A surviving shared, legacy or complaint block returns `409 retry_blocked`. A recorded
Amazon block returns `409 provider_suppressed`. The operator handles these blocks.
If a new lift would be needed within 30 days of the last one, Cloud returns
`429 retry_cooldown` with `Retry-After` in seconds.
Cancellation keeps any lift and its cooldown. The allowance unit still counts
except when the worker [cancels the message because of a pause](#handle-a-paid-venue-pause).
The capability is enabled by constructor injection in offline tests. The Waitron
screen and live Amazon checks still follow.

### Handle a paid venue pause

The pause policy uses the venue's bound paid sends from the last seven days.
It counts each hard bounce or complaint once per send. A hard bounce rate of
2% with at least two bounces can pause the venue. A complaint rate of 0.05%
with at least two complaints can also pause it. Late feedback can still block an address
after its send ages out of the pause rate.

A fresh paid submit refused by this policy returns HTTP 403 with
`{"error":"paid_mail_paused"}`. Keep the message on the box for staff to review.
Cloud queues nothing and keeps no debit or typed-address lift from that submit.
Status, cancel and exact replays of already admitted messages follow the
ordinary grant checks. Work already sending can settle. A paid message still
queued at handoff during the pause, or queued at or before the latest pause,
returns `cancelled` with reason `paid_mail_paused`. This returns the unit to
the month it was charged in. Keep the original message ID for status or exact
replay. To resend after the pause is lifted, submit with a new message ID. The
new submit uses one unit. Other cancellations still count, and any
typed-address lift and cooldown continue to apply. Free relay and account mail
keep working.

On signed version 2 configuration, an eligible box can read
`emailRelay.paidPause` with `pauseId` and `operatorRequired` while the pause
is active. To resume, sign a configuration request with the exact body
`{"servicesVersion":2,"resumePaidMail":"<pauseId>"}` using the active ID and
a fresh operation ID. A stale or foreign pause ID returns `400 conflict`.
For a second pause within 30 days of the previous pause's start, the box sees
`operatorRequired: true` and the resume request returns `403 permission_denied`.
A successful resume omits the pause. Replaying a successful operation reads
the current configuration and leaves any later pause in place. Address blocks
remain and only sends admitted after resume count towards a new pause.

Cloud cannot pause a live restaurant yet, because the pause policy reads practice
venues only. A live restaurant also cannot resume: its signed resume request
returns `401 invalid_proof`. Pull request 2 of D779 opens pausing and resuming
for live restaurants together.

When separately enabled for the Stockholm trial, the scoped `--test-venue`
feedback reader saves the test venue’s pause in the same database transaction
as the feedback, before it acknowledges the queue message.

The offline notice check supplies an encrypted outbox. With that setup, a pause
queues notices for the venue owner and the configured operator. The Mailpit worker checks that the notice describes the latest pause
and the recipient still qualifies. If the pause has already been lifted, the
notice still tells the recipient it occurred.

In the test operator console, open the venue and choose **Resume paid mail**.
Verify your sign-in if prompted. The request names the exact pause and
returns HTTP 409 if that pause has changed. Both box and operator resumes
record the actor, venue and pause ID in the security audit. The Waitron
controls, live Amazon qualification and notice delivery remain open.

<a id="full-reports-and-invoices"></a>

### Daily reports and invoices

Use version 2 for `invoice` and `daily_report`. Keep the signed JSON body within
4,096 bytes.

| Class | Signed body | Outer field |
| --- | --- | --- |
| `invoice` | Put `invoiceNumber`, `invoiceType`, decimal-string `total`, `duplicate` and optional `privacy` in `facts`. Privacy carries nullable `privacyNoticeUrl` and `privacyEmail`, and boolean `taxRecord`. Put `filename`, `contentType: "application/pdf"`, `length` and lowercase hex `sha256` in the signed `attachment` object. | Put the PDF in `attachment` as standard base64. Use a single ASCII PDF filename and send at most 1,048,576 decoded bytes. |
| `daily_report` | Put `businessDay`, `salesUrl` and `totals` in `facts`. Totals carry `received`, `deferredPayments`, `billsClosed` with count and total, `tips` and `gross`. Use decimal strings for money. The signed `salesUrl` must equal the grant’s verified management origin, or `https://` and the box's own `configuration.staffHostname`, followed by `/sales/daily-report/<businessDay>`. | None. |

Upgrade the workers before the API. An older API refuses `stuckOrders` with
`400 invalid_message` before charging. Drain reports containing it before rolling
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
payments received, tips and deferred payments. It always includes the verified dated link.
The link carries no token and has no separate expiry. The box serves the
current report for that date and checks sign-in and `report.view` each time
someone opens it.

### Collection order emails

Read `emailRelay.grant.collectionMail` before each send. When it is `true`, this
Cloud accepts the two additions below. An older Cloud never sends it: leave out
`orderUrl` and do not send `collection_ready` there, because it refuses both with
`400 invalid_message` and charges nothing.

| Class | Addition |
| --- | --- |
| `invoice` | Optional `facts.orderUrl`, the address of the customer’s order. |
| `collection_ready` | Version 2 and paid. `facts` holds only `orderNumber`, a whole number of 1 or more. `locale` is `en`, `es`, `ca` or `gl`; the other classes keep their own languages. A field with a link is refused like any other extra field. |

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
When Cloud keeps your order link, the invoice shows “View order” or “Ver pedido”
below the total. The plain text gives the address and the HTML shows a button.
Any privacy notice follows the link. Without a link, both versions omit the order action.

For `collection_ready`, the plain text repeats the subject followed by `displayName`.
The HTML highlights the pickup number under the venue name and the ready message.

Once an installation’s grant has used half of its hourly limit, rounded down, on any
mail, Cloud refuses new `collection_ready` messages with `429 rate_limited`, so
invoices can use the rest. Both classes share the hourly limit per recipient and the
queue’s size limit and, for a practice restaurant, the monthly allowance and the paid-mail pause, so
`collection_ready` can still use up an invoice’s place there.

### Upgrade and check paid mail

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
ends it as `payload_unavailable`. A worker from before migration 131 cannot open
an email that carries `dashboardOrigin` or a link to the box's remote address, and ends it the same way.
It cancels every queued email of a live restaurant. Keep a rollback build that accepts signed totals and matches the applied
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
and restarts the email and monitor workers. If the authorised synthetic trial
needs paid allowance, set `CLOUD_TEST_ALLOWANCES=1` and
`CLOUD_ALLOWANCE_CALENDAR=UTC` in the Amazon host’s private
`deploy/test-cloud/test.env`. Check the effective monthly allowance and the
paired box’s paid grant before you send. The two settings go to the account and email services. Leave both settings
unset to keep this option off.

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
nor relay status. Owners see only their current authorised venue/grant summaries.

Before handoff, recheck lease/claim ownership, grant authority, suppression and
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

## Allowances, abuse and status

For production, recommend one customer unit per durably admitted message, retained for every later
outcome, including uncertainty. This simple rule needs owner approval alongside the
password-reset limit policy; it is not current pricing or an implemented entitlement.
Rejected admissions cost zero customer units; exact duplicates cost zero extra units.
Track provider attempts, acceptances, refusals and uncertainty separately for cost
and reliability. Do not equate an organisation usage event with an account debit.

Use `(accountId, service, allowancePeriod, installationId, messageId)` as the unique
customer debit key and `(installationId, messageId, attemptNumber)` for operational
attempts. Snapshot attribution and period at admission; retries after a period reset
stay on the original debit. Never accept attribution from the payload. Serialize
concurrent account reservations across all installations, with explicit UTC period
boundaries and a shared policy version. The size and reset interval remain open.

Admission also needs independent, shared limits for ingress, installation, grant,
account and recipient; cap queued bytes, worker concurrency and provider expenditure.
Use keyed recipient identities for short-lived abuse counters, never raw addresses
or unkeyed address hashes in metrics. Replays consume ingress capacity but no new
allowance. Apply pre-authentication limits without letting a forged installation ID
spend that installation's budget. Authenticate bounce/complaint events, deduplicate
them, suppress affected destinations and keep operator diagnostics free of message
content. Metrics use fixed classes/outcomes, not recipient or message-ID labels.

Do not choose password-reset excess behaviour implicitly. The owner must choose
refusal with a recovery alternative, a separately bounded reset reserve, or another
explicitly budgeted policy. No unlimited bypass. Show allowance use/remaining only
when a real policy exists; keep Cloud account recovery independent so exhausting a
venue's relay allowance cannot lock its owner out of Cloud.

## Ownership and bounded implementation slices

| Slice | Owner and required proof before proceeding |
| --- | --- |
| 1. Grants and allowance core | Cloud: explicit account consent, origin verification, revocation and concurrent account reservations. PostgreSQL tests for two accounts, multiple installations, owner removal, period rollover and duplicate admission. No public send route yet. |
| 2. Version 1 admission and status | Cloud: signed actions/routes, encrypted relay records, keyed replay checks and access-filtered status. Real HTTP tests for bad versions/keys/actions, stale leases/grants, foreign IDs, exact retry and lost response after commit. |
| 3. Relay worker | Cloud: bounded claims, expiry, suppression, accepted/uncertain outcomes and safe diagnostics. Local SMTP fixture tests for permanent/temporary refusal, post-DATA disconnect, process death, key rotation and two-worker fencing. No live delivery. |
| 4. Durable caller and screens | Separate Waitron item: local action/outbox boundary, explicit Cloud transport, action-to-template mapping, cancellation, safe error handling, restart and bilingual status. Preserve existing local-capture and configured-SMTP choices. Test both management and profile callers, including an offline venue and expired action. |
| 5. Joint local receipt | Both repositories: two installations/accounts, cross-tenant refusals, lost replies, quota contention, revocation racing handoff, link/code consumption and complete fixture cleanup. No activation of paid services. |
| 6. Production enablement | Owner and Cloud operations: resolve the decisions below and run a separately authorised provider proof, then a capped opt-in rollout with rollback. |

For every slice, start with failing behaviour tests and preserve the existing account
mail tests. Adversarial cases must include header/HTML injection, a phishing origin,
reused operation ID with a new recipient, database-only guessing of a short code,
forged account attribution, restored old installation credentials, payload-key loss,
and abuse by a valid compromised installation. Delete critical guards in disposable
checkouts to show those tests fail. Slice 1 tests the grant and reservation boundaries below. The remaining cases
are acceptance requirements for their owning slices, not completed relay proofs.

The Waitron profile caller currently logs raw exception text in its email-send catch
(`me-api.ts` at the pinned revision above), while management logs fixed fields. Before
wiring relay errors, replace that path with bounded diagnostics under a separately
authorised Waitron change and test with a secret-bearing exception. This is a source
finding; actual sensitive-log exposure has not been reproduced in this scope.

## Use the disabled grant core locally

An ordinary startup installs no usable relay capability. `new RelayGrantStore(pool)`
refuses approvals and reservations, including reservations against existing grants.
There is no production constructor mode, HTTP grant endpoint or delivery worker.
The signed message routes require explicit local-proof constructor configuration. Cloud account emails and paid-service configuration remain independent.
The core is in `packages/registration/src/relay-grants.ts`; importing it alone does
not enable it. Migration 031 creates empty grant/reservation tables with grants disabled by default;
migration 032 adds the separate encrypted message table.

For a disposable proof, you must supply `mode: 'local-proof'`, a consent version,
a trusted `verifyOrigin` adapter, and every allowance field. The allowance fields
are `version`, positive `units`, `periodSeconds`, a canonical UTC `epoch`,
`excess: 'refuse'` and `debit: 'retain'`. These choices are explicit test settings,
not approved production policy. For `approve`, only installations whose stored environment is
`test` qualify. A live restaurant's owner uses
[the Cloud page](#enable-staff-email-after-setup). The approving Cloud session must pass CSRF validation and belong
to a currently enabled, email-verified organisation owner. A future browser route
must also enforce the normal HTTP Origin check before calling this core.

The origin adapter receives an installation ID, canonical HTTPS management origin
and a fresh challenge. It must independently prove domain control and the HTTPS
endpoint, and return that exact binding with both checks successful and an expiry.
The request cannot submit its own proof. The adapter is trusted operator code;
no production adapter or private-LAN verification policy exists. Current tests
supply synthetic evidence and prove refusal of wrong, missing or expired bindings.
They do **not** prove public DNS/HTTPS verification. A production adapter must add
bounded network calls, redirect/address restrictions and real domain-control tests
before enablement. No hostname is fetched by this core.

You approve an installation with explicit `consent: true`, the configured consent
version, an expiry, management origin and `expectedRevision` (zero initially).
The core derives account, organisation, venue, environment and installation key
from stored authority. A successful local approval enables that grant and returns
its revision. Reapproval requires the current revision and advances it, so changing
the origin invalidates old submissions. Revocation disables the grant; it remains
available even when the store's admission switch is off. A current owner can revoke
a grant after its original owner or installation loses authority.

Reservations require an open transaction and a separately authenticated installation
ID and public key. An autocommit client receives `transaction_required` before any
write, so a missing `BEGIN` cannot silently bypass the account lock or commit an
orphan charge. The method takes only grant ID/revision, message ID and an opaque
keyed replay binding. It does not authenticate machine signatures itself. The message store verifies
the signed envelope and lease again while holding the reservation transaction's
authority locks. A per-message lock comes first, followed by the existing
account/membership/venue/installation/grant/account-allowance order. The local
proof exercises admission alongside owner revocation and replacement. Never construct the
authenticated identity from message fields.
Insert the encrypted queue record in that transaction and roll back both on failure.
The core returns derived account/period attribution and whether this is a replay.
Only new reservations may create queue records.

One account's practice installations share the configured period allowance. Exact retries
retain their original period and consume no new unit, including after a restart or
period boundary. A changed replay binding or grant revision conflicts. Revoked,
expired, replaced or key-changed installations and grants, lost ownership, disabled
accounts and lost email verification cannot reserve, even on replay. A new owner
needs fresh consent; earlier reservations retain the original account attribution.
Reservations are retained regardless of subsequent outcome. There is no cleanup or
refund operation in this slice.

Policy definitions are immutable by version. An account is bound to the first
policy it uses, so a second process or new installation cannot reset its balance by
changing the version, limit or period. Changing that binding needs a separately
specified upgrade policy; do not edit the rows to reset an exhausted allowance.
Deadlines and UTC periods are checked with database time after lock waits.
The reservation records that checked admission instant in `created_at`, so a
later insert cannot place its timestamp outside the admitted period.

Run the focused proof from the repository root:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  test/relay-grants.test.ts test/billing-allowance-relay.test.ts \
  test/account-mail.test.ts test/email-outbox.test.ts \
  test/schema-compatibility.test.ts test/registration.test.ts \
  ../account-http/test/relay-disabled.test.ts
```

This exercises PostgreSQL concurrency, rollover, rollback, process restart,
authority changes and expiry after contention, plus the unchanged Cloud account
mail tests. The HTTP test starts the normal server and confirms that the proposed
relay routes return 404 and queue no mail. It sends no relay message. The separate admission suite enables only local-proof
routes over loopback HTTP and writes encrypted queue records.

## Exercise signed admission locally

You can inject `relay: {mode: 'local-proof', grants, payloadKeys, replayKeys, bounds}` into
`startAccountServer`, with a lease issuer and the explicit grant configuration
above. Both key rings use `{activeKeyId, keys}` with separately supplied 32-byte
hex keys. There is no CLI/environment enablement switch. The trusted owner tool and setup consent still
refuse live restaurants. The test fixture in
`packages/account-http/test/fixtures/relay.ts` supplies synthetic accounts, grants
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
all three classes, authority loss, concurrent account allowance, rollback, a new
process, key rotation/loss and cancellation. No SMTP call is made.

Recipients, names, tokens, codes and the verified management origin are encrypted
with AES-256-GCM. Authentication binds ciphertext to installation, message, grant,
revision, class and encryption key ID. Replay fingerprints use HMAC with a separate
key ring and include the complete signed body. Keep old payload and fingerprint
keys until all corresponding records and retry tombstones can be retired. Missing
keys and invalid ciphertext fail closed with `503 relay_unavailable`; status never
returns plaintext. Cancellation still clears unreadable queued content.

Cancellation and observed expiry clear queued ciphertext and advance the status
revision once. They keep the original reservation and replay tombstone. Cancellation
cannot change `sending` or later states. Cloud provides an operator command for
[paid retention](history-cleanup.md#paid-venue-mail). Set the free-relay retention
policy before production and retain its tombstones throughout the accepted retry window. The local worker handles unattended expiry and delivery states when explicitly configured.

The local routes share the existing machine counters: 60 requests/minute per source
and 30/minute per authenticated installation across relay and lifecycle endpoints.
Only the four [box contact actions](../packages/account-http/README.md) can continue
after the source limit fills. Forged proofs cannot spend another installation's request limit.
These fixture bounds and the explicitly configured account allowance are not an
approved production abuse policy. Shared recipient/grant and retained-payload-byte
mechanisms are proved locally below; production budgets, authenticated suppression
events and provider spending controls remain prerequisites.

## Exercise shared admission bounds

Different accounts can target the same address, and delayed mail still occupies
storage. Supply explicit `bounds` with `version`, `epoch`, `windowSeconds`,
`recipientLimit`, `grantLimit`, `queuedPayloadBytes`, `maxCounterRows` and separate
`recipientKeys: {activeKeyId, keys}`. The local fixtures supply synthetic keys and
budgets; no production defaults exist.

Recipient counts combine all message classes across accounts. Grant counts
use the stable grant ID across revisions. `collection_ready` is refused once the
grant count reaches half of `grantLimit`, rounded down. PostgreSQL serializes reservations within
fixed windows and pins one recipient key per live window, so changing the active
key does not replenish a budget. Keep every live pinned key available with its
original material. Missing keys or a mismatched policy return `503 relay_unavailable`.
Changing the persisted policy is outside this mechanism.

A new admission reserves both counts and actual ciphertext bytes in the same
transaction as its account unit. Exhaustion returns `429 rate_limited` with
`Retry-After: 60`. The box may start a fresh action after this definite refusal;
it does not resubmit that mail claim. Cloud defensively handles exact duplicates
without reserving extra. Cancellation and delivery
release payload bytes but do not refund counts. Sending, delayed and unreadable
payloads count until cleared. The byte ceiling includes the encrypted JSON's
28-byte nonce and authentication tag, but excludes indexes and other mail queues.

Migration 034 backfills existing bytes while consumers are stopped. An existing
queue above your cap can drain, but cannot grow. Admission checks its signed proof,
lease, installation, grant and message deadlines after both the bounds-lock and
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
`@waitron-cloud/registration`. Its configuration is `{mode: 'local-proof', grants,
payloadKeys, suppressionKeys, smtpPort}`. Reuse the admission grant configuration and
payload ring; supply a separate suppression key ring with `{activeKeyId, keys}`.
`runOnce()` handles at most one message and returns whether it handled work. You can
use the existing `runWorkerLoop` with concurrency four to schedule it. Without a
configuration, `runOnce()` returns false and leaves the queue unchanged. The
[test email entrypoint](../deploy/test-cloud/email-worker.mjs) starts its local
capture worker only in test-venue-levels mode; production startup remains off.

The default adapter connects only to `127.0.0.1` at the supplied disposable capture port.
It uses `relay@example.test` as the sender address, no credentials and plain SMTP
for that loopback fixture. For Connected and Hosted test venues, it applies the
same owner-set reply address and venue display name as the TLS relay. It does not provide production TLS delivery. To select the existing SES adapter
inside the worker, also supply `ses: {config, recipientKeys}` and
`sesSmtp: {smtp, trust?}`. The worker constructs that sender from its own validated
venue-email admission configuration, passes its committed attempt and saves the
optional provider receipt after settling the queue outcome. Invalid SMTP settings
refuse construction as `relay_unavailable`. These internal settings are not selected
by the test email entrypoint yet. Version 1 templates are
plain text in English or Spanish; their links use the
[Dashboard address](#choose-the-address-a-link-opens); legacy token links use the verified management origin and
Waitron's existing token/purpose query parameters and recipient email fragment.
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

The handoff transaction rechecks the original reservation, consenting account,
owner membership, installation, grant revision/origin and deadlines. It serializes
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
preserves the original reservation when it removes the terminal queue row. Free
relay tombstones outlive the accepted retry window until you choose a policy.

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
point, new message IDs receive `403 relay_disabled` without relay spend, and queued
work cannot acquire a claim or enter sending. Exact retries, status and cancellation
still check current authority. A worker stopped between claim and handoff releases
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

Keep the relay disabled by default globally and per grant, including after upgrades
and restores. Local proof mode may send only to disposable capture fixtures. An
operator kill switch stops new admissions and unstarted work, preserves truthful
in-flight outcomes and leaves Cloud account recovery independent. Enablement needs:

- A selected provider, verified sender, authenticated delivery-event contract and
  evidence for ambiguity handling, suppression and disabled tracking/link rewriting.
- An approved processing and storage location, subprocessors, transit/recipient
  boundaries, queue/audit/deduplication retention and account-deletion handling.
  Spain is the stated preference, not a claim of legal sufficiency or provider choice.
- The consenting-account/membership policy, free grant lifecycle and origin proof for
  customers without paid remote access, including any private-LAN origin support.
- Allowance amount, reset interval, debit/refund rule, recipient and provider budgets,
  and explicit password-reset-limit behaviour with a usable recovery alternative.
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
changing the queue, grant, allowance or outcome. Lost post-DATA acknowledgements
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
routes nor composes a production grant/worker path. The consent, recovery,
allowance, abuse, key-custody and compatibility gates above remain open.
