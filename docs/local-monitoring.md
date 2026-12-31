# Monitor connected venues locally

For the proposed production policy, read the
[D103 monitoring thresholds](superpowers/specs/2026-10-22-cloud-monitoring-thresholds-design.md).
The owner approved that design for planning only on 22 October 2026. Build authority,
the exact daily schedule and first monitored group remain gated. The settings and
local behaviour below remain the implemented baseline; publication does not enable
production monitoring.

Use the account portal to see contact and snapshot problems without opening the venue's
server. **Email alerts** start on in the language you use when you set your password at sign-up.
You can switch them off or change the language in **Account settings** under **Email alerts**. Your choice covers every venue you own.
If you saved the form with alerts off, they stay off, even if you only changed the language.
Turning alerts on does not resend older alerts.

## When a box stops calling Cloud

A box without power cannot tell you it has stopped. In the automated local tests, Cloud uses
the last signed contact it received from the restaurant's current box. It waits two hours
longer than the longest gap that ended in the 14 days up to and including that contact, capped at
74 hours for the wait itself. A gap can start before those 14 days. An eight-hour nightly closure gives a ten-hour wait. A 34-hour weekly closure
makes the wait 36 hours every day of the week, even after a failed overnight upgrade.
A warning can arrive during a long holiday. When the box calls again after more than
three days away, that gap can delay warnings to 74 hours for the next fortnight.

The wait starts at the later of last contact and the start of uninterrupted Cloud
checks. With warnings enabled, the monitor checks the public HTTPS address in
`CLOUD_PORTAL_ORIGIN` at `/api/health/ready` each minute. Only successful checks count.
A gap of more than ten minutes between successes restarts the wait. Shorter
outages count towards silence. If box calls fail while the readiness page still
answers, every restaurant with alerts enabled can get a warning.

The monitor still checks each restaurant every minute. After two hours it reads
history on the first eligible check and when another quarter hour of silence has
passed since the box's last contact. This can add about 15 minutes to the wait.

Cloud uses whatever history remains after [cleanup](history-cleanup.md). With fewer than
two contacts the wait is two hours. If you remove a previous closure, a normal night can trigger an email.
Keep at least 14 days of `registrationOperations` plus the longest break you want
to recognise. A replacement box starts without the old box's history. The last
contact itself stays on the installation. A box that has never called gets no warning.

The [one-host email profile](../deploy/one-host/README.md#check-quiet-box-warnings)
sets `CLOUD_SILENT_BOX_ALERTS=1` on both workers and excludes Preparation and test
venues with `CLOUD_SKIP_TEST_ALERTS=1`. The general local stack leaves both unset.
Use synthetic restaurants for rehearsals.
The verified owner must have **Email alerts** on when the warning becomes due
and still qualify at delivery. This works without a paid service. Cloud queues one
warning per silence, with the last contact in Madrid time. If contact returns before
delivery, the warning is cancelled. There is no reminder, recovery email or portal
incident. A lost mail server reply can still cause duplicate delivery.

A Cloud outage can leave a gap in contact history. Once a box calls again, that
gap can lengthen the wait for the next fortnight. A box that stopped calling months
ago can still trigger a warning after the wait. These emails count
as service alerts in [usage reports](usage-metering.md).

## When a weekly backup is overdue

In the [local rehearsal](../packages/registration/test/monitoring.test.ts), weekly warnings for synthetic
production restaurants require both `CLOUD_SILENT_BOX_ALERTS=1` and
`CLOUD_WEEKLY_BACKUP_ALERTS=1` on both workers. One-host leaves the second switch off.
Cloud looks at your restaurant’s newest snapshot that passed its check, even on a previous
box or after you ordered its deletion. For this email, an inconclusive recheck keeps an
earlier pass unless a later check found the copy invalid. This does not qualify it for restore.
An upload still waiting for Cloud to check it does not count. A delay in Cloud
itself can therefore trigger the warning. Without a passed copy the eight days
start at the first weekly check and restart if the monitor sees weekly service off.

After eight days, Cloud waits for your current box to renew access and for another day
to pass. It opens the warning only if the box has called within the last 15 minutes.
A replacement that never calls gets no warning. Replacing a box closes its warning
without a recovery email. The new box can get its own warning.

Once Cloud queues a warning, silence alone neither cancels it nor means recovery.
If a recent copy passes before delivery, Cloud cancels the warning. If it passes
after delivery while weekly service and alerts remain on, you get a recovery email.
Switching to daily or turning backups off ends the warning without a recovery email
when the monitor sees the change. Turning weekly backups on can warn you
immediately, even for the first time, if an old copy and renewals already meet both conditions.

There is no reminder. For a temporary
mail failure the [worker](../packages/registration/src/email-outbox.ts) makes up to
eight attempts with about 46 minutes of waits in total. After that only the operator
sees the failure. Cloud sends you no second warning for that incident.

The checks and reminder settings below apply to test installations.

## What the monitor checks

The local monitor checks configured services for preparation venues and engineer test installations once a minute. Demo venues receive account mail only.

- **Missing contact:** Cloud has not heard from the installation for 15 minutes. If it
  has never contacted Cloud, the grace starts when monitoring first sees a configured
  service. Check the venue's internet connection and Waitron box.
- **Old snapshots:** no currently verified snapshot was captured in the last 48 hours.
  A newly monitored snapshot service with no verified copy gets 48 hours to produce one.
  For weekly backups both periods are eight days. See the [monitor tests](../packages/registration/test/monitoring.test.ts).
  Leave weekly service off during the [local rehearsal](waitron-integration-contract.md#weekly-backups-a2330-local-only).
  Check the box's backups. A successful verification of an old archive
  does not make its captured data newer. A copy that
  [its owner deleted](authenticated-captures.md#delete-the-copies-an-owner-orders) still counts while its passed check
  would. The venue's page does not count it, so it can show an overdue backup when no email is sent.
- **Failed verification:** the latest retained snapshot remains failed for five minutes.
  The grace resets when that snapshot changes or its verification stops failing, but not when the
  owner deletes that snapshot and the latest one left has failed too. A deleted snapshot whose passed check
  still counts can be the latest. The
  backup worker retries automatically.
- **Public and staff routes:** a separate host checks the public availability journey and
  the staff TLS handshake. A fresh failed check opens a route incident even when the
  installation still has current control contact. Missing results and results older than
  five minutes are unknown, not healthy.

The first three checks use received control contact and the retained snapshot catalogue.
The route checks use only the external probe evidence. None of them establishes
continuous-server recoverability or permission to trade.

On the venue's page, open **More** and choose **Venue details** for individual checks and dates.
When monitoring is enabled and its report is missing or over five minutes old, this view shows
**Not known** and keeps the last incident evidence visible. When monitoring is off, it has no
**Monitoring** part.

You see backup age warnings only while scheduled backups are configured, even if
monitoring is off. Stopping Cloud access hides the warning on the venue's page. Venue details
still shows the age warning for a verified file if the schedule remains configured.
The venue's page and Venue details warn after 48 hours on a daily schedule or eight days
on a weekly schedule. The venue's page uses the verified file in the list when available.
If no backup has passed verification, it warns once the newest file passes
that age or while the monitoring alert is open. While the monitoring alert is
open, Venue details shows only that alert, under Monitoring. See the [weekly checks](../apps/portal/test/backup-list-browser.test.ts),
[venue page checks](../apps/portal/test/account-pages-browser.test.ts) and
[Venue details display](../apps/portal/src/installation-screen.ts).
When the box is offline, remote access reads **Not known**.
The portal summary never exposes hostnames, certificate fingerprints,
fixed failure codes or raw network errors.

Stopping Cloud access or removing a service suppresses its incidents and queued notices.
It does not send a recovery message. Missing data gets a fresh grace if you enable the
service again; known old contact or snapshot evidence retains its age.

## Check a remote-access alert

Open the Account link in the email and find the venue with the ID shown in the alert.
In **Venue details**, **Guest address** and **Staff address** have separate check results and dates.
Each reads **Working**, **Not working** or **Not known**. If the address's DNS record has moved, it
says so instead.

- If a recent check failed, check the venue's internet connection. Open **Remote
  access** for that venue and check the address and setup status. For a public menu,
  look under **Guests**. The [remote setup guide](local-remote-access.md#set-up-your-venue-in-the-account-portal)
  explains how to review a custom name's DNS record. Do not change a working
  name merely because an external check failed; changing it can interrupt access.
- A missing recent check does not establish an outage. The round refresh button
  reads stored observations. It does not start a probe or repair the route.

You must still be an owner to open remote setup for an active venue.
These checks show your configuration and the latest observations. On the local
proof stack, use the [operator tools](local-remote-access.md#keep-a-local-gateway-configured)
for gateway assignment and certificate administration. The
[Amazon test Cloud](test-cloud.md#configure-a-separate-https-test-name) assigns
addresses when an eligible box submits its signed tunnel key.

The focused browser check exercises both languages, themes and screen widths with
synthetic server replies. It follows the named setup and refresh controls, checks
the addresses and the state **Not known**, and preserves the distinction between failed,
unknown and healthy results:

```sh
node --test apps/portal/test/monitoring-action-guidance-browser.test.ts
node --test packages/registration/test/monitoring-action-mail.test.ts
```

These checks qualify the guidance and displayed evidence. The local gateway proof
and database suites qualify the underlying monitoring and certificate behaviour;
they need Docker and do not run as part of these focused commands.

## Run the monitor

Apply every migration through `075_record_moved_incidents.sql`. Configure `DATABASE_URL` and the
same `CLOUD_EMAIL_KEYS` and `CLOUD_EMAIL_ACTIVE_KEY_ID` used by the account email queue.
The monitor encrypts notification payloads using those keys. It needs no backup master
key, storage credentials or SMTP credentials.

```sh
pnpm monitor:worker --once
pnpm monitor:worker
pnpm monitor:status
```

A scheduling sweep adds at most 100 missing venues. Each transaction processes one due
venue and saves its observation, incident transition and queued messages together.
The continuous worker runs a sweep at startup and then once a minute. Its one-second
idle poll does not repeat that sweep. Up to four venue transactions run together, and
concurrent monitors skip rows already being processed. If enqueueing fails, the whole
observation rolls back and retries after 30 seconds. Locked installations are skipped
for the same interval, without marking their check fresh. A failing venue does not
stop the continuous process or hold up other due venues. `--once` schedules and processes at most one venue.
The continuous command stops claiming new work on shutdown and finishes the active batch.

The route freshness threshold defaults to five minutes. Change it only when your
local schedule needs a different bound:

```sh
CLOUD_REMOTE_PROBE_STALE_SECONDS=300 \
pnpm monitor:worker
```

The portal shows checks five minutes old or older as unknown even if the worker allows longer.

Probe freshness accepts 1 to 86,400 seconds. Invalid values stop the worker instead
of silently changing incident behavior.

Status needs only database access. It reports venue and due counts, unknown checks,
open incidents and the oldest completed check. This includes silent boxes. Cloud
readiness excludes lost contact and overdue backup incidents for production restaurants. Use `pnpm mail:status` separately to
inspect email delivery failures. An observed incident does not prove an email was sent.

## Probe remote access from outside the gateway

Run the separate remote probe from a host which resolves each configured public and
staff name to the real gateway:

```sh
pnpm remote:probe --once
```

Without `--once`, the process repeats every 60 seconds until `SIGINT` or `SIGTERM`.
It derives at most 100 targets from current, non-revoked placements. It stores each
accepted result in PostgreSQL, then writes one complete JSON object per line. Each result
carries the installation, venue and current
configuration revision, separate public/staff checked times and elapsed milliseconds,
and the verified certificate validity dates and SHA-256 fingerprint on success.

The public check receives and solves the normal bot challenge before requesting
`/public/availability`; there is no unprotected health bypass. Browsers reject a
host-only cookie that names a domain. The probe refuses any `Domain` attribute,
including empty and bare attributes that some browsers ignore. Attribute names
trim only ASCII spaces and tabs. A no-break space leaves a different name, so
a protected host-only cookie with that unrelated attribute can still pass.
The probe also checks the last effective `Path` attribute. Values over 1,024 bytes
are ignored, as in Chromium. A later non-root, empty or bare path within that limit makes the
host-prefixed cookie unusable, even when an earlier attribute says `Path=/`. Its Path comparison
trims ordinary spaces and tabs, preserving other bytes so it cannot mistake a
no-break space for a browser-accepted root path. It also refuses zero or negative
whole numbers, including `+0`, in the last `Max-Age` attribute within Chromium's
1,024-byte value limit. Oversized values leave an earlier attribute effective.
When no valid `Max-Age` overrides it, the last `Expires` value within the same
limit sets the expiry. The probe reads legacy cookie dates and adjusts for the
server clock in the response `Date`, refusing expired cookies before replay.
Invalid dates leave a session cookie; an invalid final value replaces an earlier
expiry. Real HTTPS fixtures and independent Chromium controls cover date forms,
clock differences, attribute replacement and signed `Max-Age` saturation.
The staff check performs only a trusted hostname-verifying TLS handshake and
sends no HTTP request or login. It finishes sending the handshake, then releases
the verified connection without waiting for the peer to close its side. A peer
that keeps its side open cannot keep your completed probe process alive.
Production resolution refuses private, loopback, link-local and reserved addresses,
including deprecated site-local IPv6. IPv4-compatible (`::/96`) and 6to4 (`2002::/16`)
addresses must also contain a public IPv4 address. Teredo and NAT64 prefixes remain
refused.
Tests inject an exact mapping for their configured fixture names; the CLI has no URL,
address, port or trust-disable option.

At most four venues run concurrently. DNS answers, TLS/request time, total service time,
response bytes and proof work are bounded. Shutdown aborts pending sockets and suppresses
their results, so an interrupted check cannot store or print fresh success. Failures use fixed
codes rather than raw addresses or network errors.
If storing a result fails, the runner stops starting targets and suppresses results
from probes still running. Late probe errors no longer report that work is continuing.
It waits for started probes and writes to finish before
reporting the first failure, so the CLI can close its database pool afterwards.
Writes already in progress can still complete; the batch is not one transaction.

The database keeps the current result, the last success and failure times, the last fixed
failure code and the most recently verified certificate evidence. A newer result can
replace an older one, but an equal or older result cannot move state backwards. The write
also checks the current installation, placement, revision and both hostnames while holding
the installation authority lock. A hostname change, replacement or revocation therefore
rejects a late result from the old route. Evidence more than one minute ahead of database
time is rejected so a bad clock cannot leave a stopped worker looking fresh.

The monitor marks remote access **Ready** for a current test installation when both
routes have fresh, successful checks and valid certificates. After a configuration
change, the portal can show remote access as **Setting up** while Cloud waits for new checks.
Missing, stale or failed checks, an invalid certificate or a moved custom DNS record
also return the service to pending. Refresh the paired box to see the latest state.
Both routes share it, so a staff TLS failure can hide **Copy link** and the QR code.

The monitor records failed routes, stale probes and custom DNS records that stop
pointing to Cloud. It clears each incident on recovery and suppresses it when you remove
the route or revoke the installation. The portal presents the public and staff routes
separately. With service alerts on, Cloud sends the opening and recovery emails
in your saved language. When a DNS record has moved, the opening email gives you the
address and its expected target. If you fix the record before the notice goes out,
Cloud skips that notice. Open **Remote access** to check a corrected record.
See [Local remote access](local-remote-access.md).

For local delivery, start Mailpit and run the existing mail worker with local transport:

```sh
pnpm mail:up
CLOUD_MAIL_TRANSPORT=local pnpm mail:worker
```

## Delay brief incidents and send one reminder

You can leave an incident visible in the portal while waiting to see whether it clears
before sending mail. Both timing options default to `0`, which disables that option.
For a local rehearsal, supply seconds only to the monitor:

```sh
CLOUD_MONITOR_QUIET_SECONDS=120 \
CLOUD_MONITOR_REMINDER_SECONDS=180 \
pnpm monitor:worker
```

This example waits two minutes before opening mail and allows one reminder three minutes
after each recipient's opening is recorded as sent. These are fixture values, not production
recommendations. Each setting accepts an integer from `0` to `604800`; blank, negative,
fractional or larger values stop the worker. The incident appears immediately regardless
of the email delay. A brief incident that recovers during the wait sends no email.

Each uninterrupted open period captures its timing settings and eligible account IDs.
Its opening deadline uses PostgreSQL's opening time. Each reminder deadline uses that
recipient's committed opening send time. Restarting workers or changing configuration
leaves those deadlines fixed. A deadline makes mail eligible for the next monitor scan;
it does not promise delivery at that instant. An owner added or enabled during the wait
receives future incidents instead of this incident's opening, reminder or recovery.

## Delivery rules

Repeated scans, concurrent workers and restarts keep one queue identity for each recipient
and notification in an open period. One optional reminder requires the same recipient's
recorded sent opening and a still-open incident. Recovery mail also requires that sent
opening. If a send already accepted by the mail transport finishes after the monitor sees
recovery, a later scan creates the missing recovery notice once. An uncertain send or a
stale worker claim cannot authorize it. Recovery, suppression or replacement cancels future
work; a later failure starts a new open period with a fresh recipient list and deadlines.

Recipient snapshots, outbox messages and delivery links use groups of at most 100 in one
transaction. A failed group rolls back the whole observation and every notification slot.
Before enqueueing delayed mail and immediately before transport handoff, workers recheck
current ownership, account status, verified matching address, preference, service, route,
original installation and incident revision. Messages that have become obsolete are
cancelled. Language follows your current preference at sending time.

A recorded send means the queue worker committed its valid claim's `sent` outcome. It does
not prove inbox delivery, and optional SMTP metadata is not required. A provider can accept
mail before a connection fails or the process stops, so retries may duplicate it. One reminder
means one durable queue identity, with the existing transport retries, rather than exactly one
SMTP delivery. Monitoring mail remains independent of Cloud account recovery and the venue
email relay.

Upgrading existing incidents creates no historical opening or reminder, even when you enable
these timings. Existing queued openings remain readable with their original external email
keys, and a late recorded send can still authorize recovery. Keep those keys separately from
your database backup. Cleanup protects opening receipts while reminders or recovery still
need them and until usage reconciliation records terminal outcomes. It uses your explicitly
supplied history cutoff; no retention duration is selected for you.

## Rehearse the monitoring schema upgrade

Run the populated upgrade against a clean committed implementation. The old revision
below has 36 migrations; the pinned new revision has 37. Keep this historical
pair fixed when later migrations land:

```sh
node scripts/schema-upgrade-receipt.mjs /tmp/cloud-monitoring-upgrade.json \
  --monitoring-quiet \
  --old d681db284ac8babeffb9f1029c2c32f8dc47701c \
  --new 08c30216e4b415689f5d82b2b7f878af8d8bca7e
node scripts/verify-schema-upgrade-receipt.mjs /tmp/cloud-monitoring-upgrade.json
```

The version 4 receipt requires a populated interrupted/retried upgrade and two separate
backup restores. It checks original account, factor and relay state, unchanged notification
deadlines and recipient lists, late sent-opening recovery, and wrong/missing email-key
refusal. It also checks that the source database stays unchanged and that every resource
created by the proof is removed. This uses local PostgreSQL and Mailpit only. It establishes
neither an online upgrade nor recovery of writes made after a backup.

## Evidence and next deployment work

PostgreSQL tests cover clock boundaries, concurrent monitors, rollback, restart,
revocation, preference changes, permission changes during a queue wait and notification retries.
Real browser tests cover both languages, saved preferences, fresh, failed and stale remote
checks, phone and desktop layouts, light and dark journeys, and accessibility. PostgreSQL
API tests cover venue isolation. Mailpit captures incident and recovery messages in both
languages, and proves that opting out or revoking a route suppresses queued remote notices.

External remote-access probes now persist revision-bound evidence and the monitor records
route, stale-probe, record-moved and recovery transitions without confusing a live
control connection for a working route. The portal presents redacted evidence, and owners
with service alerts on receive bilingual incident and recovery emails after delivery-time authority checks.
The two-venue proof runs this whole path against real local gateway and TLS fixtures. It stops
one venue peer while the other continues working, restores it, lets probe evidence become
stale, verifies rejection with the wrong trust root, stops and replaces the gateway, and uses
the local ACME certificate dates with a proof-only warning threshold. Control contact remains
fresh throughout the route failures. Mailpit captures every opening and recovery, while the
proof re-runs an unchanged monitor transition and confirms the complete Mailpit mailbox gains
no duplicate opening.

Build the portal and local gateway image as described in
[the remote-access guide](local-remote-access.md#run-the-proof), then write and verify the
machine-readable receipt:

```sh
WAITRON_CHECKOUT=/absolute/path/to/waitron \
  REMOTE_RECEIPT=/tmp/cloud-remote-monitoring-receipt.json \
  node scripts/test-postgres.mjs exec node scripts/test-local-remote.mjs
node scripts/verify-remote-monitoring-receipt.mjs \
  /tmp/cloud-remote-monitoring-receipt.json
```

The receipt records elapsed time and open-incident count for the route-healthy baseline, isolated
route outage and recovery, stale worker, invalid trust, gateway outage and recovery, and
certificate warning phases. These are local measurements, not production availability or
delivery guarantees.
Before deployment, add retention for incident/delivery history and repeat the
scheduler/fan-out measurements in the selected deployment environment.
Define outage escalation and quiet-period policies with actual operating data. Live email
provider setup, Spain processing requirements and delivery monitoring remain separate
launch work. This local implementation creates no cloud resources and sends no live
customer messages during its tests.

## Measure worker scheduling locally

Use the disposable PostgreSQL runner to reproduce the worker measurement. Baseline mode
records the legacy per-claim scheduling and single-slot delivery loops with the current
fan-out implementation. Comparison mode embeds that baseline and measures the current
cadence and bounded concurrency with the same fixture.

```sh
node scripts/test-postgres.mjs exec node scripts/worker-scheduling-receipt.mjs \
  --baseline /tmp/cloud-worker-scheduling-baseline.json
node scripts/test-postgres.mjs exec node scripts/worker-scheduling-receipt.mjs \
  --compare /tmp/cloud-worker-scheduling-baseline.json \
  /tmp/cloud-worker-scheduling-receipt.json
node scripts/verify-worker-scheduling-receipt.mjs \
  /tmp/cloud-worker-scheduling-receipt.json
```

The 2026-09-26 local run used Node 26.7.0 on an Apple M5 Pro with 18 logical CPUs. Its fixture had
1,000 venues, 1,000 snapshot candidates and 200 alert recipients. Every scheduling
query kept the 100-row limit. The old backup loop repeated 1,000 empty scheduling sweeps
in 3,602 ms. The current cadence made one empty sweep in 5 ms. Monitoring 1,000 due
venues fell from 7,030 ms with 1,001 scheduling sweeps to 2,335 ms with one sweep.

The current fan-out queued 200 encrypted incident messages in 24 ms. A separate
PostgreSQL regression proves that 103 recipients use two bounded inserts per table and
that an insertion failure rolls back the whole transition. Four email claim slots
delivered 200 messages in 464 ms, with 477 ms from the oldest queue timestamp
to the last completion. The previous single-slot run took 1,353 ms and 1,558 ms
respectively. A locked venue did not block another venue, and a restarted worker drained
all 400 opening and recovery messages without loss. Shutdown finished the in-flight send
in 14 ms and claimed no later row. Peak resident memory was 195 MiB, compared with 192
MiB in the untuned run.

These figures describe one local machine and fixture. Use the receipt to compare code
changes, not to promise production throughput or availability. Repeat it with the chosen
database, mail relay limits and deployment-sized venue distribution before launch.

## Private gateway forwarding collection

A gateway can report its last observed forwarding outcome without putting the venue
application's reply or address in visitor responses. Reporting is disabled by default.
Country collection requires a separately provisioned Ed25519 reporter key and a version 2
gateway manifest. Register or rotate that authority through trusted country provisioning;
it grants no route, account or activation permission.

Run `pnpm --dir packages/remote-access forward:collect /absolute/config.json` inside
the country, with `DATABASE_URL` pointing at its primary database. For one polling
pass, add `--once`. A failed collection or pruning pass exits with status 1 so your
scheduler can detect the failure; the continuous worker logs the fixed error and
tries again on its next poll. The trusted configuration has this shape:

```json
{"mappings":[{"country":"ES","environment":"test","cellId":"00000000-0000-4000-8000-000000000001","file":"/country/forward/report.json","writerUid":0,"readerGid":1000}]}
```

Mount only the report directory read-only into the collector. It must have mode 2750,
the configured writer owner and collector group; `report.json` must be a regular 0640
file with the same identities and no symlink traversal. Keep the signing key outside
that mount. The collector polls every 30 seconds and prunes at most 64 observations
per cell every 60 seconds. A failed prune keeps ingestion paused until the next
prune succeeds. Its database cursor also enforces the 30-second batch
limit across restarts and concurrent collectors.

The latest observation expires after at most five minutes or when its manifest
expires. Revocation, replacement, placement, revision or reporter changes make old
observations unreadable immediately. Collection failure and lost transient storage
mean unknown; they never mean that forwarding succeeded. A successful gateway
attempt records a success, not a promise that every visitor can reach the venue.

Logical backups must use `--exclude-table-data=*.remote_forward_observations`.
The schema-upgrade backup driver shares this exclusion with the dump/restore test.
Reporter authority and ordering cursors remain durable, while cause rows use an
unlogged table whose contents are lost on crash recovery. Before enabling reporting
in P1 deployments, qualify the gateway/collector mounts, primary-only reads and
backup exclusion in that deployment. No deployment is enabled by this change;
reporting remains disabled in deployments.

### See why Remote access is not working

If guests cannot open a venue's website, open that venue in Cloud and choose
**Remote access** (in Spanish, **Acceso remoto**). When it says **Not working**, the latest
accepted gateway result gives the reason until it expires. Only the current owner can read it.

A connection timeout or a lost connection reads **The box did not answer.** An unsuccessful
application response or one that exceeds the gateway limit reads **The box answered with an
error.** An internal forwarding failure gives no reason of its own. A moved record is
explained beside its address instead.
A non-200 application response
alone does not establish a Cloud routing fault.

Use the round refresh button beside the title to read the stored observation again.
This neither probes nor repairs the route. A successful recorded attempt says
nothing about later visitors; no current result means unknown. For example, after
a recorded timeout, a newer successful attempt replaces that failure. If no newer
report arrives before expiry, the reason disappears instead of keeping
the timeout visible. Evidence expires on the open screen without another request.

The panel clears its evidence before refresh, on account or venue changes, on
sign-out and when permission is lost. It keeps no browser storage or download.
Outside probes and installation service reports remain separate observations.
Visitor responses, aggregate gateway status, diagnostics downloads, logs and
backups do not carry this private record.

## Inspect staff problem reports

To see what venue staff reported, point the command at your country's test Cloud
with the operator venue routes enabled. Run it in a terminal and sign in as the
configured Cloud operator. Enter your email, password and the code from your
email or authenticator if prompted. The password and code stay hidden as you type.
The command supports test deployments with password and code sign-in. Production
report access is still closed.

```sh
node packages/operations/src/staff-reports-cli.ts \
  --country-origin https://cloud.example.test --environment test
```

You can use HTTP with `localhost`, `127.0.0.1` or `[::1]` in a local rehearsal
with the operator routes enabled. The `production` choice exits with an error.
The command prints JSON containing `environment`,
`reports`, `groups` and `automaticCodes`. If nobody has sent a staff report,
you can still see the latest 100 distinct automatic codes in `automaticCodes`.
Each entry gives the code, the number of distinct restaurants that reported it
across versions (`restaurants`) and when Cloud last received it (`lastSeen`).
The latest comes first, with ties sorted by code.

The command lists the latest 100 staff reports, newest first. Ties
use installation and report IDs. Empty attachments remain visible. Each report
includes its venue, software version, structural error codes, installation details
and any description sent by an administrator. Groups match code and version,
count each staff report once and show automatic occurrence counts separately.
Group counts cover all matching retained history in the country. Reports from
boxes without a matching business country are omitted. Reports keep the
environment recorded when they were sent, including after a venue is promoted.

Keep this output private. Cloud reads the report data in a read-only transaction
and records one Activity entry under your account per box shown in the staff reports. The
command prints the reports only after the history commits. If reading or recording
fails, it leaves standard output empty, prints a fixed error to standard error
and exits with status 1. The JSON escapes bidirectional and control characters
so a description cannot rearrange terminal output. The
[receiver contract](box-error-reports.md#receive-a-staff-problem-report) gives the
submission format and the synthetic test command. Triage and Waitron's report form
remain separate work.

## Set bug status on a test report

Find the `venueId`, `installationId` and `reportId` with the staff report
command above. Run the status command from a terminal, with the origin of the
country demo that received the report. Sign in as its operator and confirm the
change with a new emailed or authenticator code.

```sh
node packages/operations/src/set-staff-bug-status-cli.ts \
  --country-origin "$country_origin" --environment test \
  "$venue_id" "$installation_id" "$report_id" fixed 1.2.4
```

Use `open` or `in_progress` without a version. Use `fixed` with a release
version made of three numbers, such as `1.2.4`. Cloud changes only a test
staff report that the venue's current owner can read in **Sent reports**.
The command prints the saved status and fix version.

```json
{"status":"fixed","fixedVersion":"1.2.4"}
```

Cloud records each change in the venue’s **Activity history**. Repeating
the current status adds no new Activity row.

Saved GitHub issue links stay with their reports. Issue linking and
status refresh from GitHub await the authenticated linking route.
