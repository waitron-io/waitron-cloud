# Switch test remote access, backups, guest pages and box email

Use `remote-access` and `backups` for a paired installation, `guest-menu` for one
venue, and `relay-stop` or `relay-resume` for all box email on this test Cloud.
Run these commands inside the Amazon test layout’s account container, where
they can read the private configuration and database. That layout sets
`CLOUD_VENUE_SERVICE_LEVELS=test` and `CLOUD_TEST_SERVICE_PLANS=0`. The commands
read those existing container settings and refuse other modes. Translation stays
refused.

For example, save this synthetic command as a private file outside the checkout:

```json
{"command":"guest-menu","venueId":"5c2e280d-10ba-4d39-af5f-cbdcc6dfd033","enabled":false}
```

Replace the venue ID with your test venue. On the configured Amazon test
layout, use the same image ID, HTTPS origin and certificate directory you used
to start it:

```sh
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml exec -T \
  account node deploy/test-cloud/service-controls.mjs < /private/menu-switch.json
```

The command reads the running container's test settings and `TEST_CLOUD_ORIGIN`.
If you started the [Amazon backup layout](test-cloud.md#rehearse-backup-on-the-amazon-test-cloud),
add `-f deploy/test-cloud/compose.amazon-backups.yaml` before `exec` and set
`CLOUD_VERIFIER_IMAGE` to the verifier image ID you used at startup.
The ordinary home-network Compose layout leaves venue-level mode dormant and
refuses these commands. Do not override its mode on an individual command.

For native local development, keep `LOCAL_STACK_CONFIG_DIR`, `DATABASE_URL`,
`TEST_CLOUD_ORIGIN` and the two test-mode settings in a private mode-0600 environment
file. The database's complete migration ledger must match the checked-out release:

```sh
node --env-file=/private/test-cloud.env deploy/test-cloud/service-controls.mjs \
  < /private/menu-switch.json
```

The guest command returns the menu state and revision. Disabling blocks live
sharing at the gateway. Enabling clears the owner's block and returns `off`, or
`blocked` while [Waitron's own block](menu-blocks.md) stands. Once it returns
`off`, the live menu can pass the eligibility check when the venue has an eligible plan.
Production venues refuse the command.

Use the Amazon test layout for the [paired menu rehearsal](superpowers/plans/2026-11-25-d643-public-customer-menu.md#pr-1c-pair-and-enable).
It sets Test Cloud venue mode and provides both menu switches.
Set `TEST_CLOUD_LIVE_GUEST_MENU=1` for the account service. It shows the owner’s
block control and starts the eligibility check on the private Compose network.

Set `GATEWAY_LIVE_GUEST_MENU=1` for the test gateway in the agreed rehearsal
window. The paired box must serve its menu on tunnel port 8443 using its staff
certificate. The gateway checks whether the venue can share before sending
each request and again before returning the response, except for an ordering
`POST` the box has already been sent. It can reuse a fresh
public GET reply across browsers for up to one minute after checking the signed
route and sharing permission. HEAD requests go to the box. To see the gateway
reuse replies during the rehearsal, check `menu.hits` in its `status.json`.
Both switches default to off. The gateway refuses its switch in production and
with signed metering.

For the Amazon target, first qualify the [public HTTPS layout](test-cloud.md#configure-a-separate-https-test-name),
including venue certificates and UDP 51820. Its service switch uses the same
installation command as LAN; landing the layout does not prove a mobile connection.

For remote access, use a private input file containing:

```json
{"command":"remote-access","installationId":"d62adff5-c9b8-4bc8-9fa2-d3bdd7691f81","enabled":false}
```

Replace the installation ID with your paired test box. The response is
`{"enabled":false}` once the setup change is saved. The running manifest and gateway
workers then remove its staff and public routes and tunnel peer. Check that both
addresses refuse access before treating withdrawal as complete; a stopped worker
cannot apply the change. Backups, the connected level and neighbouring venues stay on.

Send the same input with `enabled:true` to restore its existing placement and peer.
This requires a previously provisioned connected or hosted test installation. The response is
`{"enabled":true}`; route and certificate workers apply the restored setup.
Repeated on or off leaves the configuration revision unchanged.

Off retains the peer key and reports unconfigured setup so the box disconnects.
An automatic retry with the same key respects the stop. Use `enabled:true`
to restore it explicitly. A billing lapse clears setup, including a previous
operator stop. When Connected returns, the box can retry with its existing key.
Recovery and re-pairing need fresh provisioning. A planned or emergency move to another box leaves the
stop behind: the new box starts without access, and can turn it on. The installation keeps its
keys when you turn this switch off. Production, revoked and replaced
installations refuse these commands.

For backups, use the same command with a private input file containing:

```json
{"command":"backups","installationId":"d62adff5-c9b8-4bc8-9fa2-d3bdd7691f81","enabled":false}
```

Replace the installation ID with your paired test box. A successful command returns
`{"enabled":false}` after withdrawing the storage writer. The deployment keeps
running and the Connected level and remote route stay available. The existing
backup setup holds `testCloudEnabled:false`;
new signed stream setup and snapshot provisioning refuse while it is off. Restarting
storage preserves that refusal. Existing backup bytes and the stored read-only
credential remain; new reader grants and signed stream-position reads refuse while off.
If storage reload fails, the command fails after saving off; retry it to finish
withdrawal rather than treating the failed command as a completed stop.

The switch belongs to this installation's setup. A reset through the registered
level clears it, and re-pairing, recovery or a planned or emergency move to another box creates
a new installation without it. Recovery and a move take the backup storage along, so snapshots start again there. The new box can also set up its live backup.
Run off again for the current installation after those changes.

To enable backups after off, send the same input with `enabled:true`. The response is
`{"enabled":true}`. This clears backup setup so the box must configure again and
receive a fresh writer; the old credential stays refused. Sending on when already on leaves setup unchanged.
This command changes no
venue level and refuses production, revoked and replaced installations.

For box email, the commands are `relay-stop`, `relay-resume` and `relay-status`.
Only `command` is needed. They return `{"stopped":true}` or `{"stopped":false}`.
Stopping affects the entire test box-email relay and uses its existing sending
control. Cloud’s own signup and password-reset mail use an independent queue and
worker loop in the same email process. Box staff
password-reset mail is part of this relay and stops with it.

To stop, resume or list single restaurants, use `relay:control` with `--stop-venue <venue-id>`,
`--resume-venue <venue-id>` or `--list`. The
[relay contract](transactional-email-relay-contract.md#stop-and-resume-the-local-relay) says
what each does. None of these ends a pause after returned mail. These need `DATABASE_URL` and are not commands of this input. There is no
tested way to run these on Amazon Test Cloud yet.

A connected box sends with [nothing to approve](transactional-email-relay-contract.md#a-connected-box-may-send).
Put input in mode-0600 files or pipe it privately over SSH. A failure prints a fixed error and
exits unsuccessfully without echoing the input.

The configured-HTTPS layout shown above starts the relay with the account and email
processes. You can run that layout locally with synthetic certificates to rehearse
the workflow; its Compose files create no Amazon resources. The ordinary home-network
layout leaves the relay unavailable. The paired box submits to
`POST /v1/installations/email/submit`, and the email process delivers to Mailpit.
Read the private inbox as described in the [test Cloud guide](test-cloud.md).

Save the account container's entire `/run/local-stack` directory alongside your
database backup, outside the checkout. It contains the runtime configuration and
`relay-keys.json`, with separate encryption, replay, suppression and recipient-counter
keys. For the same configured layout, copy it into a private directory:

```sh
umask 077
mkdir -p /private/test-cloud-config
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml cp \
  account:/run/local-stack/. /private/test-cloud-config/
```

Keep that directory private and restore it together with its matching database
backup. The relay keys stay outside database backups. Startup creates the file only
when no relay history exists. If it is missing after a database restore, the relay
refuses work; restore the saved file with mode `0600`, then restart the account and email processes.
An invalid or unreadable file is also refused. Account access and Cloud account mail
remain available while relay startup is refused.

`relay-status` reports the owner's sending switch, not whether the relay started
successfully. If the switch is on but submissions are unavailable, read the account
and email process logs with the same Compose files and `logs account email-worker`.
The email process can report a relay failure while waiting for the account process
to create the shared key file. If it persists, correct the private configuration and
restart both processes; the account process tries relay startup once.

The test Cloud startup still sends to Mailpit. You can check the relay worker’s
SES handoff and saved acceptance receipt locally with
`node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/ses-smtp-settlement.test.ts`.
This uses a synthetic TLS server and provider feedback. It checks the verified venue
sender, the Waitron retry after refusal or signing expiry, and the identity saved
for each attempt.

Real SES delivery, its feedback and suppression qualification, the joint box workflow
and the Amazon machine remain separate work.

## Set up a venue's sending domain

In the Connected and Hosted test setup, open your venue and choose **More** → **Venue email**.
Set `CLOUD_VENUE_MAIL_DNS_SUFFIX` to a test DNS suffix in the account server to
enable **Your domain**. You can save your sending address and copy each DNS
value or download the same email and remote-access records as a PDF to forward.
The round refresh button checks whether the aliases point to the requested names.
Replies go to your sending address unless you save a separate reply address.
Save an empty reply address to go back to
your sending address and keep your DNS setup. Choose **Use standard sender**
to clear both addresses.
If domain setup is disabled, **Replies go to** still shows the active address
so you can change or clear it. An accepted ownership transfer clears both
settings in the transferred business.

After you save an allowed address and publish its exact alias, the opt-in test
email worker can set up and verify signing. The worker checks at startup and
waits one minute between passes. It also checks existing signing records so it
can retire a setup after you change or clear the saved address. A replacement
can be set up on a later pass.

For local proof, run the owner-save rehearsal and the signing tests against a
throwaway database. They use fake providers.

```sh
node scripts/test-postgres.mjs exec node --test deploy/test-cloud/free-services-relay.test.mjs
node scripts/test-postgres.mjs exec pnpm --dir packages/remote-access exec node --test test/venue-mail-signing.test.ts
```

The worker's opt-in is `CLOUD_TEST_VENUE_MAIL_SIGNING=1` in the nonproduction
email runtime with test venue levels. It uses the `CLOUD_VENUE_MAIL_*` settings
in `.env.example`, including the signing account, and the account server's DNS
suffix. The stock Test Cloud Compose file omits these email-worker settings.
The local rehearsal passes them directly to the worker with fake providers.
Get separate approval before enabling it with real providers.

Clear the sending address or move it to another domain to retire the old
signing setup. If your venue downgrades or loses its last paired installation,
the worker keeps the saved signing records and requires a fresh check before the
venue sender can return.

The operator command
`pnpm --dir packages/remote-access venue-mail:signing <venue-id>` contacts the
configured SES and Route 53 services. Get separate approval before running it
with the `CLOUD_VENUE_MAIL_*` settings in `.env.example`. Before you verify a
saved sender, use the test capture worker’s `CLOUD_EMAIL_ACTIVE_KEY_ID` and
`CLOUD_EMAIL_KEYS` so it can open queued notices. Rerun after the alias points
at the hosted key, or after a sender reset or an accepted transfer. After
migration 090, rerun for any sender you verified on the previous schema.
The one-venue command can retire signing when the venue is ineligible.

A `held` result keeps the claim. Check the configured provider scope, the saved
SES identity tag and the exact DNS TXT record before retrying. If you changed
the scope or removed the domain from the test list, restore the original
settings to retire that identity. If an interrupted run leaves both provider
records absent, the command keeps the claim while you investigate the
interrupted operation. Disable the signing pass and wait for the email worker
to exit before running the command in the same scope.
[Operator steps](#investigate-held-venue-email-signing-cleanup)

In **Venue email**, the signing status and the usual From explain what new
email will use in the test inbox. The round refresh button checks the DNS alias
and reads the signing worker's latest result. **Signing not started** means the
saved address has no matching signing record. If it persists after the alias
is verified, ask the test Cloud operator to check whether the domain is
already set up for signing elsewhere.

If setup is held before it saves a signing record, check for an existing SES
identity for the sending domain and a TXT record at the DNS alias target.
The worker leaves those existing provider records in place.

When signing fails, **Use
standard sender** clears the saved sender and any custom reply address. Save
the sender again, publish its new DNS alias and add your custom reply address
again. If you use the operator command, run it after clearing the sender and
wait for `retired` before saving again.
The test Cloud email worker delivers to Mailpit from the venue’s From after
signing is verified. When a later check confirms loss, email
returns to the Waitron sender and the same worker delivers an owner notice.
To refresh existing signing records for the offline SES path, run the same signing
command with `--watch` in place of a venue ID. Set `CLOUD_VENUE_MAIL_SES_ACCOUNT_ID`
to the signing account and keep the existing mail keys. The watch checks saved
signing records at startup and every 15 minutes without changing provider records.
The deployed Stockholm trial pins one venue identity. The offline shared relay
test supplies a binding without that pin and delivers mail from two venues to
Mailpit. It checks each From and Reply-To and each saved attempt's sender identity.
The shared relay uses the Waitron address if the saved identity names another
domain or falls outside the configured SES account or region.
An inconclusive check keeps the previous result. After an hour without verification,
the SES relay selects the Waitron sender. A permanent rejection at the SMTP
recipient step ends with `recipient_refused` if the reply identifies a problem
with the address. Other permanent SMTP refusals on a venue sender queue a retry
using Waitron if the message can still be sent after backoff.
Feedback must match the identity saved for the attempt. A mismatched identity
for a known attempt is reported as a conflict and the feedback remains unacknowledged.
Live shared delivery still needs deployment wiring and provider qualification.
In the local rehearsal, an operator replaces a signing key without changing the
venue’s DNS alias. Email continues from the Waitron address with the venue’s
name and Reply-To. The next successful signing check restores the venue’s address.
Live rotation still needs provider qualification.
[Rotation steps](#rotate-a-venue-email-signing-key).
See the [approved design](superpowers/specs/2026-11-23-venue-email-paid-design.md#approaches-for-the-domain-step-owner-chose-2).

## Rotate a venue email signing key

In the local test setup, use the signing command to replace the key behind a
Connected or Hosted venue’s existing DNS alias. Stop the automated signing
pass and any signing watches or commands in that scope. Keep the email relay
running with signing disabled. Get separate approval for calls to SES or Route 53.

```sh
pnpm --dir packages/remote-access venue-mail:signing <venue-id> --rotate
```

The command switches new mail to the Waitron From before it removes the old
key. The venue keeps its display name and Reply-To. The alias target is empty
from removal of the old TXT until the replacement appears. An interrupted or
refused operation can extend that gap. The database keeps the domain reserved
for the venue throughout rotation.

If the command returns `pending` or reports an error, rerun it without
`--rotate` to check for the replacement. Successful verification restores the
venue’s From. If the check reports `held`, rerun with `--rotate`. The command
can then resume an interrupted retirement or a confirmed SES refusal. If it
still reports `held`, check the exact provider records below. An uncertain
create keeps its saved identity tag so a later check can finish publishing it.

If you clear the sender after a confirmed refusal, rerun the command without
`--rotate` to release the reservation once both provider records are absent.

## Investigate held venue email signing cleanup

Use these steps when the email worker or `venue-mail:signing` logs that a venue
stopped signing cleanup before releasing its claim. The operation keeps the database row because
a timed-out create could still appear after both provider reads report absence.
Get separate approval for any call to SES or Route 53.

When the test email worker owns signing writes, disable
`CLOUD_TEST_VENUE_MAIL_SIGNING` and wait for the worker to exit before running
`venue-mail:signing` in the same scope. This lets the active pass finish before
you inspect or change its provider records.

1. Take the venue ID from the log. Read that venue's `venue_mail_signing` row in
   the test database. It identifies the domain, SES region and tag, Route 53
   zone, selector, DNS suffix and public key to check.
2. Check the exact domain identity in the saved SES region and the TXT at
   `<selector>.mail.<dns-suffix>` in the saved Route 53 zone. If you find an
   identity with the saved tag or the exact TXT for the saved key, use the
   original permitted settings and rerun the command for that venue. Leave
   records that differ from the saved claim in place.
3. If both records are absent, check the provider's operation history for the
   interrupted create or delete. Preserve the held row and record what you
   found in the private test receipt. Reuse the domain only after the
   interrupted operation and the saved claim have been resolved.

## Rehearse the public links after an emergency takeover

Use paired synthetic boxes in Test Cloud with venue levels and
`CLOUD_TEST_EMERGENCY_HANDOVER=1`. Switch on the existing live menu settings
to exercise the guest link. Warm the original box’s menu and hold a staff
connection open. Cut the link between the boxes while the original can still
contact Cloud, then take over on the spare.

The menu and staff links should follow the spare even while the old box is still
running. Record the last response from the old box and the first from the spare
on both links. Require the old responses and the existing staff connection to
stop first. Confirm the spare’s own menu and new staff certificate. Check that
the old box steps down after reading the signed chart from Cloud and that both
links still reach the spare after the old box returns.

Restore the switch and publication settings after the rehearsal. Use the
existing owner-approved reconnect if the spare’s permission expires before it
takes over. [Emergency request and retry contract](waitron-integration-contract.md#emergency-handover)

## Check the public menu as a guest

Start with the venue’s public menu address. Use trusted HTTPS and a browser
session with no sign-in. For Spain’s production pilot, use the production box
configured for the venue and Spanish cell. [Production settings](waitron-integration-contract.md#live-guest-menu-controls)

For the first check on Spain's one-host Cloud, pair one test box through Prepare.
Use the ordinary menu settings with the shared gateway
([guide](../deploy/one-host/README.md#add-the-guest-menu)). From the account host,
check trusted HTTPS to the gateway, the public menu and photo, and HTTP 404 on a
staff path. Check that the public staff hostname refuses TLS and that the portal
still opens. Then follow the steps below. After the check, including on failure,
revoke the test installation and restore the original account and gateway settings.
If the menu was off before,
[turn it off](../deploy/one-host/README.md#change-cell-turn-the-menu-off-or-restore-the-database) again.

In a paired Test Cloud rehearsal, use the existing
[menu switch instructions](test-cloud.md#rehearse-the-synthetic-venues-live-menu).
Save the current publication, venue block and both switch settings first.
Keep the pairing and restore and verify those settings after the check,
including on failure.

1. Open the public menu address. Its final GET must return HTTP 200 on the same
   origin and show the expected menu and photos. An initial language redirect
   on the same origin is fine. Check the GET status in your browser’s Network
   panel.
2. Ask the venue’s menu publisher to publish a fresh test dish with a known
   photo. The fresh dish is only needed so WhatsApp cannot show a saved preview
   for an old link. Open the dish from the menu and set the shell variable
   `dish` to its clean public address. In a scratch directory, check HEAD and
   GET separately:

   ```sh
   curl -sS -I "$dish"
   curl -sS -D - -o dish.html "$dish"
   ```

   Both must return HTTP 200. In `dish.html`, check the preview title, venue,
   description and public URL (`og:title`, `og:site_name`, `og:description`
   and `og:url`). The URL must point to the same dish.
3. Set `photo` to the exact `og:image` address. It must be on the same origin
   and use a preview photo path accepted by the gateway, such as
   `/_customer-menu/photos/v1/…/preview/…webp`. Fetch it:

   ```sh
   curl -sS -D - -o preview.webp -w '%{size_download} bytes\n' "$photo"
   ```

   Require HTTP 200, `Content-Type: image/webp` and at most 2 MiB. Open the
   downloaded photo, check that it matches the dish and record its dimensions.
4. With Wi-Fi off, scan the venue’s menu QR code. Check that the expected menu
   and photos open over mobile data. Separately, paste the fresh dish link into
   WhatsApp’s **Message yourself** chat. Give the preview time to load. If the
   first paste shows only text, try once more. Pass when the card shows the
   expected dish title and photo. Record the QR and preview results separately.

Have the menu publisher remove the temporary dish and restore the intended
publication after the check.
