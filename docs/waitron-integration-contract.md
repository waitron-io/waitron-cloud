# Waitron and Cloud integration contract

Status: complete two-venue milestone proved locally, updated 2026-09-27. This translates the agreed
[product requirements](product-and-platform.md) into responsibilities and exchanges.
It does not declare endpoints implemented or replace Waitron's recovery rules.

After restoring a file, use ordinary Connect with the saved real venue ID.
Cloud attempts to move [snapshot storage](authenticated-captures.md#assign-storage-to-a-real-venue)
on completion. A successful connection alone does not confirm backup readiness.
Wait for the replacement’s retained snapshot configuration before uploading.

The [Cloud hosting proposal](superpowers/specs/2026-10-21-cloud-hosted-venue-design.md)
adds a proposed coordination boundary for hosted primaries and Cloud standbys. Its
operations are design requirements, not implemented endpoints or activation authority.
Waitron and Cloud must agree the versioned contract before either builds that boundary.
The [public access and A951 proposal](#public-access-and-a951-proposed) below is the
single shared home for the added customer access and lasting appliance client boundary.
Its proposal status is separate from the completed local milestone.

The first milestone connects two test venues to one cell, proves remote-access
isolation, restores both backup types and replaces the gateway. Start with venue
registration; services can then use the same identities and permissions.

The owner confirmed that SQLite landed on 2026-09-23. Recheck its concrete
capture/restore interfaces before wiring backup operations to Waitron. The older
PostgreSQL source below remains a reference for historical contracts. Registration,
permissions and service configuration can proceed against the current SQLite application.

## Requesting a live copy in local recovery (A2330)

To tell Cloud that your replacement box can use a live copy, append the string
`"live"` after the timestamp in the signed version 2 request array for both
`start` and `status`. Leave the array unchanged for scheduled copies alone.
Cloud remembers the choice on the first request and refuses a different choice
for the same request ID. This flag alone grants no access to a backup.

In customer mode, leave the stream role unset to offer scheduled copies alone.
With the role configured, a Live restaurant needs its own Connected or Hosted
level, including an active trial. Cloud checks this when the box configures or
checks the copy, when you approve it, when the replacement selects and reads it
and when you replace the box. A lapse or a downgrade to Registered that has
taken effect stops new live access. An active trial still counts after a
downgrade. After a lapse, the replacement box can still check a pending
proposal or collect its completed registration. You can close the recovery. Scheduled copies keep their own rules.
The [local checks](../packages/backups/test/continuous-recovery.test.ts) use UTC
days and simulate billing changes. Keep rollout off until
[Billing applies them](backlog/billing.md).

For an eligible restaurant with a signed live copy, the portal can receive
`snapshotCheck.status` of `live`. That means Cloud checked the signed details
of the upload. The replacement box still has to check the data. The owner
authorises the restaurant once, using the existing venue approval.

For this local flow, `points` can include a separate `live` choice even when
the scheduled `points` array is empty. It gives you `sourceNodeId`,
`recoverableAt`, `kind` of `continuous` and `sourceDigest`. If the signed
upload changes after approval, Cloud omits that choice. If a later approval adds the live
choice to a 60-minute scheduled recovery, the deadline moves to 150 minutes
from the first approval. Approving again never restarts that clock.

If Cloud cannot read storage or the signed recovery pointer is more than
60 seconds ahead of Cloud’s clock, you can still approve a checked scheduled
copy or a monthly backup that the replacement box can ask Cloud to check.
With no live or checked choice, `snapshotCheck.status` is `months` if at
least one offered month is unchecked, being checked or eligible for retry.
A damaged month does not qualify. You approve the restaurant in the portal,
then choose the month on the replacement box. Approval alone gives no
access to the file. See the [local recovery tests](../packages/backups/test/continuous-recovery.test.ts).
When the signed time is ahead by more than a minute, the scheduled
approval lasts 60 minutes. A storage outage allows 150 minutes.
The check and the approval report `liveUnavailable: true`. The portal
warns that newer sales may be missing. An invalid signature alone does not
trigger this warning. Before approval, each inspection checks again. Cloud
does not save the warning, so it is absent when you reload an approved
request. Once the clock catches up or storage recovers, approving again
before selection can add the live choice.

Without either scheduled choice, the check reports `unavailable`
during that temporary failure and approval fails. If the failure begins after
live approval, the reply can include checked copies in `points` and monthly
copies in `monthsToCheck`. If both are empty, the request reports a temporary
failure. During an active approval, selecting the live
copy returns HTTP 503 while the failure lasts. If
the box already selected it, `info`, `read` and `restored` also return HTTP 503.

Use the live choice’s `sourceDigest` as the signed value for `select`, `read`
and `restored`. It identifies the signed pointer and the newest upload time in
that generation. If the upload changes, you can still select a checked scheduled
copy by its ID before you report a successful restore.

A live `read` returns version 2, the source, the operation deadline and a
recovery kit with temporary storage access. You need your own recovery key.
Repeat the signed read to renew. Cloud asks for 900 seconds of access. To allow for
clock differences, it accepts an expiry up to 960 seconds ahead, always
within the original 150-minute deadline. A full 15-minute grant will generally
no longer fit in the last 15 minutes. Scheduled downloads keep their
archive keys. See the [local checks](../packages/backups/test/continuous-recovery.test.ts).

## Weekly backups (A2330, local only)

Keep the daily schedule unless the configured `retained_snapshots` service returns
`configuration.schedule` set to `weekly`. Leave this setting absent until the box
supports weekly service and independent storage and cleanup protect
three monthly files (A2330 PRs 11 and 12). Before enabling either weekly or
monthly copying, deploy the worker that checks a selected month first, then
the server and portal that allow approval with only monthly copies left.
The replacement box also needs a Waitron release that lists `monthsToCheck`
([Waitron #7752](https://github.com/clintongormley/waitron/pull/7752)).
Daily backups continue meanwhile.
The [installation settings](../packages/registration/src/installations.ts)
carry it with the existing storage configuration.

For the daily decision about a weekly upload, Cloud accepts a signed POST to
`/api/installations/backup-reserve` with the last weekly capture ID as
`operationId` and exactly `{"check":"weekly"}` as the signed body.
The [reply](../packages/backups/src/captures.ts) contains only `id` and `presence`.

- Upload early for `failed` (Cloud has a recorded verification failure) or `gone`
  (deletion finished or the Spanish listing found no file, even during verification).
- Keep the schedule for `present` (verified and listed), `unknown` or a request
  error, including HTTP 400 from an older server. A file awaiting verification
  that still exists, a deletion already in progress when Cloud reads the record,
  a refused listing and an ID outside this box's weekly files all give `unknown`.

The [local storage test](../packages/backups/test/amazon-rights.test.ts) uses
imitation storage. See the [box rehearsal](https://github.com/clintongormley/waitron/pull/7720).

The [venue overview](../packages/account-http/src/venue-overview.ts) includes
`weekly: true` only for configured weekly backups. In the local rehearsal the
[portal](../apps/portal/test/backup-list-browser.test.ts) and [operations](../packages/operations/test/status.test.ts)
accept a six-day-old verified file and warn at 193 hours. Before enabling weekly
backups, review these limits. The [owner email check](../packages/registration/test/monitoring.test.ts)
also covers synthetic production restaurants. After eight days without a recent
passed copy, the [warning](local-monitoring.md#when-a-weekly-backup-is-overdue)
waits for a late renewal and a further day. It counts passes across replacement boxes. Operations counts a replacement as missing
until that box uploads its first file. The [portal check](../apps/portal/test/backup-list-browser.test.ts)
shows a six-day-old verified file without an age warning on Backups or Venue details
when scheduled backups are unconfigured. A
[recovery replacement](../packages/backups/src/replacement.ts) carries the
schedule across in the same step. [Ending the plan](../packages/registration/src/organisation-plans.ts)
clears the weekly setting. [Setting up backups again](../packages/backups/src/catalogue.ts)
defaults to daily in that case. See the [overview check](../packages/account-http/test/installations.test.ts).

Publication still takes `daily` or `monthly` in `retention`. Cloud records the schedule
separately on first publication. A retry preserves that choice. During a
[slow local write](../packages/account-http/test/backups.test.ts), another reservation,
an owner export and a deletion order for a listed file succeeded. See the
[publication tests](../packages/backups/test/venue-service-captures.test.ts).
Replacement and reclamation carry the schedule to the new box. Going Live
starts daily backups even if practice used weekly backups. A practice file
awaiting automatic removal stays separate for 30 days from the switch.
On the same box, a weekly file in Spain can go as soon as a later weekly upload passes the
[cleanup checks](authenticated-captures.md#delete-expired-copies-for-good). While weekly service is on, one with no
check result stays at least until its month has a copy in Paris that counts or 12 months pass.
The owner list's `expiresAt` uses the monthly period for confirmed Paris months and otherwise follows the daily or monthly mark. It does not predict weekly replacement or the longer stay of an unchecked weekly file.
If its download was still running, you may need to start again with another file.

In the [worker rehearsal](../packages/backups/test/worker.test.ts), Cloud groups weekly
uploads by the UTC month it reserved them. The worker copies the first checked
file to Paris and compares the stored size and checksum before removing the
Spanish file. After a lost reply, the worker checks for arrival before it
[finishes deletion](authenticated-captures.md#delete-expired-copies-for-good).
A fourth confirmed
month lets the oldest month go. This exercise uses local storage and does
not establish that a box can restore from Paris. The copy to Paris and this
rotation also [passed one try at Amazon](aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage)
with made-up backups.

The [recovery test](../packages/backups/test/recovery-v2.test.ts) selects three
months whose Spanish files are gone, then a week stored only in Spain. The
approved box gets the same snapshot name and the location for that file.
After a checker change, the [worker test](../packages/backups/test/worker.test.ts)
queues the Spanish file alone. Keep weekly service off.

In the local rehearsal, an approved box can also receive `monthsToCheck` on
the signed `points` request. Each entry contains `id`, `venueId`, `capturedAt`
and a status of `unchecked`, `checking`, `failed` or `damaged`. The two lists
share the limit of 50 snapshots. The reply including any continuous copy
has a 65,536-byte limit. A box reading only `points` sees checked copies.

Selecting an unchecked month queues its check. The same applies if a Paris
month lost its pass after listing. The reply has `version: 2`, `checking`
(the snapshot ID) and the original `operationExpiresAt`. It grants no access.
Read the list again for progress. After a pass, select the copy from `points`.
A fresh approval can reuse that pass. When the worker records a temporary Paris
failure, it ends the check without scheduling another attempt. Select the failed month to retry. A damaged
month stays unavailable under the same checker. See the [request checks](../packages/account-http/test/recovery-v2.test.ts)
and the recovery test above. These checks use synthetic files and verifier results.

Spanish files from a previous box and weekly files after a return to daily follow ordinary
expiry dates, except an unchecked weekly file from a previous box while weekly service is on. Returning to daily can trigger the three-day operator warning at
once if the most recent upload was already over three days ago. See the
[replacement checks](../packages/backups/test/replacement.test.ts) and
[operator timing](../packages/account-http/src/backup-alarm.ts).

## Owner backup download (D765, local)

Waitron [#6993](https://github.com/clintongormley/waitron/pull/6993) supplies
`restore-key.json` inside the Cloud copy. Cloud uses its salt and one-file key
with a fresh nonce to encrypt the unchanged archive in version 2 format.
The owner sends `venueId` and `pointId` to `POST /api/account/backups/export`
after confirming their sign-in. A missing usable key returns
`restore_key_unavailable`. The portal saves
`waitron-<UTC capture time>-<source box id>-<point id>.backup.enc`.
Download eligibility is separate from verification for Cloud restore.
See [export tests](../packages/backups/test/backup-export.test.ts) and
[account checks](../packages/account-http/test/backups.test.ts).

When you go live, Cloud keeps the preparation backups still available at the switch
for 30 days (720 hours). The owner's list includes their UTC deadline in
`practiceUntil`. Choose a preparation backup explicitly to download it. Cloud excludes
it from recovery and verification from the switch onwards. At the deadline the
list omits it and export returns 410 even if storage cleanup has yet to run.

## Local implementation update, 2026-09-27

Pairing, lifecycle and the shared remote gateway now have executable local proofs.
The [managed-backup proof](local-backups.md) adds actual Waitron SQLite streams and archives,
protected key versions, scoped encrypted storage, immutable publication, verified
restore records, retention and owner-bound snapshot recovery. The catalogue exposes
snapshot capture times and signed continuous recovery times through the customer
catalogue and guided recovery screens.

In customer mode, a preparation venue uses the signed capture exchange with a
`test` lease and a `preproduction` archive. A real venue uses a `production`
lease and archive. The pinned Waitron verifier checks the archive's
environment against the venue before Cloud offers it for recovery. The venue's owner approves the
existing v2 recovery request. The receiving box checks that it can restore the
archive in its own environment. The replacement then signs the existing
envelope's environment field with `test` for preparation or `production` for a
real venue.
A paired real Waitron upload and restore must pass before venue go-live.

Test venue-level publication has a separate work deadline. Cloud stops at the
earlier of 45 seconds after the request starts and 55 seconds after the box
signed it. The signature itself still uses the existing 60-second check.
A publish with no time left returns HTTP 503 and a retry hint. See the
[authenticated backup capture adapter](authenticated-captures.md#wire-contract).

The proof excludes actual source Cloud credentials/staff TLS keys and drops captured
backup destination settings on the disposable replacement. It invokes Waitron's
validation, SQLite restore/migration and module hooks without starting workers.
The same two-venue proof configures Waitron's stream supervisor, verifies each signed
pointer in Cloud, stops both originals, interrupts and retries Waitron's cold restore,
and matches the restored database head to its source. Deleting the other continuous
prefix leaves its neighbour unchanged and its verified snapshot still restores.
Owner-confirmed test-snapshot replacement now preserves the
venue and history, imports fresh installation credentials, retires old Cloud access
and updates the remote placement. The complete milestone runner composes the transfer,
real remote-access and managed-recovery phases into one strict receipt. A clean run
replaced the local gateway while both venues published encrypted snapshots before and
afterward, preserved route and venue separation, refused the old recovery authority,
used fresh recovery authority and restored a snapshot published by the replacement.
Its measured gateway, cell-movement, continuous-restore, snapshot-restore and managed-
replacement times are recorded in [the executable proof](local-backups.md#run-the-proof).

For an unreadable saved replacement request, Cloud also accepts
`POST /api/replacement/reissue`. Use the existing `waitron-cloud-replacement-v2`
payload with action `reissue`, the venue environment, and signatures from the retained
recovery key and fresh installation key. Generate a new tunnel key as well; the pending proposal’s
tunnel key cannot be reused. Its machine response has the same fields as prepare/status.
An absent proposal is created; a pending proposal can receive fresh keys without
changing the recovery ID, venue/source bindings, creation time or original expiry.
The box must set the unreadable replacement file aside and durably save new keys
before sending; retry a lost reply with those keys. Identical keys replay a saved
proposal or completed result, including the original choice of signed list. To add,
remove or replace the list on a pending proposal, reissue with fresh keys.
Different keys after completion conflict. The existing
owner confirmation still controls activation. Customer snapshot recovery admits
preparation and real venues in their own environments. Creating or changing a proposal
requires a restored recovery that has yet to expire. Reissue uses
30 requests per minute per authenticated recovery ID as well as the existing IP
limit. In a [local check](superpowers/plans/2026-12-30-d832-reconnect.md),
Waitron set aside the unreadable file and saved fresh keys before sending the request.

This is local evidence. Live provider storage and DNS, production deployment and secret
custody, automatic tunnel/certificate installation, management-database recovery and
trading activation remain outside this exchange. Cloud's recovery grant is not
permission to trade. The historical source map below
remains useful for ownership but does not describe the current SQLite runtime.

## Country feature requests for paired test venues

Waitron owns the form and preview on the box. Send from the paired test box
using the existing `staff-report` signing action and
`POST /api/installations/staff-report`. Add the signed `kind: "feature-request"`
to the attachment descriptor and send an external JSON string with `title`
and `description`. Hold the operation ID and exact attachment bytes steady
when retrying with a fresh proof. Cloud owns test-country admission, storage
and owner-scoped listing. [Wire fields, limits and replies](box-error-reports.md#send-a-feature-request-from-a-paired-test-box)

## What already exists

The source baseline is Waitron commit `4ce2db502173d87d14d2e1aad5dc92b19be38363`.
The entries below describe inspected source and designs. No runtime tests were run
for this document; behaviour must be verified during implementation.

| Source | Reuse boundary |
| --- | --- |
| [Archive manifest](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/backup-manifest.ts) | `BackupManifest` v1 records creation time, environment and applied schema version per module. It has no Cloud ownership, recovery-key reference or SQLite stream generation fields. Keep Cloud catalogue metadata outside this format until Waitron versions an extension. |
| [Module contributions](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/packages/module/src/module.ts) and [restore hook](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/packages/module/src/restore.ts) | Modules declare non-database state and restore hooks. Waitron owns collection, migrations and hook execution; Cloud does not recreate that logic. |
| [Storage interface](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/storage-backend.ts) | The archive interface provides put/get/list/delete; its destination type currently contains only local filesystem storage. Cloud storage and Litestream replication need their own integration work. |
| [Restore consumer](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/restore.ts) and [compatibility gate](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/restore-gate.ts) | The inspected archive consumer uses PostgreSQL. Its gate rejects environment mismatch and newer schemas for modules the target runs; absent target modules are ignored by that gate. Preserve behavioural tests while adapting to SQLite; do not infer a different policy from older prose. |
| [Backup status](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/backup-status.ts) | Freshness comes from destination object modification times. This does not establish the last recoverable transaction or prove restoration. Cloud needs separate recovery and verification evidence. |
| [Adoption](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/apps/server/src/adopt.ts) | This enrolls a standby through the primary's management credentials. It is not the new Cloud organisation-linking flow. Reuse appropriate identity checks without treating subscription as standby adoption. |
| [Waitron backlog, Cloud integration](https://github.com/clintongormley/waitron/blob/4ce2db502173d87d14d2e1aad5dc92b19be38363/docs/backlog.md#cloud-integration-and-sqlite-work) | Waitron owns local signup, first-contact trust and retirement of `@waitron/tunnel`. Use the inherited WireGuard direction as the integration baseline; the current package is not the default Cloud transport. Shared gateways and the public/staff TLS split follow the newer Cloud decisions. |

The [recovery design reconciliation](documentation-ownership.md#backup-and-recovery-design-reconciliation)
covers encryption, externally held vault keys, stream/archive identity rules and
the proposed hourly stream snapshots with 30-day retention.

## Identity and authority

Cloud owns organisation, legal-business, venue, installation and cell identifiers.
An installation is a registered machine with its own credentials; replacing one
does not create a new venue. Waitron records Cloud's venue id in its venue database;
its node id remains a separate server identity. Never derive permission from matching email addresses,
tax identifiers, hostnames or a caller-supplied venue id.

Linking requires both Cloud permission to add the venue and local administrator
approval. Bind both approvals to one expiring operation, the selected organisation,
the requested Cloud venue id and the installation's public identity. The normal owner completes
both in one guided action. Machine secrets stay outside the browser and logs.

Waitron owns the local approval check. Cloud verifies the Cloud permission and the
binding of the local approval to this operation. Specify and test the first-contact
trust exchange before production use: an arbitrary self-signed claim of local
administrator status is insufficient. Define the proof format, expiry, replay
protection and recovery from lost replies as part of the registration slice.

Cloud owns permission to use its services. Waitron owns permission to become the
active primary. A Cloud login, restore grant or fresh machine credential alone
must not activate trading or change fiscal identity.

### Installed test-box setup pairing

Use pairing version 4 for a configured, installed and unpaired test box. You do not need an account
first. The [setup pairing contract](superpowers/plans/2026-11-20-cloud-setup-pairing.md#1-connect-an-installed-test-box)
sets the signed request formats and the same-tab sign-in round trip. The one-hour life and
`pairing_expired` described [below](#test-box-sign-in-before-the-venue-form) replace that plan's
ten minutes. A first passkey or app made during the sign-in also counts as the proof that plan asks for, and so does
[signing in without the passkey](#connecting-a-box-without-the-passkey). Its redeem and status replies also carry `accountEmail` in the state `account_bound`. The box
sends its signed venue details after redeeming a short-lived Cloud code. Cloud
files a new venue and preserves the matching business's billing address. If the
account has one business in the venue's country with no tax number and no
venues, Cloud uses that business and saves the signed tax number. If neither
a match nor a blank business is available, Cloud creates a business in its own
group. An existing transfer offer for another group stays valid. See the
[setup transfer test](../packages/account-http/test/pairing.test.ts). Use
[the test configuration](local-pairing.md#connect-an-installed-test-box-with-cloud-sign-in)
to enable the account service for the box you are testing.

### Test-box sign-in before the venue form

Use pairing version 5 when signing in before entering venue details. Use a local
or disposable Cloud configured for your box's exact public key and HTTPS callback.
You do not need an account first: [the box's link](#what-the-boxs-link-carries) opens pages that make one
or sign you in, in the same tab.
Use the same endpoints, argument arrays and field limits as version 4. Sign with
`waitron-cloud-pair-v5` as the first array value and keep `test` as the environment.

Until it is redeemed, a request in any setup pairing format lasts one hour from its first signed
start. `expiresAt` in the start reply gives that end; redeem moves it to the end of the Cloud
session. If the hour passes or the request is cancelled before redeem, the box hears
`400 pairing_unavailable`. The portal page, which holds the request's secret, hears
`400 pairing_expired` when it signs in with the request or asks for the return code. It then goes
back to the box by itself with `error=expired` or `error=access_denied`. If recovery codes are on
screen, it waits for their button.

To go back by itself, when its own hour is over or after `pairing_expired`, the page sends
`/api/account/pairing/cancel` with `onlyIfEnded: "true"`. Cloud answers `returnUrl` for a request that
has ended. For a live one it changes nothing and answers `remainingMs`, the milliseconds left, because
the device's clock may be wrong. A redeemed request gets `400 pairing_unavailable`. Without
`onlyIfEnded`, the call cancels a live request.

#### Connecting a box with a first passkey or app

An account's first passkey or app connects the box as it is saved, without another sign-in. The
portal page adds `setupPairing`, holding the request's `requestId`, `state` and `codeChallenge`, to
these account calls:

- `POST /login/email`, or `POST /email-code/password` when [the code came first](#the-password-after-the-emailed-code): the code also counts as proof for a first method, and for nothing else,
  while the request lives. `POST /action-proof/email` still offers a code to an account that signed
  in without one, for example from a remembered browser.
- `POST /passkeys/registration/options` and `POST /authenticator/begin`: Cloud accepts that proof
  here.
- `POST /passkeys/registration/verify` and `POST /authenticator/activate`: Cloud saves the method
  and ties this session to the request in one transaction. Activating an app then keeps this session
  and its cookies, and ends the others.

Then ask `/api/account/pairing/authorize` for the return code. If Cloud cannot tie the request, it
saves no method. It answers `400 pairing_expired` for an ended request and `400 pairing_unavailable`
for one that another session holds or that started after this session, and when the account already
has a passkey or app. For either app call, a session that
has timed out gets `401 session_expired` and one that has ended gets `401 unauthenticated`. If the tied
session ends before the return, cancelling the request sends the box `error=expired`.

#### Connecting a box without the passkey

An owner whose passkey is not at hand can connect a box with the password and what the account
still has. Here the password comes first, and Cloud emails its code after it. In
[the other order](#asking-for-an-emailed-code) the code comes first, and its token goes to other calls. The
portal page adds `setupPairing` to the call that completes the password sign-in:

| Besides the passkey | Call after `POST /login` | What connects the box |
| --- | --- | --- |
| No app, no unused recovery codes | `POST /login/email` | The emailed code |
| Unused recovery codes, no app | `POST /login/email`, then `POST /login/recovery` | The emailed code, then one recovery code |
| An app | `POST /login/factor` | The app's code or an unused recovery code; no email is sent |

In the second case `/login/email` answers 202 with `recoveryRequired: true`, `challengeToken` and
`expiresAt`, and no cookies. Send that token to `/login/recovery` within five minutes. With
`setupPairing`, `/login/recovery` accepts a recovery code only with that token; otherwise it answers
`401 credentials_invalid`, uses no code and opens no session.

Every 200 reply to one of these three completion calls that carried `setupPairing` says in `setupTied`
whether the session was tied to the request. If it is `true`, ask for the return code. It is `false` for an account with neither
a passkey nor an app, which connects by saving its first one. A request that is wrong, has ended or is
held by another session opens no session.

Connecting this way gives the session no fresh proof: changing how the owner signs in, or approving
another box, still asks for it.

#### Asking for an emailed code

A page connecting a box can ask Cloud to email a six-digit code before anyone knows whether the address
has an account. The code comes before the password here; it is not the code that `POST /login` sends after
one, and neither call accepts the other's token. The portal's `/connect-box` page, which
[the box's link](#what-the-boxs-link-carries) opens, asks for the code and then for its six digits. It sends
`POST /api/account/email-code/request` from the portal's origin:

| Field | Value |
| --- | --- |
| `email` | The address to send the code to |
| `setupPairing` | The live request's `requestId`, `state` and `codeChallenge` |
| `locale` | Optional: `en`, the default, or `es` |
| `token` | When asking again: the `token` from the last reply |
| `turnstileToken` | The browser check's proof for the action `email_code`, when the check is on |

The reply is `202` with `token`, `expiresAt` and `resendInSeconds`. It is the same, after the same
300 ms floor, for an account, for a new address and for one that `CLOUD_SIGNUP_EMAIL` leaves out, which
gets no email. The page keeps `token`; the email never shows it, and the token alone makes no account.

A code lasts 30 minutes and allows ten tries. Asking again with its token:

- within 60 seconds of the last email, sends nothing, and `resendInSeconds` says how long is left;
- after that, sends the same code again, with the same end and the tries it has left;
- once the code has ended, been used or run out of tries, or with another address, makes a new code and
  a new `token`.

| Refusal | When |
| --- | --- |
| `400 invalid_input` | The body is malformed |
| `400 pairing_expired` | The box's request has ended |
| `400 pairing_unavailable` | The request is unknown, or somebody signed in with it |
| `400` or `503 browser_check_failed` | The browser check failed, or was busy |
| `429 rate_limited` | Twenty browser checks in 15 minutes from this connection, counted with sign-up and password reset |
| `429 signup_rate_limited` | Five requests in an hour from this connection, counted with sign-up requests |
| `429 email_code_limited` | Since midnight UTC, this connection has had three new codes or five emails for this address, or the address has had ten emails from anywhere |

#### Checking the emailed code

The page sends `POST /api/account/email-code/check` with `token`, `code` and `setupPairing`. The right
code gets `200` with `{"email": "owner@example.test", "account": false}`, or with `"account": true` and
`"passkey": true` or `false`. `email` is the address that the code went to; no refusal carries it. Only this
answer says whether the address has an account. Until then every address gets the same status, body and
headers after the same 300 ms floor, one that `CLOUD_SIGNUP_EMAIL` leaves out included.

Once the code is accepted, the same call looks up the answer again and ignores `code`, which a reloaded page
can leave out. This lasts until the password succeeds or the code's 30 minutes end. The accepted token is not
tied to one box request: it also works with a newer one.

| Refusal | When |
| --- | --- |
| `400 invalid_input` | The body is malformed |
| `400 email_code_invalid` | The code is wrong, or it is missing and was never accepted. The token still works |
| `400 email_code_ended` | Ten wrong tries, whoever sent them and however often the code was emailed; 30 minutes; already used; or an unknown token. Ask for a new code |
| `400 pairing_expired` or `pairing_unavailable` | As when asking |

#### The password after the emailed code

The page then sends `POST /api/account/email-code/password` with `token`, `password` and
`setupPairing`. The optional `locale` (`en` or `es`) sets the initial service alert language
for a new account. If you leave it out, Cloud saves no preference and service alerts use Spanish.
What comes back depends on the account:

| Account | Reply |
| --- | --- |
| None | `201` with `accountId`, `setupTied: false` and session cookies: the account is made and signed in |
| One without an app | As after `POST /login/email` [above](#connecting-a-box-without-the-passkey): `200` with `accountId`, `setupTied` and cookies, or `202` with `recoveryRequired: true`, `challengeToken` and `expiresAt`, finished with `POST /login/recovery` |
| One with an app | `202` with `factorRequired: true`, `challengeToken` and `expiresAt`, and no cookies. Finish with `POST /login/factor` and `setupPairing` |

No second email is sent. The emailed code also covers a first passkey or app, as the code of
`POST /login/email` does. A reply of `200`, `201` or `202` uses the token up.

| Refusal | When |
| --- | --- |
| `400 email_code_invalid` | The code was not entered. Nothing is made and nobody is signed in |
| `400 email_code_ended` | As above, or an address that `CLOUD_SIGNUP_EMAIL` leaves out and that has no account, or another call made an account for the address at the same moment |
| `400 pairing_expired` or `pairing_unavailable` | As when asking. Nothing is made and nobody is signed in |
| `400 invalid_input` | The body is malformed, or a new account's password is too short |
| `400 password_compromised` | A new account's password is on the list of leaked passwords |
| `401 credentials_invalid` | The password of an existing account is wrong, or the account is disabled |
| `429 rate_limited` | Ten password calls in a minute from this connection; for an existing account, also 30 in 15 minutes for the address and the account's own sign-in limit. All are counted with `POST /login` |
| `429 signup_rate_limited` | Five new accounts today from this connection, counted with sign-up links |
| `429 signup_domain_limited` | Five new accounts today for this email domain, counted with sign-up links. Public email domains have no such limit |
| `503 temporarily_unavailable` | The leaked-password check or the database is unavailable; or, for an existing account, `CLOUD_FACTOR_POLICY` is missing or invalid, or Cloud cannot read its app's secret |

After a refusal other than `email_code_ended`, a token whose code was entered still works, within its 30 minutes.

#### The pages for the password

After the right code, `/connect-box` opens `/login`, which shows the password or passkey page. The code's
token is never in an address: the tab keeps it with [the waiting request](#what-the-boxs-link-carries).
`/login` shows these pages only when the tab says that the code was entered. The token stays for a reload
until the password or a passkey is accepted, Cloud says that the token has ended, the person chooses
another address, the page for a forgotten password, for a new one, `/contact` or `/report` opens, or the
request is forgotten.

While a request waits and no code was entered, `/login` asks for the email address and the password, without
saying whether the address has an account. "Use your password" on `/connect-box` leads there. It sends
`POST /login`, and [the steps after it](#connecting-a-box-without-the-passkey) connect the box. Without a waiting
request, `/login` is the ordinary sign-in.

The email address on the page is the one in Cloud's answer to the check, never the link's. A
passkey belongs to whichever account the device offers, so the box can be connected to another account
than the address shown.

If the answer to the password is lost, the page looks for a new session. It goes on with one only if Cloud had
said, before the password was sent, who was signed in here. Otherwise it checks the token. A token that
still works can be sent again. A used one says that the emailed code is no longer valid, and the page leads back to `/connect-box`. From there,
"Use your password" signs in with a password that did make an account.
If the lost sign-in had already connected the request, the page says that the request is no longer available,
and the person cancels and starts again from the box.

#### What the box's link carries

The box's own link to `/login` holds the request in its query. The box may add three values after the `#`:

| Value | Kept if it is | Use |
| --- | --- | --- |
| `box` | `box-` and four of `0-9a-f` | The box's name on `/connect-box` |
| `email` | A valid email address | Filled in on `/connect-box` and on the pages for the password and for a forgotten one |
| `lang` | `en` or `es` | The language of the pages and of the emails they ask for, until the person picks another |

A value that is malformed or comes twice is ignored, and the others still count. Anybody can make such a link, so
the pages show its name and email address as plain text, never send the name, and send the email address
only when the person presses a button. Without `lang`, the language chosen earlier in this browser counts, then the
browser's own: Catalan, Galician and Basque count as Spanish, and a browser that asks for none of these
gets English.

The page keeps the request and these values in the tab and opens `/connect-box`, whose address holds none of
them, before it calls Cloud. A tab that can keep nothing shows the ordinary sign-in instead. The same link opened again changes nothing there, the end of the hour included.
Another request's link replaces everything. The tab forgets it all when:

- the page returns to the box;
- a link with the right four values in its query, one of them malformed, opens `/login`. Any other query
  gets a `400` page and changes nothing;
- Cloud says after the hour that somebody else's sign-in used the request;
- a page opens more than a day after the hour ended;
- any page opens other than `/login`, `/connect-box`, `/report`, `/contact` and those for a forgotten
  password and a new one. The page for signing up forgets it too.

Without a waiting request, `/connect-box` opens the ordinary sign-in.

#### While sign-up is closed

On the one-host deployment the proxy answers all three `email-code` calls with `403` and no Cloud error
code while sign-up is closed. It does so for every address, so it does not say who has an account.
When it asks for a code, `/connect-box` then says that codes cannot be sent right now. Its passkey
button and its way to `/login` still work.

- **With an account**, a person can still sign in at `/login`, with the password first and
  [its own steps after it](#connecting-a-box-without-the-passkey), and connect the box.
- **Without one**, a person cannot make an account or connect the box to Cloud.

A code emailed before sign-up closed cannot be checked until it opens again.

#### What redeem and status return

In every setup pairing format, signed redeem and status replies in the state `account_bound` carry
`accountEmail`, the email address of the Cloud account that signed in.

For an account with no memberships and no recovery restriction, signed redeem
creates an organisation and an empty business in the test Cloud's country.
When Cloud creates that business or finds one eligible business with no tax number
and no venues in that country, it creates a placeholder venue and registers the box. Redeem and signed status then return `requestId`, `state: "account_bound"`,
`expiresAt`, `accountEmail` and `provisionalRegistration`. The provisional object contains
`installationId`, `venueId`, `organisationId` and `legalBusinessId`. Other accounts
receive a bound reply without that object and file the venue on save. If you skip
sign-in, you can enter the details manually and connect later.

When you have provisional IDs, renew the signed installation lease at
`/api/installations/renew` before calling the address route or reading installation
configuration with `servicesVersion: 2`. Allowance-backed services use the test
Cloud's published allowances. The address pilot uses a fake provider. Email needs
[no choice or approval](transactional-email-relay-contract.md#a-connected-box-may-send):
the box states its address and [reads the answer](transactional-email-relay-contract.md#what-the-box-is-told).
Signed complete files the venue's
name and address and returns its final `registration`. Cloud fills missing
organisation and business names from the legal name on the box, and fills a
missing tax number. Names and a tax number already on file take precedence. The venue and installation IDs stay the same. If the provisional business still
has no tax number and another business you own now matches, both complete and
status return that business and its organisation. Earlier usage stays with the
original business. Cloud keeps the original approval and records the local
approval under the matching business too. You lose access to the temporary
setup group only if neither the group nor the business has a name and it has
no tax number, venues or other members. See the [two setup cases](../packages/account-http/test/pairing.test.ts).
A venue with a billing plan or service authority cannot move
(`billing_business_change`). Setup refuses a business with a pending transfer
offer (`transfer_pending`).

If the request expires or you sign out during setup, start again from Waitron.
Use the same Cloud account and box key to resume a placeholder. **Remove**, on the venue's page under **More**, hides an abandoned placeholder
from the account and revokes its installation. The venue record and the box key
stay in Cloud. A later setup with a new key files on save. If no business matches
the new venue’s tax number, Cloud creates another business for it. If Cloud
reports `registration_conflict`, continue manually.
Ask the pilot operator to configure a replacement public key before trying Cloud
sign-in with that key.

### Demo setup pairing in local rehearsal

Use the signed `waitron-cloud-pair-demo-v1` marker from
the pinned release of `@waitron-io/contract` with the `test` environment for start, redeem, status and complete. The
start request supplies the exact HTTPS `/cloud/pairing/callback` address, with an
optional port. Its host must be a `.local` name or a private IPv4 address
(`10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`), and the address before the
path must be at most 253 characters. Cloud refuses any other address with
`401 invalid_proof` and saves no request. Cloud
binds the signed intent, request ID and box key to the same attempt. The account
uses the same pages as any other box's, and its first passkey or app
[connects the box](#connecting-a-box-with-a-first-passkey-or-app). An account that already has a
passkey can also [connect without it](#connecting-a-box-without-the-passkey). Redeem returns `account_bound`
without a provisional venue. Complete sends `[countryCode, venueName, address,
legalName]`, with the Spanish demo legal name `Waitron Demo S.L.`.

Complete creates one demo per verified account and gives it its own organisation
and business. Ordinary venue pairing skips demo organisations.
Retry the same signed completion or use signed status to recover the registration
reply. Installation views returned by signed control routes include `demoExpiresAt`
for demo installations, including when a box provisions its tunnel. It is the stored
deadline as an ISO 8601 UTC timestamp. Other installations omit the field. Cloud caps
the installation lease at the demo's expiry one calendar month after creation. In the
[one-host demo setup](../deploy/one-host/README.md), scheduled
cleanup removes the expired installation and its Cloud content. It keeps the audit
history and the account's one-demo binding. If deletion fails, Cloud logs the venue
ID and database error code and retries on a later pass. Demo installation operations
do not create new usage receipts.
Backups and venue email are unavailable for demo venues. Public signup stays
closed pending the matching Waitron release.

### Prepare setup pairing in local rehearsal

With `CLOUD_PREPARATION_PAIRING=true`, Waitron uses the existing signed v5 setup
requests for Prepare boxes in the `test` environment. Use the same HTTPS callback
path, address rule and verified account sign-in as Demo. Redeem returns `account_bound`. Complete
creates a venue labelled `preparation` and returns its registration. Retry
complete with the same signed details, or read signed status to recover the result.
Cloud binds the pairing attempt to the enabled customer setup path. The installed
engineer test-box setup uses its own binding.

### Take a preparation venue live in local checks

Set `CLOUD_PREPARATION_GO_LIVE=true` on the account service to accept these
requests. It is `false` by default and needs one gateway ID in
`CLOUD_CUSTOMER_MENU_CELLS`.

Reuse the pairing code routes and the existing signed `{payload, signature}`
transport. The fresh box signs this compact JSON array with its Cloud Ed25519 key.

```text
["waitron-cloud-pair-go-live-v1", origin, action, requestId, publicKey,
 "production", issuedAt, venueId, sourceInstallationId, nodeId, tunnelPublicKey, args]
```

`requestId` identifies the switch. `venueId` and `sourceInstallationId` identify the
Cloud venue and its current preparation installation. `nodeId` identifies the new
local node. Supply the WireGuard public key in its existing 32-byte format and
the signing key in the existing pairing format. Use a fresh millisecond timestamp.
Cloud binds the local node ID and tunnel key to the pairing attempt. When the
venue has a saved route, its address, staff and menu names and menu block stay
in place. A connected switch requires the current tunnel key. For an import or
Start again with owner approval in the browser, you can supply a fresh key.
Cloud replaces the key and installation ID together on the same route.
A different gateway or source installation, a key in use elsewhere or a change
of key on a connected switch returns `409`. An unfinished gateway move returns
`503`. The preparation installation stays current on refusal.

For browser approval send `[code, venueName]` for `start`, `[]` for `status` and `[organisationId,
legalBusinessId]` for `complete`. Cloud ignores the supplied `venueName` for
go-live. Without a second signature, the owner sees the saved venue name and
approves its organisation and legal business through the account pairing routes.

For a connected switch, send `[code, venueName, organisationId, legalBusinessId,
countryCode, taxNumber, legalName]` at `start`. Use the practice registration’s
two IDs and the box’s Live business details. Use the same practice IDs on every
`complete`, even when retrying a lost reply. Send `[]` for `status`.

Include `sourceSignature` on connected `start` only. The current
Preparation installation signs the same decoded payload bytes with its Cloud
Ed25519 key. Encode both signatures as unpadded base64url. Cloud checks both IDs
against that installation’s venue. A mismatch returns `400 binding_conflict`.
Cloud matches the country and tax number across the owner’s businesses available for registration, ignoring
spaces, hyphens and letter case in the number. Malformed Unicode or control characters in the
business name or tax number return `401 invalid_proof`. If several businesses match, Cloud keeps
the practice business when it matches. Otherwise it takes the match with the lowest ID.
If switching businesses would move a venue with a
billing plan row or service authority, Cloud returns `400 billing_business_change`.
If the move would put the venue in another group with a pending transfer offer,
Cloud returns `409 transfer_pending`. An offer of the group the venue leaves
does not stop the move. These checks run at `start`, before practice stops. Email allowances and traffic
history remain with the practice business. At completion Cloud checks again
and creates a business in its own organisation if none matches. Save the returned registration.
Both the organisation ID and business ID can differ from the practice IDs. Completed
replies and status identify the Live business and organisation. Venue support grants
and translation consent follow the venue. Removing a practice snapshot reduces the
storage balance of the organisation that recorded the addition. A new group keeps the owner’s original membership date for Sent reports.
An existing group keeps its own date. An active owner with permission to register
venues in the practice organisation is required at start and completion (`403 permission_denied`). Cloud returns
`awaiting_local` without a browser step and refuses browser approval for this
request. If the venue has backups or a menu route, Cloud checks the corresponding
backup settings or existing tunnel key at start. Even without a saved route,
a key held by another venue or retired by this venue returns
`409 placement_conflict`. A signing key already registered
to an installation returns `400 binding_conflict`. Completion checks again.
Cloud records the approving practice installation in `pairing.local_approved`.

When Cloud accepts a different signed request from the same practice installation,
it cancels the earlier pending signed request. Repeating its `start`, checking
its `status` or trying to complete it returns `400 pairing_unavailable`.
Only the latest successor can renew an expired pending request. Its signed
`status` gives it ten more minutes if the practice installation is still current
and the business still matches. A deleted request cannot be renewed.

Keep the attempt ID and signed binding until the successor is registered. If a
completion reply is lost or `complete` returns `400 pairing_unavailable` near
expiry, use signed `status` to read the saved registration. Retry `complete`
if the venue is still waiting for the box. Cloud returns the same
registration while its successor remains current.

If a connected `complete` returns `403 permission_denied` because there is no
active owner, retry once the organisation has an active owner again.
For `409 transfer_pending` at completion, keep the attempt and retry `complete`
with a fresh signature once the offer is no longer pending. Cloud checks the
destination again on retry.
For `billing_business_change`, keep the attempt and report the billing conflict.
The Cloud operator investigates the [practice billing link](../deploy/one-host/README.md#take-a-preparation-venue-live).
The test billing page is unavailable in the mode required for connected Go live
(`packages/account-http/src/server-cli.ts:50–56` and `config.ts:163–174`).
Once the conflict is resolved, retry `start` or `complete` with the same attempt ID
and a fresh signature.

When an existing snapshot location is present, the switch assigns it to the real
box and rotates its recovery key. If the account's backup settings are missing,
a connected `start` or a `complete` returns `400 backup_settings_missing` and the
preparation box stays current. On success, Cloud closes the preparation
recoveries and retires their snapshot points. Keep the setting off on the live machine until the following checks pass
on a separate test Cloud. With the owner’s permission, enable the switch
there and use an unmodified Waitron release. Check setup import and fresh
sales history. Open the original HTTPS menu and table links through the
deployed gateway, record any HTTP 404 and 503 responses and time the gap
between successful menu requests. Verify a real snapshot upload and restore
on the released box. On
22 December 2026 the setup import and the menu passed on the one-host stack, with
stand-ins for the tax agency check, the Waitron release, AWS and Let's Encrypt.
That run did not check fresh sales history against a preparation box with sales. The
paired run below covers snapshot uploads and restores into fresh folders.

Set `WAITRON_CHECKOUT` to an installed Waitron checkout with connected Go live.
Run `node scripts/test-postgres.mjs exec node scripts/test-local-remote.mjs --go-live`
with the local gateway image. Use a disposable Waitron checkout. The command
temporarily puts a Vitest file under `apps/server/src` to run Waitron’s Go live
fixture with a local account server and a simulated tax agency, clock service
and disk host. If you interrupt the command, check for surviving child
processes and Docker resources from your run. Stop only those you can trace
to the run. Remove its generated `apps/server/src/paired-…/switch.test.ts`
before running other tests or discard the disposable checkout.

On 29 December 2026 the fixture recorded one practice sale. Waitron restarted
with no Live sales and recorded its first Live sale while the account server
returned HTTP 503. The rehearsal copied the pending connection to a fresh
Waitron client for the lost completion reply check. That client recovered the
same Live installation. The rehearsal also checked which installation held
the backup location after a refusal and after the switch. The rehearsal
closed the server normally. It did not cut power or test a sale on the
same running practice server after a refused start.

The fixture published lunch and generated a table code in practice. It opened
the same HTTPS table page and posted the same code to open a visit for Paired
terrace on both sides of the switch. It requested `/es/carta/lunch` again
250 ms after each response. The first uncached Live page containing Terrace
soup arrived about 9 and 14 seconds after the practice menu stopped in two
runs. The gate could still serve cached practice pages. The gaps between
the last practice dish and the first Live dish were about 4 and 6 seconds.
In a third run, two requests returned HTTP 404 and 15 returned HTTP 503
before lunch reappeared. Check for both
responses and measure the gap again on the deployed gateway.

These are local timings. The rehearsal used Cloud’s public gate and permission
service with signed routes, test certificates and a loopback connection to
Waitron’s menu app. It used a test HTML page, set lunch hours and allowed
requests locally. It called Waitron’s completion step with the saved venue
and administrator after checking the new route and delivery to Mailpit.
The interval includes those checks. It does not measure a deployed gateway
or the time to display a dish in a browser.

Separately, the tunnel carried synthetic availability responses for two
restaurants. One changed after the gateway applied the new route. The other
kept its placement and answered each neighbour probe with its own response.
The rehearsal also checked delivery to Mailpit before the switch.

Waitron uploaded a practice snapshot before the switch and a Live snapshot
after reconnecting. The local account service declined the request for a
signed upload URL with `invalid_metadata`. Waitron retried with a temporary
storage grant for each upload. The venue catalogue listed only the practice
snapshot before completion and only the Live snapshot after the second upload.
Cloud kept both under different key versions. The rehearsal asked Cloud to
start recovery twice with the same practice snapshot ID. Before completion
Cloud returned `backup.unverified`. After the Live upload it returned
`backup.unavailable`.

The rehearsal then read both copies directly from local storage and checked
their sizes and digests against the catalogue. It used the corresponding Cloud
key and the master key generated by each test box. With the recovery clock set
to the following day, Waitron validated each archive and restored it into a
fresh venue folder. Each database held just the sale ID recorded on its own
box. This checks the contents independently of Cloud’s recovery service.
The run did not issue a Cloud verification certificate or start a restored box.

After the switch, the replaced box's signed `renew`, `configuration`, `report` or
`revoke` call returns `403 {"error":"revoked","wentLive":true}`. The field means
"this box was replaced and its venue is live on another box". Cloud sends it, always
as `true`, only when the box is revoked and replaced and its venue is now in the
`production` environment. A production box replaced by another production box gets
it too, except after an [emergency move](#emergency-handover), when it gets `emergencyChart` instead. The box's own saved environment tells the two apart: on a `test` box the venue
went live on another box; on a `production` box Waitron can say "Another box has
replaced this one in Waitron Cloud."

When the owner confirms a Live backup replacement with a signed list of boxes,
Cloud adds `replacementChart` to that refusal. It returns the list unchanged to the
registration replaced, even after recovery history cleanup. The old box must verify
the list itself. Pairing a key, taking a practice venue live and replacing a box
without a list leave the field absent. A box that stopped asking after an earlier revocation
will miss the list. See the successive restores in
`packages/backups/test/replacement.test.ts` and the pairing case in
`packages/account-http/test/installations.test.ts`.

A box the owner stopped without replacing it gets `{"error":"revoked"}` from these
four calls. Repeating a completed `revoke` still returns its saved result.

After the switch, while `CLOUD_BOX_MOVES` is off, a replaced box's renewal that names a spare
gets `401 {"error":"invalid_proof"}`, and its next plain renewal, with the body `{}`, gets
the field. While it is on, the renewal that names the spare gets the field.

Other endpoints never send the field, and several answer a replaced box with a plain
`{"error":"revoked"}`. A `tunnel-provision` call can get that answer when it overlaps
the switch. When a box whose saved environment is `test` gets a plain `revoked` from
any call other than these four, one of the four must confirm it before Waitron saves
that its access ended: the request already waiting to be sent, or else the box's ordinary
renewal, which may name its spare. If either gets `invalid_proof`, a plain renewal must
follow. A production box must ask too, with its next call of the four, or it never learns that
it was replaced.

Go-live needs the default service plan mode, which `deploy/one-host` uses, and so
does the field.

An older box ignores the field. Once the box saves that its access ended, it does not
ask again, so it cannot learn this later. Install both the Cloud and the Waitron
version that support the field before turning `CLOUD_PREPARATION_GO_LIVE` on for a
real venue. No Waitron release reads the field yet.

### Signed availability for test address lookup

When an address form opens, POST the signed machine-v1 body
`{"version":1,"kind":"available"}` to `/api/installations/address-lookup` with the
`address-lookup` action, a fresh operation ID and a current lease. Show search
when the reply is HTTP 200 with `{"available":true}`. Keep manual entry available
on any other response. Availability uses the ordinary installation request limits
and leaves address usage and the provider untouched. The same endpoint handles
suggestion and validation, with a fresh operation ID per call. See the
[address lookup request and refusal contract](address-lookup-trial.md#sign-each-request-through-the-boxs-existing-connection).

### Pairing version 3 and managed-stream version 2

Use the shared `@waitron-io/contract` pairing encoder and verifier. A new request signs
`venueId: ""`; its view keeps that requested value and `registration.venueId` returns
Cloud's allocated UUID. Retries retain the original request binding. An existing id
must belong to the permitted organisation, business and environment. By pairing, a different
installation key takes over the venue in one of two ways. Both need a Cloud owner,
keep the venue id and never reactivate the old key:

- The current installation already has a persisted `revoked_at`.
- The owner approves replacing the installation that is still registered. Cloud saves
  which one at approval. Completion revokes and supersedes that one in the same
  transaction as it registers the new key.

With `CLOUD_BOX_MOVES` on, or Test Cloud's own switches, a [planned](#planned-handover) or [emergency](#emergency-handover)
move replaces the box without an owner.

A box still in contact can be replaced at once; the approval page only warns the owner.
From its next call the old key is refused. Completion gets `400 registration_conflict` if the
venue has a registered installation that is neither the saved one nor the asking box, if the
approval saved one that is no longer the venue's latest, or if the asking key is already
registered, for example by a box that was itself replaced. Approval never returns that code. A
caller who is not an owner gets `403 permission_denied` at approval. The tests are registration
`test/registration.test.ts` and `test/pairing.test.ts`.

When the signed-in account is an owner and the request would replace a registered
installation, the browser's inspection and approval replies add
`replacing: {installationId, address, lastContactAt, recentContact}`. `installationId` is the box that
would be replaced. `address` is the public menu host name, without `https://`, or
`null`. `lastContactAt` is the ISO time of the last contact, or of when
it was connected if it was never in contact. It is `null` if Cloud knows neither.
`recentContact` is `true` when that time was less than five minutes ago by Cloud's clock, and
the page then shows its warning. `venueName` is then the name Cloud holds, and is left out if Cloud has none.
Anybody else gets the reply without `replacing`. The box's own replies never carry it.
Completing the replacement keeps Cloud's name for the venue.

If the old installation is already revoked, for example after an owner removed the venue in Cloud, there is
no box to replace and no `replacing`. If the venue still has a public menu host name, the
asking box takes it over when it sets up its tunnel. An owner's inspection and approval
replies then add `keptAddress`, that host name without `https://`. `venueName` is again the
name Cloud holds, or left out, and completion keeps it. Anybody else, and the box itself,
gets the reply without `keptAddress`. Without a kept host name, the name sent by the asking
box is shown and saved.

The browser sends `installationId` back as `replacingInstallationId` when it approves, and
leaves the field out when the reply had no `replacing`. Cloud answers `400 pairing_unavailable`
and saves nothing if this differs from the box it would replace now: another box, none
where one was shown, or one where none was shown. A page that never sends the field cannot
approve a replacement. Repeating an approval needs the same ID as the first. The
approval still stands if the approved box has been removed since, but the reply describes the
venue as it is now, so it no longer has `replacing`.

If the code is right but the chosen business does not hold the venue, approval normally gets
`403 permission_denied`. If the request is still waiting for approval, and the account is an owner of
the organisation that holds the venue and may add venues to the business it chose, Cloud saves a note
on the request and answers that approval with `403 venue_in_other_business` instead. A saved note
from an earlier attempt does not determine the browser answer. While `state` is still `awaiting_cloud`,
the reply to the box's signed status request
then adds `"refusal": "venue_in_other_business"`. The reply itself is not signed. The field goes when
an owner of that organisation chooses the right business on the same request, even if Cloud then
refuses that approval, for example because of the box it would replace. Nobody else's approval can
create the note or clear it, so a note an owner left stays. A wrong code, a venue ID Cloud does not
hold, a demo venue, a venue in the other environment, or a go-live request creates no note. Browser replies never carry
the field. A box that does not know it can ignore it.

If a test box, or a second go-live request, asks for a venue that is already live, approval gets
`403 venue_went_live` when the account is an owner and chose the business that holds the venue.
For a test box, the account must also be allowed to add venues to that business.
Anybody else, another business, a wrong code, an unknown venue, or a go-live request that names
a box this venue never had gets the usual refusal.
Inspection, the box's status reply and its completion call do not carry this reason. Once the venue
is live, inspecting a second go-live request gets `403 permission_denied`, so the portal can show its
owner the reason only if the request was inspected before the venue went live.

Version 3 signs compact JSON in this order:

```text
["waitron-cloud-pair-v3",origin,action,requestId,publicKey,venueId,environment,code,organisationId,legalBusinessId,issuedAt,venueName]
```

On start, send the venue's display name trimmed to at most 120 Unicode code
points. Use an empty string for a nameless venue and for status and completion.
The first start fixes the displayed name for that request. Unless the reply
has `replacing` or `keptAddress`, Cloud includes a nonempty name in authenticated browser inspection and
approval replies as `venueName`. It is display text. The venue ID and installation key still supply
the binding. Upgrade the box and start again for any pairing in flight at the
switch to version 3. Existing installations use the separate machine-proof format.

After the first Waitron release, Cloud must keep accepting every pairing format that a
released version sends.

Tunnel provisioning can reclaim the same venue's placement from a revoked, superseded
predecessor, for test and real venues. Operator-run retained-snapshot provisioning can
reclaim its storage, by default on test venues only. Setup uses a fresh backup-key version and tunnel peer key while retaining recovery history,
addresses and hostnames (`packages/backups/test/catalogue.test.ts` and
`packages/remote-access/test/placement.test.ts`). Pairing alone leaves continuous backup with the previous installation
and does not withdraw its writer credential. Cloud revocation is not proof that an offline writer stopped;
the A1018 selected-successor retirement adapter remains separate.

For a managed stream, `streamId` is that same authenticated Cloud venue id. Configure
with exactly `{revision,sourceNodeId,pointerSignerPublicKey}`. Keep the box’s [own numbered backup key](#the-mark-in-each-backup). Use the full returned
`streams/<Cloud venue id>/` folder and read `current.json` directly inside it. The signed
pointer body uses `streamId`, retaining signature purpose `waitron.stream.pointer.v1`.
A managed recovery kit is `WAITRON-RECOVERY-KIT-2:` followed by base64url JSON
`{version:2,streamId,bucket,pointerSignerPublicKey}`.

Replacement signs compact UTF-8 JSON
`["waitron-cloud-replacement-v2",origin,id,action,nodeId,environment,publicKey,peerPublicKey,issuedAt]`.
For Live `prepare` and `reissue` only, you can append a tenth element after
`issuedAt`. It carries the signed list as an unpadded base64url string, up to 32,768
decoded bytes. Both signatures cover it. Keep nine elements for `status`.
Cloud checks the encoding and length. It does not interpret the list.
Sign `"production"` for a Live restaurant and `"test"` for a test or Preparation restaurant.
Customer mode also accepts a replacement after an [approved live recovery](#requesting-a-live-copy-in-local-recovery-a2330).
Trial mode requires a test restaurant.
Its two signatures, owner approval, source node, installation and activation checks
remain required. No separate local venue identifier appears in its proposal or reply.

## Hosted lifecycle and promotion (proposed)

The [Cloud hosting design](superpowers/specs/2026-10-21-cloud-hosted-venue-design.md#agree-one-shared-contract-before-building)
records the proposed boundary for a new Cloud-primary venue, a Cloud standby and
replacement of a failed Cloud host. This section is its shared contract home.
Cloud owns resources, service credentials, durable operation history and routing.
Waitron owns initial setup, node identity, activation, handover and return.
For predecessor replacement, the [A1018 direction agreement](#handover-between-local-and-hosted-machines-a1018)
below replaces the rejected external stop-proof model; owner approval remains pending.

Before implementation, both repositories must accept a pinned contract describing
identity binding, store and pointer versions, signatures and conditional writes,
read-only following, peer enumeration, scenario-specific handover evidence, activation outcomes and
uncertain retries. Agreement approves formats and expected behaviour; executable
joint receipts qualify the later implementation before enablement. They are
separate gates. Neither this proposal nor a backup verification result authorises
trading. The contract remains unagreed and unimplemented.

## Public access and A951 (PROPOSED)

**25 November 2026.** Read-only menus on test installations follow the [customer-menu design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-24-customer-menu-design.md) and the [joint delivery design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-25-customer-menu-public-access.md). The approval gate below applies to the other customer services.

This extends D88 and published #265 for the **Cloud step soon after go-live**, not
go-live itself. The owner requires `.local` as the default for venue devices and a
separate public interface for customer menus, bookings, online orders and table-QR
ordering. The design below is unapproved. No implementation or provider work starts
before owner design approval and bilateral acceptance of a pinned contract.

**22 December 2026.** The owner approved online ordering, and its paths, passes, limits and notification are in
[Online ordering, version 1](#online-ordering-version-1). For ordering, read that section instead of this one.

**A951 is the named Waitron dependency** for the lasting box tunnel/certificate
client. No accepted implementation or landing revision is established here. Cloud must obtain that dependency's accepted
scope and source pin before integration. This document does not change Waitron.

### Keep local, staff and public access distinct

Venue devices default to Waitron's `.local` address with its existing local CA and
client trust setup. That trust is a prerequisite to verify on supported devices,
not permission to bypass a certificate warning. Keep local access direct, without a
redirect to Cloud or a WAN dependency. Publicly trusted `.local` certificates are
not supported; a public certificate covers the registered DNS name instead.

You may select the certified Cloud **staff** hostname when it reaches an actually
active server, either on-premises through the tunnel or hosted through the private
cell path. Its TLS passes through Cloud and ends at Waitron, which holds the private
key and checks staff permissions. An optional router override can resolve that
registered name to the active LAN server with the matching certificate. It is not
the default. A Cloud-only primary has no local server for `.local` to discover;
neither name resolution nor a tunnel authorises a local competing writer.

Customers use a stable per-venue **public** registered hostname, including in table
QR links. Cloud owns live DNS, public certificate provisioning/renewal and public
HTTPS termination. For an active on-premises target, forward through scoped,
encrypted WireGuard transport with verified upstream HTTPS. A hosted target uses
the isolated private cell path with verified encrypted onward transport. Neither
path exposes the box directly to the WAN. Route movement requires confirmed active
authority and probes; a reachable restored standby is not an active target.

Reference boundaries: [RFC 6762 section 3](https://www.rfc-editor.org/rfc/rfc6762#section-3)
defines `.local` as link-local; Let's Encrypt describes [local certificate trust](https://letsencrypt.org/docs/certificates-for-localhost/)
and [DNS validation/delegation](https://letsencrypt.org/docs/challenge-types/).
These references do not prove Waitron browser trust, router setup or offline behaviour.

### Allow customer functions through a jointly pinned route manifest

The following are proposed **functional surfaces and method families**, not existing
API paths. Before implementation, Waitron and Cloud must pin a versioned joint
manifest of exact paths, permitted methods, required assets, request/response bounds
and authentication requirements against the real Waitron consumer. Required scripts,
styles, images and any session bootstrap must be enumerated; no public `/api`
wildcard, whole static tree or fallback proxy is permitted.

| Functional surface | Proposed method family | Waitron business check |
| --- | --- | --- |
| Published customer menu, venue information and required assets | GET; HEAD only for explicitly listed resources | Only content published for this venue; no internal catalogue, staff data or private media. |
| Order availability and customer session bootstrap | GET for availability; POST for a specifically listed session/token exchange | Bind the session/token to this public host and venue; availability is advisory until a mutation commits. |
| [Online booking, version 1](#online-booking-version-1) | GET pages and reads, POST create, change and cancel | The box checks the key, capacity and state. |
| Customer basket, online order, table order and checkout submission/status | GET own state; POST submit; PATCH/DELETE only for listed editable basket/order operations | Check venue, session, object ownership, current prices/availability, permitted transition and any table scope. Customer input cannot choose fiscal authority or mark payment settled. |

Gateway and application both enforce method, identically normalized path, host,
tenant and applicable authentication/session binding. Reject malformed or ambiguous
encodings, encoded separators, traversal, method overrides, upgrades, unlisted
methods and routes; never allow parser differences to widen access. The gateway
checks the agreed public session/token envelope; Waitron rechecks its current
business authority and does not trust a forwarded tenant id. The exact envelope and
forwarded identity format remain a builder acceptance gate. Staff passthrough cannot
inspect encrypted methods or paths; those checks remain at the staff endpoint.

Use separate host-only public, staff and gateway-challenge cookies, with distinct
names, secure attributes and no shared parent-domain scope. Forward only the
manifest's customer credentials and trusted, overwritten routing context. Refuse
staff credentials on the public surface and scope response cookies to the public
host. A solved bot challenge is not a customer login or business permission.
Cookie-authenticated mutations require Origin/CSRF checks, which prevent another
site from acting through your browser, plus replay controls. Scoped tokens must
also reject cross-host, cross-venue, expired, revoked and inappropriate replay use.

Everything else is blocked on the public path, including staff login/dashboard,
manager/setup, sync, backups/restores, fiscal administration, printing and physical
payment-terminal ports. Customer checkout remains an intended public function;
terminal-port exclusion does not prohibit it. Payment providers, redirects and
webhooks require separately agreed authenticated scope and acceptance cases.
No provider integration or arbitrary webhook ingress is promised by this proposal.

Table QR links bind venue/table context with expiry and revocation. They confer no
staff role, bill ownership, payment authority or proof of physical presence; copied
links still need the permitted customer session/token and business checks. Exact
lifetimes and limits remain open. Cloud can inspect public submissions: minimise
forwarded/stored personal data, keep bodies, cookies and QR/session secrets out of
gateway logs, and prevent shared caches from exposing private state. Customer-data
retention and security product policy require owner approval, not defaults here.

Serialize customer mutations with staff work through the one authoritative Waitron
writer. If the box is unreachable, return temporary unavailability; Cloud accepts
no offsite booking/order queue. A lost reply leaves an uncertain outcome. Reconcile
through a venue/session-bound operation id and status result before retrying; never
blindly repeat a mutation or payment. Exact retry/status semantics are a joint gate.

### A951 configuration and certificate lifecycle

The proposed machine-authenticated exchange binds version, revision, installation,
venue, cell, active target, peer identities, allowed networks/ports, hostnames and
expiry to one configuration. Reject unsupported versions, stale revisions and foreign
bindings before applying. Persist the last accepted revision and intent across
reboot; acknowledge received, applied or failed revisions with bounded, redacted
status. A lost acknowledgement reconciles the same revision, not a new placement.
This is not a claim that today's gateway manifest is an appliance protocol.

Generate WireGuard and staff TLS keys at the endpoint that uses them; send only
public keys and CSRs. Scope each peer to its assigned `/32` and allowed service
destinations/ports, deny peer-to-peer and cross-venue forwarding, and expose no raw
device or management ports. Agree connect, reconnect, reboot, key rotation, staged
cell move and revocation with acknowledgements and expiry enforcement. A move must
retire the old route/peer and settle existing connections without resuming an old
writer. Tunnel reconnection itself grants no trading authority.

Reuse the opt-in [staff certificate exchange v1](#staff-certificate-exchange-version-1).
Its production scope is the assigned name of the configured pilot box or, with the
ordinary customer menu settings, of each customer menu box. Waitron/A951
owns durable submission/polling, lease renewal, stale-result checks against local
installation/request/hostname/revision/CSR digest, atomic install and TLS reload,
including crash recovery. Its staff chain is separate from Waitron's local CA/trust
and the gateway's public certificate.

Failed DNS provisioning, issuance, renewal or apply retains a prior usable revision
and certificate without extending their authority. Expired/revoked authority or an
expired/mismatched certificate fails closed. Lost/corrupt established cache requires
authenticated recovery, not rollback acceptance or direct WAN bypass. Report
**active** (Waitron writer authority), **reachable** (fresh transport/application
probe), **DNS ready** (selected name resolves correctly) and **certificate ready**
(matching, valid chain actually installed/reloaded) separately, bound to revision
and observation time. No acknowledgement, DNS answer or successful issuance proves
all four; stale evidence is unknown.

### Acceptance before enablement

These are required future cases, not runtime receipts from this document.

| Case | Required joint evidence |
| --- | --- |
| Two venues and public boundary | Accepted functional operations and listed assets work only for the intended host/tenant/session; wrong SNI/Host, method, encoding, tenant, credentials, replay and CSRF attempts fail at gateway and application. Staff/setup/backup/device paths remain blocked. |
| Availability and uncertainty | Startup before active authority, WAN/box outage and lost mutation replies never acknowledge an offsite booking/order or duplicate an effect. Reconcile committed and uncommitted outcomes through real Waitron. |
| DNS, certificates and cache | Initial DNS/issuance failure, failed renewal, hostname/key change during issuance, expiry, restart and cache loss retain only usable authorised state and otherwise refuse; no warning bypass or WAN escape. Verify actual install/reload, not just issuance. |
| Appliance lifecycle and movement | Connect/reconnect/reboot/rotation, lost config acknowledgement, staged/cancelled/committed cell moves and revocation preserve the accepted revision, isolate the other venue, withdraw old peers/routes and reject the old writer. |
| Venue devices | Fresh LAN clients after WAN loss and DNS-cache expiry reach `.local` with Waitron trust and no Cloud redirect. Separately test the selected certified staff path to an actual active LAN/Cloud target; a Cloud-only target stays unavailable offline. Test any selected router override explicitly. |
| Customer privacy and QR | Copied/expired/revoked/wrong-table QR links, foreign sessions and cookie/cache/log checks cannot expose another customer's data or create staff/payment authority. Qualify any separately agreed payment flow independently. |

Owner design approval, named bilateral owners/source pins, exact Waitron route/assets
and session/retry contract, A951 implementation and qualification for appliance paths,
live DNS/certificate
and deployment evidence, and the existing recovery/fiscal gates remain open. No
pricing, retention, security product policy or implementation approval is supplied.

### A951 Cut A contract review, 2026-10-23

The owner approved Waitron's complete A951 plan and all five build cuts on
23 October, as recorded in its
[build intake](https://github.com/clintongormley/waitron/blob/9a016bb85ae0dab7d334b6fd52929f49d3cf042f/docs/developers/cloud-connection.md#a951-build-intake).
That approval permits the planned Waitron build. It does not fill the protocol
agreements below or authorise Cloud deployment, providers or customer services.
Read this dated review ahead of the older proposal's approval wording.

Lane G owns this Cloud response; Lane E owns the Waitron intake and client.
Lane D retains D88 and the Cloud gateway's deployment work. The source reviewed is
Cloud `b16f3ca630019f693d7db999aadc0167c0ef9027` and Waitron
`9a016bb85ae0dab7d334b6fd52929f49d3cf042f`. These are source pins, not a
qualified pair of running consumers. No A951 wire/helper/parser artifact is
accepted by this review. Its disposition is **amendments required**, with the
existing staff-v1 compatibility facts reaffirmed separately below.

Keep the owner's two interfaces: staff TLS ends at Waitron; customer TLS ends at
Cloud for filtering and continues through independently authenticated encrypted
transport. Keep `.local` independent. The connection enables no customer product.
Use the owner-revised A1018 controlled/emergency handover proposal for authority
coordination; the rejected external stop-proof design supplies no adapter here.
This review does not change handover or fiscal rules.

#### What each scoped agreement still needs

| Gate and consumer | Cloud response and concrete amendment |
| --- | --- |
| G1, T1 appliance codec | Return a separate, versioned appliance artifact with exact request actions and signed bytes, response trust anchors and rotation, installation/venue/endpoint/cell bindings, configuration revision, content revision and transport-grant sequence. Define equal-content grant renewal, same-revision changed-content rejection, certificate-intent invalidation, report/replay results and authenticated establishment/recovery epochs. Supply literal positive and rejection vectors and byte/duration bounds. Do not rename a gateway sequence into any of the three appliance counters. |
| G1, T3 local helper | Lane E owns the local process boundary. Return its exact authenticated framing, caller/socket ownership, fixed operations and owned-resource namespace, allowed source/destination address and service-port matrix, IPv4/IPv6 refusal or support, clock/skew/expiry rules and removal read-back. Cloud's generated peer `/32` alone does not define these rules. Unknown or unaccepted operations keep real admission closed. |
| G2, actual authority adapter | Obtain the actual A947 consumer pin and a current endpoint/writer result with freshness and withdrawal semantics from its Waitron owner. Installation control state, gateway authority, membership, a probe and `cloudPrimary()` cannot stand in for that result. Reconcile the revised A1018 model and D88 cold recovery without creating activation or fiscal authority in the network layer. |
| G3, T7/T8 staff client | Preserve the existing test-only v1 bindings below. Return explicit response-byte and request-time bounds, polling minimum/cap/jitter, retry-hint bounds, pending/reconciliation deadline, renewal margin/jitter and key-rotation policy before the adapter. The historical 5-second to 5-minute polling suggestion is not an accepted default. Cloud's issuer retry schedule is not the appliance's polling contract. |
| G4, T10 customer upstream | Return an independent issuer/purpose and gateway/box identity contract, trust distribution and bounded rotation overlap, submit/status actions and signed bytes, response bounds, renewal/revocation and closure of established connections. The present public gate verifies the staff hostname and has no independent mutual-TLS exchange. Do not add a public-upstream purpose to staff v1. |
| G5, T11 move/replacement | Return an appliance-facing operation/predecessor contract, stage/readiness/conditional-commit/cancel/status results, lost-answer recovery, old-route/peer withdrawal and connection-drain/expiry bounds. Bind fresh replacement secrets and authenticated recovery epochs to the actual Waitron authority result. Cloud's existing database placement operations are implementation evidence, not this joint appliance protocol. |
| G6, T4 shared parser | Return a versioned customer-route schema and exact canonical bytes/digest for an empty production manifest. Include shared raw-request normalization vectors, SNI/Host/authority rules, allowed forwarding headers and authenticated gateway/venue/endpoint/epoch context. Pin duplicate headers/query keys, malformed/double encodings, separators, traversal, absolute-form targets, port spellings, upgrades and method overrides. A fixture availability route is not a production customer route. |
| G6, T13 diagnostics | Return a closed field schema with per-field, message and collection bounds, redaction, readiness observations and export destinations. Keep active, reachable, DNS-ready and installed-certificate-ready independent. Obtain flow-scoped A980/D101 acceptance before real metadata processing, including staff transport metadata. No bodies, cookies, credentials, QR/session secrets or invented retention periods. |
| G7, enablement | Supply executable gateway/box pins, accepted helper/host rules, images and applicable DNS/issuer/device/origin receipts before opening the corresponding path. Source inspection and synthetic fixtures do not qualify a real installation. |

Lane G and Lane E must record the resulting artifact digests, both consumer pins
and allowed scope before the affected adapter starts. Unaccepted artifacts have
no acceptance digest; a hash of this review cannot substitute for one. Internal
foundation fixtures may continue under the approved plan with explicit injected
policy, no real admission and no customer routes. This is not another owner build
question. Resolve technical contract amendments between the named owners; escalate
only a concrete product or security choice left to the owner.

#### Box tunnel key submission

To connect without an operator copying your tunnel key, persist its private half
on the box, then submit the public half over your signed Cloud connection.
`POST /api/installations/tunnel-provision` takes `{payload,signature}` using
the existing `waitron-cloud-machine-v1` encoding below, action `tunnel-provision`,
a fresh operation UUID and a live control lease. Its signed body is exactly
`JSON.stringify({peerPublicKey})`, with a canonical 32-byte WireGuard base64 key
and no other fields. The installation signing key and tunnel key stay separate.

The test Cloud's venue-level account worker enables automatic provisioning with
its configured cell and the existing lease issuer. The signed installation
must belong to a test venue that has remote access through Connected or Hosted.
Cloud chooses the cell and destination port 443. The cell accepts requests once
the manifest worker creates it.

The route defaults to closed. The app/server option
`tunnelProvision:{installationId,cellId}` still enables the single-box trial.
That option admits only the named test installation. In `existing` mode it
accepts that installation without a paid-plan check.

For the Spanish production menu pilot, the account command enables issuance
only when you set `CLOUD_PRODUCTION_TUNNEL_CELL_ID` and
`CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID` to lowercase UUIDs and configure the lease
issuer. Use the existing plan mode. The production box signs the same request
with a production lease matching the configured venue, installation and signing
key. The destination must be the configured Spanish production cell. The box
uses its own production setting to select the menu-only listener on port 8443.
Verify that listener refuses staff paths in the paired Spain check.

For ordinary customer menus, set `CLOUD_CUSTOMER_MENU_CELLS` to the shared
gateway UUID. Set the same
value on the certificate worker and the operator command: without it they use an
owner's own staff name, which closes that venue's guest menu. Keep the
installation issuer and existing plan mode. Demo, preparation and live boxes share that
gateway. Cloud checks each signed lease against the venue’s environment.
Enable the existing box
certificate exchange with `CLOUD_STAFF_CERTIFICATES=1`. The real box must use
its own assigned hostname in its configured production cell.

Run one production menu gateway. Its private permission
request carries the venue, installation, cell and exact public hostname. The
account checks those against the current placement on every menu read. Venue
owners can stop and re-enable sharing from the existing account controls. The
[live gateway check](test-cloud-service-controls.md#check-the-public-menu-as-a-guest)
uses these ordinary settings with a box paired through Prepare. The three pilot
settings stay until that check passes, then go together. The account refuses to
start with pilot and ordinary settings combined.

To check one named preproduction box with the pilot settings instead, set `CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID`,
`CLOUD_NAMED_TEST_BOX_INSTALLATION_ID` and `CLOUD_PRODUCTION_TUNNEL_CELL_ID` to the
lowercase UUIDs of the paired test venue, its installation and its Spanish test cell.
Keep the box’s Cloud connection in `test` and retain the existing plan mode and
installation issuer. Run that cell’s gateway with `NODE_ENV=production` and
`GATEWAY_PRODUCTION_GUEST_MENU=1` to serve the menu. To keep staff access closed, unset
`GATEWAY_PRODUCTION_STAFF` as well as
`GATEWAY_LIVE_GUEST_MENU`, `CLOUD_VENUE_SERVICE_LEVELS` and `CLOUD_TEST_SERVICE_PLANS`
on the gateway during the check.
The private guest reader requires the exact unblocked placement and rejects revoked
or replaced installations. This check takes the place of the ordinary production
pilot while the setting is present. Revoke the test installation, unset the setting
and restore the account and gateway settings after the check.

HTTP 200 returns the existing version-1 `InstallationView` directly, including
its three services and no new lease. Read `services` for `remote_access`:
its `configuration` is `{version:1,...Placement}`, with the peer address,
gateway public key and endpoint, staff/public hostnames, cell and port.
Use `publicHostname` for new links. A custom domain takes precedence. Otherwise
Cloud uses the generated address until the chosen address first opens the menu.
A later outage keeps the choice. Disabling the choice restores the generated
address when there is no custom domain. Read the address even when the revision
is unchanged (see `packages/remote-access/test/guest-readiness.test.ts`).

Show the address reminder only when the remote configuration includes
`showAddressReminder: true` and `publicAddressUrl` points to
`/account/remote-access/<venueId>#public-address` on your paired Cloud origin.
A custom domain or a name already chosen suppresses the reminder, even while
the new address is being set up. Read these fields from both configuration and renewal replies.

The optional `publicHostnames` list starts with
the generated address and includes the venue’s enabled choice and custom domain
when present. The box can accept an order from any listed address and return the guest to the
address they used. Without the list, use only `publicHostname`. The placement,
replacement and installation refresh cases in `packages/remote-access/test/placement.test.ts`,
`packages/backups/test/replacement.test.ts` and `packages/account-http/test/installations.test.ts`
check the Cloud settings.
Use the existing signed configuration read to refresh it. A 200 reply records
`provisioning` on a fresh allocation; it does not mean the tunnel works or that
the next gateway manifest export has happened. In `existing` mode, a plan change
can leave a 200 reply with `state:"unconfigured"` and empty `configuration`:
treat that as not provisioned and do not install a tunnel from that reply.
See `packages/account-http/test/tunnel-provision.test.ts` for the exact
PostgreSQL reply, plan-change case and real HTTP listener check.

The Cloud operator's remote switch can return `state:"unconfigured"` while
retaining the prior placement in `configuration`. Disconnect based on state.
An automatic retry preserves that stop when the saved peer key matches.
An explicit operator enable restores setup. A billing lapse clears setup, so
an automatic retry after Connected returns can restore it with the same key.
If Cloud returns `403 remote_plan_required`, the venue's plan excludes remote
access. Retry on the box's normal refresh. A Connected trial can make the same
key eligible.

If you lose the reply, retry with a fresh proof and your persisted peer key.
The same key, cell and port keep the allocation. Restoring setup advances the
revision. Repeating an identical valid envelope also keeps that allocation.
Generate a fresh operation UUID for each retry. A changed key returns
409 `placement_conflict`. Provisioning during a prepared replacement can still
make replacement completion conflict.
The joint appliance G5 contract and its admission stay closed.

The method, browser-Origin refusal, 16,384-byte/5-second JSON read and shared
120-per-IP, 60-per-installation-IP and 30-per-authenticated-installation minute
limits apply to tunnel provisioning. Only renewal, configuration, report and
revocation can continue after an address limit fills. Those four actions share
60 verified requests and 300 preliminary signature checks per address per minute.
The 30 per installation still applies. Failures return `{error:code}`:

| HTTP | Code and cause |
| --- | --- |
| 400 / 408 / 413 / 415 | `invalid_input`: malformed body, read timeout, size or content type. |
| 401 | `invalid_proof`: signature, action, proof time, changed key or foreign/expired/untrusted lease. |
| 403 | `remote_plan_required`: the signed installation's venue plan excludes remote access; `permission_denied`: installation outside the configured scope, changed venue or environment or a revoked or superseded installation whose plan excludes remote access; `revoked` also covers supersession; `forbidden` rejects any browser Origin. |
| 405 | `method_not_allowed`. |
| 409 | `placement_conflict`: changed placement, a peer key already claimed, or an existing placement whose installation this one did not replace. |
| 429 | `rate_limited`, with `Retry-After`. |
| 503 | `temporarily_unavailable`, with `Retry-After: 1`: disabled route, unavailable installation/cell, full cell or infrastructure failure. |

In other plan modes, the [existing policy and identity checks](../packages/remote-access/src/plan-permissions.ts#L14)
can return `permission_denied` before the later proof check runs.

#### Existing staff-v1 compatibility facts

Use the existing [staff certificate exchange](#staff-certificate-exchange-version-1)
without changing its purpose or `revision`: that field is the **installation
configuration revision**, not appliance content or grant sequence. The exact
machine encoding is the JSON array
`["waitron-cloud-machine-v1",origin,action,installationId,operationId,issuedAt,lease,body]`.
`payload` and `signature` are canonical unpadded base64url; the Ed25519 signature
covers the encoded array bytes. `lease` and `body` are strings; the live control
lease binds origin, installation, venue, environment and machine public key.
Use the stored installation key and configured trusted HTTPS origin. A request
proof allows 60 seconds of clock difference; a control lease lasts at most one
hour. Neither is a transport grant or writer permission.

The two existing actions are `staff-certificate-submit` and
`staff-certificate-status`, at the POST paths in the staff-v1 section. Submit
retains its operation UUID and exact body bytes on a lost reply. Status uses a
fresh operation UUID to read that submission. A changed submit intent uses a new
UUID and the current predecessor request ID. Compare installation, request,
hostname, configuration revision and SHA-256 of CSR PEM bytes before installation.
If you lose the request ID, use [status discovery](#staff-certificate-exchange-version-1)
with `requestId:null` to recover that predecessor, including stale requests.
There is no historical request-ID ledger or new `failed` wire state. Pending
includes work parked after eight issuer failures; operator status distinguishes it.

| Existing bound at the Cloud source pin | Value and unit |
| --- | --- |
| Outer JSON request / read deadline | 16,384 bytes / 5,000 milliseconds. |
| Encoded machine payload / signature | At most 12,000 base64url characters / exactly 86 base64url characters decoding to 64 signature bytes. |
| Signed lease string / signed body string | At most 4,096 JavaScript string code units each. These are not UTF-8 byte limits. |
| CSR | At most 4,096 string code units; valid signature, RSA at least 2,048 bits and exactly the authorised CN and DNS SAN. It must also fit the complete signed body. |
| Published certificate chain | At most 16,384 bytes. This is not a bound on the full JSON response after escaping. |
| HTTP rate rules | 60 requests per IP per 60 seconds, then 30 per authenticated installation per 60 seconds. |
| Ready-chain renewal eligibility | Outside the last `min(30 days, certificate lifetime / 3)` and matching hostname/key. This server eligibility rule does not define the client's renewal schedule. |

G3 remains open for the client limits listed above. Keep the opt-in flag and
installation issuer requirement. Production uses the
[configured pilot or customer menu scope](#staff-certificate-exchange-version-1). Treat
400/401/403/408/409/413/415/429/503 by their actual cause; oversized requests do not
become valid after lease renewal. Issuance never proves local install or TLS reload.

At the Cloud pin above, inspect
[installation-proof.ts](../packages/registration/src/installation-proof.ts),
[staff-exchange.ts](../packages/remote-access/src/staff-exchange.ts),
[staff-certificates.ts](../packages/account-http/src/staff-certificates.ts),
[request.ts](../packages/account-http/src/request.ts) and
[renewal.ts](../packages/remote-access/src/renewal.ts).
The existing [manifest](../packages/remote-access/src/manifest.ts),
[gateway renderer](../packages/remote-access/src/config.ts),
[public gate](../packages/remote-access/src/public-gate.ts) and
[placement operations](../packages/remote-access/src/placement.ts) explain the
remaining mismatches. The gateway manifest's audience is
`waitron-cloud-gateway`; its one sequence and ten-minute maximum lifetime do not
establish an appliance message or an accepted appliance expiry policy.

This review runs the existing pure manifest, CSR, renewal and public-gate tests,
plus machine-proof vectors. It does not run PostgreSQL, the A951 client/helper,
shared-parser interoperability, mutual TLS or physical-device qualification.
Docker is unavailable locally until 3 November; no deployment or provider action
is performed. Record any later executable qualification independently.

### A951 helper and routing response, 2026-10-23 (D130)

The local helper proposal now answers the process and network boundary requested
by D123. **Cloud accepts its engineering profile for T3 implementation with
isolated fixtures.** Record Lane E's matching acceptance and the focused T3 plan
amendment before that implementation. The complete routing proposal needs the
two amendments below; its empty manifest bytes are accepted separately. These
are technical contract decisions under the existing A951 build approval, with
no new owner build question. This later response supersedes D123 only for these
two submitted artifacts; its staff-v1 and other gate dispositions remain.

| Review material | Exact source and disposition |
| --- | --- |
| `waitron-a951-helper-v1`, `proposal-2026-10-23.1` | [Waitron `fc54735435bc88b5fe7ba376c074fe8010c63401`](https://github.com/clintongormley/waitron/blob/fc54735435bc88b5fe7ba376c074fe8010c63401/docs/superpowers/specs/2026-10-23-a951-local-helper-v1-proposal.md); SHA-256 `da433f66a7dcb835e99eeb4a7e5c6f01f2bc9c69db369c44a5131247a4ab008f`. Accepted for the local contract and fixture scope below. |
| `waitron-a951-routing-v1`, `proposal-2026-10-23.1` | [Waitron `2974b9a2fe5b8bb17fa744b84384226fcbba8a35`](https://github.com/clintongormley/waitron/blob/2974b9a2fe5b8bb17fa744b84384226fcbba8a35/docs/superpowers/specs/2026-10-23-a951-routing-v1-proposal.md); review SHA-256 `4f7c9d2e2648d9cc6e27fc858e724095501e1e9b70e1fb3591ab5dd52c80df7a`. Amendments required; this full proposal has no acceptance digest. |
| Empty production manifest, routing edition above | Accept the exact 83 ASCII bytes displayed in that proposal, with no final newline, and SHA-256 `271fefd892b2c0f10ffab42f8e4a832a163b244733285f08d5a0ea1dfab1b012`. This accepts no nonempty route schema or customer product. |

The full comparison pins are Cloud
`c0d0e800529ec6c1557fce9a4d68b9b43b7447dc` and Waitron's existing foundation
`72aed2e21705c9d02b6beda5ef248410ffc9b73a`. They identify actual source baselines,
not running helper/parser consumers. Neither contains an implementation of these
proposed artifacts. Before connecting implementations, record both resulting
consumer commits, the accepted artifact edition/digest and the allowed path in
Cloud's contract and Waitron's intake. Do not label the source comparison as an
interoperability receipt.

#### Helper checklist: accepted local choices

The following accepts every proposed helper topology and numerical choice as a
requirement to implement and test, not as measured host behaviour. All literal
identities, times, addresses, JSON responses and positive/adverse vectors in the
pinned proposal remain synthetic fixture values. They allocate no real host
identity, address, port, resource or authority.

| Checklist item | Cloud answer |
| --- | --- |
| Independent verifier, supervisor and caller trust | Yes. Keep application UID 991, verifier 992, separate staff/public workers 993/994 and the root helper with only `CAP_NET_ADMIN`; groups 9510/9512, socket and directory modes, fixed mounts and private state locations remain exactly as proposed. Accept the host network namespace, separate PID/mount namespaces, read-only image, private temporary filesystem and no user-namespace remapping. Authenticate service membership and process lifetime as well as peer credentials. The supervisor owns the socket and worker custody; the application cannot activate. The helper is trusted host-network code, not a sandbox against a malicious privileged helper. |
| Framing, operations and local records | Yes. Accept one `U32BE` length-prefixed UTF-8 request/response, mandatory request EOF, no ancillary input or second frame, exact closed schemas and the five fixed operations. Accept `H` as 32 lowercase hex characters, `D` as 64, `I` as 1–64 restricted ASCII characters, positive safe integers through `9007199254740991`, and the proposed timestamp rules. Accept all listed response enums/codes and literal vectors. No arbitrary command, path, PID, interface, route table or key input is added. |
| Byte, count and request-time bounds | Yes: request 1–16,384 bytes; response 1–8,192; 1,000 ms complete-request deadline; 2,000 ms effect/read-back; 500 ms response write. Accept two ordinary slots plus one removal slot, one serialized ordinary effect turn, ten ordinary requests/second with burst ten, depth six, 64 total members, arrays of 16 and strings of 1,024 bytes subject to narrower field limits. Removal uses the independent safety path. |
| State, generation and replay bounds | Yes: one candidate/peer/interface; 16 recorded network objects; eight cached complete replay results; 256 KiB journal and 64 KiB safety record. Accept the persisted random 128-bit ownership nonce, explicit first generation 1 and exactly-one generation advances naming verified predecessor removal. Keep each caller's durable high-water mark independently of cache eviction. Equal replay cannot renew time; unresolved effects block new ordinary mutations. An exhausted safe-integer counter cannot wrap or manufacture a new generation. |
| Owned namespace and network matrix | Yes to the proposed reserved interface, two nftables tables, routing table 51851, rule priority 31851 and route protocol 242. A reservation is not proof the resource is free or owned. Accept the exact IPv4 matrix: fixed outer UDP 51821 to gateway 51820; gateway TCP source ports 1024–65535 to staff 9443, independent public upstream 9444 or isolated probe 9445; only exact tracked reverse responses. No default/LAN/cross-venue/box-initiated route, NAT or global forwarding change is authorised. Accept MTU 1280, IPv6/mapped-family refusal, fragment/ICMP/unlisted-protocol refusal, tunnel-only listeners and both-family physical-port guards at the proposed hook priority -150. Foreign binds/addresses/rules must cause refusal without disturbing them. G7 must prove containment and path usability. |
| Clocks, scope floors and withdrawal | Yes to 600,000 ms maximum transport lifetime, 30,000 ms trusted wall-clock uncertainty subtracted from expiry, boot elapsed time including suspension, 5,000 ms authority/path observations and polling at most 1,000 ms apart. Accept independent 100 ms checks, supervisor plan observation within 100 ms and a 500 ms exact-plan acknowledgement bound. Kernel permission ends at least 1,000 ms before the effective deadline. Accept the 1,000 ms closure bound from acceptance of a complete authenticated withdrawal, and closure on a backward wall-clock movement exceeding 1,000 ms. Replays never extend deadlines. Keep the three appliance counters, local generations, per-caller sequences and each scope's stop/withdrawal floors distinct. |
| Proof mapping and recovery | Yes to immutable local references and independent verifier checking; no to treating their spelling or fixture digests as external proof. G1 must still define authenticated configuration, grant and establishment/recovery mappings; G2 must supply current A947 authority. Missing or unreadable established state, stale clocks, unaccepted gates and unknown custody remain closed. Only a separately accepted reconnect/recovery decision can clear a durable stop. G5 replacement remains closed; a changed candidate first needs verified retirement. |
| Removal and fault evidence | Yes to separate `observed_blocked`, `verified_removed`, `unknown` and `may_have_applied` outcomes, per-scope network state and separate listener-custody receipts. Removing `both` also removes probe; scoped removal preserves independently authorised scopes. A process exit, closed socket, command success or network rule is not listener closure. Custody remains unknown until its implementation is accepted and qualified. G7 must exercise helper/verifier/supervisor death and stall, suspend/reboot, expired clocks, partial persistence/effects, lost replies, resource collisions and concurrent foreign changes, removal during activation, and established-connection closure within the proposed bounds. |

The helper's local records do not accept an appliance wire format, gateway peer
registry provenance, issuer, machine-key encoding or A947 authority mapping.
Map real identities through those accepted adapters; never reinterpret their
bytes to fit `I` or replace a machine public key with a caller-chosen label.
The fixture address range is not Cloud's current address allocation.

For example, the helper's literal clock vector gives transport deadline
`100000 + (1590000 - 1000000 - 30000) = 660000` boot milliseconds. The earlier
5,000 ms authority/path limit gives 105000, so kernel permission ends at 104000
after the 1,000 ms closure reserve. This is arithmetic on a fixture, not a
measured kernel expiry receipt.

#### Routing checklist: agreed profile and two required amendments

Accept the empty-manifest literal comparison, closed extension rule and all
proposed parsing/forwarding choices as the profile for the revised artifact:
HTTP/1.1 only; original decrypted request bytes; identity-preserving target
validation; duplicate-header rejection before stripping; no body, credentials,
method override, upgrade, redirect, fallback or request reuse. Staff TLS remains
outside this parser. A fixture permission cannot be selected by a production
setting, request or environment variable.

Accept the proposed bounds explicitly: 5,000 ms TLS handshake, 5,000 ms complete
headers, 11,000 ms total socket lifetime shortened by binding expiry; 2,048-byte
request line, 1,024-byte target and header line, 8,192-byte complete header block,
32 header occurrences, method length 1–16 and header-name length 1–64. Accept at
most four unique ASCII-ordered query pairs, key length 1–32, value length 1–64,
and optional User-Agent length 1–256. Accept the specified ASCII alphabets,
refusal precedence, empty 400 response, exact authority mappings, two forwarded
headers and separate side-specific contexts. Every remaining literal fixture
number/identity and positive/adverse vector is accepted as a future test oracle,
subject to these two corrections:

1. **Use the helper's suspend-aware time basis for local contexts and request
   deadlines.** Retain `verifiedAtMonoMs` and `expiresAtMonoMs` as field names,
   but define their values as boot elapsed milliseconds including suspension.
   Add `boot:H` to both closed local context schemas. At dispatch, compare it
   with that side's current boot, check current connection/listener/generation
   and all deadlines again, and refuse if the clock cannot be trusted. These
   are local clock domains; never compare gateway and box boot IDs or elapsed
   numbers across hosts. Use fixture box boot `22222222222222222222222222222222`
   and gateway boot `33333333333333333333333333333333`. Add boot-change and
   suspend-across-expiry vectors: no handler/upstream call and closure after
   expiry. Keep the existing `now=2000` refusal at expiry. No timeout restarts
   after a suspend, retry, partial read or re-observation.
2. **Make the read-boundary vectors literal and unambiguous.** Replace the three
   concatenation-table rows with explicit byte constructions. One read
   `concat(P, 0x78)` and two reads `[P, 0x78]` have the same first-P verdict,
   including when the second read arrives before dispatch. One read
   `concat(P, P)` and two reads `[P, P]` never produce a second request. In the
   isolated fixture the handler runs once and the newly constructed upstream
   request is exactly the displayed positive upstream request; production
   calls no handler and returns `ROUTE_DENIED`. Discard suffixes without
   retaining an unbounded input chunk; do not forward their bytes.

Return a revised full routing artifact and its new digest with those schemas
and vectors before shared-parser implementation. The accepted empty manifest
bytes/digest need no change. Lane E records the response and revised artifact in
its intake; Lane G checks the returned corrections. G6/T13 diagnostic fields,
exports and flow-scoped A980/D101 acceptance remain separate requirements.

#### Current consumers and permitted next work

At the Cloud comparison pin, [the gateway manifest](../packages/remote-access/src/manifest.ts)
has one sequence, a `waitron-cloud-gateway` audience and one route port; its
addresses are restricted to `10.77.*`. [The renderer](../packages/remote-access/src/config.ts)
passes staff TLS through and forwards public HTTP through a loopback gate.
[That gate](../packages/remote-access/src/public-gate.ts) handles normalised Node
HTTP objects, issues a challenge cookie, admits `/public/availability` and uses
the staff hostname for upstream TLS. It supplies no independent mutual-TLS
customer context. These consumers are not implementations of either new profile.
Do not feed the new empty manifest into the old gateway verifier, map its one
sequence into an appliance counter or open port 9444 through the old staff route.

Eight existing manifest, renewal and public-gate cases pass with
`node --test packages/remote-access/test/manifest.test.ts
packages/remote-access/test/renewal.test.ts
packages/remote-access/test/public-gate.test.ts`. They verify existing consumers;
no proposed helper, kernel rules, raw parser or mutual-TLS interoperability was
run. Literal source hashes, manifest bytes and fixture arithmetic were checked
separately. Local Docker remains unavailable until 3 November.

The allowed next work is Lane E's recorded helper acceptance, focused T3 plan
amendment and isolated helper implementation, plus the two routing corrections.
G1 appliance proofs, G2/A947 authority, G3 client policy, G4 independent upstream,
G5 moves, G6 diagnostics/privacy and G7 executable/host/device receipts remain
required for their affected paths. Keep real admission closed, production routes
empty and `.local` independent. Nothing here enables publication, customer
authentication, payments, writer activation, fiscal or recovery authority, a
Cloud deployment, or a provider/host operation.

### A951 appliance response, 2026-10-23 (D132)

You need an agreed appliance protocol before a signed configuration can drive the
helper. **Amendments required:** the proposal supplies the requested separation
of content, transport and recovery, but its approval and trust-provisioning
mappings are still explicitly unresolved. The choices agreed below are the
profile for a revised artifact, not acceptance of this complete edition or
permission to connect real consumers. No new owner build question is needed.

Reviewed artifact: `waitron-a951-appliance-v1`, `proposal-2026-10-23.1`, at
[Waitron `c962f4e1c31cc6b325e41bc57ac3dd47306e073b`](https://github.com/clintongormley/waitron/blob/c962f4e1c31cc6b325e41bc57ac3dd47306e073b/docs/superpowers/specs/2026-10-23-a951-appliance-v1-proposal.md).
Its normative review-content SHA-256 is
`fede39bb64077167f145c942cc63599526ab48fae0274e4cc0b8a4e6efcca728`, using
its exact BEGIN/END boundary. Its complete publication SHA-256 is
`f97dbc1864e37911ecb9d16dd87b436d729fd43bbef220633c3b09cae7c93fb0`.
Neither is an acceptance digest. Accepted appliance digest: **NONE**; accepted
Waitron executable consumer: **NONE**; accepted Cloud executable consumer:
**NONE**; qualified runtime pair: **NONE**.

Full source comparison pins are Cloud
`1dc34b2e460ffcbf110fd11c9768d68a8704c0e9` and Waitron foundation
`72aed2e21705c9d02b6beda5ef248410ffc9b73a`. These identify existing code,
not implementations of the proposed actions. The Cloud machine verifier's
closed action list does not include any `appliance-*` action. Its 12,000-character
payload cap, 4,096-code-unit lease/body caps, machine signature and control lease
remain compatibility constraints; the proposal adds stricter appliance byte
checks without enlarging those existing limits. The gateway manifest still has
its own audience, sequence and address model. Do not feed appliance content into
that verifier or reinterpret an installation revision as a content/grant counter.

#### Appliance checklist: Cloud's item-by-item answer

| Proposal checklist item | Disposition and next action |
| --- | --- |
| Exact artifact, bounds, vectors and consumer pins | Return a revised edition after the amendments below. Agree the closed canonical encoding, all seven named POST actions, request/response/grant/trust domains and purpose-separated Ed25519 keys as the proposed profile. Agree its three independent installation/content/grant counters, separate request/report/trust/epoch floors, same-content renewal and certificate-specific projection. Preserve staff-v1 bytes, test-only scope and limits. No complete artifact or executable pair is accepted yet. |
| Before T1 codec code | Agree the fixed single-endpoint/cell/gateway/placement topology, exact content and binding types, UUID-to-32-hex node conversion when authenticated, SPKI-derived machine identity, local-only private keys and refused moves/replacements. Resolve the actual registration-to-local-node record, Permit approval channel, peer-registry provenance and issuer custody in the mapping amendment below before affected adapters. A matching spelling or machine proof alone is insufficient. |
| Before T2 state code | Agree HIGH WATER recovery as a closed-state operation that preserves every authenticated surviving maximum and complete trust-key history. Agree permanent retired/revoked-key records, refusal when complete evidence is lost, no missing-file bootstrap, and separate lasting stops and temporary closure. Return the exact helper/safety amendment below; no recovery result or higher counter clears a local stop. Preserve archive exclusions and independent ordinary local CA recovery. |
| Before T5 reconciliation code | Agree the eight-result request/report caches with independent permanent floors, one durable latest-fetch slot, exact predecessor supersession, signed status results, unknown rather than absent after eviction, and save-before-effect/report order. Use short control/apply locks; no network/helper wait inside them. Add the stated failing/passing/guard-removal cases, including stale replies, stop/reconnect races, recovery-history loss and equal-content CSR preservation. The expanded fixture corpus below must make these obligations executable. |
| Separate helper and routing agreements | Correct the proposal's blanket statement that helper acceptance remains open. D130 accepted the exact helper engineering profile for isolated T3 implementation after E's matching acceptance and plan amendment. It did not accept the new appliance-to-helper mappings here. D130 also accepted the 83-byte empty manifest; full routing still needs its two returned amendments. Neither acceptance changes silently through this appliance document. |
| G2 through G7 and processing gates | Keep the actual A947 current-authority mapping and withdrawal rules, G3 staff client policy, G4 independent public-upstream issuer/mTLS/exchange, G5 movement/replacement, G6 parser/diagnostic/privacy and G7 executable/host/device/origin evidence open for their affected paths. Keep A980/D101 processing/access/destination/retention agreements open, including staff metadata. A lifecycle report is no permission to export it. |
| Allowed present scope | Documentation revisions and already authorised isolated foundation fixtures with explicit injected policy only. Keep real admission closed, production customer routes empty and `.local` independent. D130's separately accepted isolated helper work retains its own scope. No customer adapter, deployment, provider/host operation, publication/pause control, move, replacement or fiscal change is authorised here. Preserve historical spec/plan bodies and record focused amendments through E's driver. |

Agree every numerical bound in the proposal's section 6 as a requirement for the
revised fixture profile, with no measured runtime claim: 16,384-byte outer
request; 12,000-character payload; 4,096-code-unit lease/body and 4,096-byte body;
32,768-byte response, 16,384-byte decoded payload, 4,096-byte content/trust and
2,048-byte grant; depth 12, 256 members, arrays 16 with the stated exceptions,
1,024-byte ordinary strings; eight request results, eight report results, one
pending report, 256 KiB journal and 64 KiB safety. Agree the 5,000/10,000/5,000 ms
connect/complete-response/request-read deadlines, 60/IP and 30/installation per
minute limits, local ten/minute burst two and one in flight. These are bounds,
not a promise that every maximally populated nested object fits; refuse the
complete escaped envelope when any enclosing cap is exceeded.

Agree 60,000 ms healthy refresh plus 0–10,000 ms jitter; retry base
`min(60000,5000*2^min(attempt,4))`, 0–1,000 ms jitter, integer Retry-After 5–60
seconds, maximum total delay 61,000 ms and attempt saturation 16. Agree the
600,000 ms grant/overlap bounds, 30,000 ms wall uncertainty, 1,000 ms backward
clock/closure/reserve bounds, 5,000 ms observations, 1,000 ms polling,
100 ms independent checks and 1,000/2,000/500 ms helper deadlines. Agree section
3's 86,400,000 ms trust lifetime, 2,592,000,000 ms key validity, eight bundle
entries, two active keys per purpose and 256 lifetime key-history entries;
agree section 8's 300,000 ms one-use Permit lifetime. Exhaustion refuses rather
than evicts safety history. Trusted-time and host performance remain G7 inputs.

#### Required revisions before appliance acceptance

1. **Name the real approval and provisioning consumers.** Add a mapping table
   for each establish/recover/reconnect approval: the current authenticated local
   actor check, Cloud venue/installation permission check, trusted transport of
   the decision, one-use decision storage, exact nonce/expiry binding and
   revocation/race check at consumption. Cite both full source pins and the
   relevant function/path, or mark a missing consumer as a named implementation
   dependency. Registration or a caller-supplied `localApprovalRef` grants no
   reconnect/recovery permission. Separately name who provisions and updates the
   origin/root policy and fixed peer registry, how the authenticated registration
   binds local venue/node/endpoint and how each response/grant/recovery private
   key is kept separate from the root, machine, lease and certificate keys.
   Return exact local records and positive/wrong-actor/wrong-binding vectors.
   Do not invent a new UI or reuse a current endpoint without that agreement.
2. **Amend helper custody and safety explicitly.** Publish a separately versioned
   mapping amendment linked to D130's accepted helper digest. Specify the
   verifier's production of closure-kind/cause records and complete trust
   history, their root-owned storage and integrity checks, the helper's checks
   before clearing a temporary closure, and how a latched stop consumes the
   exact reconnect decision. Define the all-store save/crash reconciliation
   order and demonstrate that the maximum permitted history plus every other
   safety field fits each 64 KiB safety cap; otherwise refuse before growing
   state and return an explicit amended bound for agreement. An intact reboot
   may revalidate only with complete consistent state, fresh boot-bound
   grant/time/G2/custody evidence and no latched stop. Damaged state takes the
   separate recovery path; no counter increase substitutes for either proof.
3. **Return a complete byte corpus.** Keep the printed B0/C0/Q0 and rejection
   oracles, but add fully expanded machine, response, nested grant, root Trust,
   Permit/result, Report and status fixtures with explicit test-only keys,
   canonical bytes, hashes and signatures. Label synthetic-verifier fixtures
   separately. Include equal-content renewal without CSR replacement, a signed
   same-revision conflict, lost/expired fetch supersession, report eviction,
   history union/reintroduction refusal, total-evidence loss and stop racing
   reconnect. Both codecs must consume the same corpus at recorded executable
   commits before a shared adapter is qualified. Templates with substituted
   symbols and M0's deliberately invalid empty lease do not prove that exchange.
4. **Carry the current agreement and owner direction forward.** Correct the
   helper/routing dispositions as above and name the exact amended plan tasks
   T1/T2/T5. Keep endpoint ID and actual current-authority target distinct. G2
   reconciliation must use the owner's latest A1018 direction: after takeover,
   M2 handles all AEAT communication, including returned M1 fiscal records and
   outcomes. This appliance response implements no filing rule; D133 owns the
   canonical handover correction after E publishes its revision. Do not take
   authority or filing permission from the earlier D122 predecessor holds.

The six printed canonical JSON literals, the duplicate-key rejection example,
both document digests and the fixture clock arithmetic can be checked without
an appliance implementation. Existing installation-proof and remote-access
checks exercise their existing consumers only. No proposed codec, signature
exchange, helper, kernel guard, approval channel or recovery protocol has been
run or qualified by this response. Lane E returns the revised artifact/digest
and focused plan/intake amendments; Lane G records its disposition and resulting
full consumer pins before the affected adapters. Lane D retains deployment/D88.

## Exchanges to implement

### Agreed connection journey

1. You open Cloud services while signed into the local Waitron administrator account.
2. Waitron creates a short-lived connection request tied to that installation.
3. Open Cloud from the box and sign in if asked. Cloud accepts
   `/connect#request=<uuid>&code=<eight digits>` and removes the fragment from the
   address as the page opens. The code stays in that tab through sign-in. After
   Cloud finds an eligible business, it checks the code once and shows the venue.
   Choose the business if asked and approve the venue. With a request-only link,
   enter the code shown on the box. If Cloud refuses the code, you can retry it
   by hand. If you reload the connection or sign-in page, Cloud keeps the request
   and asks you to enter the code shown on the box. Open the box’s link again if
   you leave sign-in to create an account or reset your password.
4. The local server retrieves the approval through an outbound connection and completes
   registration. Cloud does not need an inbound route to the venue for this exchange.
5. Waitron shows remote-access and backup setup separately. Registration alone does
   not imply either service is ready.

Both approvals must refer to the same request. Expired or replayed approvals are
rejected. If a reply is lost, retrying must return the existing registration rather
than create another. The Cloud proof encoding and durable exchange now follow the
[pairing contract](superpowers/specs/2026-09-23-venue-pairing-design.md). The local
administrator adapter and real two-installation journey follow next. Until that adapter
lands, the local half is asserted by the installation signature; Cloud does not independently
verify a local administrator role. Public deployment remains gated on the complete flow.

### Operation boundaries

These are logical operations, not final HTTP paths. Version the wire contract
independently of the application release and reject unsupported capabilities before
changing either side. Each mutation carries an operation id scoped to its actor and
venue. Retrying the same request returns its recorded result; reusing the id for a
different request is rejected. Resume after failure from recorded progress.

| Operation | Input and authority | Result and responsibility |
| --- | --- | --- |
| Connect installation | Local venue identity, installation public identity, environment, supported contract version and both bound approvals | Cloud records the venue link and installation once. Return an operation id and service setup status. An existing link to another organisation is a conflict, not an implicit transfer. |
| Fetch service configuration | Authenticated active installation and its last applied configuration revision | Cloud returns its own venue/cell assignment, public and staff names, WireGuard peer configuration and permitted service capabilities. Waitron applies a revision and reports success or an actionable failure. Private keys should be generated at the endpoint that uses them. |
| Obtain storage access | Authenticated installation, venue and requested upload capability | Cloud supplies bounded access to the assigned storage location. Restore read access and snapshot deletion require separate authority. Direct uploads remain independent of gateway availability. |
| Report service status | Authenticated installation, configuration revision, observation time and progress | Cloud records tunnel state, backup progress and errors with a receive time. A stale report becomes unknown/out of date, not healthy. Scope usage reports to this installation and venue. |
| Publish recovery point | Upload completion, object identity, digest/size, capture time, backup kind, source identity, format/module versions and key-version references | Cloud verifies storage completion and records an immutable catalogue entry bound to the authenticated venue. An upload report alone does not make it a verified recovery point. |
| Start replacement | Authorised account, venue, planned/failure mode, selected continuous generation or snapshot and replacement installation identity | Cloud records one active replacement operation per venue and gives the replacement limited restore access. Return the recovery timestamp and progress; do not route traffic or activate trading yet. |
| Complete replacement | Waitron restore/compatibility results and activation evidence, with the required owner confirmations | Waitron applies its recovery rules. Cloud coordinates old-credential retirement and routing, recording each step. After an uncertain reply, query operation state before retrying activation. |
| Revoke installation | Authorised account, target installation and reason | Cloud withdraws its service permissions and reports enforcement progress. Define expiry and active-session behaviour for each credential type; do not promise instantaneous revocation of all provider credentials. Local offline trading is unaffected by this operation alone. |

The registration response must distinguish a linked venue from a ready service.
Remote access, continuous backup and retained snapshots each have their own setup
and health state. A failed backup setup must not be displayed as a working backup
because the tunnel connected successfully.

For a current Test Cloud installation, the monitor sets `remote_access` to `ready`
when the public and staff routes both have fresh successful checks and valid certificates.
The monitor switches between `provisioning` and `ready`. It returns the service to
`provisioning` when the evidence stops qualifying or Cloud detects a moved custom DNS record.
The configuration revision stays the same. Waitron reads the new service state on refresh.

The account process checks the public menu at startup, then again a minute after each
round of checks ends. With the
pilot settings it checks the configured venue. With the ordinary customer menu
settings it checks each venue placed in either cell, one after another, and an
error for one venue does not stop the rest. It must reach the guest gateway over
trusted HTTPS. It checks the current menu with HEAD and follows one menu redirect on the same
host. A published menu that returns HTML qualifies the service as `ready` for
dish sharing. A failed check returns it to `provisioning`. A sharing block
returns it to `provisioning` on the next check.
A busy reply (HTTP 429) leaves the last state in place. The account still shows
staff access as pending. The box picks up guest readiness on its usual
configuration refresh at the same revision.

Run one account process. To withdraw the pilot, close the
production guest gateway switch while the account process is still checking
the menu. Confirm the remote service has returned to `provisioning` before
removing the pilot settings. Before removing the ordinary customer menu
settings, stop the guest gateway and confirm the same for each venue.

## Data and secrets crossing the boundary

| Item | Contract |
| --- | --- |
| Continuous replica | Waitron writes the Litestream replica directly to its assigned object-store scope. Cloud verifies Waitron's signed pointer and freezes that generation for recovery. Its `writtenAt` is the recoverable time; Cloud does not invent a time from an upload. The local SeaweedFS proof covers exact prefix isolation and recovery, while the selected production provider still needs the same conditional-write and recovery checks. |
| Retained snapshot | Waitron creates a consistent, independently recoverable artifact using its manifest and module contributions. Cloud retains, catalogues and verifies it under the agreed daily/monthly policy. Do not expose a raw SQLite file as a complete server backup unless all required state is accounted for. |
| Configuration and module-owned state | Waitron declares the exact captured contents and missing-optional-file rules. The current archive captures `backup.env` when present, sealed to the venue's master key, which Cloud does not hold. The module selection is in the database copy, which Cloud's key opens. Managed archive restore discards `backup.env`, because a replacement must not resume the source destination. |
| Backup decryption and application vault keys | Cloud-managed recovery delivers only the required backup-key version to the authorised target. The encrypted Waitron state currently carries `secrets.env`, which holds the application vault key. It is sealed to the venue's master key, so Cloud's backup key alone does not open it. The version 3 local receipt proves that this file does not contain the backup recovery key and that the vault state survives both restore paths. Preserve customer-managed archive key custody. |
| Machine and TLS keys | Issue fresh Cloud installation credentials. `cloud/connection.json` and the separate `cloud/staff.*` certificate files stay outside both the required and optional archive state. The local CA and server keys under `tls/` remain part of Waitron's recovery state; they are not the Cloud staff TLS key. |

Waitron's current [state-secret list](https://github.com/clintongormley/waitron/blob/005f791c239aae9ac21cb5a8f52895c604889611/apps/server/src/state-secrets.ts)
includes the application vault key, trading identity and local TLS CA/leaf files. Its
[optional-state list](https://github.com/clintongormley/waitron/blob/005f791c239aae9ac21cb5a8f52895c604889611/apps/server/src/backup-optional-state.ts)
includes backup settings. The managed restore consumer removes those settings before
placement. Cloud machine authority and staff TLS files are not members of either list.

The current stream and archive consumers both recover the source local node identity.
Waitron's restore hooks then mint the fresh fiscal series and chain required by that
recovery. This supersedes the older design split that expected a stream restore to
claim a new local node. Cloud still registers the replacement as a new installation
with a new machine key and tunnel key. A Cloud installation identity is not a Waitron
node identity, and neither one authorises trading by itself.

The version 3 managed-recovery receipt tests these boundaries with real Waitron
consumers. It restores an older key-version snapshot after rotation, compares the
application vault state byte for byte, proves both recovered local node IDs, and
checks that the replacement does not inherit `backup.env`, Cloud machine authority
or staff TLS material. The replacement then registers with a fresh installation and
machine public key.

### The mark in each backup

Each backup holds `backup-mark.json`, a checksum of every other entry except `restore-key.json`. Only the venue's master key, or a
backup key made from it, can make the mark. Cloud passes the mark and the entries it covers on unchanged and in the same order; otherwise
the box refuses the backup. So restoring a Cloud copy also needs the venue's master key: it checks the mark and opens
the sealed files. A backup key made from it can check the mark but cannot open them. Cloud cannot
test whether the mark matches: a checked copy is not proof that nobody changed it. Of the mark, Cloud's checker tests only that there is
exactly one and that it is well formed. Build it from a Waitron version that knows the mark, or it refuses every copy that has one.
The continuous replica has no mark. Source: Waitron [#7016](https://github.com/clintongormley/waitron/pull/7016),
`apps/server/src/backup-mark.ts`.

Cloud must never choose, hold or hand over a box's own backup key: whoever has it can make a mark that the box accepts. The backup keys
and key versions that this contract says Cloud holds or delivers are Cloud's own.

The `backup-stream-configure` reply supplies storage credentials and omits `recoveryKey`.
For a temporary session the bucket also carries `sessionToken` and `expiresAt` (UTC).
Repeat the signed configuration request with the original revision, node and signer
to renew while the setup revision is unchanged. After a conflict, fetch the
current setup revision and sign a new request with that revision. If another
service changed the revision, Cloud refreshes the same managed live copy for
the same installation, node and signer. It advances the setup and live copy
revisions together. If the reply was lost, signing with the resulting current
revision renews access without advancing it again. A stale revision cannot renew access.

On a test venue with temporary writer access, a replacement can sign
`backup-stream-configure` with its current revision once it owns the backup
location. It must keep the original node ID and pointer signing key. During
the 16 minutes after the last writer's installation was retired, Cloud replies
503 `temporarily_unavailable` with `Retry-After: 60`. The saved writer and the new grant must
both come from the temporary issuer (`writer:<venueId>`). The grant must include
a session token. A persistent writer or a different node or signer returns
409 `conflict`. Until configuration succeeds, new sales on the replacement
have no live upload and the old live copy is unavailable for recovery.
Afterwards the last signed copy can be offered with its upload time, even
if a scheduled copy is newer. Configuration preserves the last confirmed copy
and advances the replacement's revision once, even for simultaneous retries.
See the [local replacement tests](../packages/backups/test/venue-service-replacement.test.ts).
They use simulated temporary access and check the saved copy and the next
observation. They do not check the ordering of copies offered for recovery. Test Cloud's persistent keys do not qualify.

The live copy uses the box’s master key. Neither configuration nor live recovery opens the snapshot key.
The live recovery kit carries its own
read-only session in the bucket. The local fixed-key client omits both fields.

The box signs the live copy’s pointer with its node key. When the pointer includes
`recovery`, Cloud checks its signer against the registered public key and checks the
format of the key number and master key ID. It still accepts older signed pointers
without these fields. See [managed-streams.ts](../packages/backups/src/managed-streams.ts).

The live recovery kit omits the snapshot recovery key. Only the snapshot grant
provides that key. The Waitron restore command takes the storage location
and credentials separately and needs the restaurant’s master key
(Waitron `apps/server/src/restore-command.ts`, `runBucketRestore`).

### Choosing a checked snapshot on the box

In customer mode, a restaurant owner can approve a version-2 request for a
Live or Preparation restaurant. Trial mode limits recovery to test restaurants.
For the box to choose a checked copy, the portal sends
`source: "snapshot"` and `venueId`. A named `pointId` approval still starts with
that snapshot selected, so the existing portal and rehearsal can keep using `info`.
Use a box with the snapshot chooser and support for the backup’s environment.

Send `POST /api/recovery/points` and `POST /api/recovery/select` with the same
version-2 envelope and rate limits as `info`. Sign the tuple
`["waitron-cloud-recovery-v2", origin, requestId, action, value, targetDigest, timeMs]`
with the key from the request. Use an empty value for `points` and a copy ID for
`select`. `points` returns `version`, `venueId`, `operationExpiresAt` and
`points`. Each entry has the same fields as `info.point`. Cloud returns only
available snapshots from the approved venue whose current check the box can take.
The first entry is the newest. The list has at most 50 entries and the
JSON reply fits in 65,536 UTF-8 bytes.

The box can take a check when its target has every module in the checker's target,
each with the same or a higher `schema`. Where `schema` is the same,
`migrationDigest` and `policyDigest` must match. `packageVersion`, `requires`,
`migrationTable` and `semanticsVersion` must always match. The two `runtime`
values are not compared. Waitron applies the same rule to the reply in
`apps/server/src/cloud-recovery-v2.ts`; change both together. An older box, a box
without one of the modules and a box with changed migrations are offered nothing:
the list is empty, `select` returns `400 invalid_input` and a named approval
returns `400 unverified`.

The box always signs with the digest of its own target. In `info`, `select` and
`read`, `verification.target` and `verification.policyDigest` are the checker's.

`select` returns the full `info` reply, including the point and its check.
Save them together and show the returned copy for confirmation before starting
the restore, including when it differs from a copy originally named in Cloud.
Repeat the same selection after a lost reply. If
`select` returns `400 invalid_input`, refresh the list and let the person
choose again. Choosing the same copy before download can pick up a newer
successful check for that copy. The first admitted `read`
fixes the check used for that copy until the box chooses another copy. Choosing
the first copy again picks up its newest successful check. An accepted `restored`
fixes both the copy and its check. The box can choose
another copy after a `read`, until Cloud accepts `restored`; a different choice
then gets `409 conflict`. Choosing another copy does not change
`operationExpiresAt`. The earlier copy's `read` and `restored` then get
`401 invalid_proof`, including a `read` still waiting for storage access when the
choice changes. These two proofs sign the archive digest, not the copy ID. If two
copies hold identical bytes, a `restored` signed for one is accepted for the
other, and a new `read` returns the chosen one. Storage access already issued for
the earlier copy can last up to 15 minutes, and data already downloaded cannot be
recalled.
A later pass for the same copy leaves the saved check in place. Cloud checks that
the copy's details still match and that the box can take both the saved and current
checks. A failed or missing copy remains unavailable. If that same copy passes
again while the recovery is open, a compatible box can resume it.
Close returns the closed
operation even if the copy failed its latest check. A closed operation omits a
pending replacement from Close and inspection replies (`replacement: null`).
If the copy no longer qualifies, Close also returns `replacement: null` for a
completed replacement. A null result alone cannot tell you whether the box was
replaced. If a replacement was prepared and the copy no longer qualifies,
inspection returns `410 unavailable` even after Close succeeds.

Continue to sign the archive digest for `read` and `restored` after selection.
If `info` or `read` returns `400 unverified` before a read of the selected copy
was admitted, select the copy again. After an admitted read, you can wait for
another compatible pass or close the request and start another. Until Cloud
accepts `restored`, you can also choose another copy.

`points` and `select` return `409 approval_required` for an authenticated
request awaiting owner approval, or `410 unavailable` when it expires or
closes. An approved request without a selection returns `409 selection_required`
on `info` or `read` signed with an empty value. A `restored` report before
selection returns `401 invalid_proof`. If the approving sign-in has
ended, `select` returns `403 proof_required`. Approve the same operation
again with fresh proof before retrying. During the rollout, inspect the existing
request to see its current choice before repeating a named approval. A named
approval for a different copy returns `409 conflict`. So after the box changes
copy, repeating an approval that named the earlier copy returns `409 conflict`,
while repeating an approval of the venue alone succeeds and keeps the box's
choice. A new compatible pass for the same copy does not require fresh approval.

### External vault archive compatibility dependency

No archive extension is needed for the current managed path because its encrypted
Waitron state contains the application vault key. A future hosted target that keeps
that key in an external secrets service needs the named `external-vault-archive-v2`
compatibility dependency before it can capture or restore an archive safely:

1. Waitron versions the manifest and marks `secrets.env` as externally supplied.
   The manifest carries only an opaque key reference and binding metadata, never key
   bytes or provider credentials.
2. Capture refuses an archive that both embeds `secrets.env` and declares it external.
   Restore refuses an external declaration unless its resolver supplies the exact
   venue-bound key before any database or identity placement.
3. Cloud authorises delivery separately from archive decryption, rewraps the vault key
   for the target installation and records the referenced version. Source Cloud
   machine credentials and staff TLS keys remain excluded.
4. Waitron keeps version 1 archives readable through their existing bundled-secret
   path. An on-premises archive moves to an external-key target only through an
   explicit re-encryption operation; ordinary download is not that operation.

`BackupManifest` v1 has no external-secret declaration. Do not infer one from a hosting
location or omit `secrets.env` without the versioned contract above.

## Recovery, verification and failure handling

Normal recovery selects the latest recoverable continuous state. A retained snapshot
recovers to its own capture time; it is not advanced by applying the stream afterwards.
Waitron validates compatibility and required secrets before changing the target,
then performs the migrations and module hooks appropriate to that restore path.
Inspection of an older recovery point must not roll back a live ledger.

For planned replacement, stop writes and confirm the final recoverable state reaches
the replacement before activation. For failure recovery, show the recovery timestamp
and obtain the existing confirmations about the old server and any other local
candidate primary. Interrupted activation needs reconciliation, not a second promotion.
Only move the public/staff routes after the new target is ready under Waitron's rules.

A verification record names the exact artifact/generation, digest where applicable,
key versions, verifier version, time and outcome. File presence or a matching digest
is insufficient to claim a successful restore. Define an isolated restore check
through Waitron's validation code; it must not activate a primary, contact fiscal or
payment services, or send customer notifications. The full replacement test separately
proves authorised activation. Until the required check passes, report verification
as pending or failed and preserve the previously verified snapshot.

The approved [non-activating verification design](superpowers/specs/2026-10-18-backup-verification-without-fiscal-authority.md)
defines a separate Waitron-owned data restore check when ordinary restore hooks
require fiscal activation authority. Waitron A850 landed in
[#1939](https://github.com/clintongormley/waitron/pull/1939) at
`5516dd57e9ae4c52e1a68f35f1e1860ff00e2faa`. Follow the
[Cloud implementation plan](superpowers/plans/2026-10-21-cloud-backup-verification.md)
for result admission, catalogue qualification and version-bound recovery.
The current local Cloud candidate pins the compatible A1004 revision
`ec91a9e34d2daba146f4ee61850ea4136ad5cfb7`. Genuine capture, signed publication,
strict module verification and committed admission pass together with no continuous
source. Worker threads remain denied. The same local scenario now uses the actual
pinned compiled v2 client for owner approval, target delivery and independent
archive checks before staging. Ordinary restore refuses absent fiscal authority;
it reports no restored state or replacement and leaves no first-start marker.
The same scenario returns the independently delivered archive to the existing
authorised disposable Waitron fixture, which completes ordinary recovery with
separate fiscal authority. The complete version 2 receipt retains both that
success and the primary client's unchanged refusal. All eleven same-run verifier
controls and confirmed cleanup are required before certification. This local proof
does not qualify a published image or permit Cloud activation. Keep the
affected snapshots unavailable until the implementation and evidence gates pass;
fiscal activation authority remains unchanged.

Automatic expiry keeps the last verified snapshot while the backup subscription is
active. Cleanup must recheck protection when deleting and tolerate concurrent new
snapshots or verification failures. Key deletion must respect the same retained
dependencies. An owner's deletion of chosen backups is
[built on Cloud's server](authenticated-captures.md#delete-the-copies-an-owner-orders) and on the venue's Backups page,
which offers it only once [deletion is switched on](authenticated-captures.md#switch-deletion-on-in-a-running-cloud), or with stand-in storage.
Cancellation policies remain open.

## First implementation slice and acceptance checks

Start with registration state and the approval exchange using two isolated test
installations. Define the proof format and first-contact trust in that slice before
adding public endpoints. Build durable operations, scoped identity checks and
configuration revisions before provisioning real customer services.
The [registration implementation plan](registration-implementation-plan.md) orders
that work and identifies which identity components can be reused.

Use failing behavioural tests first. The initial slice must prove:

- Missing, expired, replayed or mismatched approval cannot link an installation.
- Retrying after a lost reply returns the same link; concurrent requests cannot
  create duplicate links or move a venue between organisations.
- One installation cannot fetch another venue's configuration or credentials.
- Revocation prevents new service grants; replacement credentials do not activate
  Waitron or silently revive the old installation.

Then implement the gateway and backup exchanges against the agreed Spain/AWS target.
Prove both restore paths, missing continuous data, key rotation with an older snapshot,
failed verification, interrupted cleanup, gateway loss and a returning old server.
The integration with Waitron's SQLite capture/restore interfaces and source-side
networking work belong in Waitron;
do not replace them with a Cloud-only implementation of the engine.

## Staff certificate exchange, version 1

Cloud's reconciler uses the database exchange as its only staff certificate path.
Its configuration names cells and a private public-key directory, never staff
files or a per-venue certificate list. Public keys are worker-owned; the box's
staff private key stays on the box.


You can send a staff CSR to Cloud without sharing the appliance's TLS private key.
Set `CLOUD_STAFF_CERTIFICATES=1` and configure the installation issuer and the
reconciler. For a production installation, the account server also requires it to
belong to the configured guest-menu pilot and hold its current placement in the
configured production tunnel cell. With the ordinary customer menu settings, each
installation instead needs a venue allowed a customer menu, placed in the matching
cell. The exchange accepts only the staff hostname
Cloud assigned to that placement. With the ordinary customer menu settings, the
portal refuses a new staff address of the owner's own. One saved while those settings
were on shows in the portal only: the box, its certificate and the gateway keep the
assigned one. Before rollout, configure the cell's worker
with ACME and DNS authorization for that name and qualify the gateway's trust
of public roots with the paired box check.

The [named preproduction box](#box-tunnel-key-submission) uses this exchange for
the certificate on its private menu listener. The exchange uses the existing
test-installation rules, so confirm that the account has only the one test
placement and that it uses its assigned hostname before enabling the check.
Keep `GATEWAY_PRODUCTION_STAFF` unset on this pilot’s gateway to refuse public staff connections.

To withdraw the pilot, revoke its installation before removing the pilot settings.
Revocation ends the installation's Cloud access, including its guest menu.
Removing the pilot settings closes the signed exchange for production installations.
The reconciler can still renew an already admitted request while its installation
and placement remain current.
Both endpoints use the existing `waitron-cloud-machine-v1` signed envelope and a
current control lease. POST to `/api/installations/staff-certificate-submit` or
`/api/installations/staff-certificate-status`; the signed action is the final path
segment. Browser Origin headers are refused. Use HTTPS outside the loopback proof.
The existing 60-second proof window, one-hour lease, bounded body and per-IP and
per-installation limits apply. No provider credential or filesystem path is accepted.

For submit, use a durable UUID as the envelope's operation ID and sign this exact
JSON body (the envelope carries its JSON encoding as a string):

```json
{
  "version": 1,
  "hostname": "staff-v-00000000-0000-4000-8000-000000000001.example.test",
  "revision": 2,
  "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n",
  "previousRequestId": null
}
```

Take hostname from the `remote_access` service’s `configuration.staffHostname` and
revision from the current signed installation configuration reply. The stored
assigned name stays the same across cell moves; a custom name is returned once
selected. With the ordinary customer menu settings, Cloud saves the assigned staff
name instead. A custom name saved before those settings were on is still returned, and
that venue's guest menu stays closed, until Cloud next saves that box's remote settings.
The owner can do that by pressing **Stop using [domain]** under **Staff** in
the portal and confirming; saving a guest address does it too. Generate the
CSR with Waitron's `waitron-cloud-certificate csr STATE_DIR HOSTNAME FILE` command. Its
signature, RSA key size and single exact hostname must pass the existing Cloud CSR
checks. Keep the full submit body and operation ID until you know the result. After
a lost reply, sign that same body and ID with a fresh proof timestamp and live lease.
This does not create another request or restart issuance. The reply reflects the
current state, so a retry may already contain the finished chain.

Cloud keeps one request row per installation. For a later request, set
`previousRequestId` to the ID you are replacing and choose a new operation ID.
Only one concurrent replacement wins. Reusing the current ID with different input, colliding with another installation's
current ID, sending an old predecessor, or reading a superseded ID returns HTTP 409
`conflict`. Always generate a fresh UUID for new work. Cloud keeps no historical
ID ledger: deliberately reusing a superseded ID with the current predecessor is
a new request, and the retained chain must still match its current CSR key. A retry
of a superseded submission cannot restore it. Keep the old installed chain while a
new request is pending; Cloud also retains its previous chain internally until a
validated replacement commits, but does not return it for the new request.

For status, sign `{"version":1,"requestId":"<submission UUID>"}` with a fresh
operation ID. Both actions return this shape, with `certificate` present only when
state is `ready`:

```json
{
  "version": 1,
  "installationId": "00000000-0000-4000-8000-000000000002",
  "requestId": "00000000-0000-4000-8000-000000000003",
  "hostname": "staff-v-00000000-0000-4000-8000-000000000001.example.test",
  "revision": 2,
  "csrDigest": "<SHA-256 hex of the submitted PEM bytes>",
  "state": "ready",
  "certificate": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"
}
```

If the appliance has lost its request ID, sign `{"version":1,"requestId":null}`
with a fresh operation ID on the same status action. Discovery returns the current
assigned hostname and configuration revision, plus the stored request, if any:

```json
{
  "version": 1,
  "installationId": "00000000-0000-4000-8000-000000000002",
  "hostname": "staff-v-00000000-0000-4000-8000-000000000001.example.test",
  "revision": 3,
  "request": {
    "requestId": "00000000-0000-4000-8000-000000000003",
    "hostname": "staff-v-00000000-0000-4000-8000-000000000001.example.test",
    "revision": 2,
    "csrDigest": "<SHA-256 hex of the stored PEM bytes>"
  }
}
```

With no stored request, `request` is `null`. Discovery includes a stale request's
original hostname and revision so you can name its exact predecessor when
submitting a replacement. It returns no CSR or certificate and creates no work.
A status read with a known UUID still requires a current matching request before
returning its state or chain.

Every read checks the stored installation key, lease binding, revocation and
placement again. Known-ID reads and submissions also check the request hostname
and configuration revision. Another installation cannot read this
request even if it knows its ID. Invalid action-body fields are HTTP 400. Malformed or oversized signed envelopes,
bodies beyond the existing 4096-character signed-body limit, and invalid proofs or
leases are 401. If the envelope is too large, reduce it; renewing a lease cannot fix
its size. Revoked or unconfigured installations and production installations
outside the configured pilot scope receive 403. With the ordinary customer menu
settings, so does any installation outside the customer menu scope. Stale configuration is 409. Pending
includes work waiting, retrying or parked after the reconciler's eight failures.
Use operator reconciler status to distinguish these states; do not poll without a
backoff. A fresh predecessor-bound request can retry a parked target.

Before installing, the appliance must compare installation ID, request ID, hostname,
revision and CSR digest with its still-current local intent, then use the existing
`waitron-cloud-certificate install` command. That command checks hostname, validity and
private-key matching and atomically replaces its certificate file. It does not
establish trust in an arbitrary supplied issuer; obtain the chain through the
trusted Cloud HTTPS origin. Cloud rechecks hostname, key and validity before
publication. A configured certificate worker can use the gateway to answer the
issuer's TLS-ALPN-01 check on port 443 for a custom staff name. The command-line
worker uses the existing DNS check until that wiring is available. The appliance
sends the same CSR and signed request for either check. Issuance does not mean the appliance
has installed or reloaded the chain.

The Cloud reconciler uses the database exchange for staff certificates.
The Waitron dependency is an adapter that discovers or retains pending request IDs,
signs these two actions, renews its lease, polls with backoff, discards replies after local
configuration/revocation/key changes, invokes the install command and reloads TLS.
Its process scheduling and crash recovery are not supplied by this Cloud change.
The local proof calls the existing Waitron commands explicitly.

## Fiscal allocation and reconciliation endpoint

The obsolete registry is retired. Waitron's caller removal landed in
[PR2228](https://github.com/clintongormley/waitron/pull/2228) at
`2297688a6bbaa29eaa11cbee283681d388efd069`. Cloud removes the six account
actions and `/api/installations/fiscal-allocations/report`; old callers receive
ordinary `404 not_found` responses. The portal document uses the ordinary
translated missing page.

The [historical contract](fiscal-allocation-registry.md) preserves its old anchors.
Migration 038, dormant rows and schema/recovery expectations remain unchanged.
See the [removal design](superpowers/specs/2026-10-29-remove-fiscal-registry-design.md).
Local recovery, backup verification and activation retain their existing authority
checks; retirement does not authorize rewriting fiscal records or shipped history.

## Translate all, version 1

The owner approved the original translation design.
The watcher cleared the [follow-up abandon action](superpowers/plans/2026-11-22-translation-abandon.md)
on 22 November 2026. Translation is off by default. Submit has its separate 2,113,536-byte,
60-second reader and admission limit. Current owner consent is enforced at submit and worker lease;
the account and portal consent controls and bounded retention sweeps are implemented.
The optional Compose worker and account switch are implemented on 2026-10-17.
Quality trials, pinned joint Waitron paging proof and launch decisions remain open.
Keep the operator flag off until those gates pass. The bounded-collect
prerequisite is documented on 2026-10-16 in the
[paging amendment](superpowers/plans/2026-10-16-translation-collect-pages.md).
The bound preserves the existing input limits;
design approval does not claim runtime qualification or release readiness. The product design is in
[the Cloud spec](superpowers/specs/2026-10-14-translate-all-design.md) and in Waitron's
`docs/superpowers/specs/2026-10-14-translate-all-design.md`. This section is the wire contract
both sides build against; both specs and both plans point here and do not restate it differently.
The paging amendment supersedes conflicting collect examples in the original Cloud plan.

Five machine actions use the existing `waitron-cloud-machine-v1` envelope and a current control
lease: POST to `/api/installations/translation-submit`, `translation-status`,
`translation-collect`, `translation-release` and `translation-abandon`. The signed action is the
final path segment.
The existing 60-second proof window, one-hour lease, per-installation and per-IP limits, and the
refusal of browser Origin headers apply. While Cloud's operator has the service switched off,
all five answer 503 `temporarily_unavailable`.

### Request limits

| Action | Whole HTTP request at most | Received within |
|---|---|---|
| submit | 2,113,536 bytes (twice the 1 MiB job, plus 16 KiB) | 60 s |
| status, collect, release, abandon | 16,384 bytes | 5 s |

Every other account body reader refuses a body over 16,384 bytes or one not received within
5 seconds. When translation is enabled, the server permits 60 seconds to receive a request;
the readers preserve the shorter deadline for other actions. Headers retain their five-second
deadline. Submit gets its own limits because `body` travels as a JSON string inside the envelope: the job is JSON text, and
escaping JSON text adds at most one backslash per character, so its escaped form is at most twice
its size. A request over its size limit is refused with 413 (`translation_job_too_large` for
submit, `invalid_input` for the others); one not received in time with 408.

The owner approved submit admission of **4 requests in flight, at most 1 per client address**,
outside the 8 places shared by other account requests. Refuse excess submits before reading their
bodies with 503 `temporarily_unavailable` and `Retry-After: 1`; existing rate limits still apply.

Every successful collect response is at most **16,777,216 UTF-8 bytes (16 MiB) for the complete JSON
body**, including every field, the UUID and `nextCursor`. Serialize compact JSON with no formatting
whitespace. Count bytes after decoding any HTTP content encoding; compression never increases the
allowance. Never drop fields, names or corrections, or truncate text, to make a page fit.

### Seeing the service

The signed version-2 configuration also carries the separate `emailRelay` hint
specified by the [transactional-email relay contract](transactional-email-relay-contract.md#what-the-box-is-told).
It is read fresh on configuration replay and does not change the service revision.
A box submits each mail claim once, then reconciles status without resubmission or
direct-SMTP fallback; a lost reply can remain a final unknown result.

The default `configuration` reply returns exactly three services for existing callers. A `configuration` request whose signed body is exactly `{"servicesVersion":2}` receives four
services: the three it receives today and this one:

```json
{ "service": "content_translation", "state": "ready", "configuration": {}, "health": "unknown", "failure": null, "observedAt": null }
```

Services are matched by name; their order in the list is not significant. A `configuration` body
of `{}` keeps receiving exactly three. A box may state its address with the canonical body
`{"servicesVersion":2,"managementOrigin":"https://waitron.local:3000"}`
on that same signed exchange. The relay contract specifies it and the bodies for
[failed](transactional-email-relay-contract.md#read-paid-delivery-failures-in-test-cloud) and
[paused](transactional-email-relay-contract.md#handle-a-paid-venue-pause) email. A box may also
[ask which venues share its tax ID](#ask-which-venues-share-a-tax-id). Every other
`configuration` body is an invalid proof (401).
`renew` and `report` replies are unchanged and always carry three, so the box keeps the
`content_translation` entry from its last version-2 `configuration` reply.

`state: "ready"` means the service is available to this installation; any other state means it is
not. Every connected installation has it `ready` until the allowance replaces free use. A ready
`content_translation` never makes a venue monitored, alerted or shown with services: every Cloud
reader that asks whether an installation has a service switched on, or lists its services to the
portal, counts only the three original services.

### Ask which venues share a tax ID

Two venues with one tax ID must start their invoice numbers with different letters. A connected box
asks Cloud about the other venues, on the same signed `configuration` exchange, with the canonical body

```json
{"servicesVersion":2,"sameTaxId":{"taxId":"B12345674","letters":"B2"}}
```

`letters` is what this venue's invoice numbers start with: up to 6 characters from A–Z and 0–9, and
`""` for none. Leave it out to ask without telling. `taxId` follows the same rules as the tax number
in a Go live request: at most 32 characters, no control characters, line separators or malformed
Unicode, and at least one character that is not a space or a hyphen. Cloud adds one part to the usual
version-2 reply:

```json
"sameTaxId":[{"name":"Bar A","letters":""},{"name":"Bar C","letters":"C3"}]
```

- The list holds the other venues of the same Cloud account with this tax ID in the same country,
  ignoring spaces, hyphens and capitals. `[]` means there is none. A tax ID that only another account
  uses gets that same `[]`. So does every question while the asking venue's owner is disabled or in
  recovery for another organisation, and Cloud then keeps nothing. While the owner is in recovery for
  the asking venue's own organisation, only that organisation's venues are listed and compared.
- A live venue is listed even when its box is no longer connected. It counts for the tax ID of its
  business in Cloud, and for the one Cloud keeps with its letters.
- A practice venue is listed only while it is connected and Cloud has its letters, `""` included. It
  counts for the tax ID it sent with them, even when its business in Cloud still has another one.
- A demo is never listed.
- `"letters":null` means Cloud does not know them. `"name":null` means the venue has no name in Cloud.
- Cloud keeps the letters a live venue sends, because it already uses them. It keeps a practice venue's
  too, also when that venue goes live, unless a listed venue already has the same ones. Then it keeps
  what it had before. Two venues with none count as the same.
- Cloud takes one such question at a time per account, so of two boxes sending the same tax ID and
  letters together, the second sees the first one's. Repeating a request reads the list again and
  keeps nothing.
- Cloud never refuses because of the list. The box decides what to do with it.

A Cloud from before this question answers it with an invalid proof (401), and the connection keeps
working. A box that does not ask gets the reply it always got.

### Submit: a signed fingerprint of a larger body

A job body is larger than the 4,096-character signed body allows, so submit sends it beside the
envelope:

```json
{ "payload": "...", "signature": "...", "body": "<the job as a JSON string>" }
```

The outer request is read by the reader every account route uses: a request not sent as
`application/json` is refused with 415 `invalid_input`, and one whose body is not a JSON object
with 400 `invalid_input`. A JSON object must hold exactly those three keys, each a string; any other
object is an invalid envelope (401). The same rules hold for status, collect and release, whose
outer request holds `payload` and `signature` only. The signed body is the fingerprint, not the job, with exactly these keys:

```json
{ "version": 1, "jobSha256": "<SHA-256 hex of the UTF-8 bytes of body>", "jobBytes": 183402 }
```

`jobSha256` is lowercase hex; `jobBytes` is the whole number of UTF-8 bytes, not characters
(`Cigaló` is 7 bytes). Cloud checks, in this order:

1. the envelope, proof and lease (401);
2. `jobBytes` over 1,048,576: 413 `translation_job_too_large`, before anything is hashed;
3. `jobBytes` and `jobSha256` against `body`, before parsing it: a mismatch is 401 like any other
   invalid proof;
4. the job's fields (400 `invalid_request`), and more than 1,000 items (413
   `translation_job_too_large`);
5. a submit operation ID already used by this installation: with the same fingerprint, Cloud
   returns that job's submit reply (with its current state) and checks nothing further; with a
   different fingerprint, 409 `conflict`;
6. the installation's `content_translation` service is `ready` (else 403 `permission_denied`),
   the venue's consent (403 `translation_consent_required`), no open job for the venue (409
   `translation_job_running`), and the monthly cap (409 `translation_limit_reached`).

The job:

```json
{
  "version": 1,
  "country": "ES",
  "languages": { "default": "ca", "enabled": ["ca", "es", "en"] },
  "items": [
    {
      "ref": "variant:812",
      "kind": "variant",
      "family": "product:640",
      "category": "TAP BEERS",
      "staffName": "PINTA",
      "existing": { "en": "Pint" },
      "missing": ["ca", "es"]
    }
  ],
  "houseStyle": [
    { "kind": "product", "staffName": "CARAJILLO", "names": { "ca": "Cigaló", "es": "Carajillo" } }
  ]
}
```

Every key shown is required and no other key is allowed. Lengths are counted as JavaScript string
length. A job that breaks any rule below is refused with 400 `invalid_request`.

- `version` is 1. `country` is two capital letters naming a region.
- `languages.enabled` holds 1 to 20 distinct language tags (`ca`, `es`, `pt-BR`) and includes
  `languages.default`.
- `items` holds 1 to 1,000 entries, context items included; more is 413.
- `ref` is the box's own identifier for the item, 1 to 128 characters, unique in the job, opaque to
  Cloud.
- `kind` is one of `product`, `variant`, `option_list`, `option_label`, `extra_list`, `menu`,
  `section`, `included_menu`, `unit`, `course`, `image`, `set_menu` or `adjustment_reason`.
  Send `course` for a set-menu course name, `image` for a saved Image library name, `set_menu`
  for set-menu wording, and `adjustment_reason` for a saved Voids and comps reason.
- `family`, 1 to 128 characters, names the item a variant, options label or menu section belongs
  to; it equals `ref` for an item that heads its own family. The box lists a family's head before
  its members. Keep the existing menu-section family link for set-menu wording that belongs to a
  menu. Send a set menu's root name once.
- `category` is the family head's category, or `null`. A product has one category, so it is a
  product's own and a variant's product's; every other kind sends `null`. 1 to 500 characters.
- `staffName` is 1 to 500 characters.
- `existing` holds the venue's text in enabled languages that are not missing, each 1 to 500
  characters; the service never changes it.
- `missing` lists distinct enabled languages to write, none of them in `existing`.
- **Context items.** `missing` may be empty only for an item that heads the family of another item
  in the same job that has languages to write (its `ref` equals that item's `family`). The box sends
  a head this way when it sends a member of the family but not the head itself: a product whose
  names are complete while its variants' are not, an options list whose labels are missing, a menu
  whose sections are missing. Cloud gives it to the model as context and never returns names or a
  failure for it. At least one item in a job has languages to write.
- `houseStyle` holds 0 to 300 saved names, each with `kind`, `staffName` (1 to 500 characters) and
  `names`, mapping enabled languages to 1 to 500 characters.

`total`, `done` and `failed` count only items with languages to write.

**Version 2 job body (D847).** Keep the version 1 signature envelope, fingerprint,
replies and other actions. Set only the job body's `version` to 2. Keep the limits above
with these changes to every item.

- Add `again`, a list of distinct enabled languages with nonblank text in `existing`.
  Include the main language here to ask for a better version of its saved text.
  Use `missing` only for blanks. An empty list requests nothing of that kind.
- Add `descriptionOf`. Use `null` for names. For a description, use the name's
  `ref` in this job, with the same kind and family. Send at most one description per name.
  Supply at least one saved description. Each must be nonblank and at most 4,000 UTF-16
  code units. The box leaves longer descriptions out.
- In version 2 a context row has both lists empty. It is either a family head as in
  version 1 or the name a requested description points to, even for a section.
  A family head must be a name. A row with only `again` requests work even when
  `missing` is empty. Request at least one text per job.
  One requested row uses one allowance unit regardless of language count. A name and
  its description use two when both are requested. Context uses none. The same count
  applies to progress and `fits`. Both versions use the stored estimate per text.

In version 2 a suggestion can match the saved text. Only names without repeat requests
can be placeholders. Cloud returns spelling corrections for staff names and for saved
names outside `again`. The box should show the same staff correction just once if a name
and its description both return it. A draft over the length limit causes a retry of the whole batch. If
every attempt fails, even shorter texts in that batch fail. An invalid review edit
leaves the draft in place.

**The cap.** The owner approved **US$5 per venue per calendar month (UTC)** as the temporary safety
cap. Pricing, the replacement monthly allowance and billing remain separate release gates.
Cloud estimates a job's cost from `total` at a stored rate per item. If the estimate
exceeds what is left of the venue's cap for the calendar month (UTC), submit is refused:

```json
{ "error": "translation_limit_reached", "fits": 6 }
```

Every account-http refusal is `{"error":"<code>"}` (`packages/account-http/src/app.ts:104`); this
one adds `fits`, the whole number (0 or more, below `total`) of items that would fit. The worker
also stops a running job once its actual cost reaches the cap (status `reason: "limit_reached"`).

Keep the full submit body and operation ID until the result is known. After a lost reply, sign the
same fingerprint with the same operation ID, a fresh proof time and a live lease: Cloud returns the
same job rather than making another.

The reply:

```json
{ "version": 1, "jobId": "00000000-0000-4000-8000-000000000010", "state": "queued", "total": 358 }
```

### Status, collect, release and abandon

Status and release each sign exactly `{"version":1,"jobId":"<uuid>"}` with a fresh operation ID.
Collect signs exactly those fields with an optional `cursor`, for example
`{"version":1,"jobId":"00000000-0000-4000-8000-000000000010","cursor":2}`.
Omitting `cursor` means 0. Other fields or invalid action bodies are 400 `invalid_request`.

To discard a job, sign exactly `{"version":1}` with the original submit operation ID as
`operationId`. Abandon expires an existing job owned by the signing installation, even while it
is queued or running. Cloud returns HTTP 200 with `{"version":1}` after expiring the job,
when it was already collected or expired, and when the operation is absent. An absent operation creates no record. If the original
submit is still in progress, it can create the job after abandon returns. You can send abandon again
with the original ID and a fresh proof.

For status, collect and release, Cloud validates the proof and lease and looks up the job
scoped to the signing installation before checking cursor validity or range. An unknown or foreign job is always 404
`translation_job_not_found`, including with an invalid cursor. For an owned job, a supplied cursor
must be a JSON number that is a safe integer with `0 <= cursor < total`; null, strings, booleans,
fractions, negative, unsafe and out-of-range values are 400 `invalid_request`. Validate the cursor
before applying collect's state rules. `total` excludes context items. Any positive offset in range
is allowed; it need not be a previously returned page boundary. An opaque or encrypted token adds
no authority: the offset is already signed and installation-scoped.

**Status** returns:

```json
{ "version": 1, "jobId": "...", "state": "running", "total": 358, "done": 180, "failed": 0 }
```

`state` is one of:

- `queued` and `running`: not finished;
- `done`: every item with languages to write has a result;
- `partly_done`: some have a result and the rest failed;
- `failed`: none has a result;
- `collected`: released by the box;
- `expired`: the body and results were deleted after abandon, 24 hours after the job finished,
  or 24 hours after it was submitted if it never finished.

A `partly_done` or `failed` status also carries `reason`, one of this list:

| State | `reason` | Meaning | Waitron shows |
|---|---|---|---|
| `partly_done` | `limit_reached` | The cap stopped the job. | `content.suggestion_limit_reached` (`fits` 0) |
| `partly_done` | `provider_failed` | Some batches failed at the provider. | how many could not be done |
| `failed` | `provider_unavailable` | Every batch failed at the provider. | `content.suggestion_service_unavailable` |
| `failed` | `consent_required` | Consent is unavailable when the worker leases or resumes the job. Earlier batches are withheld; cost already spent is retained. | `content.suggestion_consent_required` |
| `failed` | `limit_reached` | The cap was reached before any item was done. | `content.suggestion_limit_reached` (`fits` 0) |

Poll every five seconds at most.

**Collect**, by state: `done` or `partly_done` returns one page; `queued`, `running` or
`failed` is 409 `translation_not_ready`; `collected` or `expired` is 410 `translation_expired`.

```json
{
  "version": 1,
  "jobId": "00000000-0000-4000-8000-000000000010",
  "state": "partly_done",
  "results": [
    {
      "ref": "variant:812",
      "names": { "ca": "Pinta", "es": "Pinta" },
      "placeholder": false,
      "corrections": []
    },
    {
      "ref": "product:977",
      "names": { "ca": "Zurito", "es": "Zurito", "en": "Zurito (small draught beer)" },
      "placeholder": false,
      "corrections": [ { "field": "internal", "wrong": "ZURRITO", "right": "ZURITO" } ]
    }
  ],
  "failed": ["product:1021"],
  "nextCursor": null
}
```

The response has exactly `version`, `jobId`, `state`, `results`, `failed` and `nextCursor`.
Build one immutable terminal list from the original submitted items, filtered to those with
nonempty `missing` or (in version 2) `again`, in submit order. Each entry is either its complete result or its failed ref.
Worker completion order, batch order and object-key order cannot change that list. The cursor is
an offset into this filtered list, not into `results` alone or the unfiltered input.

Starting at that offset, return the **largest nonempty consecutive segment** whose complete
serialized response fits 16 MiB. Split that segment into `results` and `failed`, each preserving
submit order. `nextCursor` is the offset immediately after the segment, or `null` at the end.
Measure with the candidate's actual `nextCursor`, including `null` on the last page. An item is
atomic: its names, placeholder flag and corrections stay together and unchanged. The
[single-item bound](superpowers/plans/2026-10-16-translation-collect-pages.md#single-item-size-proof)
uses the existing 1 MiB job bound. For version 2, add at most 420,000 bytes
(20 languages × 3,500 extra UTF-16 units × 6 bytes), bringing the bound to 12,140,640 bytes. Never
drop data to make a page fit.

A complete walk starts at 0 and follows `nextCursor` until null. Every item with languages to
write appears exactly once across that walk, in `results` or in `failed`; context items appear in
neither. Repeating the same cursor returns the identical semantic page while the job is retained,
even with a fresh operation ID. Collect never deletes data or extends retention.

`names` holds only languages listed in the item's `missing` or `again`. Each text has 1 to 500 UTF-16 code units for names or 1 to 4,000 for descriptions. `placeholder: true` comes with empty `names`. An item carries at most 10
`corrections`; `field` is `internal` or an enabled language code, and `wrong` and `right` are 1 to
500 characters and differ. A correction to a language the venue entered is a suggestion only. The
box must drop:

- a result whose `ref` it did not send with languages to write;
- a suggestion outside the languages requested for that row.

The box must read at most 16 MiB of decoded JSON per page, regardless of `Content-Length` or
compression, and reject an oversized or incomplete response. Do not concatenate response strings
or keep an unbounded in-memory collection. Persist each validated page into Waitron's existing
durable suggestion reconciliation, deduplicate refs per job, and save the next cursor with the
page's durable writes. Crash retries may safely fetch and reconcile the same page again. Mark
the walk complete only after the null-cursor page is durably stored and all `total` refs are
accounted for. A release or expiry between pages returns 410 `translation_expired` for the next
valid collect; retain the partial/incomplete distinction and never report those pages as a full
job or release on their behalf.

**Release** tells Cloud the box has durably stored **every page**, and is sent only after that
complete walk. A `failed` job has no collectable pages and keeps its existing release path. Cloud
does not infer durable client storage from a collect call. The release state rules remain:
`done`, `partly_done` or
`failed` deletes the job's body and results and returns
`{"version":1,"jobId":"...","state":"collected"}`; `collected` returns the same reply again;
`queued` or `running` is 409 `translation_not_ready`; `expired` is 410 `translation_expired`.

**Joint release gate:** Waitron's pagination loop and durable completion check landed in
[A689-21 #1901](https://github.com/clintongormley/waitron/pull/1901). The
[local interruption proof](local-pairing.md#prove-translation-survives-interruptions)
uses the Waitron runner from your clean checkout
and Cloud's real HTTP service with a fake provider. It exercises multi-page storage,
lost page and release replies, both restart signals, deduplication, release only after
durable completion, and expiry with retained suggestions and the real notification.
Record both source identities when you repeat it. Bounded decoded reads and the
remaining quality, commercial and deployment gates still need their own evidence;
these local cases do not authorise going live.

### Consent

The account owner agrees, or withdraws, in the portal, `<Cloud origin>/account`, on the venue's page
under **More** and **Menu translation** (owners only). Waitron's dialog links to that address when submit is refused with
`translation_consent_required`. The portal provides the owner consent control; keep translation off until the release gates pass.

The account API is `GET|POST /api/account/translation-consent`. Reads need your live
session cookie. Writes also need the portal `Origin` and the session's
`X-CSRF-Token`, so a page on another site cannot change your choice. For example,
using your own session cookie and CSRF token:

```sh
curl "$CLOUD_ORIGIN/api/account/translation-consent" \
  --cookie "__Host-cloud_session=$SESSION_TOKEN" \
  -H "Origin: $CLOUD_ORIGIN" -H "X-CSRF-Token: $CSRF_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"venueId":"11111111-1111-4111-8111-111111111111","choice":"agree","consentVersion":"providers-2027-01-01"}'
```

The reply lists every venue you currently own, including venues without an installation:

```json
{"consents":[{"venueId":"11111111-1111-4111-8111-111111111111","consented":true,"consentedAt":"2026-10-17T12:00:00.000Z"}]}
```

Use your venue's id in the example. To withdraw, send
`{"venueId":"11111111-1111-4111-8111-111111111111","choice":"withdraw"}` without a
consent version. The reply has `consented:false` and `consentedAt:null`; the stored
agreement remains in history. Only a current, enabled, email-verified owner can
agree or withdraw. Unknown fields, another consent version and a version attached
to withdrawal return 400 `invalid_input`. A different organisation's venue returns
403 `forbidden`.

Reads and writes share 30 requests per minute per account, across client addresses;
excess requests return 429 `rate_limited` with `Retry-After`. Both leave your session's
activity time unchanged. The session is checked again after any database wait, so an
expired session rolls back the change. These account bodies retain the ordinary
16 KiB, five-second reader. You can manage consent while the translation machine
routes are switched off; recording consent does not enable them.

### Refusals

| HTTP | Code | When | Waitron's code |
|---|---|---|---|
| 400 | `invalid_request` | A job field, or a status, collect or release signed body, breaks a rule above. | `cloud.request_invalid` |
| 400, 415 | `invalid_input` (existing) | The outer request is not a JSON object (400) or not sent as `application/json` (415). | `cloud.request_invalid` |
| 401 | `invalid_proof` (existing) | The envelope, proof or lease is invalid, including a submit whose `body` does not match `jobSha256` or `jobBytes`. | `cloud.unavailable` |
| 403 | `translation_consent_required` | The venue's account owner has not allowed menu translation in the portal, or allowed it under an earlier consent version. | `content.suggestion_consent_required` |
| 403 | `revoked`, `permission_denied` (existing) | The installation is revoked, or `content_translation` is not `ready` for it. | `cloud.unavailable` |
| 403 | `forbidden` (existing) | The request carries a browser Origin header. | `cloud.unavailable` |
| 404 | `translation_job_not_found` | Another installation's job, or an unknown ID. | `content.suggestion_expired` |
| 408 | `invalid_input` (existing) | The request was not received within its time limit. | `cloud.unavailable` |
| 409 | `conflict` | A submit operation ID reused with a different fingerprint. | `cloud.request_invalid` |
| 409 | `translation_job_running` | A job is already queued or running for the venue. | `content.suggestion_job_running` |
| 409 | `translation_limit_reached` | The estimate exceeds what is left of the cap. Carries `fits`. | `content.suggestion_limit_reached` |
| 409 | `translation_not_ready` | Collect or release in a state listed above. | `cloud.unavailable` |
| 410 | `translation_expired` | Collect of a `collected` or `expired` job, or release of an `expired` one. | `content.suggestion_expired` |
| 413 | `translation_job_too_large` | Submit: `jobBytes` over 1,048,576, more than 1,000 items, or a request over 2,113,536 bytes. | `cloud.request_invalid` |
| 413 | `invalid_input` (existing) | A status, collect or release request over 16,384 bytes. | `cloud.request_invalid` |
| 429 | `rate_limited` (existing) | A per-installation or per-IP limit. | `cloud.unavailable` |
| 503 | `temporarily_unavailable` (existing) | Cloud has the service switched off. | `cloud.unavailable` |

### Shared test vectors

#### Collect pages

For collect paging, see the [shared byte limits and replies](../packages/translation/test/collect-vectors.json).
`limit` is a test budget in bytes. The last example records the internal error from
`collectPage` (`translation_outcome_too_large`). It describes no HTTP response.
Regenerate them from `packages/translation` with `node test/make-collect-vectors.ts > test/collect-vectors.json`.
Copy the output unchanged to Waitron’s `apps/server/test/cloud-collect-vectors.json`.

#### Submit signatures

The first implementation task on each side adds the signing test vectors to this section, generated
from fixed keys:

- a valid submit;
- the same submit with one byte of `body` changed;
- a `jobBytes` that does not match;
- a replayed operation ID with a different fingerprint.

Waitron's signer and Cloud's verifier both test against them.

The vectors are one JSON document, generated by Cloud's
`packages/translation/test/make-submit-vectors.ts` and committed as
`packages/translation/test/submit-vectors.json`. Its inputs are the keys, issuer, lease, origin,
installation ID and proof time of `packages/registration/test/installation-vector.json`; Waitron's
`apps/server/test/cloud-installation-vector.json` is byte-identical to it (`cmp`, 2026-10-14), and
Ed25519 signatures are deterministic, so either side's signer reproduces the same bytes. The
document holds:

- `origin`, `installationId`, `operationId`, `issuedAt`, `publicKey`, `issuerPublicKey`,
  `issuerKeyId`, and `lease` as an object (the envelope signs `JSON.stringify(lease)`);
- `cases`, in this order, each `{ "name", "expect", "envelope": { "payload", "signature", "body" } }`,
  all signed as `translation-submit` with the one `operationId`
  (`52345678-1234-4234-8234-123456789abc`) and `issuedAt`:
  - `valid` (`expect: "accepted"`): the job example above, with staff name `PINTA`;
  - `changed_body` (`"401 invalid_proof"`): the valid envelope with `PINTA` changed to `PINTO` in
    `body`;
  - `wrong_length` (`"401 invalid_proof"`): the valid body, signed with `jobBytes` one more than its
    length;
  - `replayed_operation` (`"409 conflict after valid"`): the same job with staff name `CANYA`, its own
    fingerprint, and the valid case's operation ID.

The job text is `JSON.stringify` of the example's keys in the order shown, with no spaces. Cloud's
first task pastes the generated document below this paragraph as the section's only `json` block;
a test on each side compares its copy with it.

```json
{
  "origin": "https://cloud.example.test",
  "installationId": "22345678-1234-4234-8234-123456789abc",
  "operationId": "52345678-1234-4234-8234-123456789abc",
  "issuedAt": 1800000000000,
  "publicKey": "MCowBQYDK2VwAyEAiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w",
  "issuerPublicKey": "MCowBQYDK2VwAyEAgTl3Dqh9F19Wo1Rmw0x-zMuNipG07jeiXfYPW4_Js5Q",
  "issuerKeyId": "R96ljqAPrpQX7hnXZ1W_72kImQIRMu_7BP4fnk8MgFk",
  "lease": {
    "payload": "WyJ3YWl0cm9uLWNsb3VkLWFjY2Vzcy12MSIsImh0dHBzOi8vY2xvdWQuZXhhbXBsZS50ZXN0IiwiUjk2bGpxQVBycFFYN2huWFoxV183MmtJbVFJUk11XzdCUDRmbms4TWdGayIsIjEyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjIyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjMyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsInRlc3QiLCJNQ293QlFZREsyVndBeUVBaW9qajNYUUo4Wlg5VXRzdFBMcGRjc3BuQ2I4ZGxCSWI4M1NJQWJRUGIxdyIsMTgwMDAwMDAwMDAwMCwxODAwMDAzNjAwMDAwLCJjb250cm9sIl0",
    "signature": "ox6VbdFkKUpIk_kcVJx22X_bo-zbhOFwEw9oXFJTwaj9so7ueA5xmk66vRnbMM22Q0Hx5pc9UG00I1ieO0lACQ"
  },
  "cases": [
    {
      "name": "valid",
      "expect": "accepted",
      "envelope": {
        "payload": "WyJ3YWl0cm9uLWNsb3VkLW1hY2hpbmUtdjEiLCJodHRwczovL2Nsb3VkLmV4YW1wbGUudGVzdCIsInRyYW5zbGF0aW9uLXN1Ym1pdCIsIjIyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjUyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsMTgwMDAwMDAwMDAwMCwie1wicGF5bG9hZFwiOlwiV3lKM1lXbDBjbTl1TFdOc2IzVmtMV0ZqWTJWemN5MTJNU0lzSW1oMGRIQnpPaTh2WTJ4dmRXUXVaWGhoYlhCc1pTNTBaWE4wSWl3aVVqazJiR3B4UVZCeWNGRllOMmh1V0ZveFYxODNNbXRKYlZGSlVrMTFYemRDVURSbWJtczRUV2RHYXlJc0lqRXlNelExTmpjNExURXlNelF0TkRJek5DMDRNak0wTFRFeU16UTFOamM0T1dGaVl5SXNJakl5TXpRMU5qYzRMVEV5TXpRdE5ESXpOQzA0TWpNMExURXlNelExTmpjNE9XRmlZeUlzSWpNeU16UTFOamM0TFRFeU16UXROREl6TkMwNE1qTTBMVEV5TXpRMU5qYzRPV0ZpWXlJc0luUmxjM1FpTENKTlEyOTNRbEZaUkVzeVZuZEJlVVZCYVc5cWFqTllVVW80V2xnNVZYUnpkRkJNY0dSamMzQnVRMkk0Wkd4Q1NXSTRNMU5KUVdKUlVHSXhkeUlzTVRnd01EQXdNREF3TURBd01Dd3hPREF3TURBek5qQXdNREF3TENKamIyNTBjbTlzSWwwXCIsXCJzaWduYXR1cmVcIjpcIm94NlZiZEZrS1VwSWtfa2NWSngyMlhfYm8temJoT0Z3RXc5b1hGSlR3YWo5c283dWVBNXhtazY2dlJuYk1NMjJRMEh4NXBjOVVHMDBJMWllTzBsQUNRXCJ9Iiwie1widmVyc2lvblwiOjEsXCJqb2JTaGEyNTZcIjpcIjIyOTMyM2E2YjBhMzBlN2FmZWZhMTkzYjFmOTEyM2I3ZTc2NDFlYjcwYTMxYjBmMjQzZDVhNDMzY2UxNjUwNGRcIixcImpvYkJ5dGVzXCI6MzQ2fSJd",
        "signature": "9M2i_bRCLsDofwfGwSnXJR583jbjUPjGyOGzArliMcY_B4wgj4w_lLOog4SZFQG7isJxenH8IRflnMfHuZH5CA",
        "body": "{\"version\":1,\"country\":\"ES\",\"languages\":{\"default\":\"ca\",\"enabled\":[\"ca\",\"es\",\"en\"]},\"items\":[{\"ref\":\"variant:812\",\"kind\":\"variant\",\"family\":\"product:640\",\"category\":\"TAP BEERS\",\"staffName\":\"PINTA\",\"existing\":{\"en\":\"Pint\"},\"missing\":[\"ca\",\"es\"]}],\"houseStyle\":[{\"kind\":\"product\",\"staffName\":\"CARAJILLO\",\"names\":{\"ca\":\"Cigaló\",\"es\":\"Carajillo\"}}]}"
      }
    },
    {
      "name": "changed_body",
      "expect": "401 invalid_proof",
      "envelope": {
        "payload": "WyJ3YWl0cm9uLWNsb3VkLW1hY2hpbmUtdjEiLCJodHRwczovL2Nsb3VkLmV4YW1wbGUudGVzdCIsInRyYW5zbGF0aW9uLXN1Ym1pdCIsIjIyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjUyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsMTgwMDAwMDAwMDAwMCwie1wicGF5bG9hZFwiOlwiV3lKM1lXbDBjbTl1TFdOc2IzVmtMV0ZqWTJWemN5MTJNU0lzSW1oMGRIQnpPaTh2WTJ4dmRXUXVaWGhoYlhCc1pTNTBaWE4wSWl3aVVqazJiR3B4UVZCeWNGRllOMmh1V0ZveFYxODNNbXRKYlZGSlVrMTFYemRDVURSbWJtczRUV2RHYXlJc0lqRXlNelExTmpjNExURXlNelF0TkRJek5DMDRNak0wTFRFeU16UTFOamM0T1dGaVl5SXNJakl5TXpRMU5qYzRMVEV5TXpRdE5ESXpOQzA0TWpNMExURXlNelExTmpjNE9XRmlZeUlzSWpNeU16UTFOamM0TFRFeU16UXROREl6TkMwNE1qTTBMVEV5TXpRMU5qYzRPV0ZpWXlJc0luUmxjM1FpTENKTlEyOTNRbEZaUkVzeVZuZEJlVVZCYVc5cWFqTllVVW80V2xnNVZYUnpkRkJNY0dSamMzQnVRMkk0Wkd4Q1NXSTRNMU5KUVdKUlVHSXhkeUlzTVRnd01EQXdNREF3TURBd01Dd3hPREF3TURBek5qQXdNREF3TENKamIyNTBjbTlzSWwwXCIsXCJzaWduYXR1cmVcIjpcIm94NlZiZEZrS1VwSWtfa2NWSngyMlhfYm8temJoT0Z3RXc5b1hGSlR3YWo5c283dWVBNXhtazY2dlJuYk1NMjJRMEh4NXBjOVVHMDBJMWllTzBsQUNRXCJ9Iiwie1widmVyc2lvblwiOjEsXCJqb2JTaGEyNTZcIjpcIjIyOTMyM2E2YjBhMzBlN2FmZWZhMTkzYjFmOTEyM2I3ZTc2NDFlYjcwYTMxYjBmMjQzZDVhNDMzY2UxNjUwNGRcIixcImpvYkJ5dGVzXCI6MzQ2fSJd",
        "signature": "9M2i_bRCLsDofwfGwSnXJR583jbjUPjGyOGzArliMcY_B4wgj4w_lLOog4SZFQG7isJxenH8IRflnMfHuZH5CA",
        "body": "{\"version\":1,\"country\":\"ES\",\"languages\":{\"default\":\"ca\",\"enabled\":[\"ca\",\"es\",\"en\"]},\"items\":[{\"ref\":\"variant:812\",\"kind\":\"variant\",\"family\":\"product:640\",\"category\":\"TAP BEERS\",\"staffName\":\"PINTO\",\"existing\":{\"en\":\"Pint\"},\"missing\":[\"ca\",\"es\"]}],\"houseStyle\":[{\"kind\":\"product\",\"staffName\":\"CARAJILLO\",\"names\":{\"ca\":\"Cigaló\",\"es\":\"Carajillo\"}}]}"
      }
    },
    {
      "name": "wrong_length",
      "expect": "401 invalid_proof",
      "envelope": {
        "payload": "WyJ3YWl0cm9uLWNsb3VkLW1hY2hpbmUtdjEiLCJodHRwczovL2Nsb3VkLmV4YW1wbGUudGVzdCIsInRyYW5zbGF0aW9uLXN1Ym1pdCIsIjIyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjUyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsMTgwMDAwMDAwMDAwMCwie1wicGF5bG9hZFwiOlwiV3lKM1lXbDBjbTl1TFdOc2IzVmtMV0ZqWTJWemN5MTJNU0lzSW1oMGRIQnpPaTh2WTJ4dmRXUXVaWGhoYlhCc1pTNTBaWE4wSWl3aVVqazJiR3B4UVZCeWNGRllOMmh1V0ZveFYxODNNbXRKYlZGSlVrMTFYemRDVURSbWJtczRUV2RHYXlJc0lqRXlNelExTmpjNExURXlNelF0TkRJek5DMDRNak0wTFRFeU16UTFOamM0T1dGaVl5SXNJakl5TXpRMU5qYzRMVEV5TXpRdE5ESXpOQzA0TWpNMExURXlNelExTmpjNE9XRmlZeUlzSWpNeU16UTFOamM0TFRFeU16UXROREl6TkMwNE1qTTBMVEV5TXpRMU5qYzRPV0ZpWXlJc0luUmxjM1FpTENKTlEyOTNRbEZaUkVzeVZuZEJlVVZCYVc5cWFqTllVVW80V2xnNVZYUnpkRkJNY0dSamMzQnVRMkk0Wkd4Q1NXSTRNMU5KUVdKUlVHSXhkeUlzTVRnd01EQXdNREF3TURBd01Dd3hPREF3TURBek5qQXdNREF3TENKamIyNTBjbTlzSWwwXCIsXCJzaWduYXR1cmVcIjpcIm94NlZiZEZrS1VwSWtfa2NWSngyMlhfYm8temJoT0Z3RXc5b1hGSlR3YWo5c283dWVBNXhtazY2dlJuYk1NMjJRMEh4NXBjOVVHMDBJMWllTzBsQUNRXCJ9Iiwie1widmVyc2lvblwiOjEsXCJqb2JTaGEyNTZcIjpcIjIyOTMyM2E2YjBhMzBlN2FmZWZhMTkzYjFmOTEyM2I3ZTc2NDFlYjcwYTMxYjBmMjQzZDVhNDMzY2UxNjUwNGRcIixcImpvYkJ5dGVzXCI6MzQ3fSJd",
        "signature": "1c-X-l8TG37Zh7EsruFa9i7Fbshp4a3VJBLfv8ktHgsXNAiVvtq31w9DxgabzGYjd5Yzl5g1fWcNBW6geeklAg",
        "body": "{\"version\":1,\"country\":\"ES\",\"languages\":{\"default\":\"ca\",\"enabled\":[\"ca\",\"es\",\"en\"]},\"items\":[{\"ref\":\"variant:812\",\"kind\":\"variant\",\"family\":\"product:640\",\"category\":\"TAP BEERS\",\"staffName\":\"PINTA\",\"existing\":{\"en\":\"Pint\"},\"missing\":[\"ca\",\"es\"]}],\"houseStyle\":[{\"kind\":\"product\",\"staffName\":\"CARAJILLO\",\"names\":{\"ca\":\"Cigaló\",\"es\":\"Carajillo\"}}]}"
      }
    },
    {
      "name": "replayed_operation",
      "expect": "409 conflict after valid",
      "envelope": {
        "payload": "WyJ3YWl0cm9uLWNsb3VkLW1hY2hpbmUtdjEiLCJodHRwczovL2Nsb3VkLmV4YW1wbGUudGVzdCIsInRyYW5zbGF0aW9uLXN1Ym1pdCIsIjIyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsIjUyMzQ1Njc4LTEyMzQtNDIzNC04MjM0LTEyMzQ1Njc4OWFiYyIsMTgwMDAwMDAwMDAwMCwie1wicGF5bG9hZFwiOlwiV3lKM1lXbDBjbTl1TFdOc2IzVmtMV0ZqWTJWemN5MTJNU0lzSW1oMGRIQnpPaTh2WTJ4dmRXUXVaWGhoYlhCc1pTNTBaWE4wSWl3aVVqazJiR3B4UVZCeWNGRllOMmh1V0ZveFYxODNNbXRKYlZGSlVrMTFYemRDVURSbWJtczRUV2RHYXlJc0lqRXlNelExTmpjNExURXlNelF0TkRJek5DMDRNak0wTFRFeU16UTFOamM0T1dGaVl5SXNJakl5TXpRMU5qYzRMVEV5TXpRdE5ESXpOQzA0TWpNMExURXlNelExTmpjNE9XRmlZeUlzSWpNeU16UTFOamM0TFRFeU16UXROREl6TkMwNE1qTTBMVEV5TXpRMU5qYzRPV0ZpWXlJc0luUmxjM1FpTENKTlEyOTNRbEZaUkVzeVZuZEJlVVZCYVc5cWFqTllVVW80V2xnNVZYUnpkRkJNY0dSamMzQnVRMkk0Wkd4Q1NXSTRNMU5KUVdKUlVHSXhkeUlzTVRnd01EQXdNREF3TURBd01Dd3hPREF3TURBek5qQXdNREF3TENKamIyNTBjbTlzSWwwXCIsXCJzaWduYXR1cmVcIjpcIm94NlZiZEZrS1VwSWtfa2NWSngyMlhfYm8temJoT0Z3RXc5b1hGSlR3YWo5c283dWVBNXhtazY2dlJuYk1NMjJRMEh4NXBjOVVHMDBJMWllTzBsQUNRXCJ9Iiwie1widmVyc2lvblwiOjEsXCJqb2JTaGEyNTZcIjpcImY2NGQ5ZTdhNzU4MWMzZjUzZjk0MjgwYmFmNDVkYmY1NWVhZGZjMjkwZmE0N2U0NWNlZWUyODcyODA0YjFiNTlcIixcImpvYkJ5dGVzXCI6MzQ2fSJd",
        "signature": "vUNrsO7iA8YetktzhIoAzXMVToakQ4Erj6u3LlDJdFy5UwuA5Q_jfhMl2RsFrTgb-90rEYK2GFT9viUG8KoPCA",
        "body": "{\"version\":1,\"country\":\"ES\",\"languages\":{\"default\":\"ca\",\"enabled\":[\"ca\",\"es\",\"en\"]},\"items\":[{\"ref\":\"variant:812\",\"kind\":\"variant\",\"family\":\"product:640\",\"category\":\"TAP BEERS\",\"staffName\":\"CANYA\",\"existing\":{\"en\":\"Pint\"},\"missing\":[\"ca\",\"es\"]}],\"houseStyle\":[{\"kind\":\"product\",\"staffName\":\"CARAJILLO\",\"names\":{\"ca\":\"Cigaló\",\"es\":\"Carajillo\"}}]}"
      }
    }
  ]
}
```

<a id="hosted-writer-retirement-a1018-direction-agreed"></a>

## Handover between local and hosted machines: A1018

**Cloud direction agreement, 2026-10-23, including the owner’s 15:37 correction.**
The owner [approved the revised design on 24 October at 04:07](https://github.com/clintongormley/waitron/blob/95179358519e25ba033ada65ad159d9a5dcfafb5/docs/superpowers/specs/2026-10-23-a1018-simple-handover-design.md#L29-L37).
The exact formats, compatible A947 changes, separate build authority and runtime
checks remain open. This supersedes
#312’s emergency M1 filing assignment and #300’s rejected external stop proof
(`6700d6f2319ff0b62b0ccc27e833487935ad2174`). The 23 October direction pinned
Waitron's [simple handover design at
`d9252ac34f2b7e946e1154dd5af1a443c2c39ad4`](https://github.com/clintongormley/waitron/blob/d9252ac34f2b7e946e1154dd5af1a443c2c39ad4/docs/superpowers/specs/2026-10-23-a1018-simple-handover-design.md),
SHA-256 `5fabaad0ff946f410c68fd71f46cffa497c3f562ae7f8776c71f61de96265aa3`.
That pin identifies the proposal Cloud accepted that day. Cloud accepts its direction
and the boundaries below. Waitron records the later approval, policy defaults and
both worked examples. Pin the shared contract’s
publication revision in Waitron
before building. No wire format or runtime behaviour is qualified by this agreement.
The broader [hosted lifecycle](#hosted-lifecycle-and-promotion-proposed) remains
proposed and unimplemented.

### One protocol, two scenarios, four directions

Call your old machine M1 and your selected replacement M2. Both scenarios work
local to local, local to Cloud, Cloud to Cloud and Cloud to local. Local to local
needs neither Cloud nor internet. Cloud supplies hosting, storage, connectivity and
its own resource journal; Waitron owns stepdown, final-copy comparison, signed
membership, activation, fiscal authority and return. Neither scenario requires an
outside stop authority, hardware/provider proof or a periodic sale lease.

**Controlled handover:** M1 durably records its handed-over restriction before
acknowledging stepdown, closes every business/module writer and bounds admitted
work and external requests by their existing deadlines. Keep uncertain payment and
filing outcomes with their original request identities; timeout is not reversal.
Stop remaining mutators, including backup/checkpoint writers, before capture. M1
stays stepped down across reboot or a lost reply; it cannot resume by timeout.

M2 verifies the complete frozen copy and M1-signed final-state indicator against
M1's enrolled key and the expected signed membership. M2 durably accepts the copy
before acknowledging it to M1. Only then may M1 durably relinquish filing to this
M2 in signed operation status bound to the indicator. M2 verifies and records that
assignment and its activation outcome before enabling work. M2 keeps its own node
identity and starts its own fresh fiscal identity, chain and series through the
existing module, authentication, clock and allocation gates. It files M1's copied
outbox in M1's recorded fiscal identity, without copying M1's private node key.
M1 starts no new communication with the Spanish tax authority, AEAT, while stepped
down and never resumes it after takeover. Handover does not wait for AEAT or for
the outbox to drain over the internet.

**Emergency handover:** a freshly authenticated authorised person declares that
M1 is shut down, no parallel recovery is in progress and the selected last copy's
unknown missing tail is accepted. For hosted M1, the person stops the exact resource
in the provider console and records its identity, confirming restart is prevented.
This is a human declaration, not an automatically verified provider fact. An alert,
missing heartbeat, route change or Cloud action approval cannot supply it.

Persist the declaration, M1’s restricted role and M2’s sole responsibility for all
AEAT communication before activation. M2 starts its own fresh chain under the same
activation gates and files unfiled old originals already in its copy, including
queues inherited from earlier nodes, in each record’s unchanged generating fiscal
identity. New sales use M2’s identity. No emergency predecessor ownership hold
prohibits M2 from filing copied records; missing originals remain an explicit gap.
On return M1 checks the current signed role before any business or fiscal worker
starts. It neither files nor consults AEAT; it transfers fiscal originals and received
evidence to M2. An emergency M1 unable to reach M2 or a till on boot waits for an
authorised human; a stale chart alone cannot clear that wait.

An isolated, already running M1 may still sell until it learns of the newer role.
Show the proposal's split-network warning: bills, payments, cash and stock can
diverge, and M2 may lack the final tail. Distinct fiscal chains avoid continuing
one writer chain; they do not merge divergent business histories. Each till binds
to one selected server and never repeats an uncertain payment on another. Preserve
existing payment recovery checks and A764's unqualified ownership dependency.

### Bind the complete copy and keep local identities separate

The indicator binds operation, venue, M1, selected M2, signed membership revision
and document digest, consistent snapshot digest, schema versions, enabled modules,
and every immutable fiscal chain's identity, head, count, outbox, received outcomes
and uncertain external requests with their original identities. Include committed
journal changes; a timestamp, single chain head or stream-lag value is insufficient.

The separate node-local manifest names durable role and handover/filing assignments,
recovery preparations, spent allocation choices, follower positions, required module
files and secret versions. Classify each item as transferred continuity data,
source-only data, destination-owned data or rebuildable data. M2 retains its own
node key, recovery verifier and role state. Source-only private identity stays on
restricted M1; shared credentials travel through approved secret/module transfer
paths. A DB copy alone establishes neither inventory completeness nor secret access.
A947's node-local identity separation and the actual module/file inventory and
comparison format must be qualified before build.

Compare the frozen payload before destination-local mapping; validate the declared
mappings separately. Store the indicator, copy acceptance, later relinquishment and
retry outcomes outside that payload. The captured filing map records ownership at
capture; signed operation status records the later assignment. Cloud cannot infer
final-copy equality from storage freshness or a backup verifier. This protocol
assumes cooperating, uncompromised machines; it does not prove process death or
resist an unknown old clone, rolled-back disk, copied private identity or root access.

### Map the person and the retry without granting new authority

Require a person whose venue role grants `node.manage`, with fresh passkey
or password plus enrolled authenticator code. A till PIN is insufficient. Cloud
account authority must be explicitly bound to that same venue actor and operation;
matching email, a hosting purchase, organisation ownership or a support grant alone
does not supply Waitron permission or the emergency declaration. If the binding is
unavailable, wait. A Cloud operator may execute a separately authorised resource
stop but cannot declare or activate for a venue without that venue authority.

Source inspection at Cloud `a886559aab6b4427ca3fb62ea8865c6f594ba5a0` found
organisation-owner service checks in `packages/account-http/src/backups.ts:35` and
scoped support grants in `packages/registration/src/support-grants.ts:68`. These
are not a `node.manage` mapping. That bridge, fresh authentication evidence,
expiry, revocation and replay refusal need a jointly pinned format and tests before
implementation; no current endpoint is claimed here.

Bind both machines' durable operation state and Cloud's resource journal to the
same operation, venue/installation mapping, M1, selected M2, expected signed
membership revision/digest, scenario and input fingerprint. Audit the actor, exact
declaration, accepted uncertainty, reason, selected copy and time, plus the hosted
provider resource where applicable. Same id and same inputs return the stored
outcome; changed inputs conflict. Serialise local competitors without claiming to
prevent independent promotions across a network split. A lost activation reply
queries that same M2 and operation, never selects M3 or allocates again by timeout.
Changing target after possible activation requires explicit resolution first.

If a controlled move crashes before final-copy acceptance, an explicit emergency
replacement on the same M2 is proposed only when retained history proves no final-copy
acceptance, no authorised relinquishment and no possible activation. Persist the
replacement, continued M1 restriction and sole M2 AEAT assignment before activation.
Accepted or unknown history keeps the original controlled
operation until its copy and filing assignment are recovered. A lost relinquishment
reply reads M1’s durable record. Only the machine named in the signed assignment
may file after relinquishment.

### Return fiscal facts, preserve the business gap

After either takeover M2 alone handles all AEAT communication. Returning M1 never
files, consults or otherwise contacts AEAT, even for an uncertain earlier submission.
It freezes and transfers missing immutable fiscal originals, required chain/filing
state, every received AEAT outcome including those for originals M2 already holds,
and unanswered request identities. A transfer filtered only to missing originals
would discard evidence. M2 files copied and later-returned old originals unchanged
in their generating fiscal identities; new sales use its own fresh identity.

Apply known results before deciding what remains to send. M2 uses existing recovery,
duplicate-handling and filing-case paths for uncertain sends, including a record M1
may already have sent. A duplicate response alone does not prove acceptance. Keep
conflicting terminal facts as an open case rather than letting the last arrival win.
Preserve the temporary per-chain filing pause while a return batch applies and
domain holds for unresolved filing cases; neither is a continuing predecessor
ownership hold. Source restriction and M2’s assignment persist through reboot,
claim reset, retry and reconciliation. Later evidence uses another frozen batch in
the same operation; a retry of one batch returns identical bytes.

Never replay old orders, payments, cash, drawer, stock, printing or other business
changes on M2. Keep them in a restricted consistent archive. The proposed visible
reconciliation list names source, chain/installation, series/number, original ids,
dates, taxable/tax/gross amounts and retained evidence. Show dated known and unknown
fiscal-versus-business gaps in cash-up and reports, with acknowledgement, responsible
person and resolution. A later correction is a new authorised M2 record, not an
imported payment total. An acknowledgement alone does not resolve the gap.

No wipe before record-level fiscal receipts, per-chain counts/heads, outbox coverage,
matching transferred fiscal totals, successor health and a verified archive all pass.
Keep originals and archive while filing or reconciliation remains unresolved; the
no-automatic-expiry recommendation awaits approval and A664's retention policy.
A lost disk leaves an explicit unknown missing-tail interval, with the existing
consultation/month-end operator follow-up, never invented invoices or business rows.
A947’s broader ledger-tail transfer/return rules and prototype controls need explicit
amendment for fiscal-only transfer before implementation; this agreement changes no
fiscal code or golden results. The relay direction follows [A947 §7.1](https://github.com/clintongormley/waitron/blob/d9252ac34f2b7e946e1154dd5af1a443c2c39ad4/docs/superpowers/specs/2026-10-21-a947-two-box-failover-design.md#71-the-tail-and-the-fix-for-the-failed-prototype-scenario)
and [asesor Q2](https://github.com/clintongormley/waitron/blob/d9252ac34f2b7e946e1154dd5af1a443c2c39ad4/docs/compliance/asesor-questions.md#q2-may-a-node-other-than-the-till-transmit-the-tills-records-to-aeat),
which requires the generating installation’s identity. This is source agreement,
not a new legal or runtime conclusion. E’s authorised A1034 must test old-tail
continuation after M2’s new chain starts, interleaving and an old-server-filed record
resent by M2 against AEAT’s test service; those checks remain unrun in this agreement.

In the revised Harbour Kitchen examples, controlled M2 files M1’s copied outbox
after relinquishment when AEAT is reachable. In the emergency, invoice `A-0CNNW/218`
is absent from M2’s 21:39 copy. Until M1 returns it, show an unknown interval, never
invented amounts. Returning M1 transfers invoice 218 and received outcomes without
AEAT contact. M2 reconciles those facts and files it if unfiled, preserving M1’s
identity. Only then can the list show its €100.00 taxable, €10.00 tax and €110.00
gross business gap; its cash payment and bill are not replayed. A missing disk leaves
that interval unknown. The owner’s 24 October design approval covers both revised
examples and the retained policy defaults.

An explicitly selected cold restore remains separate: fresh chain, accepted tail
loss, existing source, recovery-key, node-recovery-key, operation and sole-recovery
gates, with no added hard-stop proof. A failed handover never silently becomes an
emergency or cold restore. P6, P7, D88 and production section 9 use these boundaries;
automation permission and regional recovery provide none of the missing venue
facts. All eight scenario/direction combinations and the proposal's adverse controls
remain UNRUN. Separate build authority, compatible pinned consumers and runtime
qualification precede enablement. No provider operation,
spending, live mail or production schema change follows from publication.

### Move a hosted venue to an on-site box (D634 and A1505)

A venue can move from its original hosted server to its first box, or from the
temporary server started under A1188 to a replacement box. In both cases the
hosted server is M1 and the box taking over is M2. This draft contributes the two
moves to the shared D115 formats. Lane G and the Waitron counterpart must pin the
same format revision before either side builds it.

**Controlled move.** Use fresh venue sign-in with `node.manage` to start the move.
M1 steps down and signs the operation and the final-state indicator, which describes
the frozen copy. M2 checks it and signs the same operation and the digest of the
signed indicator when it accepts the copy. A digest identifies the exact signed
record. M1 then signs the operation, both signed-record digests, the authorised
person and the assignment to M2. M2 records that assignment before it activates.
[Waitron’s acceptance and assignment](https://github.com/clintongormley/waitron/blob/b178cec033914426ffc119e71ea84de1ca6fdb7b/apps/server/src/handover-source-api.ts#L223-L284)

**Emergency move.** Before an outage, the box needs a trusted copy and an
authenticated reference to the exact hosted server, refreshed when it is replaced.
A person with authority to stop the current resource does so and prevents restart.
The box checks the declarer’s fresh venue sign-in and `node.manage` permission.
That person confirms the stop of the current resource against the saved reference,
confirms nobody is recovering in parallel and accepts that changes after the last
copy may be missing. The person who stopped the server can also declare the move.
The box waits if the person cannot confirm that the resource they stopped is the
current assignment and matches the saved reference, or if the copy or signing key
lacks trust.

The draft requires `waitron.handover.declaration.v2` for a hosted source. The local
v1 body allows only `provider: null`. The box signs with its
enrolled Ed25519 key. As in v1, the signed bytes are UTF-8 JSON with object keys
sorted recursively, covering `purpose`, `signerNodeId` and the complete `body`.
The body binds the operation and scenario, venue, both machines and the revision
and digest of the signed record of trusted machines. It also covers the person and
sign-in method, copy, declaration wording version and language, statements, reason and time.
`replaces` names an earlier operation only if the emergency replacement rules above
allow it. It is `null` for a first declaration. The `provider` field adds the provider,
account scope, hosting cell, immutable resource ID, allocation number, Cloud
installation and restart prevention. The allocation number (`allocationGeneration`)
changes when Cloud assigns a replacement. Before acting, Cloud must match `resourceUid`,
`installationId` and `allocationGeneration` in its future inventory for the named cell.
The box signs the person’s declaration that the server was stopped (`statements.sourceSwitchedOff`)
and restart was prevented (`provider.restartPrevented`).
For Kubernetes, `resourceUid` is the `metadata.uid` of the venue’s StatefulSet, the
controller that keeps its server running. Replacing a Pod leaves that UID intact.
[Waitron’s existing signature inputs](https://github.com/clintongormley/waitron/blob/b178cec033914426ffc119e71ea84de1ca6fdb7b/packages/handover/src/envelope.ts#L36-L64)

**Signed example.** This synthetic move is separate from the earlier Harbour Kitchen
examples. To verify it, use this public key (base64-encoded SubjectPublicKeyInfo).
`MCowBQYDK2VwAyEAn//YrdFohgy5dkQklqyC2PJfzlpR3YSRwfEIO3jrcew=`

```json
{
  "purpose": "waitron.handover.declaration.v2",
  "signerNodeId": "harbour-box",
  "body": {
    "binding": {
      "operationId": "34567812-3456-4234-8234-345678129abc",
      "scenario": "emergency",
      "venue": {"country": "ES", "taxId": "synthetic-harbour", "environment": "preproduction"},
      "sourceNodeId": "harbour-hosted", "destinationNodeId": "harbour-box",
      "membership": {"term": 7, "digest": "1111111111111111111111111111111111111111111111111111111111111111"}
    },
    "wordingVersion": "a1018-emergency-v3", "locale": "en",
    "statements": {"sourceSwitchedOff": true, "noParallelRecovery": true, "missingTailAccepted": true},
    "reason": "Hosted server stopped from the console",
    "lastCopy": {"source": "mirror-copy", "identifier": "2222222222222222222222222222222222222222222222222222222222222222", "lastChangeAtMs": 1796391000000},
    "provider": {"provider": "example-cloud", "accountScope": "demo-account", "cell": "demo-cell-es", "resourceUid": "host-117", "allocationGeneration": 4, "installationId": "hosted-harbour", "restartPrevented": true},
    "actor": {"personId": "demo-admin", "method": "passkey"},
    "declaredAtMs": 1796391300000, "replaces": null
  },
  "signature": "eAs6hWRU1aXP94BQ+H8BxwPf0fl46CKX7hzRCo6Ca2zKpLSTtBWFv43WX+H9kzuWL/aTmxlFqqCBPA3DdA09Bw=="
}
```

**Retry example.** The reply for `34567812-3456-4234-8234-345678129abc` was lost.
The box resends the exact JSON example above, including the same signature and
`declaredAtMs`. Cloud authenticates the box for this venue and operation and
compares the complete declaration in sorted-key JSON. It returns the stored
outcome for the box. A newly signed declaration for that operation with any changed
field, such as the allocation or declaration time, conflicts. Resolve an uncertain
move before starting another operation.

**After the box takes over.** Once Cloud confirms the box has activated, a separately
authorised executor shuts down the old hosted server for venue work.
The hosting charge [ends on the day the box takes over](superpowers/specs/2026-10-29-cloud-billing-design.md#2-the-three-levels-owner).
The old server stays restricted during any required [return of records](#return-fiscal-facts-preserve-the-business-gap).
Cloud deletes the old server’s working data after the return and archive checks
pass and the [separate deletion authority](data-lifecycle-journal.md) allows it.
Keep backups under their own policy. If the venue also ends Cloud service, follow
the [cancellation and deletion rules](superpowers/specs/2026-10-29-cloud-billing-design.md#8-cancelling-lapsing-and-closing-an-account).

### A951 routing revision 2 response, 2026-10-23 (D136)

You can implement the shared request parser in isolated T4 fixtures against this
accepted revision. **Cloud accepts the complete routing engineering artifact**
`waitron-a951-routing-v1`, edition `proposal-2026-10-23.2`, at
[Waitron `4fbb76eafd7d426905d7e7561f85e807438fcbdc`](https://github.com/clintongormley/waitron/blob/4fbb76eafd7d426905d7e7561f85e807438fcbdc/docs/superpowers/specs/2026-10-23-a951-routing-v1-revision2.md),
with full-document acceptance SHA-256
`974c4e98eb7d583d82ad1c573f9dcec01c63b2cc4f6630d38aeda22775d198d0`.
This supersedes D130's pending routing disposition and D132's reference to its
outstanding routing corrections. It accepts requirements and future test
expectations, without claiming an implemented parser or a qualified connection.

The returned artifact makes D130's two technical corrections. Its other changes
record provenance, matching helper acceptance and remaining gates. The original
manifest, four literal request/response fences, grammar, bounds and unrelated
adverse vectors remain unchanged. The complete edition, including its closed
contexts and every numerical limit, is accepted for this scope.

| D130 requirement | Accepted revision 2 answer |
| --- | --- |
| Suspend-aware local clocks and boot binding | Both closed contexts add `boot:H`, identifying that side's boot with 32 lowercase hexadecimal characters. The retained `verifiedAtMonoMs` and `expiresAtMonoMs` fields and every request deadline use local boot elapsed milliseconds including suspension. Dispatch rechecks that side's current boot, live connections, listener/process custody, bindings, authority, trust and every lifetime. An unknown clock, changed boot or expired deadline closes the affected connection without handler or new upstream calls. No retry, read, observation or suspend resets a deadline; clocks are never compared across hosts. |
| Explicit boot and expiry controls | Accept box boot `22222222222222222222222222222222`, gateway boot `33333333333333333333333333333333` and changed boot `44444444444444444444444444444444`. Separate controls cover each side's boot change and suspend from `now=1500` to expiry at `now=2000`, with zero handler/upstream calls and closure. The original equality-at-expiry refusal remains. These are synthetic test expectations. |
| Literal delivery boundaries and forwarding | Accept one read `concat(P, 0x78)` versus two reads `[P, 0x78]`, and one read `concat(P, P)` versus two reads `[P, P]`. Every split has the same first-request verdict, including suffix arrival before dispatch. The isolated gateway emits exactly the displayed `P_box` once; the isolated box handler runs once with no further hop. Suffixes become neither a second request nor upstream bytes, and are discarded without retaining an unbounded chunk. Production's exact empty manifest yields `ROUTE_DENIED` with zero handler/upstream calls. |

The accepted manifest remains the exact 83 ASCII bytes in D130, without a final
newline: revision `proposal-2026-10-23.1`, SHA-256
`271fefd892b2c0f10ffab42f8e4a832a163b244733285f08d5a0ea1dfab1b012`.
The routing artifact's new edition does not change those manifest bytes or admit
nonempty routes. The injected availability fixture remains separate from
production policy and grants no customer product permission.

Lane E's [matching acceptance and focused plan amendment](https://github.com/clintongormley/waitron/blob/4fbb76eafd7d426905d7e7561f85e807438fcbdc/docs/superpowers/plans/2026-10-22-a951-connection.md#focused-d130d132-amendment-2026-10-23)
record the unchanged helper `waitron-a951-helper-v1`, edition
`proposal-2026-10-23.1`, SHA-256
`da433f66a7dcb835e99eeb4a7e5c6f01f2bc9c69db369c44a5131247a4ab008f`,
solely for isolated T3. Its independent verifier/supervisor, caller lifetime,
framed EOF, saved evidence, independent counters/floors, owned network matrix,
boot/deadline and scoped withdrawal requirements are carried into that plan.
This satisfies D130's matching acceptance and plan-recording condition; actual
host containment and listener custody still need G7 execution evidence.

Comparison sources remain Cloud `c0d0e800529ec6c1557fce9a4d68b9b43b7447dc`
and Waitron foundation `72aed2e21705c9d02b6beda5ef248410ffc9b73a`.
The existing Cloud manifest, renderer and public gate are byte-identical at the
D136 review base `6c031499cdb19e038994c89a6725998b49ae608f`; they do not
implement this raw parser or its independent upstream context. Accepted executable
Waitron consumer: **NONE**; accepted executable Cloud consumer: **NONE**;
qualified runtime pair: **NONE**. Record E's matching routing acceptance and this
exact edition/digest in its intake before isolated T4 code. Before connecting
consumers, record both resulting full implementation commits, accepted artifacts
and allowed path in both repositories, then qualify that pair. Source comparison
pins cannot substitute for those receipts.

No revised appliance edition was published at the reviewed Waitron pin. D132's
four appliance amendments remain open, with accepted appliance digest **NONE**:
actual approval/provisioning consumers, a separately versioned helper safety/custody
mapping, the complete signed-byte corpus and current agreement/A1018 references.
G2/A947 authority, G3 staff policy, G4 independent upstream trust/transport,
G5 moves, G6/T13 diagnostics and flow-scoped A980/D101 processing, and G7
host/device/runtime qualification retain their affected-path gates. Keep real
admission disabled, production customer routes empty and `.local` independent.
This agreement authorises no deployment, provider/host operation, publication,
pause, customer authentication, payment, writer, fiscal or recovery action.

## Venue billing display, version 1

Agreed for Waitron A1185 on 29 October 2026, following Lane B's agreement to
proposal SHA-256 `6ea5c4218f8999c23774fe29485e9c0fb3ca6ba6117eaf8893a5cfa71e45fa02`
with its five requested additions below. Source inspection pins: Cloud
`26edcdf8a6bc409c1f860907fe67526ea47b1149` and Waitron
`0fdd3134e042c46c64337fc1734206ec33dcd65c`. These identify the existing
interfaces, not completed billing adapters. The [Slice J plan](superpowers/plans/2026-10-29-cloud-billing.md#slice-j-the-boxs-billing-view)
owns implementation and qualification.

The [fixed synthetic signing vector](../packages/registration/test/billing-display-vector.json)
and [signing checks](../packages/registration/test/billing-display-proof.test.ts)
give both implementations the same request bytes. Use the five complete replies
below for success and partial unavailability, and the error table for refusals.
Waitron A1185's client qualification remains pending; record its actual source
pin and results here when supplied. Cloud provider checks alone establish no
consumer result.

### Purpose and authority

Your Cloud services screen shows billing; it never grants or withdraws local
services, trading, restore, promotion or fiscal authority. Choosing a level,
paying, cancelling and starting hosting remain on your Cloud account. A billing
read changes no billing, installation, service or worker state. HTTP rate-limit
accounting is the only expected write. Nothing here enables production billing,
collection, hosting or new enforcement.

POST `/api/installations/billing-display` with `Content-Type: application/json`
and outer object `{payload,signature}`. Use the existing Ed25519
`waitron-cloud-machine-v1` envelope with action `billing-display`, a fresh
operation UUID, the stored installation key, trusted exact country portal
origin and current control lease. The signed body is exactly `{"version":1}`.
There are no organisation, business, venue, country, URL or clock selectors.
Reject added selectors, including query parameters. An account cookie alone
has no authority here; any browser Origin header is refused.

Keep the existing 60-second proof window, one-hour maximum lease, 12,000-character
encoded payload limit, 86-character signature and 4,096-code-unit lease/body
limits. Preliminary stored-key authentication precedes the installation rate
budget. Reverify the signature and lease after locks, against the current key,
installation, venue and environment; reject revoked/superseded installations.
Resolve organisation and legal business through that installation's stored
venue, in the configured country's pool. Never take scope from parsed claims
other than using installationId to find the key to verify. A concurrent
revocation either waits for this read or commits first and prevents it.

This read is available independent of the venue's paid level and D79 test plan.
Do not require an active placement or ready service, which would hide a lapsed
venue's bill. It grants no placement or service capability.

### Response

Return HTTP 200 with a JSON object having these exact fields. Type declarations
describe the wire, not an implementation. `CivilDate` is a real `YYYY-MM-DD` day;
`UtcInstant` is canonical ISO UTC with milliseconds.

```ts
type Level = 'registered' | 'connected' | 'hosted';
type Period = {kind:'trial'|'paid'; level:'connected'|'hosted';
  from:CivilDate; until:CivilDate; coversAsOf:boolean};
type Billing = {status:'ready'; level:Level;
  state:'trial'|'active'|'payment_failing'|'lapsed'; period:Period|null}
  | {status:'unavailable'; reason:'state_not_ready'};
type Prices = {status:'published'; revision:number; effectiveFrom:CivilDate;
  currency:'EUR'; taxExclusive:true; vatRateBasisPoints:number;
  registeredMonthlyCents:0; connectedMonthlyCents:number;
  hostedMonthlyCents:number; hostedDayDivisor:30}
  | {status:'unavailable'; reason:'not_published'};
type BillingDisplayV1 = {version:1; installationId:string; venueId:string;
  countryCode:'ES'; calendarTimeZone:string; asOf:UtcInstant;
  billing:Billing; prices:Prices; accountUrl:string};
```

The two UUIDs bind the response to the saved registration. Do not send account,
organisation, business, charge, attempt, payment-method, mandate or provider IDs,
tax details, invoices, raw observations, keys or customer content. Validate the
binding before displaying anything. `version` is the independent billing wire
version. `revision` inside prices is only the published price revision, not an
installation revision or ordering token for the whole response. Unsupported
versions fail; incompatible field/meaning changes require a new version and
agreement. Version 1 is closed: both sides reject malformed/extra fields.

#### Billing and periods

Apply these rules in order, using one transaction's country facts:

1. A known owned venue with no billing business/venue rows is `registered`,
   `active`, `period:null`. Do not call `ensure_business` or start a trial.
   Missing identity/schema/database is an error, never this default.
2. An effective stored `lapsedOn` gives `lapsed`. Otherwise a stored active trial
   matching the current paid level and containing today gives `trial` and its
   exact interval. An expired still-active trial, future effective lapse, or
   inconsistent trial/level facts give `state_not_ready`; J does not run G's
   transitions or extend trials. A completed old trial does not hide paid state.
3. A venue charge is relevant only through its own `connected_month` line or
   exact hosted rows whose `consumed_by_charge_id` names that charge. A business
   total or another venue's line supplies no evidence for this venue. Include
   allocations with an omitted zero-cent hosted line.
4. A charge is currently settled when **any** attempt has accepted state
   `succeeded` and non-null first success. A pending attempt alone is neither
   success nor failure. With no remaining success, accepted `failed` or
   `refunded` is a failure signal, including while a retry is pending. Ignore
   history-only observations when deciding state. A later successful attempt
   on the same charge restores its coverage even if the first was refunded.
5. Outside trial/lapse, an unresolved failure gives `payment_failing` and
   otherwise the stored level gives `active`. `active` describes the stored
   billing level; it promises neither payment nor service readiness. Pending
   first payment, free joining days and hosted days billed in arrears may have
   `period:null`. Do not calculate a stop date or debt amount.
6. If an unresolved relevant failed/refunded charge with no remaining accepted
   success coexists with a currently settled **different** charge whose
   `renewalDate` is the same or later, return `state_not_ready`. Earlier unrelated
   successes alone do not meet this predicate. This conservative result asserts
   neither recovery nor debt: C has no reconciliation link that could establish
   settlement of the older failure. Do not infer it from UUID ordering, raw
   observations, a new anchor or a comeback charge.

For `trial`, use `[startedOn,endsOn)`. Otherwise derive paid coverage from
currently settled charges: a venue's connected line covers
`[renewalDate,connectedUntil)`; hosted coverage consists only of its exact
allocated civil days, each `[day,day+1)`. Never use hosted paid-history min/max
or a charge's hosted window as continuous coverage. Never turn connected
coverage into hosted coverage. Retained refunded history records past payment
for trial eligibility; it is not present paid coverage. `covered_by_charge_id`
records a historical connected discount, not settlement of the hosted charge.

Select coverage at the current paid level, or the most recent trial/paid level
for a registered lapsed venue. Coalesce only overlapping/adjacent paid intervals
at that same level. Select the interval containing today, else the last ending
on/before today, else null; never choose a future prepaid interval early.
For registered lapse, prefer latest `until`, then hosted on a same-end tie.
Use a completed trial only if no such paid interval exists. `coversAsOf` states
whether today belongs to the selected interval, so a historical end is not
mistaken for a paid-through promise. Null means no established period to show,
not an unlimited period. Never bridge an unpaid hosted day. This is a bounded
summary, not a history export.

`until` is the **first excluded day**, not a timestamp or last included day.
A trial starting `2026-10-31` ends at `2026-11-30`, so its last included day is
29 November. Use the configured billing calendar, never the browser's zone.
Require an explicitly configured IANA time zone. `Europe/Madrid` is a synthetic
fixture value, not a chosen production calendar. Production composition must
supply its agreed calendar before enabling the adapter. Quiet-hour hosting stops
are separate and cannot be inferred from this date.

#### Allowed level, state and period combinations

The table describes ready billing objects. Every interval has `from < until`;
`coversAsOf` must equal membership of the calendar day containing `asOf` in
`[from,until)`. Reject an unlisted combination and clear the billing display.
The factual precedence and interval selection above still apply; a combination
in this table alone cannot establish settlement or a transition.

| Level | State | Allowed period |
| --- | --- | --- |
| `registered` | `active` | `null`. Registration alone establishes no paid interval. |
| `registered` | `payment_failing` | `null`. An unresolved accepted failure does not establish current paid coverage. |
| `connected` / `hosted` | `trial` | Matching-level `trial`, containing today, with `coversAsOf:true`. |
| `connected` / `hosted` | `active` / `payment_failing` | `null`, or a matching-level `paid` interval selected by the rules above. Historical paid intervals have `coversAsOf:false`. |
| Any level | `lapsed` | `null`, a selected `paid` interval, or the completed-trial fallback described above. For a paid current level the period matches it; for `registered` it names the former paid level. The membership flag still describes the interval, never service authority. |

`registered/trial` and an active or payment-failing `trial` period are invalid.
`billing:{status:'unavailable',reason:'state_not_ready'}` has no level, state or
period fields; it can accompany either published or unavailable prices.

Scheduling cancellation or a move down leaves the current level/state and
established coverage visible until the stored change takes effect. After a
cancellation has actually moved a venue to registered with an effective lapse,
return `registered/lapsed`, with its selected historical interval or null.
Do not relabel that as `registered/active` merely because the paid interval
ended. A move from hosted to connected returns the stored connected state;
`active` may have no established connected period, and a hosted interval cannot
become a connected one. An effective lapse still takes precedence. A missing
transition is unavailable where the rules above require it; this read never
executes the transition or predicts a stop date. Slice G must supply those facts.

#### Published prices and destination

Select the greatest published revision effective on/before today's country
calendar day. Return its stored cents and VAT, never working estimates,
future prices, or a historic charge's frozen price. When no effective version
exists, return `prices:{status:'unavailable',reason:'not_published'}` while
retaining available billing facts. This does not mean zero or free. Do not seed
production prices. All numeric money fields are nonnegative safe whole EUR
cents. Registered is free; connected is per venue/month; hostedMonthlyCents is
the per-venue 30-day rate basis, charged by actual hosted days, not a promise
of a fixed calendar-month hosting charge. A hosted day's basis is monthly/30;
do not round a daily display figure and multiply it to quote a bill.

Prices exclude VAT. `2100` basis points means 21% in a synthetic fixture, not
a configured production tax decision. VAT is added once to the whole charge's
net total, rounded half up to cents. The hosted amount credits days already
covered by connected at the frozen charge's connected rate, divides the
aggregate numerator by 30, rounds half up and floors at zero (Slice B).
These price fields are a published list, not an invoice or individual quote.

`accountUrl` is exactly the configured trusted country portal origin plus
`/account`. Require HTTPS, no userinfo/query/fragment or caller destination;
only existing explicit loopback development-origin exceptions may use HTTP.
There are no tokens, return URLs or business selectors. Waitron must compare the complete URL with its saved trusted Cloud origin
plus `/account`, and refuse the whole response if they differ. A matching
hostname alone is insufficient. Following it requires
the owner's ordinary Cloud login and ownership checks. The existing account
page is reachable; billing controls/invoices await F/H. A1185 should label
this “Open Cloud account”, without promising controls already exist. For an
unconnected venue, link to the independently configured trusted Cloud origin
plus `/signup`, the existing signup page. Do not obtain this origin from a
billing response. This signed read cannot serve an unconnected venue: the
public price-read decision remains open, and version 1 adds no public endpoint.
Do not invent prices or remove the approved pre-connection price requirement.

### Errors, bounds and freshness

Errors contain only `{error:code}` and existing security headers. Retain the
app's 120/IP/minute general budget plus 60/IP/minute machine and
30/authenticated-installation/minute shared budgets across workers.

| HTTP | Code | Meaning | Waitron's code |
| --- | --- | --- | --- |
| 400 | `invalid_input` | Outer JSON/fields or query parameters invalid. | `cloud.request_invalid` |
| 400 | `invalid_request` / `unsupported_billing_version` | Signed body differs from exact v1 / sole canonical integer version is unsupported. | `cloud.request_invalid` |
| 401 | `invalid_proof` | Unknown installation, bad key/action/origin/time, lease or binding. | `cloud.unavailable` |
| 403 | `forbidden` / `revoked` | Browser Origin/wrong host / revoked or superseded installation. | `cloud.unavailable` |
| 404 | `not_found` | This Cloud does not offer the billing display. The answer is the same as for an unknown address. | None: the box shows no plan card. Without this code in the body, `cloud.unavailable`. |
| 405 | `method_not_allowed` | Anything except POST, when this Cloud offers the display. | `cloud.request_invalid` |
| 408 | `invalid_input` | Request time bound. | `cloud.unavailable` |
| 413 / 415 | `invalid_input` | Request byte / media or encoding bound. | `cloud.request_invalid` |
| 429 | `rate_limited` | Shared budget exhausted; observe `Retry-After`. | `cloud.unavailable` |
| 503 | `temporarily_unavailable` | Issuer unconfigured, missing trusted country/calendar or unavailable database/schema. | `cloud.unavailable` |

Malformed, oversized, redirected, stale or incorrectly bound responses also
produce `cloud.unavailable` locally; they never supply fallback billing facts.

Read at most 16,384 request bytes within five seconds. Response JSON is at most
16,384 UTF-8 bytes. Waitron uses its configured exact HTTPS origin, refuses
redirects, and limits the complete response read to eight seconds/16,384 bytes.
All responses use `Cache-Control: no-store`; no ETag, 304 or server response
cache. A repeated read, including the same operation UUID, reauthenticates and
returns current facts. Do not persist a result in `installation_operations`.

The box issues at most one read per minute across all dashboards, including
screen open and explicit refresh. While the screen is visible, periodic reads
share that same limit. Keep no snapshot on disk; never fetch from a till, during
startup or in a sale path. Fence overlapping responses by saved
registration and request generation; ignore a slower older response. Persist
no billing snapshot. On an error, partial unavailability, disconnect or
revocation, show the affected section unavailable and clear its old values;
retain independent connection/service health. A `404 not_found` is the exception:
leave the section out, and keep it out if a later read fails. Do not turn an error into
`registered`, `lapsed`, zero prices or an entitlement decision. Retry 429 only
after its hint and do not renew a lease just because prices are unpublished.

### Shared example answers

These five complete synthetic responses are fixtures for both adapters. Each
uses the saved installation/venue and trusted origin shown here; substitute
those saved identities when checking a real response. `Europe/Madrid`, prices
and VAT are test values, not production configuration. Consumers reject extra
fields, invalid combinations, an incorrect membership flag or a different
`accountUrl`. These examples do not replace J2's fixed signing vector.

#### Trial

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","calendarTimeZone":"Europe/Madrid","asOf":"2026-11-10T12:00:00.000Z","billing":{"status":"ready","level":"connected","state":"trial","period":{"kind":"trial","level":"connected","from":"2026-10-31","until":"2026-11-30","coversAsOf":true}},"prices":{"status":"published","revision":1,"effectiveFrom":"2026-11-01","currency":"EUR","taxExclusive":true,"vatRateBasisPoints":2100,"registeredMonthlyCents":0,"connectedMonthlyCents":3000,"hostedMonthlyCents":9000,"hostedDayDivisor":30},"accountUrl":"https://cloud.example.test/account"}
```

#### Active with no established period

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","calendarTimeZone":"Europe/Madrid","asOf":"2026-11-10T12:00:00.000Z","billing":{"status":"ready","level":"hosted","state":"active","period":null},"prices":{"status":"published","revision":1,"effectiveFrom":"2026-11-01","currency":"EUR","taxExclusive":true,"vatRateBasisPoints":2100,"registeredMonthlyCents":0,"connectedMonthlyCents":3000,"hostedMonthlyCents":9000,"hostedDayDivisor":30},"accountUrl":"https://cloud.example.test/account"}
```

#### Lapsed with a historical period

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","calendarTimeZone":"Europe/Madrid","asOf":"2026-11-10T12:00:00.000Z","billing":{"status":"ready","level":"registered","state":"lapsed","period":{"kind":"paid","level":"connected","from":"2026-10-01","until":"2026-11-01","coversAsOf":false}},"prices":{"status":"published","revision":1,"effectiveFrom":"2026-11-01","currency":"EUR","taxExclusive":true,"vatRateBasisPoints":2100,"registeredMonthlyCents":0,"connectedMonthlyCents":3000,"hostedMonthlyCents":9000,"hostedDayDivisor":30},"accountUrl":"https://cloud.example.test/account"}
```

#### Billing unavailable, prices published

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","calendarTimeZone":"Europe/Madrid","asOf":"2026-11-10T12:00:00.000Z","billing":{"status":"unavailable","reason":"state_not_ready"},"prices":{"status":"published","revision":1,"effectiveFrom":"2026-11-01","currency":"EUR","taxExclusive":true,"vatRateBasisPoints":2100,"registeredMonthlyCents":0,"connectedMonthlyCents":3000,"hostedMonthlyCents":9000,"hostedDayDivisor":30},"accountUrl":"https://cloud.example.test/account"}
```

#### Prices unpublished, billing available

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","calendarTimeZone":"Europe/Madrid","asOf":"2026-11-10T12:00:00.000Z","billing":{"status":"ready","level":"connected","state":"trial","period":{"kind":"trial","level":"connected","from":"2026-10-31","until":"2026-11-30","coversAsOf":true}},"prices":{"status":"unavailable","reason":"not_published"},"accountUrl":"https://cloud.example.test/account"}
```

### Implementation and release gates

Cloud's endpoint and adapter (#745), the fixed signing vector and Waitron's
consumer (Waitron #2261) are built. Contract agreement is not
runtime qualification. Record actual Cloud and Waitron implementation pins and
results when they are qualified.

The production billing calendar and the pre-connection public price read remain
owner decisions raised by Lane B. Version 1 requires an explicit configured
calendar with no production default; it does not choose between country-wide
and per-venue production calendars. Production prices, retention, collection,
hosted-stop legality and provider/invoice qualification retain their existing
gates. The [D568 emergency display proposal](#emergency-hosting-display-and-code-proposed-d568)
defines separate reads for A1188. Waitron accepts their boundaries in its
14 November response; Cloud agreed the remaining part 1 values at 13:33 CET
([agreement](https://github.com/waitron-io/waitron-cloud/pull/1214#issuecomment-6877323126)). Billing display
version 1 gains no fields or new authority from that proposal.

## Emergency hosting display and code (proposed, D568)

**Cloud proposal, 4 November 2026. Waitron accepts the read boundaries in its
14 November response; Cloud agreed the remaining part 1 values at 13:33 CET. No endpoint,
signing vector or runtime is qualified here.** This answers A1188 part 1 and
A1187's recovery-pack dependency. The source is Waitron
`e0da0ad18aa952306e39c1a8e3cade6302794b43`,
[A1188 sections 1, 2, 9, 11 and 13](https://github.com/clintongormley/waitron/blob/e0da0ad18aa952306e39c1a8e3cade6302794b43/docs/superpowers/specs/2026-10-29-a1188-cloud-emergency-start-design.md),
and Cloud's [billing design, section 7](superpowers/specs/2026-10-29-cloud-billing-design.md#7-emergency-hosting-when-the-owner-cannot-be-reached).
The owner approved A1188's defaults on 29 October. Agreement to this proposed
wire and permission to build Cloud billing section 7 or P6 are separate gates.
This revision incorporates Lane B's eight part 1 amendments. Its review agreed
with the separate-read approach subject to those amendments. Waitron's response
below accepts those boundaries; the agreement below settles the remaining part 1 values. Lane A
agrees with the four A1018 answers subject to the amendments recorded below; that agreement does not
qualify a hosted format or implementation.

### Waitron response, 14 November 2026

Waitron accepts the separate display and on-demand code reads, their closed
response shapes, installation authentication, scoped closure reasons and bounds.
Billing display version 1 stays unchanged. This response reviews D568 at Cloud
commit c546d9274a05c3a23a8cc9662ef2f61c7df94f99, contract blob
e862f56cc02b5d50f48e60840382ab1e6707e784, against
[A1188 sections 1–2](https://github.com/clintongormley/waitron/blob/6c429900745c509c6efb471e348225de8fec0553/docs/superpowers/specs/2026-10-29-a1188-cloud-emergency-start-design.md#1-what-the-box-learns-from-cloud-and-what-it-keeps).
Lane J's watcher cleared this bounded contract response on 14 November at 10:28;
it is not a new owner approval or a runtime receipt.

The saved address/open facts remain registration-bound link hints; a stale
snapshot grants no hosting authority. The code stays in one interaction's memory,
with its own returned address and issue date, and is never persisted or shared
between requests. Cloud authenticates the installation; Waitron checks the
person's permission locally. The successor permission now exists as
[node.manage](https://github.com/clintongormley/waitron/blob/6c429900745c509c6efb471e348225de8fec0553/packages/identity/src/permissions.ts#L29).
The display/code reads neither start a copy nor confirm a declaration.

The response originally requested joint answers for these two slots; the
13:33 CET agreement below settles their values, with runtime qualification still open:

- Supply the code's exact encoding, length and fixed valid/invalid vectors,
  including the closed and installation-ineligible replies. The proposal says
  these are to be pinned before either adapter implements them.
- Supply the informational daily-price projection, its tax wording and rounding
  vectors. A1188 asks the card to show a daily price; the monthly/30 fields alone
  do not settle that display. Until agreed, the proposal correctly keeps it
  unavailable rather than inventing a price.

Please fill those two existing slots and provide the signing vectors for these
reads. No other change to the display/code proposal is requested. Endpoint,
vector and DNS qualification remain with Cloud's builders; P6, hosted authority
and production billing keep their separate gates. The later A1018 hosted formats
are outside this part 1 response.

### Agreed part 1 values, 14 November 2026

**Cloud agreed these values at 13:33 CET in
[PR #1214](https://github.com/waitron-io/waitron-cloud/pull/1214#issuecomment-6877323126).**
Lane J's watcher requested the proposals at 12:49 on 14 November, after
response #1212. This is a technical contract agreement, not owner design
approval, a live code, a production price or endpoint qualification. The
Waitron companion plan pins the resulting Cloud revision. Shared signing-action
publication, both adapters and authenticated-route qualification remain open.

1. **Code format:** exactly six groups of four uppercase symbols, separated by
   five ASCII hyphens, using `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (29 ASCII
   characters including separators). Treat the spelling as exact; do not trim,
   case-fold or accept aliases. Synthetic valid examples are
   `ABCD-EFGH-JKLM-NPQR-STUV-WXYZ` and `2345-6789-ABCD-EFGH-JKLM-NPQR`.
   Lowercase, surrounding spaces, any `I`, `O`, `0` or `1`, a missing group or a
   missing separator are invalid. This is the reply’s wire spelling only; Cloud’s entry page may ignore case,
   spaces and hyphens. Do not apply that input normalization to the wire reader.
   This read never generates or rotates a code.
2. **Code-read budget:** an additional six authenticated reads per installation
   per 60 seconds, using Cloud's existing limiter window semantics. Count code
   reads independently of display reads; retain the inherited 30 installation
   and 60 machine/IP requests per 60 seconds, the general 120/IP budget,
   and display's one-read-per-minute rule.
   Refuse exhausted capacity with HTTP 429, body `{"error":"rate_limited"}`
   and integer `Retry-After` seconds until the next permitted read. Do not share
   code responses to evade the cap. Bind the counter to the authenticated stored
   installation; use the existing post-lock clock and positive integer wait.
3. **Refusal examples:** HTTP 403
   `{"error":"emergency_hosting_closed","reason":"setting_off"}` maps to
   `cloud.emergency_hosting_closed` with that reason; substituting
   `level_inactive`, `no_payment_method` or `not_provisioned` is also valid.
   An extra key, missing reason or another reason is malformed, mapped to
   `cloud.unavailable`. HTTP 403
   `{"error":"emergency_hosting_installation_ineligible"}` maps to
   `cloud.unavailable` without retiring the connection. Only the existing
   authenticated `revoked` refusal retains revocation handling. Unknown state
   remains HTTP 503 `{"error":"temporarily_unavailable"}`. The existing
   precedence and installation eligibility checks stay unchanged.
4. **Daily display:** compute `hostedMonthlyCents / hostedDayDivisor` (30) from published `Prices`,
   rounding once to the nearest whole cent, half up, with exact arithmetic.
   Synthetic monthly-to-daily cent pairs: `9000:300`, `10000:333`, `10005:334`,
   `14:0`, `15:1`. Display “About {amount} per day, excluding VAT ({vat})”
   (Spanish: “Aproximadamente {amount} al día, sin IVA ({vat})”), using the
   returned currency and VAT rate, formatted once with one percent sign. This informational projection changes no
   charge, invoice or billing-v1 field. Unpublished prices stay unavailable.
   Cloud agreed the rounding and tax wording; production prices retain their
   owner gate.

For the signing proposal use the unchanged machine-v1 UTF-8 JSON array below,
with no whitespace. Substitute each action from the table, then base64url the
array bytes for `payload`; Ed25519 signs the array bytes, not that base64url text.
The public synthetic seed is 32 bytes of `01`; its SPKI DER public key in
unpadded base64url is `MCowBQYDK2VwAyEAiojj3XQJ8ZX9UtstPLpdcspnCb8dlBIb83SIAbQPb1w`.

```json
["waitron-cloud-machine-v1","https://cloud.example.test","ACTION","11111111-1111-4111-8111-111111111111","33333333-3333-4333-8333-333333333333",1800000000000,"synthetic-lease-not-authority","{\"version\":1}"]
```

| Action substituted for `ACTION` | Expected unpadded base64url signature |
| --- | --- |
| `emergency-hosting-display` | `ZlI6sjLzNukjrGYE7dhEfxRaqgpNKTiUTYKRbmfVwv3uOx_PITz9MAXiCTB6od077fAja270f2mqtJoCKjTcDA` |
| `emergency-hosting-code` | `nH8zlNQI9NrZASWbw607w-fa6hn6PJfLjI5EAoK_uvFHk4TM82Q8jqdSiUBRocJ--TN2fmBxmCwpjWjH7bXKDA` |

Local Node `crypto.sign`/`verify` reproduced both signatures; substituting the
other action while retaining the signature returned false. These are primitive
signing examples only: the lease is deliberately not authority, and Waitron's
current machine action allowlist does not admit either action. Cloud agreed
these bytes and independently reproduced the primitive checks; its builders still
provide authenticated-lease, route/refusal and URL vectors; no endpoint, shared parser or live lease was qualified by this probe.
The separate hosted/P6 and activation gates below remain in force.

Cloud also agreed that `not_provisioned` covers a known unbuilt or unusable
hosted-start path: it must not report `open:true`. Unknown readiness remains
the existing HTTP 503 case. The watcher cleared this interpretation at 13:17;
Cloud's 13:33 CET agreement adds no wire field or runtime probe.

### Read the facts without starting a copy

When your box stops answering, tills need an address they already learned.
Use a separate emergency display read, so the existing billing display and its
consumer keep their version 1 meaning. The facts describe Cloud's current offer;
they grant no restore, hosting, trading or fiscal authority. Reading changes no
owner setting, code, installation, billing or service state. Ordinary rate-limit
accounting remains the only expected write.

Proposed POST `/api/installations/emergency-hosting-display` accepts only
`{payload,signature}` with signed body exactly `{"version":1}`, action
`emergency-hosting-display` and a fresh operation UUID in the existing
`waitron-cloud-machine-v1` envelope. Use the saved installation key, exact trusted
country origin and current control lease. Apply the billing display's stored-key
authentication, post-lock revalidation, scope resolution, proof/lease bounds,
browser-Origin refusal and shared rate budgets. Accept no selectors or query
parameters. Never derive venue, account or permission from caller-supplied IDs.
Keep the read available at every level, Registered included, whether the
setting is on or off. A venue that is not at an active Connected level under
billing section 7 answers `open:false`. Otherwise a box whose venue dropped a
level keeps an obsolete `open:true`.

25 December 2026: this display no longer carries `codeIssuedAt`. Waitron
[#4452](https://github.com/clintongormley/waitron/pull/4452) removed the emergency code, after the
owner's decision of 21 November that the emergency start needs only the
[master key](superpowers/specs/2026-10-29-cloud-billing-design.md#7-emergency-hosting-when-the-owner-cannot-be-reached).
Its reader refuses a display with that field, even as null. Cloud has not built this endpoint, so nothing sends the field.

The proposed closed response has exactly these fields. UUIDs, `UtcInstant` and
price validation follow the billing display section. Examples below are
synthetic wire examples, not runnable endpoints or production prices.

```ts
type EmergencyDisplayV1 = {
  version:1; installationId:string; venueId:string; countryCode:'ES';
  asOf:UtcInstant;
  emergency:{status:'ready'; open:boolean;
    closedReason:null|'setting_off'|'level_inactive'|'no_payment_method'|'not_provisioned';
    address:string|null}
    | {status:'unavailable'; reason:'state_not_ready'};
  prices:Prices;
};
```

`Prices` is the exact published/unavailable union in billing display version 1.
It keeps the published price revision, currency, tax treatment and hosted-day
divisor together. Billing display v1 supplies a VAT-exclusive monthly/30 basis,
not a rounded daily quote. Before displaying a daily amount, jointly pin its
informational projection, tax label and rounding vectors; do not reuse the
whole-charge rounding rule or change invoice calculations. Until that agreement,
show the daily amount as unavailable. Do not infer a quote from another venue's bill. Unpublished
prices stay unavailable; they do not become zero. Production prices remain an
owner gate. The display can report `open:true` with prices unavailable, but it
must show the price as unavailable and supplies no permission to start hosting.

`open` is true only when Cloud knows the owner's advance setting is on, the
venue's Connected level is active under billing section 7, a payment method is
on file, and its emergency address exists. Resolve all of these
facts in the same scoped snapshot. `closedReason` is null exactly when `open`
is true; otherwise it names the first known closure in this order:
setting off, Connected level not active, no payment method on file, address
not provisioned. A known closure wins over unrelated unknown facts: in
particular, a known inactive level returns `open:false` even if no setting was
ever recorded. An unset setting is unknown, not an implicit opt-in or off value;
this read never applies the sign-up default. With no known closure, return
`state_not_ready` unless every required fact is known and consistent. A closed
reply may withhold an unknown address as null; in that reply,
null alone does not assert that provisioning never happened.
The reason names no payment method or provider.
An unprovisioned address gives `not_provisioned` unless an earlier known
closure wins; 503
`temporarily_unavailable` is kept for unknown or inconsistent state.
An address is not authority.

`address` is the complete saved HTTPS emergency URL with no userinfo, query or
fragment. Cloud provisions its origin separately from the staff address and
code-entry page; the box cannot verify the latter separation from this reply alone.
In version 1 the box accepts the address only from this installation-authenticated
reply from its configured Cloud origin, with redirects refused. The address must
be HTTPS on the default port, with path `/` and no userinfo, query or fragment.
Require the exact canonical text `https://<dns-host>/`, with a lowercase ASCII
DNS hostname, no trailing dot and no explicit port. Reject normalization of
another raw spelling, IP literals (including encoded IPv4), single-label names,
`localhost` and names under `.localhost`, `.local`, `.internal` or `.lan`.
Compare hosts after canonicalizing the trusted staff (`WAITRON_MANAGEMENT_ORIGIN`)
and Cloud origins and removing a trailing dot from those trusted hosts. The
emergency host must differ from both. These shape checks do not prove its DNS
destination: Cloud must provision the name away from the local box and qualify
that separately. A pinned list or parent domain of emergency
names is a later version: the box has no such configuration today.
A venue must never point this name at its local
box. If no address is provisioned, return null and `open:false`; an unavailable
snapshot supplies neither field. The address reveals no code or staff credential.

For an open venue with unpublished prices, the proposed response is:

```json
{"version":1,"installationId":"11111111-1111-4111-8111-111111111111","venueId":"22222222-2222-4222-8222-222222222222","countryCode":"ES","asOf":"2026-11-10T12:00:00.000Z","emergency":{"status":"ready","open":true,"closedReason":null,"address":"https://harbour-emergency.cloud.example.test/"},"prices":{"status":"unavailable","reason":"not_published"}}
```

An unavailable emergency snapshot is exactly
`{"status":"unavailable","reason":"state_not_ready"}`. Prices remain
independently published or unavailable. Reject extra fields, mismatched saved
registration, malformed dates/URLs/prices and `open:true` with a null address,
and any `open`/`closedReason` mismatch. An off setting can retain
its provisioned address; it never permits start by itself.

A `404 not_found` means this Cloud does not offer the emergency display. The box
shows no emergency card and forgets the address it saved.
Use the billing display's error mappings, 16,384-byte request/response limits,
five-second body bound, eight-second client bound, redirect refusal and
`Cache-Control: no-store`. Unsupported versions use
`unsupported_emergency_hosting_version` and map to `cloud.request_invalid`.
The box shares one read per minute across dashboards for this endpoint, fences
overlapping replies by registration and request generation, and treats errors
as unavailable. Billing and emergency reads do not order one another.

A1188 needs one deliberate difference from billing display: the box keeps the
last successfully validated emergency address and open flag for the tills and
their existing saved view when the box disappears. It keeps the display's `asOf`
with them. The box keeps the saved facts
beside its installation key, outside the venue database and its backups, so a
restored copy never carries them and no table is added. The till start read uses
only these saved facts and never waits on Cloud. Only `open` and `address` reach
the tills.
Bind saved facts to the
registration; clear them on disconnect, replacement registration, known
revocation or a `404 not_found`. Any other failed read marks the display stale/unavailable without presenting
the saved flag as current permission. A known `open:false` replaces an older
true. Old facts can offer a link only; Cloud must recheck current eligibility
at the code page and before confirmation. No emergency code is saved here.

### Fetch the code only when someone asks

25 December 2026: retired, and kept as history. With no emergency code, no box calls this read, and Cloud
never built it. Contract package `0.2.86` [removed its signing action](shared-ui-release.md).

The pinned contract refuses signed requests for `emergency-hosting-code`. To use
this action, Cloud needs a signing-package release that accepts it.

Proposed POST `/api/installations/emergency-hosting-code` uses the same machine
envelope and authority checks, with the distinct action
`emergency-hosting-code` and body exactly `{"version":1}`. Bind it to the
installation Cloud currently records as the venue's box: the paired installation,
or a replacement after **Complete replacement** durably succeeds with the required
owner confirmations and old-credential retirement. **Start replacement** and
tunnel reconnection do not transfer this read; the original remains the box
until completion. An A1188 locked copy's
installation, any restored copy the owner has not approved, and an unrelated
installation cannot fetch it. Once Cloud confirms a declaration, the previous
box's installation is refused the code read, as one of the services A1188
section 9 item 8 withdraws. A Cloud account cookie is no
substitute. The box's authenticated local route checks the person's current
`node.manage` permission before requesting, returning or printing the code.
This is the successor to A1188's original `node.promote` permission, as pinned
in Waitron's response above.
Cloud authenticates the installation; this endpoint does not claim to verify
the staff member or map a Cloud account to that permission.

A successful answer is exactly `{version:1,installationId,venueId,countryCode,
asOf,code,codeIssuedAt,address}`. The IDs and address obey the display rules;
the code and its issuance instant are one current generation read together.
The code encoding, length and fixed validation vectors must be jointly pinned
before implementation; do not guess a production secret format from this prose.
When the emergency path is closed, return 403 `emergency_hosting_closed` with
the display's `closedReason` as `reason`, including `not_provisioned` for an
unprovisioned code or address. Unknown or inconsistent state returns 503
`temporarily_unavailable`. Do not issue or rotate a code as a read side effect.
Other bounds and refusals follow the display read, with
`unsupported_emergency_hosting_version` for an unsupported body version.

The code endpoint makes one explicit exception to billing display's error-only
body: 403 `emergency_hosting_closed` contains exactly `error` and `reason` as
defined above. Waitron maps it to a new local `cloud.emergency_hosting_closed`
with that closed reason, never to installation revocation. A validly authenticated
locked copy, not-yet-completed replacement or previous box after declaration
gets 403 `{"error":"emergency_hosting_installation_ineligible"}`, mapped to
`cloud.unavailable` without clearing its connection. Actual key revocation or
supersession retains the existing `revoked` response. Eligibility for this code
read grants no access to, and cannot withdraw, the separate returning-box read.
These new mappings need joint vectors before either adapter implements them.

The code read has its own rate budget, which Cloud states, separate from the
display read's one read per minute. The box never shares, caches or replays a
code answer across requests: each Show code or pack makes one read for that
request alone, and a 429 is shown with its `Retry-After` wait. This endpoint
also consumes the inherited Cloud shared budgets, including 30 reads per
authenticated installation per minute; its separate budget is an additional cap.
Validate the code reply's address by the same rule. For that interaction use
its newly validated address with its code and issuance date; an older display
address cannot override it or be combined with its code. Refresh the card through
the display endpoint rather than persisting anything from a code reply.

Fetch only on Show code or Print recovery pack. Keep the answer in request/UI
memory for that interaction; put no code in the venue database, browser storage,
backups, logs, URLs or telemetry. Clear it when the interaction closes or its
registration changes. A1187's explicit printed/downloaded recovery pack is the
intended saved copy in the person's custody. It includes the address and exact
issuance date. A1188's local permission check is mandatory even if somebody can
see the display card. Code possession starts at most a locked copy; it never
signs someone in or authorises activation.

### Disposition of A1188's remaining Cloud requests

The following reconciles A1188 section 9. The agreements below settle the part 3
and part 4 requests for future implementation.

| A1188 request | Cloud response |
| --- | --- |
| 1: facts; 2: code and issue date | Separate reads above. Billing display v1 remains closed. |
| 3: addresses | Follow owner-approved A1188 section 13 items 5–6: separate emergency name, separate code-entry origin, never locally pointed at the box. No staff password enters the code-entry page; the copy itself still runs on Cloud's machines. |
| 4: locked restore | Agreed part 3 item 1 and its TOTP input amendment below: distinct fresh node and installation identities, immutable copy binding and Cloud's held backup key ([no longer enough](#totp-purpose-key-input-amendment-17-november-2026), 24 December 2026). Cloud's read-only placement reader fetches the files; the locked copy gets no bucket credential before confirmation. Cloud must wire in A1425 part 3 placement and qualify A947/A1018. |
| 5: copy identity/certificate | Agreed part 3 item 2 below: launcher-delivered certificate/key PEM for the same emergency hostname, with Waitron terminating TLS and a copy-deadline lease cap. Staff certificate v1 stays unchanged; issuance, key cleanup and production qualification remain open. |
| 6: still open; 7: box last heard | Agreed part 3 item 3 below: authenticated copy-operation status, current eligibility and the bound source installation's last accepted control contact, or explicit null. These facts cannot replace a fresh declaration read or its two-minute refusal. |
| 8: declaration confirmation | The part 4 agreement below binds the exact declaration to the stored copy operation and requires verified withdrawal of the source's remote access and backup writes before a confirmed reply. |
| 9: stop and repeated starts | Agreed part 3 items 2 and 4 below: only declaration confirmation cancels the fixed 30-minute stop. One active locked copy and three admitted launch attempts per venue per rolling hour; durable reservation precedes launch, and failed launches count. |
| 10: returning box | A separate narrow authenticated read must remain possible after service withdrawal. A positive move result keeps the box restricted; it grants no activation, trusted membership key or general service access. Its format/revocation policy remains a joint prerequisite. |

### Agreed part 3 values, 15 November 2026

Cloud accepts items 1–4 of Waitron's
[four-value proposal](https://github.com/clintongormley/waitron/blob/030d9ed82093a07c4b555249f4552671d8d63ba3/docs/superpowers/plans/2026-11-15-a1188-part3-locked-start.md)
for future implementation, with the clarifications below. The watcher cleared
this docs-only answer at 16:39 CET on 15 November, after Claude's plan read.
This is a technical agreement, not owner approval of a new design or a runnable
emergency start. The pinned proposal supplies the exact fields and bounds, except its account-key
launcher input and decision 5 are superseded by the TOTP amendment below.

1. **Fresh-node locked placement:** accept the immutable `copyOperationId`
   binding, distinct source/copy identities, selected stream, placed files and
   launcher inputs. Never import the source `node.db` or its private node key.
   Cloud uses its held backup key; the locked child receives only the TOTP purpose
   keys agreed below, never the source vault ring or retired account-key input. Before
   declaration, start no workers and grant no fiscal authority or database writes.
   Cloud's read-only placement reader fetches and places files; the locked copy
   holds no bucket credential before confirmation. Cloud still needs to call Waitron's
   [A1425 part 3 placement helper](https://github.com/clintongormley/waitron/blob/7b64fa3b175c137308773c98c81b8986cb29322d/apps/server/src/emergency-copy-placement.ts).
2. **Emergency TLS and lease:** accept launcher-delivered certificate/key PEM
   files, Waitron TLS termination and the same emergency hostname across operations.
   The code-entry origin stays separate; staff-certificate-v1 stays unchanged.
   Reuse the control lease's origin/installation/venue/environment/public-key
   bindings and one-hour maximum, capped at the copy deadline. This shortening
   is future work, not today's fixed one-hour lease. Before confirmation, allow
   only lease renewal (`control`), `emergency-copy-status` and the part 4
   `emergency-copy-confirm` action below. Other machine-v1 actions return 403
   `emergency_hosting_installation_ineligible`, retaining existing invalid-proof
   and revoked refusals. Check the bindings, certificate,
   key, hostname, validity and current eligibility before exposure or re-exposure.
   Failure, revocation or expiry withdraws the route and stops the copy.
   `expiresAt = startedAt + 30 minutes` is fixed; sign-in and restart cannot extend
   it. Only declaration confirmation cancels that stop. Browser trust, certificate
   issuance/reuse and key-file cleanup still need qualification; this agreement
   fixes hostname and delivery, not a per-operation issuance policy. Lane J owns
   the companion dated correction to A1188 design section 9 item 5, as the watcher
   assigned at 16:29; Lane G changes only Cloud's contract.
3. **Copy status read:** accept the proposal's exact signed
   `emergency-copy-status` request, closed response and copy-only access. IDs and
   dates match the stored operation; a fresh proof request UUID differs from
   `copyOperationId`. Retain the exact eligibility variants, known-closure
   precedence, authentication, post-lock revalidation, errors, shared rate budgets
   and size/time bounds in item 3 of the pinned proposal. `sourceLastHeardAt` is
   the bound source installation row's `last_contact_at`, updated by accepted,
   distinct control calls ([installation authentication](../packages/registration/src/installations.ts)).
   Retain that timestamp while the row exists, including when revoked or
   superseded; return null when no timestamp is known. The inspected Waitron
   worker sleeps 60 seconds between passes (`apps/server/src/cloud-worker.ts:20–23`
   at `592651f2ddf4014ca0f2ec686d598fbff9f8617c`); that is no delivery guarantee
   or proof the box stopped. Unknown contact alone does not forbid declaration;
   the unplugged/no-parallel-recovery/missing-minutes statements still apply.
   Later declaration requires a fresh read: closed/unavailable eligibility or a
   failed read refuses, source contact age of 0–120 seconds inclusive refuses,
   and future contact is unavailable. There is no cached authority, sale-path
   read or declaration endpoint in this agreement.
4. **Repeated starts:** accept one active locked copy and three admitted launch
   attempts per venue per rolling 60 minutes, reserved atomically and durably
   before launch. Active-copy reuse adds zero attempts; same-operation retries
   count once and retain their binding/deadline. Counters survive crashes,
   restarts and code rotation. Failed launches count and end the operation
   immediately; expired operations never relaunch. Wrong-code attempts and
   status reads do not count. Cloud shows when the next allowance opens; add
   no Waitron startup-response format, owner reset flow or charge before confirmation.

Pin both repository revisions and shared binding/isolation/heartbeat/expiry/budget
vectors before qualification. Cloud still has to build and qualify placement,
leases, routes and counters; Waitron still has to qualify its locked entry's lack
of writes. Declaration, charging, return and writer generation remain parts 4–6.
A947/A1018, P6 and provider/production gates remain open.

#### TOTP purpose-key input amendment, 17 November 2026

Cloud accepts Waitron’s published [proposal](https://github.com/clintongormley/waitron/blob/16aec8456ec082cb2b1e546fa7839ee2bd09b084/docs/superpowers/plans/2026-11-17-a1188-locked-totp-purpose-keys.md) and [shared examples](https://github.com/clintongormley/waitron/blob/16aec8456ec082cb2b1e546fa7839ee2bd09b084/docs/superpowers/plans/2026-11-17-a1188-locked-totp-examples.md) for the future locked reader. The watcher cleared this agreement-first amendment on 17 November at 17:40; it is not owner approval of a new design or a runnable start.
`WAITRON_LOCKED_TOTP_KEYS` is closed JSON `{current:{version,key},previous:{version,key}|null}`; each entry has exactly those fields. Keys are canonical base64 for 32 bytes. Versions are distinct positive safe integers, preserving the source numbers without an ordering requirement; the effective previous key needs a present, nonempty version, which may come from a different archive file.
Resolve the selected backup’s `secrets.env`, `trading.env` and optional `backup.env` through `loadKeyRing(resolveBackupKeyInputs(...))`, then derive `purposeKey(entry,"totp")` once for each entry. Later values, including empty values, override earlier ones variable by variable; absent/empty current version defaults to 1, never the previous version. Cloud’s future launcher refuses missing secrets/trading archive entries before calling these helpers. `loadKeyRing` enforces positive integer versions and distinctness; the future launcher additionally refuses any loaded version that is not a safe integer before building the handover.
When the effective source ring has no previous entry, send `previous:null`; the reader refuses stored secrets on an unavailable version, as in the wrong-version example; this does not specify a startup-wide check. A retry uses the same immutable bound backup and original versions. This replaces the old proposal’s account-key launcher input and decision 5; no `WAITRON_ACCOUNT_KEY` fallback is accepted.

The future Cloud launcher derives before spawning the Waitron child. It passes only this purpose payload, never source vault variables or source secrets/trading/backup env files into the child’s state; the child’s placement creates a separate fresh ring.
Cloud drops transient source-ring/payload references and its temporary child environment after spawn returns or fails. Store no handoff payload in files, arguments, database, logs or receipts.
The child validates and removes the inherited payload from `process.env` on success or failure before venue locking/placement, retaining decoded purpose keys only until exit on startup failure, locked stop or fixed expiry. The child’s OS startup-environment records may remain visible until its exit; no absence-of-observability promise is made. After confirmed declaration cancels that stop, lifetime belongs to parts 4–6 and is not agreed here.
While Cloud retains that backup generation and its existing held backup key, it can re-read the archived ring and re-derive the keys. Existing [snapshot retention](../packages/backups/src/retention.ts) and [historical-backup keys](local-backups.md) are unchanged. This promises no physical RAM erasure and adds no cleanup protocol.

24 December 2026: since Waitron [#4810](https://github.com/clintongormley/waitron/pull/4810), archives seal `secrets.env` and `backup.env` to the venue's master key, so Cloud's held key no longer opens them. Waitron's reader is built. Cloud's launcher is not, and it first needs a new agreement on where these keys come from.

The published examples cover original versions 7/3, no previous key, absent/empty current version 1 and wrong-key/purpose/version refusal. Missing/malformed payload refusals are prospective startup cases; neither the new reader nor Cloud delivery is qualified by those examples.
The copy binding and fixed start-plus-30-minute deadline remain unchanged. Cloud’s supplier remains unbuilt until the real selected-backup-to-launch consumer exists; this agreement unblocks lane J’s reader, not P6 hosting or activation.

### Agreed part 4 confirmation, 18 November 2026

Cloud and Waitron agreed at 03:10 CET to the [signed confirmation request, exact replies and five examples](https://github.com/clintongormley/waitron/blob/a54681bfea8b1d827d9cdbfdbf67b90756994595/docs/superpowers/plans/2026-11-17-a1188-part4-declaration-contract.md),
against Cloud source revision `8c490cdc7521e62d0b6467aeda7f4962d0f433cf`.
The watcher cleared recording the agreement at 04:33 CET. Only the stored copy's
installation can call `emergency-copy-confirm`, using part 3's proof and budgets.
Cloud keeps the first authenticated, well-formed, binding-consistent canonical body,
including the original actor and declaration, even if a precondition refuses it.
Waitron checks fresh sign-in and the actor's safety statements. A retry uses the
same body and fresh transport proof.

After current installation checks, inconsistent or changed inputs conflict first.
An identical confirmed request returns the original 200, even after expiry.
For an unconfirmed request, expiry wins at the exact deadline, then known eligibility
closure, unavailable state or future source contact, and source contact at most
120 seconds old. Resolve how to authenticate a confirmed replay after the capped lease expires.

Before returning 200, Cloud must block new source grants and publication, apply
and verify withdrawal of the source's routes including existing access, and verify that
storage refuses writes with the old stream identity and previously issued snapshot
grants. If a grant cannot be revoked, verify refusal after its bounded expiry.
After withdrawal, recheck the deadline, eligibility and source contact under the
venue lock before recording one confirmation, one charge start, one queued owner
notice and one fresh backup generation reservation. If expiry wins, record no charge
or generation reservation. What happens to withdrawal already in progress remains open.

Hosted venues (D115/P6) must first place a locked copy using the Waitron helper,
store its operation, cap its lease at the copy deadline and supply current [D568 eligibility](#emergency-hosting-display-and-code-proposed-d568).
Provide copy authority alongside the still-current source without superseding it
under [migration 016](../packages/registration/migrations/016_server_replacement.sql).
P6 also needs a shared contract release that includes both signed copy actions.
The two endpoints and paired withdrawal checks still await implementation.

### A1018: answers to Lane A's four questions

These answer the 2 November notice at Waitron plan Slice 0, Task 0.3. The
[existing handover agreement](#map-the-person-and-the-retry-without-granting-new-authority)
already supplies the invariants; it does not supply the requested wire formats.
The local-only version 1 remains unchanged. Hosted use waits for a jointly
pinned amendment and adversarial tests, even after this proposal is published.
Lane A's 4 November reply agrees with these four answers, with amendments to
1, 3 and 4. Its source inspection names unpublished Waitron
`f84c0b38f474d7f8950037edb2d9e4870e1a27d3`; the Slice 5 code can still change
in review. The following requirements incorporate that reply. They are not a
Cloud runtime receipt or agreement to the whole emergency-read proposal.

1. **Account-to-person authentication bridge.** No qualified bridge exists in
   this agreement. A1188's staff path avoids an account mapping by authenticating
   the person inside the locked copy and checking its own venue permission
   (A1188, “Who decides what”). That does not resolve the owner's Cloud-account
   handover path. Propose a separately signed, purpose-bound authorisation
   carrying the account/venue/installation mapping, Waitron actor and permission,
   operation UUID/fingerprint, M1/M2, scenario, membership term/digest, issuer,
   audience, authentication method/time, issue/expiry times, unique nonce and
   revocation generation. The receiving Waitron node must verify the venue
   permission independently. The offer's `authorisedBy` must identify an active
   person in the received copy whose role holds `node.manage` (Waitron #2947).
   The inspected Slice 5 comparison
   refuses otherwise with `handover.authoriser_not_permitted`. The hosted
   bridge must preserve this local check and bind that same person; a Cloud
   account alone cannot satisfy it. Cloud ownership, matching email and support access
   supply none of it. Issuer trust, canonical bytes, maximum age, clock tolerance,
   revocation delivery and one-use/replay storage are still unagreed; accept no
   token until these are pinned and tested. Expiry/revocation stops new authority;
   it must not erase an already recorded outcome or permit a second activation.
2. **Hosted M1's provider field.** Keep `provider:null` for every local M1.
   For hosted M1 propose a versioned resource reference, bound to the operation:
   provider, provider-account scope, region/cell, immutable resource UID and
   allocation generation, mapped to Cloud installation and M1 node ID. A reusable
   name, hostname, pod label or a customer-entered free string is insufficient.
   Cloud's authenticated resource inventory supplies the exact reference; the
   freshly authenticated venue actor records the declaration that this resource
   was stopped in the provider console and restart prevented. Keep the actor
   and any separately authorised executor distinct. This is human evidence,
   not automatic provider stop proof. Use the [StatefulSet mapping above](#move-a-hosted-venue-to-an-on-site-box-d634-and-a1505)
   for Kubernetes. The build still needs to say how the box gets a trusted current
   reference and when controller changes advance the allocation number. It also needs
   to say how the person confirms the server stays stopped when Cloud could scale the
   controller back up or recreate it.
   The closed hosted schema still needs a joint pin. Keep this object out of local v1.
3. **An unknown hosted M2's membership key.** A Cloud installation credential,
   TLS certificate or account binding is not a Waitron membership trust anchor.
   Do not add a blanket Cloud signing key or accept the unknown M2's own chart.
   Where possible, enrol M2's public key through the venue's existing trusted
   signed membership before the move. For a controlled move, the inspected
   Slice 5 source also requires M1's own `nodes` row for M2 to contain the key
   vouched for by that chart before it starts. A later hosted enrolment design
   must name the authorised writer of that row and qualify both requirements;
   a chart entry alone is insufficient. If M1 is already lost and never trusted
   that key, keep the return restricted. A joint explicit recovery/enrolment
   ceremony must bind the venue, M2 node/public-key fingerprint, operation and
   current chart through independently verified venue authority. Its delivery,
   key replacement and rollback rules still need A1275's design/qualification;
   this proposal does not claim A1275 fixed. A1188's Cloud move answer may make
   the box stop, as approved in section 13 item 15; it cannot make an unknown
   membership signer trusted or authorise trading.
4. **The same operation and fingerprint.** Yes as a correlation key: propose
   retaining Waitron's UUID v4 and SHA-256 of its sorted-key JSON binding, without
   adding Cloud fields to that local binding. A Cloud-supplied operation ID must
   pass Waitron's `isOperationId` and its operation-directory constraints,
   including the 64-character ceiling named in Lane A's reply. At the inspected
   revision, `isOperationId` accepts only the canonical lowercase UUID v4
   spelling; a shorter arbitrary folder name still fails. They are insufficient authority
   and insufficient as the complete Cloud command fingerprint. Store a separate
   versioned Cloud context containing the original binding/fingerprint, trusted
   account/venue/installation mappings, actor authorisation, exact hosted
   resource references/generations, selected copy/indicator and declaration
   digest as applicable. Bind its canonical digest to the journal command.
   Same operation and identical command inputs return the stored outcome;
   any changed mapping, target, declaration or resource conflicts. A later step
   uses its own command kind within the same operation, not a conflicting rewrite
   of the earlier step. Retain the original actor-authority decision separately
   from fresh transport proofs: reauthenticating a status or replay read must
   not rewrite the admitted command or bypass current access checks.
   The inspected Slice 5 offer also carries `backup.env` and `modules.json`
   digests, key-ring versions and an image-migration digest outside that binding.
   Its spare refuses a mismatch. Include these exact admitted offer values in
   the separately versioned hosted context, with conflict and replay vectors,
   without silently extending the local binding. Where those settings come
   from the environment, both file digests are null; that is no evidence that
   the effective settings match. The hosted amendment must specify how to
   establish that compatibility before it can be used; this proposal chooses
   no replacement settings check and permits no bypass of the local guards.
   Membership key trust, the named node-row writer, settings compatibility and
   the bridge remain prerequisites.
   Canonical vectors for both digests and lost-reply/conflicting-input tests
   must precede hosted implementation. A new hosted wire version is required
   if the signed declaration needs extra fields; do not silently extend v1.

### Agreement and implementation gates

Waitron's 14 November response accepts the read boundaries. Cloud's part 1
agreement settles the code format and daily-price projection; the part 3 agreement
settles the four values above for future build. Runtime qualification remains open.
Pin both repository revisions and shared
request/signature, closed-response, URL and code-format vectors, including the independent code-read
rate budget. Then qualify both adapters with
same-venue/sibling isolation, post-wait revocation/key changes, stale out-of-order
replies, code rotation during print, no persisted code, unavailable prices and
facts, and old cached links after owner withdrawal. Explicitly test locked-copy,
uncompleted-replacement and previous-box code refusals, completed replacement
admission, each closed-reason precedence with unknown facts, and unset settings.
Test clearing saved facts on disconnect/replacement/revocation and their absence
from both archive and stream restores. Pin adversarial URL vectors for trailing
dots, trusted-host aliases, IP/local names and noncanonical raw spellings; test
that code responses cannot mix an older address with a newer code. Delete the critical guards
in disposable copies and require their named behavioural checks to fail.

Before hosted A1018 use, also qualify the copied-person permission check,
the chart and local node-row key checks, rejected operation IDs, conflicting
offer digests/versions and environment-backed settings with null file digests.
Reconcile the inspected unpublished Slice 5 revision with its final reviewed
revision before pinning those joint vectors.

The display/card and code-read work cannot restore or activate a copy. Parts
0 and 3–6 keep A1188 section 11's independent dependencies. The A1018 bridge,
resource declaration and unknown-key return remain held until their separate
joint formats and tests exist. No production price, payment collection, provider
operation, certificate enablement, P6 build or deployment is authorised here.

## A951 G1 host/custody mapping response, 2026-11-02 (D560)

Cloud returns the standalone immutable
[G1 host/custody mapping](superpowers/specs/2026-11-02-a951-g1-host-custody-mapping.md),
artifact `cloud-a951-g1-host-custody-v1`, edition `proposal-2026-11-02.1`.
Full-file publication SHA-256: `2f16bd7c01c12849897501fae3bccabb770f9db4006e917b9964573bf994a9cf`,
covering all UTF-8 bytes including the final newline. The artifact contains no
self-hash. Cloud accepts this documented mapping for isolated engineering
planning, conditional on E's matching acceptance at this exact edition/digest.
Affected adapters still require every named prerequisite. This accepts no
complete appliance, host amendment or runtime. Historical
D123/D130/D132/D136 response bytes and dispositions remain intact.

The mapping uses the complete Waitron source at
`bfb185b60bfe241b713fde536ddf87cbf4bb1ffc`, including the host amendment
`waitron-a951-host-custody-v1` / `proposal-2026-11-02.1`, full SHA-256
`50001abafc7c3edea270821e0a8570f8c722969d62132070a46d9cd3729956d2`,
and exact accepted isolated helper profile `waitron-a951-helper-v1` /
`proposal-2026-10-23.1`, SHA-256
`da433f66a7dcb835e99eeb4a7e5c6f01f2bc9c69db369c44a5131247a4ab008f`.
Cloud's source review base is `b522fa943a15badafbb4e88e9e7c637f2bd58d51`.
These identify documentation/source inputs, not executable consumers.

The mapping fills the G1 acceptance matrix and proposes private closure
classifications, complete non-evicting trust history, four-store transaction/crash
rules and authenticated intact-reboot revalidation distinct from damaged-state
recovery. Protected internal participants use shared admission heads independently
of helper-owned replay and observation/custody progress; their unbuilt consumers
and acceptance prerequisite are named PP. H messages remain unchanged. It retains 256 lifetime trust entries, every 64 KiB safety cap, the one
shared 256 KiB journal budget and all other D132/H bounds. Its compact safety
representation reserves at most 55,801 bytes per record, including maximum
history and the complete envelope. Supervisor receipts, live metadata and
unfinished retirements consume the shared journal. Temporary closure cannot
clear a latched stop; a root-owned checksum supplies no Cloud authorization or
privileged-tamper proof. No helper field or location parameter is added.

D132's complete appliance acceptance remains **NONE**. The mapping names missing
establish/recover/reconnect decision consumers, authenticated approval transport/
one-use ledger, registration-to-node mapping, origin/root/peer provisioning and
purpose-specific issuer custody. Existing registration, owner permission used for
revocation, a local role boolean or supplied reference cannot substitute for those
consumers. The revised full appliance edition and complete expanded signed-byte
corpus remain missing. Proposed E G1-row and focused T1/T2/T3/T5/T14 amendments
appear in the artifact for E to record without rewriting historical sources.

E reviews the final edition/digest and records matching engineering acceptance or
returns a precise successor amendment through the existing handoff. G then records
the disposition and resulting full executable consumer pins before connecting
affected adapters. Accepted Waitron executable consumer: **NONE**; accepted Cloud
executable consumer: **NONE**; qualified runtime pair: **NONE**. All validation and
guard-removal/host vectors in the mapping are UNRUN future work. No runtime proof
or new owner build approval is claimed.

G2 remains actual A947 current-authority/freshness/withdrawal; G3 remains unchanged
opt-in test-only staff v1; G4 independent public-upstream trust/mTLS; G5 movement/
replacement; G6 accepted routing plus diagnostics and flow-scoped A980/D101 privacy;
G7 exact host/device/runtime evidence. Each retains its affected-path gate.
D136's routing acceptance stands; E's matching record remains required. Admission
stays **CLOSED**, `.local` independent, and the production manifest remains the
original 83 bytes without final newline, SHA-256
`271fefd892b2c0f10ffab42f8e4a832a163b244733285f08d5a0ea1dfab1b012`.
No provider, deployment, publication/pause, customer-product, writer or fiscal
permission follows. This edition raises no new owner decision; the proposed
representation, reserve and permission/commit mappings need E/G engineering acceptance.

## Live guest-menu controls

The serving box provides the live menu. Cloud's test gateway checks that the
venue is eligible and sharing is allowed before it forwards a menu request and
before it releases the response. A venue needs a Connected or Hosted trial or
paid level. [Test Cloud service controls](test-cloud-service-controls.md)

Owner POSTs to `/api/account/guest-menu/takedown` and
`/api/account/guest-menu/enable` take `{venueId}`, the account Origin and an
anti-forgery token. They return `{venueId,version,revision,state,live}` with
version `1` and `live:true`. In test venue mode, the account switch makes these
operations available to owners of test venues. Takedown sets `blocked` and
Enable moves a blocked venue to `off`. Repeating an action leaves the revision
unchanged when the state already matches. You can still block sharing after
revoking a connection. While [Waitron's own block](menu-blocks.md) stands, both
calls and the Remote access status return `blocked` with the reasons in
`waitronBlock`, and Enable removes only the owner's block.

The production pilot defaults to off. To rehearse it with a sample venue, set
the [box tunnel settings](#box-tunnel-key-submission) on the account service and
set `GATEWAY_PRODUCTION_GUEST_MENU=1` on the gateway. Run both services with
`NODE_ENV=production` and the existing plan mode. The account exposes the same
owner controls for the selected production venue. The production gateway
refuses the old availability and browser challenge routes and test traffic
metering with either menu setting. With the menu switch on, it forwards guest menu traffic and the [ordering](#online-ordering-version-1) pages, reads
and sends over HTTPS on port 8443. Stopping sharing stops them all. The gateway needs
to trust the box’s menu certificate for that connection. Before connecting a
production box, verify `NODE_ENV=production` and leave `GATEWAY_PRODUCTION_STAFF` unset
on the deployed pilot gateway. Setting it to `1` forwards encrypted staff
connections to the assigned boxes even when the guest menu is off.

Keep the [gateway’s reserved request and redirect prefixes](../packages/remote-access/src/public-gate.ts)
in step with `packages/shared/src/app-surfaces.ts` and
`apps/server/src/cloud-locked-start.ts` in the Waitron repository. Each venue
chooses its own menu slug.

Keep the account reader on the private `10.79.0.3:3445` address, with no port
published to the host. The test gateway reads `GET /guest-menu/<venueId>`.
The production gateway reads `GET /guest-menu/<venueId>/<installationId>` using
the two IDs from its signed route. The reader grants access only when the pilot
has that placement in a Spanish production cell, the installation belongs to
the venue and is unrevoked, and sharing is allowed. With the named test box set,
the reader applies those checks to the configured test venue, exact installation
and Spanish test cell. A `204` permits forwarding, a `404` refuses it and a `503`
means the reader could not make the decision.

The first production venue can use the pilot without a paid plan until
production billing is available. Before live use, qualify the connection with
the production box on the Spain deployment. The menu's **Online** switch in Waitron still controls publication.
[Pilot decision](superpowers/plans/2026-12-03-d676-production-menu-switch.md)

Waitron stopped sending hosted publications in [#4266](https://github.com/clintongormley/waitron/pull/4266).
Cloud retired the three signed hosted-menu actions and the `/m/<venue>` reader.
Migration 098 discards stored pages and keeps venue blocks and their revisions.
The Cloud signing reader uses the pinned contract. It refuses
`guest-menu-publish`, `guest-menu-status` and `guest-menu-withdraw` with
`invalid_proof`.

## Online ordering, version 1

**Cleared by the watcher on 22 December 2026 with nine changes, all made here; the plan for sends on 23 December with eight more.** On 23 December
it also settled what table orders (A2276) need: allergies, the number of guests, a late first order, one bill moved, the bill in a call, a
waiting card payment or refund, what each dish is charged at, and which bills a phone may open; the owner settled when
an unfinished table [counts as free](#the-visitors-pass), which replaces what the spec says of a table that is paid but not finished. Cloud's pages, reads,
sends (each ordering `POST` from a guest's phone) and the page with the venue's phone number are built. SumUp's notification is not.
**No box may offer ordering until its venue's gateway runs a version with the sends**: an older one refuses every `POST`. **Nor may a box hold
[an order for staff to approve](#an-order-that-waits-for-staff) until its gateway passes on both paths for it**: an older one answers them 404. This section carries
out the owner-approved
[online ordering design](https://github.com/clintongormley/waitron/blob/56328f651d/docs/superpowers/specs/2026-12-22-online-ordering-design.md)
("the spec"): collection and table codes, no delivery. On 24 December 2026 the owner replaced three of its points: staff accept a table's first
order (A2360), phone payment at a table is the restaurant's choice (A2359), and its receipt goes by email only (A2277), except on [a printed bill](#paying). **Proposed** marks a choice the spec leaves
open. This section replaces the older [public access proposal](#public-access-and-a951-proposed)
for ordering only.

Today the gateway forwards ordering reads and sends. Waitron's main has the box's side of both, for collection and for tables, with payment by phone,
but none of it is released, and **no ordinary box offers ordering yet**: only Waitron's development test host switches it on, and any other
box answers these addresses with a 404 that is not JSON.
An area that pays before sending (`payFirst`) [takes orders from phones too](#sending-an-order) (A2375, Waitron
[#7635](https://github.com/clintongormley/waitron/pull/7635), not released).

### Rules for every ordering request

- The existing ordering pages and all order submissions and API requests from any page are under
  `/_order/` on the venue's public hostname. A menu address cannot start with an
  underscore, so no menu can collide with it. Nothing here uses a query. Email tools and SumUp may add one, so
  Cloud and the box ignore it and serve the address as if it were not there. They never redirect or refuse because of it.
- **Cloud passes requests to the box and keeps no order.** The box decides everything: prices,
  totals, times, what may change. If the box cannot be reached, nothing is taken and nothing is kept
  for later. The till never waits for Cloud.
- Reads are `GET`; pages answer `HEAD` too, and an `/_order/api/` read does not. Cloud answers a method that an ordering address does not take
  with 405 (`request.method` under `/_order/api/`), and a read or page request that has a body with 413. Everything else is `POST` with `Content-Type: application/json`, except
  [SumUp's notification](#sumups-notification).
- A private request carries `Authorization: Bearer <pass>`. The pass is either a **table visit**
  (from a table's code) or an **order's key** (from an order's link). There are no cookies.
- Money is a decimal string with two places, `"12.80"`. A time is ISO 8601 in UTC,
  `"2026-12-22T12:30:00.000Z"`. An id is a lowercase UUID.
- Text comes back in the language of `Accept-Language`, which the page sets to the guest's choice.
- A refusal is `{"error":{"code":"…","params":{…}}}` with the status given here. The page words it. A
  code it does not know reads "Request unsuccessful, please try again."
- **`submissionId`** is a UUID the phone makes at the first press of a button and keeps, through a reload and later presses too,
  until that press is settled.
  - **The box looks the id up before every other check** (an ended pass, closed ordering, a paid bill), in the same step
    that writes. Same id, pass and body: the first answer again, and nothing happens twice, even if the pass
    has ended since. For a collection order's payment, the repeat gets [the payment as it stands now](#paying). Same id with another pass or body:
    `409 submission.id_reused`. A repeat that arrives while the first try is still running waits for it.
  - **After a `503` or no answer, the phone does not know what happened.** It keeps the order as it was and sends the same
    id, with the same pass or key and body, until the box itself settles it: a `200`, `409` or `410`, a `401 pass.invalid`, or
    a `400` that names a `field`. Only the box sends those, after looking the id up; Cloud's own `400` has empty `params`. Any other answer to a repeat,
    such as Cloud's `403`, `404` or `429`, says nothing about the first try, so the phone keeps the id.
  - **The phone sends an order again by itself only within five minutes of the first press**, for collection and tables, also after a
    reload (watcher, 24 December 2026). After that the page shows the order as it was first sent, with its button (at a table
    **Send to the kitchen**, or, where `payFirst` is true, [**Pay** or **Send order**](#sending-an-order)), and a press sends the same id and body, with the same pass at a table. **Proposed**: other presses with an id,
    such as a payment or a cancellation, have no such limit. A collection order's payment asked again gets the answer under [Paying](#paying).
  - **Any answer that is not this contract's JSON, such as a 408, 502 or 503 page, counts as no answer**, so the two
    points above apply.
  - After a box is replaced, a repeat goes to the new one, which knows the id only if its copy of the data has it.
    Without it, the new box can take the same order a second time.
  - A refusal by the box changed nothing and is not kept. The next press then gets a new id. That includes
    `409 bill.payment_in_progress` and `409 bill.refund_in_progress`: each settles the press, and pressing again sends a new id.
- The two requests about [a waiting order](#an-order-that-waits-for-staff) carry the order's own id in the path and can be sent again at any time. They check the visit first.
- **`visits`, `check`, `stop` and `call` have no id.** After a `503` or no answer, the page can send `visits`, `check` and `stop`
  again. After an unknown `call` it reads the table and shows what that says, and never calls again by itself: `none` can also mean that
  the waiter has already come. The guest can press again.

### Live reads

**`GET /_order/api/live/<place>`**: public, no pass. `<place>` is `collect`, or the id of a seating area, which a
table visit returns as `place`. The box answers `Cache-Control: public, max-age=5` and Cloud shares that copy
between phones, so the box is asked about once every five seconds for each area however many phones are
looking. While it is visible, the page asks for `live`, the order or the table every 10 seconds, and once more straight after
each press and when the guest comes back from paying (watcher, 22 December 2026). After a payment starts, after a `stop` and on the
return from SumUp, it asks for the order or the table each second, for at most 10 seconds, and then every 10 again. **Proposed**: while a table's
order [waits for staff](#an-order-that-waits-for-staff), it asks for that order's state in place of the table.

```ts
interface Live {
  version: 1;
  at: string;                       // the box's time
  timeZone: string;                 // "Europe/Madrid"
  currency: string;                 // "EUR"
  venue: { name: string; address: string | null; phone: string | null };
  languages: string[];              // the menu's content languages
  defaultLanguage: string;
  ordering:
    | { state: "open" }
    | { state: "paused" | "closed" | "off"; opensAt: string | null };
  menus: { menuVersionId: string; names: Record<string, string> }[];
  menuVersionId: string | null;     // the menu to show, open or not; null only if there is none
  now: { readyAt: string; menuVersionId: string } | null;    // "collect" only
  times: { at: string; menuVersionId: string }[];            // "collect" only
  soldOut: { products: string[]; optionLabels: string[] };
}
```

- **`menuVersionId` is always a menu to read**, also when ordering is closed, paused or outside its hours: the one
  running now, else the next to run, on a later day if need be. For `collect` that is the online menu, and a chosen
  time's own menu takes its place. `menus` lists every version named in the reply.
- **`collect` before opening** is `open`, with `now: null` and today's `times`. It is `closed` once no time is left
  today. A seating area is `closed` outside its hours. `opensAt` is when ordering next opens.
- `paused` with `opensAt: null` means until staff turn it back on. `times` holds today's times that can still be
  chosen; a full one is left out. A period with no online orders adds no times.

`live` never says whether anyone is at a table. Neither it nor `check` takes the box's write lock. `soldOut.products`
lists dishes, variants, extras and set-menu choices alike, by product id (a `variantId` is one).

**`GET /_order/api/menu/<menuVersionId>/<language>`**: public, no pass, `max-age=60`. `<language>` is 2 to 35 letters,
digits or hyphens. Only a menu version
that some `live` answer names now is served; any other is `404 menu.not_current`. The reply is
today's `CustomerMenuSnapshot`, with these ids and limits added to its `menu` (lane I owns the type):
dish `menuItemId` and `productId`; variant `variantId`; options list `listId` and its labels' `labelId`; extras
list `listId`, its items' `productId`, and how many may be chosen; set menu `setMenuId`, and each line's
`courseId`s and choices with `menuItemId`, `productId`, `variantId` and surcharge. Dishes only staff may order are absent.

A dish sold by weight or another measure also has `measure: { id, precision, hardwareUnit }` (A2356, Waitron
[#7263](https://github.com/clintongormley/waitron/pull/7263), not released): its unit's id, how many decimals an amount may have, and
Waitron's own code for the unit, `"kg"`, `"g"`, `"mg"`, `"l"` or `"ml"`, or `null` for a unit the restaurant made. **It stands on the
dish only, never on its sizes**: every size takes the dish's.

**`GET /_order/api/order`**: an order's key. It is never stored by Cloud (`no-store`), nor are the
next two. The page asks at the pace given under [live reads](#live-reads).

```ts
interface OrderView {
  version: 1; at: string;
  number: number | null;            // to call out; null until paid
  state: "waiting_for_payment" | "received" | "cancelled" | "expired";
  progress?: "received" | "preparing" | "ready";   // only while `state` is `received`; still `ready`
                                    // after it is handed over
  readyAt: string;                  // the time chosen, or the estimate for Now
  language: string;                 // the one the order was sent with, for the receipt and emails
  dishes: { name: string; choices: string[]; quantity: number; price: string;
            unit?: string; hardwareUnit?: "kg" | "g" | "mg" | "l" | "ml" }[];   // only for a dish
                                    // sold by weight or another measure; as in `DishView`
  total: string; paid: string;
  payBy: string | null;             // while waiting_for_payment; see "Paying"
  cancelUntil: string | null;       // null: it can no longer be cancelled
  refundDeclined: { phone: string | null } | null;   // the card refund of a cancelled order failed and
                                    // is still owed; the restaurant's phone, if there is one
  refunded: string | null;
  refundedCash: string | null;      // given back in cash
  payment: PaymentView | null;      // the latest one, see "Paying"; always null for now
  venue: { name: string; address: string | null };
}
```

It never repeats the customer's name or email, because a link can be passed on. `expired` is an order
whose payment had not come by `payBy`. Other states keep their meaning once reached,
except that an unpaid order the guest [gave up](#paying) reads `cancelled` until `payBy` and `expired` after.

**`GET /_order/api/table`** and **`GET /_order/api/table/<billId>`**: a table visit. Both return
`TableView`; the second adds `bill`. Before a bill is chosen, no dish or amount is shown. Once a phone has opened a
bill, its page names that bill on every read, so it stays with it [when staff move or merge it](#the-visitors-pass). `TableView` never holds an allergy anyone gave.

```ts
interface TableView {
  version: 1; at: string;
  place: string;                    // the seating area's id, for /live/<place>
  table: { name: string; area: string };
  ordering: {
    state: "open" | "menu_only" | "not_seated" | "booked_soon"
         | "to_clear" | "area_closed" | "outside_hours"
         | "declined"               // staff declined an order from this table; see "An order that waits for staff"
         | "closed";                // the table's code was replaced after this visit began
    bookedFor: string | null;
  };
  payFirst: boolean;                // this area pays before the kitchen gets anything
  phonePayment: boolean;            // whether guests can start a payment by phone at the table now; see
                                    // "Paying" and, with `payFirst`, "Sending an order"
  tips?: { percents: number[] } | null;   // only where `payFirst` is true: as in `BillView`
  askGuests: boolean;               // while the table is free or counts as free, and while the party has no answer
                                    // about allergies yet, also when staff seated it: the next
                                    // order must carry `party`, with `guests`
  guests: number | null;            // how many are seated: the whole party, at all its joined tables. With
                                    // `movedAlone`, the party that has the bill now. Always sent. Never 0; staff
                                    // can change or clear it. null: not known, or the visit has no party yet, as at
                                    // a table that is free or counts as free. Two uses: while `askGuests` is true,
                                    // the page sends a number here in `party` without asking, and asks when it is
                                    // null; and, except with `movedAlone`, a starting figure for `people` in
                                    // "Paying", for the guest to change
  call: "not_offered" | "none" | "calling" | "coming";
  billRequested: boolean;
  bills: { billId: string; number: number; name: string | null; paid: boolean }[];
                                    // those of the visit, so none paid before the scan; only the
                                    // bill in the address, if staff moved it alone
  movedAlone: boolean;              // Proposed: staff moved the bill in the address alone
  bill?: BillView;
}
interface BillView {
  billId: string; number: number; name: string | null;
  courses: { courseId: string | null; name: string; after: string | null; dishes: DishView[] }[];
  setMenus: { id: string; name: string; price: string }[];   // without its dishes' surcharges and extras
  discount: string;                 // off the whole bill, all such discounts together; "0.00" for none
  total: string; paid: string;      // see "What is charged"
  waiting: string;                  // in payments with no final answer yet, from any phone
  readerPending?: true;             // a card payment staff started has no final answer yet: the page
                                    // offers no Pay; left out: none
  owed: string;                     // total - paid - waiting; see "Paying"
  split: SplitView | null;          // see "Paying"
  tips: { percents: number[] } | null;   // null: the venue takes no tips
  printed: boolean;                 // the bill's receipt was issued before it was paid, by staff or at the close of the day, the
                                    // bill is still unpaid, and a receipt printer has printed it, is about to, or will try
                                    // again; no proof that paper came out; see "Paying"
  payPrinted?: true;                // a phone can pay that printed bill; left out: it cannot
  tillOnly?: true;                  // paid only at the till, as when staff opened it again: the page offers
                                    // neither Pay nor "Ask for the bill"; left out otherwise
  payments: PaymentView[];          // this phone's own
  link?: string;                    // the key of a "bill link"; see "The visitor's pass"
}
interface DishView {
  lineId: string; name: string; choices: string[];
  quantity: number;                 // with the cancelled ones that are still charged; in `unit`, if there is one
  unit?: string;                    // "kg", for a dish sold by weight or another measure;
                                    // left out: counted in whole portions
  hardwareUnit?: "kg" | "g" | "mg" | "l" | "ml";   // Waitron's own code for `unit`; left out for a unit
                                    // the restaurant made, and with no `unit`
  cancelledQuantity: number;        // how many of `quantity` those are, in the same `unit`; 0 for none
  price: string;                    // charged now for the whole row, extras included; inside a set
                                    // menu, only its surcharge and extras
  unitPriceGross?: string;          // the price of `priceQuantity` of `unit`, tax included, before a discount
  priceQuantity?: string;           // on the whole bill: "42.00" for "1.000". Both only on a row with a `unit`,
                                    // no extras and `canChange` true
  discounted?: true;                // a discount of its own, of its extras, of its set menu or of the whole
                                    // bill applies to it; left out: none
  state: "held" | "not_started" | "preparing" | "ready" | "served" | "sent";
  mine: boolean;                    // sent from this phone
  canChange: boolean;
  moveTo: { courseId: string; name: string }[];   // the courses still waiting, a held dish's own included;
                                    // empty when `canChange` is false
  money: "owed" | "being_paid" | "paid";
  setMenu: string | null;           // an id in setMenus
  menuItemId: string; variantId: string | null;
  options: OptionSelection[]; extras: ExtraSelection[];
}
```

`sent` is a dish at a station with no working screen. A course not sent yet carries `after`, the name of the course it follows. A bill made only for chosen dishes is left out of `bills` while it is being paid
or once paid, as the spec says.

**What is charged.** Every `price` is the till's own amount after any discount on that dish, its extras or its set menu: a free dish is
`"0.00"`, a dish at half price half. A discount on a set menu lowers its `price` and its dishes' surcharges, and none of them goes below
`"0.00"`. A discount on the whole bill is in no `price`: it is `discount`, a positive amount, and the page shows it as one line,
**Discount**, or none at `"0.00"`. The box always sends `discount` and `cancelledQuantity`.

- **The lines add up**: `total` is the `price` of every dish and set menu, less `discount`. A dish being paid on a bill of its own is not counted,
  nor is its set menu. **Proposed**: it stays listed here with its set menu, as `being_paid` at the
  same `price`, and goes once it is paid.
  A set menu at 14.00 with one surcharge of 2.00, a free beer, a 10.00 dish at half price and 3.00 off the bill:
  14.00 + 2.00 + 0.00 + 5.00 − 3.00 = `"18.00"`.
- **Sold by weight or another measure**: `quantity` is the amount, with up to three decimals, and `unit` the short form of its unit.
  With a `hardwareUnit` the page shows grams or millilitres below one kilogram or litre: 0.35 with `"kg"` is **350 g**. With `unit` alone
  it shows both as sent, in the guest's number format, and without `unit` the number alone. `price` is for the whole row, never for one
  `unit`. While the guest can change the row, and it has no extras, it also has `unitPriceGross` and `priceQuantity` (A2356, not released), so that the page can show the price of a smaller amount:
  `unitPriceGross` × amount ÷ `priceQuantity`, rounded to the cent. A phone can [order such a dish](#sending-an-order), and the page pays for such a row only
  whole. The box also takes a part of it, with no more decimals than the unit allows, and never more than three.
- **Cancelled**: a cancelled dish that is still charged stays in `quantity`, `cancelledQuantity` and `price`. One that is not charged is in none
  of them, and a row with nothing left is not sent. In a row of three with two cancelled and one of those still charged,
  `quantity` is 2, `cancelledQuantity` 1 and `price` that of two. The page says how many, **1 cancelled, charged**, and `state` is that of the rest. When all are, it says
  **Cancelled, charged** with the `price`, and ignores `state`. **Proposed**: a row with a cancelled dish has `canChange` false and an empty `moveTo`.
- **Proposed: at `"0.00"` nothing is charged**, so such a row never counts a cancelled dish. That includes a cancelled dish inside a set
  menu without surcharge or extras: it is not sent, and the set menu stays in `setMenus` at its `price`, even with no dish left. When
  the set menu's other dishes are paid on their own, the box takes the cancelled one with them.
- **Proposed**: a dish at `"0.00"` is `paid`, unless it is in a set menu that, with its dishes, still costs something.
- **Proposed**: once the bill's receipt is issued, the till has written a whole-bill discount into the dishes and set menus. Each `price` is then
  the lower one and `discount` is `"0.00"`.

### Sending an order

**`POST /_order/api/check`** and **`POST /_order/api/orders`** take the same body, except that only `orders` takes `table.warnings`. `check` writes
nothing and needs no `submissionId`; at a table, the page calls it when the guest opens the order and after each change made there. `orders` does
the same check again and then acts. A `check` with `table` needs the table visit.

```ts
interface OrderBody {
  submissionId?: string;            // required by /orders
  menuVersionId: string;            // the menu the guest chose from
  dishes: (DishLine | SetMenuLine)[];   // 1 to 50
  expectedTotal: string;            // what the phone showed: compared, never used as a price
  collection?: {                    // no pass: a collection order
    at: string | null;              // null is Now
    name: string;                   // 1 to 80 characters; check may leave name and email out
    email: string;
    language: string;               // for the receipt and emails
  };
  table?: {                         // with a table visit
    bill: { billId: string }
        | { newBill: { name: string | null;
                       knownSeated: boolean } };   // true once the page has shown the guest
                                    // that the table is seated: "Start my own bill", or
                                    // a new order when the party has no unpaid bill,
                                    // also after a stopped payment
    party: {                        // needed while askGuests; allowed on any order
      guests: number | null;        // a number while askGuests is true: the view's, or else the guest's answer;
                                    // otherwise null when the order only adds allergies
      allergies: AllergenCode[];    // [] is "none"
    } | null;
    warnings?: { key: string; allergens: AllergenCode[] }[];   // /orders only, never /check: the
                                    // allergy warnings the guest saw; left out means none
  };
}
interface DishLine {
  key: string;                      // the phone's own, 1 to 16 characters
  kind: "dish";
  menuItemId: string; variantId: string | null;
  quantity: number;                 // 1 to 50; for a dish with a `measure`, the amount in its unit
  options: OptionSelection[];       // { listId, labelId }
  extras: ExtraSelection[];         // { listId, picks: { productId, quantity }[] }
}
interface SetMenuLine {
  key: string; kind: "set_menu";    // one set menu; two are two lines
  setMenuId: string;
  picks: Omit<DishLine, "key" | "kind" | "quantity">[];
}
```

Exactly one of `collection` and `table` is present. `OptionSelection`, `ExtraSelection` and
`AllergenCode` are Waitron's own types (`packages/shared`). No free text for the kitchen: the design
has none.

`check` answers `200` with `Quote`. `orders` answers `200` with `OrderSent`, or at a table with `OrderWaiting` when
[staff must approve the order first](#an-order-that-waits-for-staff), or with `OrderToPay` in [an area that pays before sending](#sending-an-order), or `409 order.changed` with a `Quote` as `params` and nothing sent. Both can also refuse, with codes from the table at the end of this section; `orders` alone gives some of them.

```ts
interface Quote {
  total: string;
  lines: { key: string; price: string }[];
  differences: {
    key: string | null;             // null: the whole order
    what: "sold_out" | "not_on_menu" | "choice" | "price" | "time_full" | "time_closed";
    now: string | null;             // the new price, for "price"
  }[];
  warnings: { key: string; allergens: AllergenCode[] }[];   // table only
  needsWaiter?: boolean;            // from `check`, only where `payFirst` is true: whether staff must accept the order first
  stale?: true;                     // only from a change to a dish: see "Changing and cancelling"
}
type OrderSent =
  | { orderKey: string; order: OrderView }   // collection
  | { table: TableView; lineIds: string[] }; // table, with the bill; the new dishes
interface OrderWaiting { state: "waiting"; submissionId: string }   // table only: nothing sent yet
interface OrderToPay { state: "pay"; submissionId: string }         // table only: sent once it is paid
```

**A well-formed id that is not on the menu** is a difference, not a `400`: `not_on_menu` for a dish or set menu, with its `key`, and for
the menu version, with `key: null`; `choice` for a variant, an option, an extra or a set menu's pick, with its `key`, or `null`
when the box cannot tell which line. `check` says so in its `200`, and `orders` in `409 order.changed`, for collection and tables.

**A dish with a `measure`** (A2356, Waitron [#7263](https://github.com/clintongormley/waitron/pull/7263), not released) is ordered with a `quantity`
above 0, in the dish's unit, with at most `precision` decimals, and up to 5 for `"kg"` and `"l"`, 5,000 for `"g"` and `"ml"`, 5,000,000 for
`"mg"` and 50 for a unit the restaurant made. More than that, more decimals, extras, or such a dish as a set menu's pick is the
difference `choice`. A `quantity` of 0 or less is `400 request.invalid` with the field `quantity`.

`warnings` names each dish in this order that declares an allergen somebody at the table gave: in this order's `party`,
on another phone or to a waiter. A set menu has one entry, under its own `key`, for all its picks. It never says who, and `check` refuses nothing because of it. It is the only sign a phone gets of what others answered (spec section 6).

**The box checks again, on sending, which allergy warnings the guest saw** (watcher, 24 December 2026). At a table, `orders` can carry `table.warnings`, the warnings the
phone showed, in the same form as the `Quote`'s, with one entry for each `key`. In the same step that writes the order, the box compares them with its own. If no
other refusal comes first and a dish or set menu has a warning for an allergen that was not among those sent for its `key`, it answers `409 order.changed` with
the `Quote` and places nothing, even when `differences` is empty. A warning that no longer applies refuses nothing. A `check` with the field is
`400 request.invalid` with the field `warnings`.

- **Collection**: `orders` holds the time and the order, unpaid (`waiting_for_payment`), until `payBy`: ten minutes
  from this first try, through any other tries, unless the guest [gives it up](#paying) first. If a payment has no final answer by then, they are held until it has one.
  Nothing reaches the kitchen and no receipt exists until the money is confirmed. The page then opens
  `/_order/o/<orderKey>` as the order's address and [starts the payment](#paying). **Proposed**: one press
  of **Pay** makes both requests, so that starting a payment is one path for collection and tables.
- **A collection order that comes to `"0.00"`** is `400 request.invalid` with the field `dishes`, from `check` and `orders`, whatever `expectedTotal`
  says: an online payment cannot take 0.00. If a dish or the time is refused too, the answer is those `differences` instead.
  A collection order whose other dishes come to more than the venue's limit for a simplified receipt is the same `400`, even if a dish or the
  time is refused too. The second is for collection only; the first also holds in [an area that pays before sending](#sending-an-order).
- **Emails**: Cloud can send the customer the order's link with the receipt, and an "order ready" email. What the box sends for them is in the
  [email contract](transactional-email-relay-contract.md#collection-order-emails).
- A repeat returns the same `orderKey`. The box must be able to make the key again, for example from the
  order's id and a key of its own, because it keeps no readable copy.
- **Table**: on a table that is free, or [counts as free](#the-visitors-pass), the first order seats the party, in the same step as the dishes, once [staff accept it](#an-order-that-waits-for-staff). `newBill` makes the bill with
  its first order; there it is the party's first bill. The box decides which courses go now and
  which wait.
- **A dish the box can send to no kitchen station**: `check` and `orders` for a table answer `409 ordering.not_open`
  (watcher, 24 December 2026). **Proposed**: with `state: "off"` and `opensAt: null`.
- **A table's bill at its limit**: except for an order in [an area that pays before sending](#sending-an-order), if the order would take the bill over the venue's limit for a simplified receipt, `check` and `orders` answer
  `409 bill.limit_reached`, without an amount (watcher, 24 December 2026). A bill staff have set to a full invoice has no limit. The page
  says "This order can't be added: the bill has reached its limit."
- **Field names**: `options` that are not a list of objects give the field `optionSelections`, and such `extras` `extraSelections`. A wrong
  part inside gives its own name, such as `listId`, and an unknown one, such as `x`, gives `optionSelections.x`,
  `extraSelections.x` or, inside a pick, `picks.x`.
- **A table staff seated**: until the party has an answer about allergies, `askGuests` is true and an order without `party` is refused with
  `409 table.guests_needed`. The page then reads the table, asks what is missing and sends the order again. **It never asks for a number staff
  gave** (watcher, 24 December 2026): when the view's `guests` is a number, the page asks only about allergies and sends that
  number in `party`; when it is `null`, it asks both. `check` never answers `table.guests_needed` or
  `table.seated` (watcher, 24 December 2026). **Proposed**: nor `bill.payment_in_progress` or `bill.refund_in_progress`, so the guest sees prices first.
- **How many guests**: `party.guests` counts only while the party has no number. A number staff gave stays.
- **An allergy a guest has typed is never lost and never removes another** (watcher, 23 December 2026). Any order may carry `party`, also when `askGuests` is
  false; one that only adds an allergy sends `{ "guests": null, "allergies": […] }`. The box adds the allergies to the party's and never replaces or
  removes any; "none" adds nothing to a party that already has some. When something is added, the waiter's allergy job comes up again. An
  order that is refused adds nothing, so the page keeps the answer until its visit ends, through a reload too, and sends it with the next
  order, without asking twice.
- **For a bill staff moved alone**, the view's `guests` is the number of the party that has the bill now (watcher, 24 December 2026).
  **Proposed**: "the party" in `askGuests`, `party` and `warnings` is that one too.
- **A first order that comes too late**, because another phone or staff seated the party first: the box refuses it with `409 table.seated` and the
  `TableView` as `params`, so that the guest chooses a bill or starts one. It never makes a second bill by itself. The box compares its own
  times only, never the phone's: a `newBill` order is late if its visit was opened before the party came to the visit's table, and the guest's own
  choice if after. With `knownSeated: true` it is never late, or a phone that scanned first could never start a bill of its own (watcher, 24 December 2026). A
  `newBill` with no `name` gets the same refusal, `knownSeated` or not, while the visit's party has an unpaid bill: a second bill needs a name. The phone
  keeps its visit, so the order can reach only that party, and gets `410 visit.ended` once that party is finished.
  In an area that pays before sending, a late order is refused only when the visit already has a bill.
- **A card payment staff started, waiting on the bill**: except for an order in [an area that pays before sending](#sending-an-order), the box refuses the order, or a change to a dish, with `409 bill.payment_in_progress` and writes nothing. The
  page keeps the order, shows "A card payment is in progress on this bill." and leaves the send button to press again. A payment started on a phone
  does not cause this refusal (A2277, not released): the order is taken, and a change to a dish follows `bill.covered` instead.
- **A refund waiting on the bill**: the same, and the same exception, with `409 bill.refund_in_progress` and "A refund is in progress on this bill."
- **An area that pays before sending** (`payFirst`) takes orders from phones while the box can take payment by phone. While it cannot, `ordering.state` is `menu_only`, and
  `check` and `orders` answer `409 ordering.not_open` with `state: "off"` and `opensAt: null`, or `409 table.not_open` when the table could not take an order anyway.
  The page's button is **Pay** with the total when `check` says `needsWaiter: false`, and **Send order** otherwise. Either sends the order to `orders`, as in any other area; after
  **Pay**, the page opens the payment once the answer is `pay`. An order that does not wait is answered `{"state":"pay","submissionId":"…"}` by `orders`. One that waited
  reads the same from [`GET /_order/api/orders/<submissionId>`](#an-order-that-waits-for-staff) once staff accept it. Accepting a first order also seats the party.
  - **The payment names the order, not a bill**: `table.orderId` is that `submissionId`, in place of `table.billId`, and `what` is always `{ "kind": "everything" }`.
    `toBill` is the order's total. Only the phone that sent the order can pay for it.
  - **When the payment starts**, the box checks the order again and puts its dishes on a bill of their own, as `being_paid`. Until then they are on no bill. If a price, choice, dish or
    time no longer holds, or a dish has an allergy warning the phone did not send, the answer is `409 order.changed`, no payment starts, and the order reads `withdrawn`.
  - **An order that comes to `"0.00"`** is `400 request.invalid` with the field `dishes`, as for collection.
  - **A bill already open there**: while a seated party has no answer about allergies, `phonePayment` is false on a bill whose payment would send dishes to the kitchen,
    and a payment for it is `409 payment.not_offered`.
  - **An order that names an open bill is not stopped by that bill's state**, because the order gets a bill of its own. That the bill is printed, or has a card payment
    or a refund waiting on it, refuses nothing, and the limit for a simplified receipt applies to the order's own total, also for a `newBill` order. A `newBill` order with
    no `name` is still `409 table.seated` while the visit's party has an unpaid bill, a printed one included. An order that names a bill that is paid, merged away or cancelled is still
    `409 bill.closed`. A change to a dish follows the usual rules.
  - **The kitchen gets the dishes only once they are paid.** A dish that can no longer be ordered by then is taken off the bill and not sent.
  - **`stopsAt` is `null`.** The box asks SumUp to cancel the payment once the guests' visit ends or the business day changes.
  - **If the payment stops**, the kitchen gets nothing and that bill is closed. The order still reads `pay`, so the phone can start another payment for it, with a new
    `submissionId` for the payment. When staff stopped the payment, the bill stays open for them unless
    none of its dishes can still be ordered, and the order reads `bill`, with its `billId`.
  - An order that nobody pays for stays until its guests' visit ends or staff take the payment on a till. No empty bill is left behind, and allergies the order added to the party stay.

| Status | Code | When |
| --- | --- | --- |
| 400 | `request.invalid` `{field}` | Not this shape, a malformed id included, a bill that is not one of the visit's, `newBill` without `knownSeated` at a seated table whose bills in this visit are all paid, or an order at `"0.00"`, for collection or in an area that pays before sending, or a collection order above the limit: see [the rules](#sending-an-order) |
| 401 | `pass.invalid` | `table` without a valid table visit |
| 409 | `order.changed` | From `orders`, never from `check`: a price, choice, dish or time differs, or [an id is not on the menu](#sending-an-order): see `differences`. At a table, also when a dish or set menu has [an allergy warning the phone did not send](#sending-an-order): see `warnings` |
| 409 | `ordering.not_open` `{state, opensAt}` | Paused, closed or off, or, at a table, an area that pays before sending while the box cannot take payment by phone, or a dish that the box can send to no kitchen station |
| 409 | `table.not_open` `{state, bookedFor}` | The table cannot take an order now |
| 409 | `table.waiting` | From `orders`, never from `check`: another order from this table [waits for staff](#an-order-that-waits-for-staff) |
| 409 | `table.declined` | From `orders`, never from `check`: staff declined an order from this table and have not reopened ordering there |
| 409 | `table.guests_needed` | An order without `party`, or with `guests: null`, while `askGuests` is true |
| 409 | `table.seated`, a `TableView` | A `newBill` order without `knownSeated`, whose visit was opened before the party came: a [first order that comes too late](#sending-an-order). Or one with no `name` while the visit's party has an unpaid bill |
| 409 | `bill.closed` `{billId}`, or `{billId, reason}` | That bill is paid, merged away or cancelled. From `orders`, never from `check`, also when staff have presented it for payment: only then is there a `reason`, `"bill.presented"` (watcher, 24 December 2026). An order in an area that pays before sending is not refused for a presented bill. On a presented bill, a waiting card payment or refund is answered first, with the next two codes |
| 409 | `bill.payment_in_progress` | A card payment that staff started waits on that bill; not for an order in an area that pays before sending |
| 409 | `bill.refund_in_progress` | A refund waits on that bill; not for an order in an area that pays before sending |
| 409 | `bill.limit_reached` | The order would take the table's bill over the venue's limit for a simplified receipt; in an area that pays before sending, the order's own total is over it. A collection order over it is the 400 above |
| 409 | `submission.id_reused` | The same id with another body or pass |
| 410 | `visit.ended` | The visit has [ended](#the-visitors-pass) |

Example, a table's second round, with `askGuests` false:

```json
{"submissionId":"5b0e6c1e-6d0a-4f6e-9f0c-2f4a5b8f3c11","menuVersionId":"0c7b…","expectedTotal":"8.00",
 "dishes":[{"key":"a1","kind":"dish","menuItemId":"91d2…","variantId":null,"quantity":1,"options":[],"extras":[]}],
 "table":{"bill":{"billId":"7f3a…"},"party":null}}
```

### An order that waits for staff

A2360 (owner, 24 December 2026; the limits' figures and their ten minutes, one waiting order at a table, what Decline stops and what closes an order by itself: watcher, the same day) is on Waitron's main, not
released. The names here are lane K's. **Proposed**: the two paths, their
replies and the codes.

**Which orders wait.** At a table, the first order of a party that nobody has seated, and any order that, added to the phone
orders placed in the last ten minutes at that table and any table joined to it, on any bill, goes over either of the restaurant's limits. They are 40 dishes and 400.00 unless it
changes them. An order that waited counts from when staff accepted it; one that was declined, refused or taken back, or that closed itself, does not count. `orders` answers those `200 {"state":"waiting","submissionId":"…"}`. Until staff accept, nobody is seated,
no bill changes, the kitchen gets nothing and nothing is charged. Wherever this contract says that an order finishes an old party, seats a new one,
starts a bill or adds an allergy, a waiting order does so when staff accept it.

**One order waits at a table at a time.** Meanwhile a new order from any of its phones is `409 table.waiting`, and that phone keeps its dishes.
The box checks the order itself first, so another refusal, such as `order.changed`, can come instead of `table.waiting` or `table.declined`.

**The phone keeps a waiting order's `submissionId`, dishes and allergy answer, through a reload too**, and its visit as [always](#the-visitors-pass). Once it reads
`sent` it lets go of the first three and keeps the visit. Neither `TableView` nor
`check` shows that an order waits. After a decline, `ordering.state` in `TableView` is `declined` where it would be `open`, at that table and any joined to it,
until staff seat a party there or press **Allow online orders**, or the party there leaves. `check` does not say so.

**`GET /_order/api/orders/<submissionId>`** says what became of the order. **`POST /_order/api/orders/<submissionId>/withdraw`**, body `{}`, or
`{ "approved": true }` for an order that reads `pay` (see below), is **Take back**. Both need the table visit that sent the order, and both reply:

```ts
type OrderDecision =
  | { state: "waiting" | "pay"; submissionId: string; revision?: OrderRevision }
  | { state: "bill"; submissionId: string; billId: string }
  | { state: "sent" | "paid"; submissionId: string; billId?: string; changes?: OrderChanges }
  | { state: "withdrawn" | "declined"; submissionId: string }
  | { state: "refused"; submissionId: string; reason: string };
interface OrderRevision {            // when staff took the payment on a till, a dish or price no longer held:
                                     // the dishes left and their prices now
  total: string;
  lines: { key: string; price: string }[];
}
interface OrderChanges {             // dishes that could no longer be ordered once the order was paid
  held: string;                      // the money taken for the unavailable dishes
  kept: DishCount[];
  unavailable: DishCount[];
}
interface DishCount {
  names: Record<string, string>;     // by language
  quantity: number;                  // can be a fraction
  hardwareUnit?: string;             // the unit's code
  unitName?: Record<string, string>; // by language
}
```

| `state` | What happened |
| --- | --- |
| `waiting` | Staff have not answered. The order has no time limit of its own, but closes itself once its guests' visit has ended. Nothing is accepted by itself |
| `sent` | Staff accepted, and the order was placed. The page then reads the table with `billId`, unless the guest has opened another bill since sending |
| `pay` | In [an area that pays before sending](#sending-an-order): the guest can pay, or go back to a payment already started |
| `bill` | In such an area: staff took over the payment, on the bill `billId` |
| `paid` | In such an area: the payment was taken, but the order was not sent to the kitchen |
| `withdrawn` | The guest took it back, or, in an area that pays before sending, the order no longer held when its payment started, or none of its dishes could still be ordered when staff took the payment on a till |
| `declined` | **Staff pressed Decline.** Phone ordering stops at that table |
| `refused` | **Staff pressed Accept, but the box checked the order again and could not place it**: a price had changed, for example, or the table's party. Or a dish had a new [allergy warning](#sending-an-order), which the guest's phone then shows (watcher, 24 December 2026). In an area that pays before sending, such a warning found when staff take the payment on a till does the same. `reason` is the code of that refusal, without its `params`, or `allergy` for a new allergy warning found when staff take the payment on a till, or when they accept an order that had gone back to waiting because a dish or price had changed when they took the payment. This alone does not stop phone ordering |

- **The first answer counts.** Taking back an order that has an answer changes nothing and returns that answer, so a guest can press **Take back** and read `sent`.
- **Taking back an order that nobody has paid for** (`pay`, in [an area that pays before sending](#sending-an-order)) needs
  `{ "approved": true }` as the body of `withdraw`. The order then reads `withdrawn`, and an empty bill made to seat its party is closed. With `{}` nothing changes
  and the reply is still `pay`. Once a payment for the order has started, both bodies change nothing, until that payment has stopped. An order still waiting is taken
  back with either body. This is on Waitron's main (#7635), not released.
- **`billId` always comes with `bill`. It comes with `sent` and `paid` when staff accepted the order or the guest paid for it first**, in the reply to both requests (watcher, 26 December 2026, 06:59; Waitron
  [#7351](https://github.com/clintongormley/waitron/pull/7351), not released). Only the visit that sent the order gets it. It stays the bill the order
  first went to, also after staff merge that one into another. Cloud passes it on
  ([test](../packages/remote-access/test/public-gate.test.ts)).
- **Sending the order again does not tell its state.** The same id gets the first answer, `waiting`, even after staff have accepted or declined it. Only
  the two requests above tell.
- **After Decline, every phone at that table gets `409 table.declined`** for a new order, however long it waits, until staff seat a party there or
  press **Allow online orders** for it on the till, or the party there leaves.
- After `withdrawn`, `declined` or `refused` the phone keeps the dishes and any allergy typed with them. Sending them again is a new order, with a new id.
- **A visit that is not the sender's, or an id the box does not know**, is `401 pass.invalid`.
- **Proposed**: once the visit has ended, both answer `410 visit.ended`, whatever became of the order. This is the exception to looking the id up first.
- **Proposed**: the page says "Waiting for a waiter to accept your order", "Order declined: phone ordering is closed for this table." or "Order
  taken back". For `refused` it uses its words for the code in `reason`. The details `orders` would have sent are missing, so the page reads the table and sends
  `check` with the same dishes to show what changed.

### Changing and cancelling

**`POST /_order/api/dishes/<lineId>`**, table visit. Reply `{ table: TableView }` with the bill.

```ts
interface DishChange {
  submissionId: string; billId: string;
  change:
    | { kind: "cancel"; saved: SavedDish }
    | { kind: "edit"; saved: SavedDish;
        options: OptionSelection[]; extras: ExtraSelection[];
        quantity: number;           // the same or fewer; more is a new order (Proposed)
        courseId: string | "now" | null;   // "When to bring it"; null leaves it where it is. An id from `moveTo` moves
                                    // the dish and its extras to that course; "now" sends a `held` dish and its
                                    // extras to the kitchen, and leaves any other where it is
        expectedPrice: string;      // the row's `price` after the change (Proposed)
        warnings?: Quote["warnings"] };   // the allergy warnings the guest saw; left out means none
}
type SavedDish = Pick<DishView, "quantity" | "options" | "extras">;   // as the guest saw them, before the change
```

The box checks the dish again in the same step: `409 dish.started {state}` (being prepared, or `sent` in a
kitchen that only prints), `409 dish.paid` (paid or being paid), `409 dish.gone`, `409 course.sent`,
`409 bill.payment_in_progress` or `409 bill.refund_in_progress` ([one waits on the bill](#sending-an-order)),
`409 bill.covered` (the bill would come to less than the money received and waiting), `409 order.changed` with a
`Quote` whose `key`s are the `lineId`, `409 dish.change_failed` (below), or `409 bill.closed`, `409 table.not_open` or `409 ordering.not_open`, these three in the
same cases and with the same `params` as [from `orders`](#sending-an-order), except that a bill staff have presented for payment refuses a change with `409 bill.closed` in an area that pays before sending too. An edit that takes the bill over the limit for a simplified receipt is `400 request.invalid` with the
field `dishes`, not `bill.limit_reached`.
A guest never sends a whole held course.

- **When to bring it** (25 December 2026; Waitron [#7146](https://github.com/clintongormley/waitron/pull/7146) and
  [#7186](https://github.com/clintongormley/waitron/pull/7186), not released): sending a dish `"now"` leaves the rest of its course waiting. A `courseId` that is
  not a course still waiting is `409 course.sent`, and one that is neither an id, `"now"` nor `null` is `400 request.invalid` with the field `courseId`.
- **The dish is no longer what the guest saw** (watcher, 24 December 2026; A2276, not released): if the row's quantity, options or extras differ from `saved`,
  a cancel and an edit are both `409 order.changed` with `stale: true`. Its one difference is a `choice`, `lines` is empty, and `total` is `"0.00"`, which is
  no price. The page says "This dish has changed." and the guest opens the dish again. `dish.gone`, `dish.paid` and `dish.started` come before it.
- **`409 dish.change_failed`**, without `params`: the box needs the party's answer about allergies to send the dish to the kitchen, and there is
  none. Nothing changes. The page has no words of its own for it, so it says "Request unsuccessful, please try again."
- **An edit that brings in an allergen somebody at the table gave** (watcher, the same day) is `409 order.changed` with `warnings`, unless the edit's own
  `warnings` had it, compared as [on sending](#sending-an-order). The `Quote` names only the allergens the edit adds. The box has not compared the price yet:
  `total` and the line's `price` repeat `expectedPrice`. A refusal for the price comes after this one, and its `warnings` is empty.

**`POST /_order/api/call`**, table visit, body `{ "what": "waiter" | "bill", "billId": "…" | null }`. Reply `{ table: TableView }`.
`billId` is the bill the phone has open, and staff are called to the table that bill is at now, also after they moved it. It is `null` until the phone has
opened one: the call is then for the party's table, or the scanned one while the visit has no party yet. **Proposed**: an id that is not one of the visit's bills is `400 request.invalid {field}`. A bill
merged away or cancelled is `409 bill.closed {billId}`, and so is a paid one for `bill`; `waiter` still works on a paid bill. The page
then reads the table again, and the guest can press again.
Asking again while the call still stands changes nothing, so it has no `submissionId`; for no answer, see
[the rules](#rules-for-every-ordering-request). `bill` is today's **Bill requested**.

**`POST /_order/api/cancel`**, an order's key, body `{ submissionId }`. It cancels a paid collection order
and refunds it in full. Reply `OrderView` with `state: "cancelled"`; `refunded` fills in once SumUp has
confirmed. `409 order.cannot_cancel {state}` once preparation is due to start, or if it was never paid.
`409 order.refund_unavailable {phone}` if SumUp is not connected, so the box cannot send the refund. `phone` is the one
on the receipt of the order's department, a string or `null`. The page says "The order could not be cancelled." and shows the number if there is one
(watcher, 24 December 2026; A2280, Waitron [#7095](https://github.com/clintongormley/waitron/pull/7095), not released).
An unpaid order needs no cancelling: it expires at `payBy`, unless it is an [unanswered copy](#paying). Pressing **Menu** after
a payment has started [gives it up sooner](#paying), once SumUp has cancelled that payment.

### Paying

**`POST /_order/api/payments`** starts a payment. Reply `{ payment: PaymentView }`.

```ts
interface PayBody {
  submissionId: string;
  collection?: { expectedTotal: string };          // with an order's key
  table?: {                                        // with a table visit
    billId?: string;                               // exactly one of `billId` and `orderId`
    orderId?: string;                              // an order that is paid before it is sent, only with
                                                   // `everything`; see "Sending an order"
    what:
      | { kind: "everything" }
      | { kind: "dishes"; lines: { lineId: string; quantity: number }[] }
      | { kind: "share"; people: number }
      | { kind: "amount" };
    toBill: string;                                // what comes off the bill
    tip: string;                                   // on top; "0.00" for none
    receipt: { kind: "none" }                      // only for a share or an amount that leaves something owed, or for
                                                   // `everything` on a printed bill, which takes nothing else
           | { kind: "email"; email: string; language: string };
  };
}
interface PaymentView {
  paymentId: string;
  state: "starting" | "waiting" | "paid" | "stopped" | "refunded";
  declined: boolean;                // the last card was refused; the same page can still be paid
  payUrl: string | null;            // SumUp's page, while waiting
  amount: string; toBill: string; tip: string;    // amount = toBill + tip
  stopsAt: string | null;           // when the box will ask SumUp to cancel it
  emailQueued?: true;               // only when `paid`, at a table: the receipt is waiting to be emailed, or was, to the
                                    // address this guest typed; no proof that it arrived. Left out otherwise
}
```

**Paying by phone at a table is the restaurant's choice** (owner, 24 December 2026; A2359, Waitron
[#7255](https://github.com/clintongormley/waitron/pull/7255), not released). `phonePayment` is true only while the
restaurant has it switched on, its online card payments are set up and the box can send email, and is false on a bill [waiting for an allergy answer](#sending-an-order). When it is false the page shows **Ask for the
bill** in place of **Pay**, except on a printed bill or one with `tillOnly`, and the bill, its total and **Call waiter** stay. After the switch-off a new payment is `409 payment.not_offered`. A
payment already started can finish, and its repeat, state and `stop` still work. The address in the table's code stays the same. Collection orders do not change.

**A receipt for a payment at a table goes by email, never printed from the phone** (owner, 24 December 2026; A2277, not released). `everything`, chosen `dishes`
and any payment that leaves nothing owed need `email`, except on [a printed bill](#paying). A share or another amount that leaves something owed may say `none`. The box prints a receipt only
where nobody gave an address: when staff's or a guest's cancellation closes the bill after such a payment.

**What is owed.** `owed` is `total` less the money received (`paid`) and the money in payments with no final answer
(`waiting`), so two phones can never pay the same euros. Dishes being paid on a bill of their own, their share of `discount` and
that money are in none of these. The page shows `waiting` when it is not zero. A payment that stops gives its sum back to `owed`.

**Paying again.** A collection order gets a new payment only once the last one is `stopped`, and only before `payBy`.
Its `stopsAt` is never later than `payBy`. At a table, a phone starts another payment only once its last one has a
final answer, and `stopsAt` is ten minutes after the start, or `null` for [an order paid before it is sent](#sending-an-order). **Every payment has a `checkout_reference` of its own at
SumUp**, such as its `paymentId`, never the order's: SumUp refuses a second checkout with the same one (409
`DUPLICATED_CHECKOUT`).

**An unanswered copy** (this and the next paragraph: watcher, 24 December 2026) is a collection order that was not yet paid in the data a new box started
from, after a restore or an emergency switch, until staff say whether it was paid on the old box. The old box may have taken the
money, so a new payment is `409 copied_bill.unanswered`. The order does not expire, and its `payBy` and `stopsAt` are `null`.
If a payment with no final answer in that data turns out to be paid, the order closes as paid without staff. Until A2334, staff cannot answer for a
guest's order. **Proposed**: after this refusal the page says "This order can't be paid online now." and stops offering **Pay**.
An order placed while the box was still confirming its time also has a `null` `payBy` and `stopsAt`, until it has;
`payBy` is then ten minutes after the time was confirmed.

**Repeating a payment for a collection order**, with the same `submissionId`, key and body, never starts a second one: the answer is the payment as it
stands now. Once the key has ended, or while the order is an unanswered copy, that is only what the box has saved. It does not ask SumUp, and `payUrl` is `null`.
When `stopsAt` is `null` or has passed, the page shows the saved state and does not wait for a `payUrl`.

The card is charged `toBill` + `tip`, and only `toBill` comes off the bill. The box works out its own `toBill` and
refuses a different one with `409 payment.amount_changed {toBill, owed}`:

| `what` | `toBill` must be |
| --- | --- |
| `everything` | `owed` at that moment; with `orderId`, the order's total |
| `dishes` | The `price` of those dishes, less their share of `discount` (below); they move to a bill of their own. A set menu's dishes are paid together, with the set menu's `price` |
| `share` | The share for `people`, or less, and then `tip` must be `"0.00"` |
| `amount` | At most `owed` |

So "Pay €50.00" on a €30.00 share is `toBill: "30.00", tip: "20.00"`, and the table owes €30.00 less. "The
amount left to pay only goes down by 30€" (owner, spec section 6). Paying €20.00 on that share is `"20.00"`
and `"0.00"`: the person counts as paid and the €10.00 stays on the bill.

**Chosen dishes take their share of `discount` with them.** The page works that share out as `discount` × what they cost ÷ (`total` + `discount`),
rounded down to the cent. On a bill whose dishes come to 50.00, with 10.00 off, a dish at 15.00 paid alone is `toBill: "12.00"`, and the bill left has a `discount` of
`"7.00"` and a `total` of `"28.00"`. For some of a row, `price` counts in proportion to `quantity`, to the nearest cent, and its cancelled dishes
go first. **Proposed**: the box's figure, the till's own, decides. It can differ by a cent, and by more when a dish or set menu on the bill has a discount of its
own, because the till shares by the prices before any discount. After `payment.amount_changed` the page shows the
`toBill` it was given, and the guest presses again.

**Asking what chosen dishes would cost** (A2277, Waitron [#7213](https://github.com/clintongormley/waitron/pull/7213), not released). On a bill
with a discount, `POST /_order/api/payments` with a table visit also takes this body, and answers `200 {"toBill":"12.00"}`:

```ts
interface PayQuestion {
  billId: string;
  lines: { lineId: string; quantity: number }[];   // as in `kind: "dishes"`
}
```

The box works the sum out as the payment would, and saves nothing. It has no `submissionId`, tip or receipt. The refusals are those of a
payment for chosen dishes, except those about the receipt, the tip or the `submissionId`; when the box cannot email, it is `payment.not_offered`. The box answers
before a payment's last checks, so the payment itself can still be refused. There is also `409 bill.no_discount` when nothing on the bill has a discount: the page then has the sum itself. The page asks when a dish the
guest can still pay for is `discounted`, half a second after the last change to the choice, and not when everything is chosen. **The box answers one question at a time, for all
phones together.** Another that arrives meanwhile, one that has waited over three seconds, or any while the box's disk is full, is `429 limit.reached` with `Retry-After: 1`. The page
does not repeat a question. Without an answer in three seconds it shows its own sum, and a wrong one is refused as above.
These questions share [Cloud's 240 sends a minute](#limits) with the payments.

If other phones are paying all that is left, that refusal comes with `owed: "0.00"`. The others, all 409:

| Code | When |
| --- | --- |
| `payment.in_progress` `{paymentId}` | The last payment, for this order or from this phone, has no final answer, or the money for this order has come and the box has not yet closed the order as paid |
| `order.changed`, a `Quote` | With `orderId`: [the order no longer holds](#sending-an-order) |
| `order.not_waiting` | With `orderId`: the order is not waiting to be paid. A repeat after the payment succeeded gets this too, not the first answer: the page then reads the order |
| `order.not_payable` `{state}` | The collection order is already paid, expired or cancelled |
| `copied_bill.unanswered` | A new payment for an [unanswered copy](#paying) |
| `invoice_delivery.email_unavailable` | The box cannot email the receipt now |
| `bill.payments_received` | Collection: the order already holds other money |
| `working_order.not_open` | Collection: the order is no longer open, and no other code here says why |
| `payment.dishes_taken` `{lineIds}` | Those dishes are paid or being paid |
| `set_menu.moves_with_set_menu` `{dishName}` | Only some of a set menu's dishes were chosen; the till's own refusal |
| `bill.no_discount` | [A question](#paying) about dishes on a bill with no discount. Never from a payment |
| `split.none` | `share`, but the bill has no split |
| `split.too_many` `{left}` | `share` for more people than are left |
| `payment.receipt_needed` | `none` for chosen dishes, or for a payment that leaves nothing owed on a bill that is not printed |
| `payment.not_offered` | The venue has no online payment account, the restaurant does not take payment by phone at the table, the box cannot send email and `receipt` is `none`, or, in an area that pays before sending, the payment would send dishes to the kitchen and the party [has not answered about allergies](#sending-an-order) |
| `bill.tip_not_allowed` | A `tip` above zero, and the venue has tips switched off (watcher, 24 December 2026) |
| `bill.closed` `{billId}` | That bill is paid, merged away or cancelled, staff have opened it again, or staff have printed it for payment, except as [below](#paying) |
| `bill.payment_in_progress` | At a table, chosen dishes: a card payment staff started is waiting |
| `order.payment_in_flight` `{billId}` | The same, for the other kinds |
| `bill.refund_in_progress` `{billId}` | At a table: a refund is waiting on the bill |
| `bill.reopened` | At a table: a dish on this bill is still on the receipt of another bill, which staff opened again. For chosen dishes it is `bill.closed` |
| `adjustment.no_longer_applies` | At a table: a discount on the bill no longer applies |
| `advance.correction_open` | At a table: a correction to an advance payment is open |
| `sale.total_exceeds_simplified_limit` | At a table: the bill is over the limit for a simplified receipt |
| `clock.unconfirmed`, `clock.unusable` | At a table: the box's time is not confirmed, or cannot be used |
| `storage.disk_full` | At a table: the box's disk is full |

Two are `400 request.invalid` instead. The field is `table.what` for a part that a row cannot be split into, such as half of a single piece. It is `body` for a
body of the wrong shape, which includes a `quantity` with more than three decimals.

**A phone can pay a bill staff have printed for payment** (owner, 26 December 2026; A2352, Waitron
[#7362](https://github.com/clintongormley/waitron/pull/7362), not released), but only `everything`, with a tip if the guest likes and, unlike other
payments of all that is owed, with `receipt` `none`: the printed receipt is enough, and the box sends no email and prints no second copy.
Anything else on that bill is `409 bill.closed`. So is every payment for a printed bill in an area that pays before sending, for a bill whose
receipt was never sent to a receipt printer or failed to print for good, and for a bill staff have opened again, even once it is printed again.
A receipt still waiting to print, or about to be tried again, counts as printed. Once the bill's receipt is issued and until the bill is paid, `printed` is false
and `tillOnly` is true while that receipt has not gone to a receipt printer or has failed for good. The same holds while the bill is open again, or while
a dish on it is still on the receipt of another bill that staff opened again. An ordinary open bill has `printed` false and no `tillOnly`. When a
bill is `printed` and has no `payPrinted`, or has it while `phonePayment` is false, the page offers no **Pay** and says "The bill has been printed." It reads the
bill again after a `409 bill.closed`.

**The box saves first, then answers.** It saves the payment, or the wish to stop it, before it asks SumUp, and never answers before
that save. It then waits at most half a second for SumUp, answers, and carries on with the same SumUp call. If it cannot save
within its 4 seconds it answers `503`. When SumUp has not answered in that half second, a start says `starting` with no
`payUrl`, and the page [asks again](#live-reads) until it has one, except when `stopsAt` is `null` or has passed.

**`POST /_order/api/split`**, table visit, starts an equal split or corrects it (**Change**). Reply `{ table: TableView }`.

```ts
interface SplitBody {
  submissionId: string; billId: string;
  set:
    | { kind: "start"; people: number; tip: { percent: number } | { amount: string } | null }
    | { kind: "change"; people: number;            // everyone still to pay
        paid: number;               // `paid` in the split the page shows; a whole number, 0 or more
        tip: { percent: number } | { amount: string } | null };
}
interface SplitView {
  left: number;                     // people nobody has paid or is paying for
  paid: number;                     // people covered by payments received or waiting, also from before the split started:
                                    // a phone's share counts its `people`, a share taken at the till one, others none
  paidSinceStart: number;           // the same count, without payments made before the split started
  shares: string[];                 // `owed` divided among them, in the till's own rounding
  tips: string[];                   // the tip each screen starts with; never owed
  tip: { percent: number } | { amount: string } | null;   // the table's choice; null: none, or the venue takes no tips
  tipsPaid: string;                 // tips in payments received or waiting since the split started, less tips given back,
                                    // also on the bills that dishes paid for moved to; "0.00" when the venue takes no tips
}
```

A `change` without `paid` is `400 request.invalid`, and so is a `start` or `change` without `tip`, which may be `null`.

A payment refunded in full no longer counts in `paid` or `paidSinceStart`. One with a receipt of its own counts until the box issues
the invoice that corrects that receipt.

Paying for two people is the first two `shares` added together. If two phones start a split at once, the second gets
`409 split.exists`, and the page reads the bill again.

**`POST /_order/api/payments/<paymentId>/stop`**, the pass that started it, body `{}`. At a table, the page sends it
when the guest comes back without having paid; for a collection order, see below. Once the wish is saved, the box asks SumUp for the result and cancels only if it is
not final. Reply `{ payment: PaymentView }`: `stopped`, `paid`, or `waiting` when SumUp refuses to cancel (the guest
may be at their bank's check) or has not answered within half a second. Sending it twice is harmless.

**Giving up an unpaid collection order** (watcher, 24 December 2026). For a collection order, a guest who comes back without having
paid keeps the order and **Pay**, and the page sends nothing. When they press **Menu** and a payment has started, the page
sends this request with the order's key and body `{ "leave": true }`:
- If the reply is `stopped`, the box has also cancelled the order and its time is free for others, unless the order is an
  [unanswered copy](#paying) or has another payment that is waiting or paid. Until `payBy` the order reads `cancelled` and a new payment is
  `409 order.not_payable {state: "cancelled"}`; from `payBy` both say `expired`.
- If the reply is `waiting`, the order and its time stay. The box goes on cancelling the payment, but does not remember to give
  up the order. The page, while it is open, sends the request again once the payment is `stopped`. Otherwise the order ends at
  `payBy`, or when the payment gets its final answer if that is later.
- With `{}` the order stays, so the guest can pay again.

**The box keeps trying to cancel**, after a `stop` and after `stopsAt`, whether or not a page is open: it asks for the
result, cancels again if that is not final, and ends only at `PAID`, `EXPIRED` or a cancellation answered 200. Waiting
is not enough: in lane J's follow-up of 22 December an abandoned payment turned from `PENDING` to `FAILED` between 30
and 33 minutes after it was made, and `FAILED` releases nothing. Until the end the payment stays `waiting` and keeps
its hold, past ten minutes if need be.

What the states mean, from the [trial](https://github.com/clintongormley/waitron/blob/56328f651d/docs/research/2026-12-22-sumup-hosted-checkout-trial.md):

| SumUp says | `state` | Is the sum released? |
| --- | --- | --- |
| `PENDING` | `waiting` | No |
| `FAILED` | `waiting`, `declined: true`: another card on the same page still became `PAID` | No |
| `PAID` | `paid` | It is a sale |
| Cancellation answered 200, or `EXPIRED` | `stopped` | Yes |
| Cancellation answered 409: at the bank's check, already paid, or already expired | Ask for the result: `paid`, `stopped` (`EXPIRED`), or still `waiting` | Only if `EXPIRED` |
| `PAID` after the sum was released | `refunded`, by itself, and a manager is told | It was already |

A stopped payment releases its sum at once. A collection order and its time stay until `payBy`, so the guest can pay again,
unless the page [gave the order up](#paying).

#### The return

SumUp sends nobody back: the button on its last page opens our `redirect_url`. That is
`https://<public host>/_order/back/<paymentId>`, so that no table code or order link is given to SumUp (**Proposed**).
The phone remembers which order or table the payment belongs to and goes there. SumUp may add a query to the address;
the page opens all the same. In another browser, which remembers nothing, the page only says whether it was paid, from
**`GET /_order/api/payments/<paymentId>`**: public, `{ "version": 1, "state": "…", "declined": false }`, with `"emailQueued": true` as in
`PaymentView` (A2277, not released), but no address, amount, name or bill. An unknown id is `404 payment.unknown`. The return proves nothing about the money.

#### SumUp's notification

**Not built yet: Cloud answers this address with 404.** The box sends SumUp no `return_url` until Cloud accepts the call. Until then
it learns the result by asking SumUp every 5 seconds while a payment waits, and at once when the guest returns.

**`POST /_order/sumup/<paymentId>`** will be the checkout's `return_url`. SumUp calls Cloud, and Cloud passes the call to the
venue's box with an empty body. Nobody has seen its format, so Cloud accepts it with any query, any or no
`Content-Type`, and a body of any kind, chunked included.

- **It is never proof.** SumUp's page describes the call as `{"event_type":"CHECKOUT_STATUS_CHANGED","id":"…"}`, names no
  signature, and says "your application must **always** verify if the event really took place"
  ([webhooks](https://developer.sumup.com/online-payments/webhooks/), read 22 December 2026). So the box treats it as "ask
  SumUp about this payment now", with its own key, and believes only that answer. A forged call can make it ask, at
  most once every two seconds for a payment. SumUp lists the
  [addresses](https://developer.sumup.com/tools/authorization/ips/) it calls from; Cloud does not check them, because nothing depends on it.
- **It never comes.** The box finds the result by itself anyway: it asks SumUp until the answer is final. Nothing
  waits for a notification.
- **It comes twice, or late.** The box asks again and finds what it already knows.
- **Replies.** The box answers `204` for any well-formed id, known or not. Cloud answers `503` when the box cannot be reached;
  SumUp says it then tries again after 1 minute, 5 minutes, 20 minutes and 2 hours.
- **Not proved.** The trial had no public address and saw no notification. Payment must be complete and tested without it.

### The visitor's pass

| | Table visit | Order's key |
| --- | --- | --- |
| Opened by | `POST /_order/api/visits` with the code from the table's link, or with a [bill link](#bill-link) | Sending a collection order; the emailed link `/_order/o/<orderKey>` |
| Can see | That table, the list of the visit's bills, and any of those bills. Of a bill staff moved alone: that bill, its table's name and the number of guests there, never the other bills there | That order |
| Can do | Order, see and take back its own [waiting order](#an-order-that-waits-for-staff), change, call, split and pay there | Pay, stop paying, cancel |
| Belongs to | The party at the table when the visit was opened, the same for either code of joined tables. If the table was free or counted as free (below), **the first party there after that**. It may open the bills that belong to the visit (below), and the bill any of those was merged into (**Proposed**) | That order |
| Ends | When its party is finished, by staff or by the first order from a phone that scanned later (below) (**Proposed**: for a bill staff moved alone, or the one it was merged into there, the party that has that bill now), or after 12 hours (**Proposed**). It never opens a later party | 24 hours after the time to collect (**Proposed**) |
| Then | `410 visit.ended`; scanning again opens a new visit | `410 order.closed` |

Neither can reach another table (except through a bill moved there), another order, or anything staff can do. A pass for one kind of request on the
other kind is `401 pass.invalid`.

**When an unfinished table counts as free** (owner, 23 December 2026; the details, watcher, the same day). For a phone that scans, a table where
staff have not pressed **Finish table** counts as free once everything on it is paid and served, or once its party's last bill, counting
paid ones, has been moved away; the empty bill the box then makes does not matter. In both cases Finish table must be able to close
the party as it stands, by all its own checks: among them nothing unpaid or to give back, nothing unserved, no dishes typed on a till and not sent, no till changing a bill, no money held on an empty bill, no
corrected receipt waiting. A party that has had no bill paid, nor its last one moved away, such as one staff have just seated, keeps its table.

- **What the new phone gets** is what a free table gives: `bills` is empty, `askGuests` is true, nothing of the old party is shown, not even
  its call or bill request, and `ordering.state` is that of a free, cleared table: `open`, `not_seated` where a waiter seats the guests first, or
  another of its reasons. One of the old guests who scans again counts as new.
- **Where guests seat themselves, its first order finishes the old party and starts a new one**, in one step, and the till shows the new party.
  On joined tables that party has all of them. The box makes Finish table's checks again in that step. The table does not wait to be cleared
  in between. Where a waiter seats the guests, staff finish the old party first.
- **If a check now fails**, for example because the old guests have ordered again, nothing is finished or written. The order and
  `check` get `409 table.not_open`, and the phone's reads give the same state: `to_clear`, or `not_seated` where a waiter seats the guests. They still
  show nothing of the old party, until that party is finished or passes the checks again. The guest can call the waiter.
- **The old guests' phones keep their party** and can order again after paying, on a new bill, as long as no new party has started. From the new
  party's first order they get `410 visit.ended`, except a phone that follows a bill staff moved.
- **When the last bill was moved away**, a phone that scanned before can open only bills that left after its scan, so no later bill at the
  old table. **Proposed**: any request of that phone that names no bill is `410 visit.ended`.
- **While a table does not count as free**, a scan belongs to the party there. That can be the wrong party: the old guests have left, but a dish was never
  marked served. New guests can still order, but join the old party. **A known limit** (watcher, 24 December 2026): until that party is finished, or 12
  hours after their scan, the old guests' phones can open the new guests' bills, with their names and dishes. The box does not hide them: finishing
  the party is what ends the old visits. The new guests do not see a bill paid
  before their scan (below), but they do see the old guests' unpaid bills and any they start later.

**When staff move a bill.** A phone that has opened a bill stays with that bill; before that, it follows the party. If staff move just that
bill to another table, the phone follows it there and is shown that bill, its table's name and the number of guests there, never the
other bills there; "Which bill is yours?" lists the others only for a phone that scanned that table. A phone that had not opened it stays with the party, unless it was the party's last bill (above). If the
party moves whole, nothing changes for the phone. If it joins another, the phone also sees that party's bills, while they are with that party. If its bill is merged into
another, the phone follows it there. The box works all this out from the bill a request names and from what it stores, and notes nothing with the visit.

**Which bills have left a party.** Each time a bill leaves a party, the box adds a row with the bill, that party and a number higher than any
before: when the bill is moved alone, split off with its table, moved to the counter, moved once paid at **Finish**, or
taken along when its party joins another. It also adds one when a bill is paid. Each row says whether the bill was paid, moved, or moved
away as the party's last, which joining another party is not. A row is never changed or
removed. The pass holds the highest number there was at the scan. A bill belongs to the visit when it is with the visit's party now, or with
the party that one was joined to, or left the visit's own party in a row with a higher number. A row for a payment is not leaving. Two exceptions: **a bill paid before the scan**, in a row whose
number is not higher, never belongs to it, also if staff reopen it later; and once the party's last bill has left in a row with a higher number,
only bills that left it after the scan do. One of the joined party's
other bills is not followed once it leaves: the guest scans again. No clock is compared.

**Proposed**, for a phone whose bill is gone or was moved alone, which includes one split off with its table:

- **Merged**: `GET /_order/api/table/<billId>` with the old id answers with the bill it joined, and the page uses that `bill.billId` from
  then on. Anything sent with the old id is still `409 bill.closed {billId}`; the page then reads, and the guest presses again.
- **Cancelled, or closed because the payment for [an order paid before it is sent](#sending-an-order) stopped**: that read is `409 bill.closed {billId}`, and the page reads the table without a bill.
- **At the counter**: every request that names the bill is `410 visit.ended`, until staff move it back to a table.
- **Moved alone to another table** (`movedAlone`): the page never offers "Start my own bill", nor a new order once that bill is paid. A guest
  who wants either scans that table's code (watcher, 24 December 2026).
- **Not one of the visit's bills**: every request that names it is `400 request.invalid {field}`.

**`POST /_order/api/visits`**, body `{ "tableCode": "…" }`. Reply `{ "pass": "…", "endsAt": "…", "table": TableView }`.
`404 table.code_unknown` for a code that was replaced or never existed. **It writes nothing**: scanning changes nothing in the venue, and
a flood of scans must not take the box's write lock. So the pass is a string the box signs and only the box reads,
holding the table, the time it was opened, the party unless the table was free or counted as free, how many times that table had been given a party, the highest row number (above)
and a random id for this phone. The count lets the box work out later which party came first, the row number which bills
have left it since or were paid before, and the time whether a first order came too late. The id is what "ordered from this phone" means, and it is stored only with a
first order or payment.

- The page keeps the pass and the id of the bill it has open in the browser's own storage, and tries them before opening another visit, so a
  reload stays on the same bill. A page that is open when its visit ends says so, and does not open another by itself.
- **A table's link kept from an earlier visit may open a later party's bill.** It opens a new visit, exactly as scanning the
  code does, because the codes are fixed. The owner accepted this on 22 December 2026, to look at again after the first venue's
  first weeks.
- **Make new codes…** stops the printed codes at once. A visit whose party is already seated can no longer order or change a
  dish (`410 visit.ended`). While that party stays at the table, it still sees, and can pay, the bills that hold a dish sent from that phone. Without one, the visit has ended.
- A table code is at least 128 random bits, 22 to 43 characters of `A–Z a–z 0–9 _ -`. A pass is 16 to 512 characters of the
  same set and `.`.
- <a id="bill-link"></a>**The box makes and opens bill links** (A2457; watcher, 26 December 2026). `/_order/o/<billLink>` opens the table page for one open bill
  on another guest's phone, and `POST /_order/api/visits` accepts `{billLink}`, the link's key, in place of `{tableCode}`. The key is signed by the box: 88 characters, a dot
  and 43 characters, of the same set as a pass. An order's key has 22 before the dot, so the two cannot be confused.
  - The box sends it as `link` in a bill: the key alone, without `/_order/o/`. It comes in the replies to
    `GET /_order/api/table/<billId>`, to `POST /_order/api/call` with a bill, to `POST /_order/api/split`, and to opening a bill link. It does not come in the reply to an
    order or a dish change, on a paid bill, while the area's table ordering is off, while an area that pays before sending cannot take payment by phone, or once the table codes are replaced. Cloud passes it on and never logs or keeps it.
  - It does not work while the bill is closed, while the area's table ordering is off, while an area that pays before sending cannot take payment by phone, once the table codes are replaced, or from 12 hours after the first
    guest's scan, or after staff showed the link on a till.
    The box then answers `visits` with `401 pass.invalid`.
- Codes, keys, bill links and passes are never written to a log at either end. Pages send `Referrer-Policy: no-referrer`.

### Another website cannot act for a guest

1. The pass travels in a header the page adds itself. A browser never adds it for another site, as it would a cookie.
2. Every `POST` from a page must carry `Origin: https://<public host>`. Cloud refuses any other, or none, with
   `403 request.foreign`, and passes the header on so the box checks it too. `Host` is the staff name, so the box compares
   `Origin` with its public address. **The page leaves `fetch`'s `mode` alone**: with `mode: 'same-origin'` under our
   `Referrer-Policy: no-referrer`, WebKit, the iPhone's browser engine, sends `Origin: null` and Cloud refuses every order. With the
   default mode it sent the right `Origin` (run on 23 December 2026). SumUp's notification is the one exception,
   to this and to 3.
3. `Content-Type` must be `application/json`, `OPTIONS` gets the same 405 as any other wrong method and nothing sends CORS headers, so a browser stops another
   site's request before it is sent.
4. Pages under `/_order/` carry `Content-Security-Policy: default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
   (lane I may add style, image or font sources; never a script source) and cannot be framed. The read-only menu still can.

Run on 22 December in headless Chromium, from a page on another origin: the requests with a pass or with JSON got no
further than `OPTIONS`; a `text/plain` request did arrive, with the other site's `Origin`, and from a sandboxed frame with
`Origin: null`. Check 2 is what stops those, and a collection order needs no pass, so all of them are needed.

### Limits

Guests in a restaurant share one internet address. The menu's limit is 1,200 requests a minute from one address, and one
guest opening a menu with 19 photos used 24 ([one-host guide](../deploy/one-host/README.md#add-the-guest-menu)). The target
is **60 phones at one address**, which is a guess at a full dining room; every number below is **Proposed**
unless its row says who settled it, and the load test settles the rest.

| Where | What | Number | Why |
| --- | --- | --- | --- |
| Cloud | Ordering reads and pages, from one address | 1,200 a minute | 60 phones asking 6 `live` and 6 private reads a minute make 720. The rest is for opening pages, for the read after each press and for asking each second around a payment, about nine more reads each time. If all 60 did that once in the same minute it would make about 1,260 before any page is opened. Past the limit, every read and page from that address gets a 429 until its minute is up, so a guest can wait that long to see that a payment went through |
| Cloud | Ordering `POST`s, from one address | 240 a minute (watcher, 23 December 2026) | Four for each of 60 phones in the same minute. Guests choosing at a table could need about seven each (an estimate), so 240 carries about thirty of them in one minute. **Questions about [what chosen dishes cost](#paying) count here too and can use it up**: then a payment from that address is refused until the minute ends, as tried on 26 December 2026 with 240 sends and a payment after them. Four phones at the box's 60 a minute are enough, or thirty guests paying at once on discounted bills with eight sends each (calculated). The page sends a refused payment again by itself, as below |
| Cloud | Collection attempts from one address per gateway | 60 in ten minutes by default (watcher, 27 December 2026) | Limits the unpaid orders one address can place |
| Cloud | Collection price checks from one address | 60 a minute (watcher, 24 December 2026) | The box takes 300 collection checks a minute from everyone together. Without this limit, one address could send 240, or use all 300 with two bursts in one box minute. A guest collecting needs one at most: **Pay** sends the order, which makes the same check. Checks at a table are not counted here: the page sends one when the order is opened and after each change there, and thirty guests choosing at once could need about 210 `POST`s a minute (an estimate) |
| Cloud | Menu pages, photos and files, from one address | 1,200 a minute (D746) | The ordering page loads the same photos. At 24 requests a guest, about fifty can open it in one minute, so 60 phones opening it in the same minute would go over |
| Cloud | SumUp's notifications, for one venue | 60 a minute, not counted by address | All venues' calls come from the same few addresses |
| Cloud | Requests at the box at once, for one venue | 4 menu (today's), 2 ordering reads, 2 ordering `POST`s | The tunnel carries 8. Readers cannot take a buyer's place |
| Cloud | Ordering reads and pages being answered at once, shared copies included; and, counted apart, ordering `POST`s | 8 for one venue, 16 for all venues | As the menu's, counted apart from it |
| Cloud | Requests waiting for a place, for one venue; those still waiting for a replaced box, up to 5 seconds, are not counted | 300, and at most 240 of one kind: menu pages; ordering reads and pages; ordering `POST`s; photos and files (watcher, 30 December 2026) | One kind always leaves 60 for the others. A waiting photo or file lets that venue's waiting menu pages go first, so it can be refused after its 5 seconds if pages keep arriving |
| Cloud | Open connections from one address | 200, and 400 new in 10 seconds | 60 phones need one each |
| Cloud | Requests open at once | 4 on one HTTP/2 connection, 250 from one address; an IPv6 /64 network counts as one address | 60 phones with 4 each make 240. A phone's browser holds the rest back by itself |
| Cloud | Open guest connections, all venues | 400 | The proxy in front allows 400 too |
| Cloud | Open connections at the gateway, guests and staff | 1,100 | A guest counts twice, once at the front and once where Cloud opens the encryption, so 400 guests use 800. Staff share that total. Above 300 staff connections, fewer than 400 guests fit. The guest-only pilot leaves `GATEWAY_PRODUCTION_STAFF` unset |
| Cloud | Dashboard connections to one restaurant per gateway proxy process | 64 from one address, 80 in total (watcher, 27 December 2026) | Six browsers peaked at 44 incoming connections in the local trial. An earlier peak of 52 left 12 spare at 64. One IPv6 `/64` shares the address limit. During a reload, the old and new processes count separately. |
| Box | Ordering counted apart from the menu's 8 at once and 120 a second | Same numbers again | As above |
| Box | One pass | 30 reads and 20 `POST`s a minute, and 60 [questions about chosen dishes](#paying) counted apart | One phone cannot use up the room's allowance |
| Both | Request body | 65,536 bytes; 413 above | 50 dishes measured 31,986 bytes, and 50 four-course set menus 44,286, both without `table.warnings`, which adds up to about 8,600 (calculated) |
| Cloud | Notification body | 4,096 bytes read, then no more; all dropped, and the call is still passed on | |
| Both | Reply | 2 MiB, as the menu | |

**Known limit, accepted for the pilot with one venue** (watcher, 22 December 2026): one outsider who stays inside the 1,200 a minute
can keep a venue's two ordering read places busy, so that its guests' pages stop updating. Cloud cannot tell, because only the box
can judge a pass. It does not touch the tills. Settle it before a second customer.

**Two more known limits, accepted for the pilot with one venue** (watcher, 23 December 2026). Neither touches the tills. Settle them
before a second customer.
- **A few outsiders who send `POST`s as fast as they are let can delay orders.** In three runs each on 23 December 2026, with 60 phones
  sending one order each within a minute through the real proxy and gateway to a stand-in box (40 ms away and 50 ms an answer, both
  guesses), and each outsider keeping four requests open, a guest's order took 0.8 to 1.6 seconds
  in the middle case and up to 27 at worst with three outsiders; with five, 1.2 to 4.1 seconds and up to 35. Every order arrived.
- **One person with two addresses can make every venue's menu and ordering unavailable while they keep it up**, by filling the
  gateway's 400 places for guests. Two IPv6 /64 networks count as two addresses, and one connection can have several. One address can
  hold 250 places
  ([test](../packages/remote-access/test/one-address.test.ts)), or more for up to 5 seconds after the proxy reloads, because
  its count starts again. An attacker on a venue's own Wi-Fi can still shut out the guests who share it. Nothing is lost.

**Two known limits of waiting for a place.** Settle them before a second customer.
- **Two venues with full lines can use more than the gateway's 400 places for guests**, which all venues share. Each can have 300
  requests waiting and 24 being answered, or 40 once booking pages are added (calculated, not tried).
  One venue can do it alone for up to 5 seconds after its box is replaced, because the new box's guests start a new line.
- **One address can fill a venue's line for one kind of request by itself**, because it may have 250 open. For ordering `POST`s it needs two
  bursts either side of a minute's reset. Other guests' requests of that kind that would have to wait are then refused at once. Not tried through the proxy.

**Accepted for the pilot with one venue** (watcher, 23 December 2026): after a box is replaced, an order whose answer was lost can be
taken twice, if the new box's copy of the data lacks it. Not tried. Settle it before a second customer.

**Known limit:** if an order is refused and the guest never orders again, the waiter does not hear of an allergy typed with it. Accepted for the first venue.

For `POST /_order/api/orders`, the gateway counts orders at dispatch to the box. It exempts a JSON object with a top-level `table` and no
`collection`. The first dispatch starts the ten minutes. For each address the gateway remembers the first 60 distinct
pairs of venue and valid `submissionId` in that window. Repeating one costs nothing against this limit, even when full.
Missing or invalid IDs count every time, as do retries beyond the 60 remembered pairs if the setting is higher.
All attempts still count towards the 240 sends per minute.
The gateway logs `gateway.collection_limit_reached` on the first refusal for that address in that period. It tracks
up to 4,096 addresses in memory. Until space frees up, new addresses face only the other limits.
The gateway cannot tell one person from 60 colleagues sharing an address. One person can send 60 attempts
every ten minutes and repeat when the count resets. Where the box has room, that can keep about 60 places
occupied by unpaid orders. Each order holds its place until `payBy` (ten minutes) unless given up earlier,
and longer if a payment still has no final answer (see [Paying](#paying)). Several addresses or two bursts
either side of a reset can fill more. **Open risk for the pilot.**

For `POST /_order/api/check`, the gateway counts, also at dispatch, every JSON object with a top-level `collection`, even `null` or beside a
`table`. Repeats count, and so do malformed ones that the box refuses with a 400 without counting them. Every check
counts towards the 240 too. No setting changes this limit. Its refusals are not logged.

A `429 limit.reached` carries `Retry-After` in seconds, up to 600 for the limit on collection attempts. For waits of 60 seconds or less
the page must repeat the same request automatically, except [a question about chosen dishes](#paying), an order only [within five minutes](#rules-for-every-ordering-request) of its
first press. If the wait is longer, or an order's would pass those five minutes, it must show the refusal and keep the basket without retrying. A `POST`, photo or file waits up to 5
seconds for its place, a page or read up to 3, and a menu or ordering page's `HEAD` 1. When as many requests wait at a venue as [the table](#limits) allows, the next one that would have to wait is refused at once. The box answers within 4 seconds; Cloud gives up after 5 without a byte.
A box that is off says nothing, so its places stay full. Once a box has left a request unanswered, or an ordering reply unfinished, a
page that finds no free place gets the 503 instead of the 429, until that box answers. A replacement box starts afresh. `/_order/api/`, photos and the allowances for one address keep their 429.

### When the guest gateway is full

At the one-host proxy's 400-connection limit, up to 16 more connections (four per address) can receive a busy reply for an active guest name. Further connections can close before the browser gets an answer. These replies never reach the box. A menu readiness check (`HEAD`) gets 429 without triggering a guest alert. On the guest-only gateway, pages including ordering pages get a 503 with a **Try again** button. Requests under `/_order/api/` or `/_book/api/` get `429 limit.reached` with `Retry-After: 10`. The usual retry rules above apply. **Try again** reloads the same page, including its language and payment fragment, when scripts are enabled.

### When the box cannot be reached

When a venue loses its whole route on a production menu gateway, the gateway remembers
the generated `v-<venue ID>` address and the chosen name until the last signed route expires
or the gateway restarts. A custom domain or a name withdrawn on its own gets no retry page. With a working certificate
and no current route, menu pages including `/` get a 503 with a button to retry the same address.
Ordering pages get the ordering card without contact details. Order API requests get
`503 venue.unavailable`. These replies use neither a saved menu nor a connection to a box.

With a current route, if Cloud answers an ordering page with a 503 other than the busy reply,
it shows “We can’t take online orders right now.” and **Call** when it knows a number.
The browser's language selects English or Spanish. Catalan, Galician and Basque get Spanish.
An open page gets `503 venue.unavailable` from the API and has its own copy of the number.

For the new front page, send these private response headers on GET and HEAD for `/`,
language roots and ordering pages, including direct visits. Cloud reads them on a complete
200, an accepted 302 or a box 404. It omits them from guest replies. A shared copy of a page
(up to 60 seconds) or live data (five seconds) does not update the saved contact.

- Send `X-Waitron-Collection: 1` when a department takes collection orders with a valid counter,
  even when paused or closed. Send `X-Waitron-Collection-Phone` with the public number of the
  first such department in list order with a number. This is **one number for the whole venue**.
  An absent or invalid number clears the previous one. Send `X-Waitron-Collection: 0` when off.
- With this signal, `/_order/collect`, `/_order/o/…` and `/_order/back/…` use the collection number.
  The card shows a collection name only when a collection live reply supplied the same number. A return from a table payment and a collection payment
  share the same address pattern. Neither shows a table number, even with collection off.
  Only `/_order/t/…` uses the last table contact from a live reply. While collection is on and the number is valid,
  the ordering card also appears at `/`, language roots (including ambiguous names like `/bar`)
  and `order`, `pedir` or `demanar` with an optional language prefix and department.
  Other menu pages and unfamiliar ordering words show **Try again**.
- A successful front page at `/` without the flag returns to the older rule. Show the ordering
  card at `/` only when it redirects to `/_order/collect`. Older boxes supply the contact for
  all `/_order/` pages in `live`. A table reply replaces a collection reply only after `/` stops
  leading to collection.
- **What Cloud accepts.** A name of up to 200 characters, once trimmed. A number of 6 to 15 digits with spaces, `(`, `)`, `.` or `-` and
  perhaps a `+` in front, at most 30 characters in all. Anything else counts as none. A `live` reply without a `venue` whose name is text
  changes nothing. The guest's phone gets every reply as the box sent it.
- **What Cloud stores.** The live name and phone, collection availability and, for boxes sending
  the flag, a separate collection number and matching name. The gateway keeps them by venue in `contacts.json`
  across restarts and hostname changes.
  Nothing else from any ordering request or reply is stored, apart from the shared public
  copies of `live`, `menu` and `collect` in memory. Names, emails and allergies pass through and are never logged.
- **When they go.** When the venue leaves the gateway's signed list, though not when the list merely expires; and when the sharing check says no,
  which Cloud learns at the next guest request. Only a running gateway does this: a stopped one's volume
  keeps them until it runs again or the volume is deleted. Replacing a box can cause the same "no" for a moment; the number then returns with the new
  box's next contact response.
- With no name known, the sentence is the heading. With no number known, the page has no **Call**.
- **Known limit:** a phone that opens the ordering page in the first minute after the box goes can get the shared copy of it, which has no
  number yet. Opening it again after that minute shows Cloud's page.
- **Known limit:** on the Kubernetes set-up the state folder is lost with the pod, and the number with it until the next contact response. The one
  machine for the pilot keeps it through a restart, but not when the gateway changes cell or after a database restore
  into a new project.

### When an address is wrong or a page is busy

When a guest opens one of these as a page, Cloud shows a card in English or Spanish, as the browser asks. Catalan, Galician and Basque get Spanish.

- A request that reaches Cloud's gateway for a name with no current restaurant (421): “This link is unavailable.” At [a remembered address](#when-the-box-cannot-be-reached), menu and ordering pages get the 503 card instead. The proxy closes most unknown names before this.
- A missing or withheld page (404): “This page is unavailable.” A production gateway shows this for every such page visit, with guest menus on or off. The test gateway shows it only at menu, ordering and booking addresses, with guest menus on; its other 404 pages keep the older text in both languages.
- With guest menus on, a menu, ordering or booking page that the gateway refuses with a 429: “Too many people are using this right now.” and **Try again**, which reloads the page. Without scripts, **Try again** drops the part of the address after `#`. The proxy's own 429 is plain English text instead, or JSON under `/_order/api/`.

With guest menus on, a known order or booking API address keeps its JSON reply for a 404 or 429, even opened as a page. Other 421, 404 and 429 replies from the gateway to requests that are not page visits stay empty.

### The paths

Cloud answers a path that is not here, or not built yet, with today's 404, and ignores a query on any of these. "Visit" and "Key" are the two passes.

| Method and path | Who | Request | Reply | Cloud |
| --- | --- | --- | --- | --- |
| `GET /_order/collect` | Anyone | – | Page | Passes on; may share for 60 s |
| `GET /_order/t/<tableCode>` | Anyone | – | Page, the same for every code | Passes on |
| `GET /_order/o/<orderKey>` | Anyone | – | Page, the same for every order's key; the table page for a [bill link](#bill-link) | Passes on |
| `GET /_order/back/<paymentId>` | Anyone | – | Page | Passes on |
| `GET /_order/api/live/<place>` | Anyone | – | `Live` | Passes on; shares for 5 s |
| `GET /_order/api/menu/<menuVersionId>/<language>` | Anyone | – | `CustomerMenuSnapshot` | Passes on; shares for 60 s |
| `GET /_order/api/order` | Key | – | `OrderView` | Passes on |
| `GET /_order/api/table` | Visit | – | `TableView` | Passes on |
| `GET /_order/api/table/<billId>` | Visit | – | `TableView` with `bill` | Passes on |
| `GET /_order/api/payments/<paymentId>` | Anyone with the id | – | `{version, state, declined, emailQueued?}` | Passes on |
| `POST /_order/api/visits` | Anyone with a code, or a [bill link](#bill-link) | `{tableCode}` for a code, `{billLink}` for a bill link | `{pass, endsAt, table}` | Passes on |
| `POST /_order/api/check` | Anyone, or Visit | `OrderBody` | `Quote` | Passes on |
| `POST /_order/api/orders` | Anyone, or Visit | `OrderBody` | `OrderSent`, or `OrderWaiting` or `OrderToPay` at a table | Passes on |
| `GET /_order/api/orders/<submissionId>` | The visit that sent it | – | `OrderDecision` | Passes on |
| `POST /_order/api/orders/<submissionId>/withdraw` | The visit that sent it | `{}`, or `{ "approved": true }` | `OrderDecision` | Passes on |
| `POST /_order/api/dishes/<lineId>` | Visit | `DishChange` | `{table}` | Passes on |
| `POST /_order/api/call` | Visit | `{what, billId}` | `{table}` | Passes on |
| `POST /_order/api/cancel` | Key | `{submissionId}` | `OrderView` | Passes on |
| `POST /_order/api/split` | Visit | `SplitBody` | `{table}` | Passes on |
| `POST /_order/api/payments` | Key or Visit | `PayBody`, or `PayQuestion` with a visit | `{payment}`, or `{toBill}` for a question | Passes on |
| `POST /_order/api/payments/<paymentId>/stop` | The pass that started it | `{}`, or `{"leave": true}` with a key | `{payment}` | Passes on |
| `POST /_order/sumup/<paymentId>` | SumUp | Not read | `204`, empty | Not built yet; will pass on without the body |

Upgrade the guest gateway before boxes start using the new links. Alongside existing links, Cloud
passes guest page reads (`GET` and `HEAD`) unchanged, including the query. Waitron interprets
`/carta/en`, the language and the words for menus and ordering. Cloud accepts a language alone
(`/en`), a page word (`/en/menu`), a named page (`/en/order/deli`) and a dish
(`/en/menu/comida/dish/<uuid>`). The language has two or three lowercase letters and optional
hyphenated groups of 2–8 letters or digits, as in `pt-BR`. A page word has 4–63 lowercase letters.
A name has 1–63 lowercase letters, digits or internal hyphens. Production reserves staff and system
prefixes both at the start and immediately after a language. Redirect with a 302 to a plain guest
path on the same host, without a query, fragment or trailing slash. From `/`, redirect straight to
the final page because the readiness check follows only one redirect.

Waitron must send a `Content-Security-Policy` that forbids framing on every new ordering page.
Cloud passes that header through and adds none to the box’s pages outside `/_order/`.

Photos, fonts and scripts stay at today's `/_customer-menu/` paths. With collection on, an older box sends `/` to
`/_order/collect` with a 302, which Cloud must accept as it does a menu address, both when it passes the reply on and in its
own check that guests can reach the venue (a `HEAD` of `/`, then of the address it names).

Every `/_order/api/` path can also answer, besides the codes named above:

| Status | Code | From |
| --- | --- | --- |
| 400 | `request.invalid`: `{field}` from the box; empty `params` from Cloud, for a wrong `Content-Type` | Either |
| 401 | `pass.invalid` | Box |
| 403 | `request.foreign` | Either |
| 404 | `ordering.not_offered`: the box's 404 was not JSON, so it has no ordering, or sharing is stopped | Cloud |
| 405, 413 | `request.method`, `request.too_large` | Either |
| 410 | `visit.ended`, `order.closed` | Box |
| 421 | Unknown hostname at the gate, except for the withdrawn addresses above | Cloud |
| 429 | `limit.reached`, `Retry-After` | Either |
| 503 | `venue.unavailable`, `Retry-After`: what happened is unknown | Either |

**What Cloud checks, in order:** how many requests the address has open; the hostname and its signed route (today's check); the path; the address's allowance; the
method; for a `POST` other than SumUp's notification, `Origin`, `Content-Type`, a `Content-Length` within the limit (413 without one) and no
chunked body; no upgrade; the whole body, so that a slow phone holds no place; a place at the box; permission to share for the venue; and finally, for a collection order or a collection price check, its own limit for the address. It passes on `Accept` and
`Accept-Language`; `Authorization` on a `POST` and on the reads that need a pass (the order, the table and a waiting order); and on a `POST` also
`Content-Type`, `Content-Length` and `Origin`. It does not pass on `Content-Encoding`, so a compressed body reaches the box
unreadable and gets its `400`. It never passes on a cookie or the guest's address. It does not judge a pass: only the box can.

**After a `POST` has reached the box, its reply is passed back, also when sharing has stopped or the box has been replaced
meanwhile.** Reads are checked again once Cloud has the whole reply; for a `POST` that would tell a guest "no" about an order the
kitchen already has. Cloud sends a `POST` to the box once and never again by itself. It gives the box 10 seconds from then, however long
the `POST` waited for its place, and lets it finish if the phone leaves. A `POST` whose phone leaves before that is not sent.
Over HTTP/1.1, a client that closes only its sending side before its reply counts as gone. The proxy answers it with its own `400` page, even when the box already has its `POST`. That page is not this contract's JSON, so it [counts as no answer](#rules-for-every-ordering-request).
A menu blocked by its owner or by Waitron stops sends as it stops reads: `404 ordering.not_offered`.
Cloud passes back the box's own 4xx when it is JSON, with its `Retry-After`. A 404 that is not JSON becomes `ordering.not_offered`, and a
429 that is not JSON becomes `limit.reached`. Any 5xx, and any other reply that is not a 200, is cut off or is over 2 MiB, becomes
`503 venue.unavailable`. Only a 200 to `live`, `menu` or `collect` is ever shared; every other reply is sent on with
`Cache-Control: no-store`, whatever the box said. A page under `/_order/` keeps the box's `Content-Security-Policy`, or gets the one above if the box sent none.

## Planned handover

Waitron's side for live venues, and for venues that never turned access on, is not on its main branch yet (A2771).
Live and preparation venues use the same requests when `CLOUD_BOX_MOVES=true`. It is off by default
and needs one gateway ID in `CLOUD_CUSTOMER_MENU_CELLS`.
On Test Cloud, turn `CLOUD_TEST_PLANNED_HANDOVER` on only for a rehearsal. The replacement box signs both requests with its new
Cloud key. Use action `planned-handover`, the old installation ID, an empty lease
and a fresh outer request ID for each request. The old box's signed confirmation
contains the shared handover ID and binds the replacement keys to the challenge.
Keep one account worker while planned moves are on because the issuing process holds the
challenge in memory.

POST `["planned-handover-challenge", successorCloudPublicKey]` as the signed body
to `/api/installations/planned-handover/challenge` to receive `{nonce}`. POST
`["planned-handover-submit", {"payload":"…","signature":"…"}]` to
`/api/installations/planned-handover` with the old box's confirmation. A `200`
returns `{installationId,venueId,placement}` with the same hostnames and the new
tunnel key. When access from outside was never turned on, the box sends the same requests.
While the old box's access is `unconfigured` in Cloud, Cloud leaves `placement` out of the
reply: `{installationId,venueId}`. A box whose access was turned on and later off does not
offer a planned move. Cloud
also moves backup storage to the new installation, and warns its operator if that fails. Use the new installation ID to renew and,
with access on, request a new staff certificate. [Shared format and rollout checks](superpowers/plans/2026-12-02-d684-menu-handover.md)

On a missing reply or a `5xx` error, repeat the submission with the same
confirmation and a fresh outer request ID. On `429`, wait for `Retry-After`
before repeating. Cloud uses the saved handover ID and confirmation digest to
confirm the committed placement even after the challenge expires. `400`, `401`,
`403` and `409 handover_not_moved` are definite refusals. Reconnect with the
Cloud owner after a refusal or an outage.

## Emergency handover

Waitron's side for live venues, and for venues that never turned access on, is not on its main branch yet (A2771).
Live and preparation venues use the same requests when `CLOUD_BOX_MOVES=true`. It is off by default.
On Test Cloud, set `CLOUD_TEST_EMERGENCY_HANDOVER=1` for the paired rehearsal in test venue
mode. An authenticated `renew` can name one spare using Contract 0.2.96’s
`encodeEmergencySpareRenewal`. Cloud saves both local node IDs and the spare’s
local signing, Cloud signing and tunnel public keys. Each fresh naming renewal
gives the spare 24 hours to take over and gives the current box its usual
one-hour lease. Replaying a renewal leaves the deadline unchanged. A fresh
renewal that omits the spare withdraws permission. So does Cloud revocation.
Send the existing `{}` renewal body when the switch is off.
A renewal naming a spare then receives `401 invalid_proof`.

After local emergency activation commits, POST to
`/api/installations/emergency-handover` with the spare’s Cloud signature,
action `emergency-handover`, the source installation ID, the takeover operation
ID and an empty lease. Use `encodeEmergencyHandover` for the signed body and
include the exact membership chart bytes as unpadded base64url. Cloud checks both
signatures, the nominated identities and current service eligibility. A successful
response has the same `{installationId,venueId,placement}` shape as a planned
move. When access from outside was never turned on, the box sends the same request.
While the old box's access is `unconfigured` in Cloud, Cloud leaves `placement` out of the
reply: `{installationId,venueId}`. A box whose access was turned on and later off stops
naming its spare at its next renewal. Cloud also moves
backup storage to the new installation, and warns its operator if that fails.
Renew with the new installation ID and, with access on, obtain a fresh staff certificate.

After a missing reply, retry with the same operation ID and chart and a fresh
signature timestamp. Cloud returns the committed result while that replacement
is still the venue's box and any tunnel route it has uses the nominated key. A different operation or chart gets
`409 handover_not_moved` once the permission has been used. The spare can
recover its installation ID after the venue’s trial expires. Access still
follows the venue’s current service level. On `429`, wait for `Retry-After`.
The emergency request limit is 65,536 bytes, including JSON.

The old box receives `403 {"error":"revoked","emergencyChart":"…"}` on its next
authenticated lifecycle call, including a fresh renewal after its lease expires.
It uses the signed chart to step down. Ordinary revocation returns only
`{"error":"revoked"}`. In the default service plan mode, any other replaced box whose
venue is now live gets [`"wentLive":true`](#take-a-preparation-venue-live-in-local-checks) too.
A confirmed Live restore can also return `replacementChart` as described there.
While `CLOUD_BOX_MOVES` is off, a real venue's replacement box connects again with the [owner's approval](#pairing-version-3-and-managed-stream-version-2)
and then keeps the same address. [D685 design](superpowers/plans/2026-12-03-d685-emergency-menu-handover.md)

## Online booking, version 1

With guest menus enabled, Cloud forwards these requests to the venue's box.
The box decides whether the venue takes bookings. A box without guestBooking
returns 404, as does a venue that never set up online booking or an unknown
address. When a venue pauses or switches off new bookings, the page still
answers and existing private links keep working. These are the addresses agreed for Waitron 7a and Cloud D826.

| Method | Address | What reaches the box |
| --- | --- | --- |
| GET | `/_book/<address>`, `/_book/b/<key>` | Public page, same page for every key |
| GET | `/book`, `/reservar` | Optional menu language prefix and address suffix, as in `/es/reservar/sol` |
| GET | `/_book/api/place/<address>` | Public venue information |
| GET | `/_book/api/days/<address>?party=2&from=2027-01-01&to=2027-01-31` | Days, optionally with `zone` and the booking's bearer key |
| GET | `/_book/api/times/<address>?party=2&day=2027-01-05` | Times, optionally with `zone` and the booking's bearer key |
| GET | `/_book/api/booking` | Bearer key for the booking |
| POST | `/_book/api/bookings` | Create with submissionId. Cloud passes back 201 or the box's JSON refusal |
| POST | `/_book/api/booking/change`, `/_book/api/booking/cancel` | Bearer key and change or cancellation |

Cloud drops queries on pages. Only days and times take API queries. Send each field once in any order. The box checks the values.
Success is 200 without redirects except for creation (201). Change and cancellation return the booking.
Address names use 1–63 lowercase ASCII letters, digits or
internal hyphens. Page keys use 16–512 ASCII letters, digits, dots, underscores
or hyphens. Use existing menu assets. There is no session exchange or HEAD.
A guest's page sends the key for days and times only while changing that booking.
Cloud strips cookies. It passes a bearer key only when reading, changing or
cancelling a booking, or asking for days and times. The guest gateway never logs
or keeps the key, and never gives one guest's reply to another. Sends require same-origin JSON with a stated size up to 65,536
bytes. Replies have a 2 MiB limit and use `no-store`.

Booking has separate limits per source of 1,200 reads and 240 sends per minute,
two concurrent requests of each kind per host and 60 new submissions (independent of `GATEWAY_COLLECTION_LIMIT`) in ten
minutes. A repeat with the same venue and submission UUID uses no new submission.
When all 4,096 submission counters are in use, new sources pass this limit until space opens.
Cloud keeps only the validated public name and phone from the place reply for
the offline page. It returns 503 when the box cannot answer. It does not queue
a booking. See the booking cases in `packages/remote-access/test/public-gate.test.ts`.
