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
Recovery and re-pairing need fresh provisioning. The installation keeps its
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
level clears it, and re-pairing or recovery creates a new installation without it.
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
password-reset mail is part of this relay and stops with it. Resuming
creates no grant.

For a configured setup box, set `CLOUD_TEST_RELAY_SETUP_EXPIRES_AT` on the test
account service to the pilot's end in UTC, for example `2026-12-01T12:00:00.000Z`.
Restart that service to read the setting. A signed setup choice can create a
staff email grant ending at that time. An unset or passed date makes setup
issuance unavailable. A malformed value stops the account service from accepting
new relay submissions, including for operator-approved grants. The account log
names the setting. Correct it and restart the account service. Operator approval
and revocation use their existing commands and grant dates.

The pilot end also controls [approval after setup](transactional-email-relay-contract.md#enable-staff-email-after-setup).
Once your paired test box has the Waitron email control, have the owner
sign in and approve in their own Cloud browser session.

To rehearse operator approval with a synthetic paired box, pass one private
JSON object with `command` set to
`relay-approve` and these existing core inputs:

- `session`: the owner's current `token` and `csrfToken`.
- `approval`: `installationId`, `expectedRevision`, `consent:true`,
  `consentVersion`, `managementOrigin` and `expiresAt`.
- `statement`: the box's current signed configuration envelope, obtained through
  the [private box handoff](transactional-email-relay-contract.md#discover-the-grant-over-the-existing-configuration-request).

The fixed synthetic consent version is `local-v1`. Invented versions refuse.
The shared fixture policy has three units per hour, version `local-v1` and
epoch `2026-01-01T00:00:00.000Z`, refusing excess and retaining debits.
Approval only validates this policy; it reserves no allowance and sends no mail.
Test relay startup uses these same settings when reserving sends. You can send
three box emails per hour per Cloud account, shared across its boxes and grants;
Cloud account mail uses its own queue.
You cannot choose a policy through this command.

The statement must already have completed the signed configuration exchange.
It expires after 60 seconds; obtain a fresh one rather than replaying stale
private input. The test exception accepts a private network HTTPS address or a
`.local` name under the current key-bound lease and owner consent; it performs no
network challenge. Other origins remain refused. The response contains only the
grant ID, installation ID, revision, expiry and enabled state. It contains no
session token or management origin.

To revoke, pass `{"command":"relay-revoke","session":{...},"grantId":"..."}`.
The current owner session is required. A successful result is `{"revoked":true}`.
Re-enabling requires fresh consent at the current revision. Put sessions and
statements in mode-0600 input files or pipe them privately over SSH. Never put them
in command arguments, repository files or logs. A failure prints a fixed error and
exits unsuccessfully without echoing the input.

The configured-HTTPS layout shown above starts the relay with the account and email
processes. You can run that layout locally with synthetic certificates to rehearse
the workflow; its Compose files create no Amazon resources. The ordinary home-network
layout leaves the relay unavailable. After approval, the paired box submits to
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
takes over. [Emergency request and retry contract](waitron-integration-contract.md#emergency-handover-on-test-cloud)

## Check the public menu as a guest

Start with the venue’s public menu address. Use trusted HTTPS and a browser
session with no sign-in. For Spain’s production pilot, use the production box
configured for the venue and Spanish cell. [Production settings](waitron-integration-contract.md#live-guest-menu-controls)

For the first check on Spain's one-host Cloud, pair one test box through Prepare.
Use the ordinary menu settings with the gateway on the preparation cell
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
