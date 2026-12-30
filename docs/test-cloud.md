# Test Cloud on your home network

You need a separate Cloud account service to exercise your test server without touching its existing venue. The test deployment uses its own Compose project, database, storage and private configuration. Its canonical address is `https://waitron.local:3000`.

The deployment files and local HTTPS, storage, remote, backup-verifier and free-service fixture proofs are implemented. **The test box is not deployed yet.** Plan enforcement remains off until the final disposable Waitron integration and release checks pass. Address providers stay disabled. Translation stays off pending the pinned joint paging proof and owner trials after 2 November 2026. Outside-home remote access needs a separately approved domain, certificates and deployment.

The separately injected [owner's demo-menu translation trial](../packages/translation/README.md#try-the-owners-demo-menu)
does not enable this deployment; the ordinary-client refusal and public privacy and supplier work remain.

## Release-driver handoff

The local proof branch supplies the journey runner and the strict pre-release
assembler below. It finishes with publication `unqualified`, complete integration
and shipping qualification false, snapshots unavailable and plan enforcement off.
The owner-authorised **Cloud/Waitron release driver** takes the following work
only after the dormant branch finishes, as the
[backup-verification plan](superpowers/plans/2026-10-21-cloud-backup-verification.md#task-10-complete-the-genuine-joint-proof-and-pr5-release-handoff)
requires. No image is built or published merely to fill missing release evidence.

1. Record the immutable published Cloud and Waitron image digests and publication
   evidence. Match their exact source, compiled verification target and complete
   module manifest, generated assets and runtime inputs. A local image ID or a
   source commit alone is insufficient.
2. Name the supported old/new release pair. Exercise its actual schema upgrade,
   idempotent restart and old-consumer refusal against the newer ledger. The
   controlled `999_test_cloud_rollback_probe.sql` journey below proves a different
   failure path and cannot stand in for a supported-release upgrade.
3. Restore the matching database, private configuration, storage and gateway
   backup with its matching binary. Check project, CA, schema, volume and
   installation identities and fresh signed exchanges from both original clients.
4. Produce the final complete receipt and qualify the selected release's resource
   limits before the separate reviewed LAN deployment and enablement decision.

Saved native observations still name `31c3f8343795d9d2ed340cd20fa7eeb2534cbcbf`.
The rebase and later local checks do not turn that image into a tested current
release. Keep source identities and all incomplete gates explicit in the handoff.

## Final integration receipt work

The first PR7 component is a strict receipt reader. It rejects missing genuine-client
and free-plan refusal fields, changed protected container IDs, incomplete resource
sampling, incomplete cleanup and changed rollback identity. It keeps local translation
and relay fixtures separate from available Waitron journeys. Its tests use synthetic
receipts to check those refusals; they supply no genuine integration evidence.

Run the reader tests with:

```sh
node --test scripts/verify-test-cloud-receipt.test.mjs
```

The paired-client journey below now combines continuous recovery, independent
snapshot fallback and remote isolation and withdrawal. A separate same-image
rollback journey preserves Cloud identity and both pairings. The combined receipt
producer and final release qualification remain open. The shipping Cloud Dockerfile
now passes the separate capacity and controlled schema-change journeys below,
using a pinned disposable Waitron image. The deployment capacity gate remains open.
There is no completed PR7 receipt to validate yet. Keep plan enforcement off
before the test-box deployment.

The combined journey requires clean committed Cloud and pinned Waitron checkouts. Before starting Cloud,
it sends the host checkout's measuring code to a disposable, networkless container
and reads the selected immutable image. It compares every tracked runtime input under `apps`, `packages`, `deploy` and
`scripts`, plus the root dependency and Compose configuration, with that checkout.
The receipt records the commit, tree, image ID, file count and SHA-256 of this
manifest. A changed or missing image file, a symbolic link, or a checkout changed
before the run finishes refuses the result. Plus signs in tracked runtime filenames
are measured; unsupported filenames refuse capture rather than disappearing from
the manifest. Documentation, generated `dist` output, dependencies and environment
files are excluded from this source manifest. It also captures every tracked Waitron
file and checks the selected base image and derived client image against that
manifest. Both measured source trees enter the raw report. A source match alone
does not certify generated assets or a published release.

The shipping-Dockerfile candidate at `6bdea472` passes the combined journey in
395.6 seconds, with two tests and no skips. Its image matches 1,675 tracked runtime
inputs from that clean commit. The run uses the campaign's temporary disk policy;
it leaves the shipping capacity gate and complete integration receipt open.

Run the source checks with:

```sh
node --test scripts/test-cloud-source.test.mjs
```

If the initial Docker inventory fails or protected container state is missing or
malformed, the client runner refuses before creating its temporary run directory.
Later failures remove that directory through the existing cleanup path, while
leaving neighbouring sessions' files alone. You can check these refusal paths
without Docker:

```sh
node --test scripts/test-cloud-initial-inventory-cleanup.test.mjs
```

## Read the combined withdrawal component

A stream key and a temporary snapshot credential stop working at different
boundaries. Read the combined result's `withdrawal` component before interpreting
a downgrade. It binds the same run, committed Cloud inputs and paired
installation to the storage and gateway observations. The component is produced
after owned cleanup and the final source check.

`stream.after.durationMs` and `gateway.durationMs` record actual observed
withdrawal, each below thirty seconds. The stream proof also requires the
original reader, retained bytes and installation identity to survive the storage
restart. For snapshots, `status: "residual-access"` means the old upload still
succeeds. `remainingMs` is its advertised validity remaining at that observation;
it is never a completed withdrawal duration. `status: "expired"` requires an
observed storage refusal after the announced expiry. Fresh snapshot grants must
be refused in either case.

Run the producer and strict-reader controls without containers:

```sh
node --test deploy/test-cloud/integration-withdrawal-receipt.test.mjs
```

The reader rejects mismatched installations or source images, malformed or
contradictory times, missing refusals and extra fields that could carry private
data. Its 88 controls and 41 deliberate guard omissions pass their checks in an
independently installed copy. This component supplies no complete-integration or
shipping verdict. The original complete-receipt reader, separate provider-lifetime
proof, published-release upgrade and shipping resource floors still apply.

The shipping-Dockerfile candidate at `a2180187` passes both combined tests
without skips in 426.8 seconds under the unchanged 600-second limit. All 1,691
measured runtime inputs match the committed checkout. Its strict component
records stream withdrawal in 6.075 seconds and gateway withdrawal in 5.781
seconds. The old snapshot write still succeeds with 615,586 milliseconds of
advertised validity remaining, so observed expiry stays false. Both original
pairings survive matching-volume rollback.

The same run records 176 integration samples over 393.8 seconds, with gaps at
most 4.532 seconds, alongside startup, 61.8 settled seconds and the admitted
verifier. Its 13.91 GiB baseline does not meet the unchanged 20 GiB shipping
startup floor. An independent audit verifies both attempted projects and all
250 recorded owned container IDs absent, with protected Waitron state unchanged.

The first attempt refuses a startup sampling gap at 33.94 seconds. The diagnostic
run captures Docker command durations outside the candidate, preserving output
and exit status without recording arguments. Its later pass does not explain
the first gap. Retain that refusal and capture sample times and command categories
if it recurs; no sampling bound or deadline has changed.

## What is reachable

Only the HTTPS proxy publishes to `192.168.10.10:3000`. It forwards to the unpublished account listener and accepts the exact canonical Host and, when present, Origin. It replaces forwarding headers and the account server trusts only its private address, `10.79.0.2`. Ordinary loopback deployment keeps `http://localhost:3000`.

PostgreSQL uses loopback port 55432. This project's Mailpit uses loopback ports 1125 and 8125, leaving Waitron's 1025/8025 alone. Storage 8333 and gateway 8443/UDP 51820 also remain on loopback until their separate adapter proofs pass. The account backend keeps `10.79.0.3`, so replacing it preserves the proxy's destination without a proxy restart. The private Docker network is `10.79.0.0/24`; preflight refuses overlapping existing networks. All container memory limits, including dormant profiles, sum to 2,032 MiB. That limit is not a measurement of test-box headroom.

The explicit test email worker uses the existing account-mail templates and outbox. Its SMTP destination is fixed to loopback inside this project's Mailpit network namespace. The ordinary local and production mailers keep their origin restrictions.

## Worker memory in the base pairing journey

Use the limits in `deploy/test-cloud/compose.yaml` with the matching runtime.
The four small workers replace their Node launcher after configuration and any required schema
checks, so its heap does not remain beside the worker. This uses the experimental
`process.execve` API in the measured Node 26 image. The process tests cover all four
commands, schema-check ordering and refusal, the restricted environment, exit and
signal, and the existing child-process path for the reconciliation role.

On 15 November 2026, a fresh Debian 13 amd64 guest ran `runTestCloudClients` with
`sourceProvenance: true` and `measureCapacity: true`, using this Cloud runtime based on main
`e88a75915` and Waitron `8eed667ab0586a3144ed7911b57cf50fcb3b0766` / contract 0.2.16.
The same immutable Waitron image was kept across the measurements. This qualifies
the current base workload, not #1213's exact images or a published release.

| Worker | Peak after launcher replacement (MiB) | Limit (MiB) |
| --- | ---: | ---: |
| usage-reconciler | 46.97 | 64 |
| monitor-worker | 54.14 | 80 |
| remote-probe | 65.45 | 96 |
| gateway-manifest | 65.43 | 96 |

Each limit uses the measured peak plus 25%, rounded up to 16 MiB. All profiles
sum to 2,032 MiB, below the existing 2,048 MiB budget. The initial temporary-headroom
run measured 74.32–87.33 MiB per worker; process replacement reduced those peaks.
The final run with these limits completed in 68.6 seconds with zero worker memory
kills or restarts, including counter reads immediately before owned cleanup.

## Check free services locally

You can check free-service eligibility without enabling a provider or deploying to the box. From a clean, committed checkout, run:

```sh
node scripts/test-postgres.mjs exec node scripts/test-cloud-free-services.mjs > /tmp/cloud-free-services.json
```

The command owns a temporary PostgreSQL and Mailpit pair and removes them afterward. It runs seven groups of checks in separate processes, one file at a time, and emits a receipt containing the Cloud commit, tree and test counts. Run without `NODE_OPTIONS`: Node filters can silently omit cases, so the proof refuses that environment override. A missing file result, failure, cancellation, skip or unexpected child output refuses the receipt. Only fixed labels and counts enter it; account addresses, message links, tokens, translation content and database credentials stay out. The validator checks the receipt's structure and completeness; keep the original run as its evidence.

Both plans receive Cloud signup and password-recovery mail. The separate relay fixture checks that a [connected box](transactional-email-relay-contract.md#a-connected-box-may-send) sends to Mailpit during setup and after it, whatever the plan. The translation fixture uses a fake loopback provider and checks that plan changes preserve an existing job's retry, collection and release after consent and readiness are withdrawn. Existing tests also cover ended passes, ownership changes, a stopped relay, missing translation consent, foreign jobs, invalid cursors and the complete 16,777,216-byte page bound.

These are Cloud fixture results. They leave deployed translation off, address providers disabled and normal relay startup unavailable. Waitron commit `e2ca1ca487412a2bb7ef1277e48c6adad6068c85` has a paged translation reader, but this proof does not qualify that client or satisfy the separate joint and owner gates. Its email transport still selects SMTP, local capture or unconfigured delivery; this proof supplies no Cloud relay caller. The receipt marks both Waitron journeys `not-qualified`. Final integration, image qualification and test-box deployment remain separate work.

## Check venue-level services

Use the separate venue-level proof to check that a registered venue cannot start
paid work while a connected venue can. From a clean, committed checkout, run:

```sh
node scripts/test-postgres.mjs exec node scripts/test-cloud-free-services.mjs --venue-levels > /tmp/cloud-venue-services.json
```

This version-2 receipt records nine groups: rules, installations, backups,
recovery, remote access, translation, relay, runtime and storage. It includes the
commit, tree and passing test counts, and refuses missing, failing or skipped
groups. The original command and its version-1 free/paid receipt remain available.
Neither command qualifies a Waitron client or a live provider.

The ordinary command runs one file at a time. CI sets
`CLOUD_SERVICE_PROOF_CONCURRENCY=2` to share one queue of at most four files
across the groups, retaining every check and the same receipt fields. Values
other than `1` or `2` refuse the proof. The `Venue service proof` workflow runs
the venue receipt in one eight-minute job, keeping the 330-second child and
360-second test limits. The runtime check stays with that receipt. Run it locally
with `node --test scripts/venue-service-proof.test.ts` from a clean, committed
checkout. The pre-venue CI receipt is retired; the original free-services command
above remains available.

For private fixtures, select venue-level authority with
`CLOUD_VENUE_SERVICE_LEVELS=test` and `CLOUD_TEST_SERVICE_PLANS=0`. Account,
translation, backup and remote worker commands pass that choice to their service
checks. A conflicting or invalid setting refuses startup before database work.
The checked-in deployment leaves this mode dormant; production enforcement,
deployment and the upgrade/recovery qualification remain separate gates.

## Build and transfer an image

Build on your Mac using your existing package-read token as a BuildKit secret. The target box builds nothing and receives no source checkout or token. From the reviewed Cloud checkout:

```sh
docker build --platform linux/amd64 \
  --secret id=npm_token,env=NODE_AUTH_TOKEN \
  --build-arg SEAWEED_AMD64_SHA256=31fb804858885f9e7f18b6d3b1da09e824baac3e6a55b5a62c3c4c77e6ed6d7d \
  -f deploy/local-stack/Dockerfile \
  --tag waitron-cloud-test:reviewed .
```

The SeaweedFS checksum above is the amd64 value pinned in `compose.yaml`. Record the resulting **image ID**, for example `sha256:…`. The deployment driver accepts only a complete image ID and verifies `linux/amd64` before startup. A manifest-list digest or mutable tag is not an image ID.

Transfer `compose.yaml`, `deploy/test-cloud/compose.yaml`, `deploy/test-cloud/test.env`, `scripts/test-cloud-deploy.mjs` and `scripts/test-cloud-project-lock.mjs` into an isolated deployment directory with the same relative paths. The runtime, proxy and bootstrap are already inside the image. Set no build token on the box. From that directory, the driver supports:

```sh
node scripts/test-cloud-deploy.mjs preflight sha256:<64-hex-image-id>
# Stream docker save from the Mac into this command over SSH:
node scripts/test-cloud-deploy.mjs load sha256:<64-hex-image-id>
node scripts/test-cloud-deploy.mjs up sha256:<64-hex-image-id>
node scripts/test-cloud-deploy.mjs status sha256:<64-hex-image-id>
node scripts/test-cloud-deploy.mjs stop sha256:<64-hex-image-id>
```

These are the implemented operator commands, not permission to deploy before the remaining proofs. `load` reads the image stream on standard input; `up` uses `--no-build --pull never`. For the default home-network target, preflight requires Compose 2.24.4 or later, x86-64 Docker, at least 4,096 MiB available RAM and 20 GiB free disk, unused selected ports and no unrecorded test-project containers. It rejects a changed image for an existing deployment; schema upgrades need the later coordinated private backup/restore procedure.

For the home-network target, the driver samples resources and the three existing Waitron containers every five seconds through startup and a sixty-second settled window. An owned out-of-memory event, Waitron health regression, or three consecutive readings below 2,048 MiB available RAM or 15 GiB free disk abort startup and stop recorded Cloud containers. It leaves volumes in place. If a full host-inventory read fails during rollback, the driver checks only project-labelled Docker IDs and still attempts the stop. A failed state write also cannot bypass that stop. If Docker itself cannot be reached, cleanup is explicitly incomplete and you must keep the state for inspection. Sampling ends when the command completes; continuous deployment supervision and the actual box capacity proof remain later work.

When Compose replaces a Cloud container during inspection, the driver reads
the container list again and retries the inspection once. If a container
disappears again during that retry, the run fails. On failure, read the error
messages printed below the deployment guidance. A cleanup failure also prints
its underlying errors.

The driver records only project, image and container IDs in `.local-stack/test-cloud-state.json`. Keep that file with this deployment; stopping requires those IDs and matching Compose labels. `status` and `stop` refuse unrecorded project containers, including an interrupted startup whose last state still lists no IDs. A lock file serialises commands. After an interrupted driver, inspect its recorded IDs and the project before removing a stale lock. If an unrecorded container exists, audit its creation and project label before recording or stopping it manually. A hard kill can prevent the driver from finishing its journal; an empty status is never treated as proof that the project is stopped. Do not clear state, prune Docker or use Waitron's Compose commands to make preflight pass.

## Configure a separate HTTPS test name

You can rehearse the account service at another HTTPS name without changing your
home-network deployment. Apply `deploy/test-cloud/compose.amazon.yaml` after the
ordinary test override, and supply the origin and a private certificate directory:

```sh
export TEST_CLOUD_ORIGIN=https://cloud.example.test
export TEST_CLOUD_CERTIFICATE_SOURCE=/absolute/private/certificate-directory
export TEST_CLOUD_IMAGE=sha256:<reviewed-image-id>
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml config --quiet
```

The directory contains `fullchain.pem` and `privkey.pem`. Use regular copies in
this dedicated directory: [Certbot’s live files](https://eff-certbot.readthedocs.io/en/stable/using.html#where-are-my-certificates)
are symbolic links into its archive, whose targets would be outside this mount.
Your renewal hook refreshes both copies before running bootstrap. Bootstrap checks the
certificate's name, dates and matching key before importing its proxy bundle. It
keeps the private backend CA and LAN certificate for internal services. In
`lan/identity.json`, the origin names the account service; `caSha256` and
`certificateSha256` still describe that internal CA and certificate. Changing the
account origin requires a fresh deployment and a new pairing, because existing
pairings retain their origin.

The Amazon override publishes account and venue HTTPS on TCP 443, an independent
HTTP challenge listener on TCP 80, and the remote tunnel on UDP 51820. PostgreSQL,
Mailpit, storage and gateway TCP have no host ports. Only bootstrap mounts your certificate directory, read-only;
the proxy reads its imported bundle from a separate proxy-only volume. Account,
storage and workers cannot mount that volume. HAProxy keeps its security rules
in the read-only image and reads the configured name and certificate path from
its environment. Account
links still go to the captured inbox, with your configured HTTPS origin. No real
mail is sent by this setting. Venue service levels use test mode; translation and
the unavailable workers keep their existing restrictions.

Put the permitted test owner account IDs in `CLOUD_BILLING_ACCOUNT_TEST_IDS`
in the host's private `deploy/test-cloud/test.env`. Use a comma-separated list.
An allowed Registered owner can choose **Start free trial** in the account
portal. When a Connected test box submits its signed tunnel key, Cloud assigns
its addresses in the configured cell. After pairing, check **Remote access**
for the assigned Staff address. Use the switch on the box to stop access.
If the cell is still starting, the box can retry with the same key. If all 64 addresses
are in use, a new request returns HTTP 503 and the portal shows no assigned
address. To check capacity, count non-null addresses in the cell’s `remote_placements` rows
and add the moves in `remote_cell_moves` that target the cell and have state
`staged` or `ready`. An expired demo holds its address until cleanup removes
the placement. Removing a box releases its tunnel address. When you pair the venue again
or restore a backup, the printed name stays the same even if another venue has taken
the old tunnel address. A backup restore can finish while the gateway is full. The new box
gets its tunnel address on the first request with a free slot.

In **Billing**, choose the venue by the name shown under **Venues**. If names
match, use the short ID to tell them apart. Removing a venue hides it from
Billing. Its Connected trial keeps its original end date.

With Amazon Test Cloud’s captured email, check the private Mailpit inbox for
the Connected trial reminder a week before expiry and again on the last trial
day. A new trial reaches these dates on days 23 and 29 after it starts. For a
local rehearsal, seed disposable test trials that already fall on those dates.
Each message gives the last day in UTC and links to **Billing**. Saving a test
payment method leaves the trial end and any scheduled backup cutoff in place.
The reminders are unavailable while the Amazon email provider pilot is enabled.

### Schedule the end of test backups

This schedule is final. Check the venue and both dates before you confirm it.
Use a listed test owner with exit downloads configured. Sign in to Test Cloud
and verify again with a passkey or authenticator app. Run this in the browser
console on that HTTPS portal so the session cookie stays in the browser.

```js
const billingPost = async (action, body) => {
  const csrf = document.cookie.split('; ').find(c => c.startsWith('__Host-cloud_csrf='))
  if (!csrf) throw new Error('Missing Test Cloud session')
  const response = await fetch('/api/account/billing/' + action, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf.slice('__Host-cloud_csrf='.length)},
    body: JSON.stringify(body)
  })
  if (!response.ok) throw new Error('Billing request failed with HTTP ' + response.status)
  return response.json()
}
const {venues} = await billingPost('read', {})
console.table(venues.map(({venueName, venueId, trial, backupEnd}) => ({
  venueName, venueId, trialEndsOn: trial?.endsOn, ...backupEnd
})))
```

Choose the row with your venue and `scheduled` set to `false`. New snapshots
stop at `effectiveEndAt`, midnight UTC after the last free day. The download
deadline is 90 days later. Use the preview's `trialEndsOn`, the first day
after the trial. Replace both sample values before running the final command.
It sends `POST /api/account/billing/schedule-test-backup-end`.

```js
await billingPost('schedule-test-backup-end', {
  venueId: '11111111-1111-4111-8111-111111111111',
  trialEndsOn: '2027-01-31'
})
```

Check the returned venue and both timestamps against the preview before
removing the venue. Adding a payment method leaves the schedule in place.

### Payment setup on Test Cloud

To rehearse payment setup on **Billing**, put these settings in the same
private `test.env`, with access limited to the deployment operator:

```dotenv
CLOUD_BILLING_METHODS_MODE=test
CLOUD_BILLING_STRIPE_TEST_ACCOUNT=<test-account>
CLOUD_BILLING_STRIPE_TEST_KEY=<test-key>
CLOUD_BILLING_SUMUP_SANDBOX_MERCHANT=<sandbox-merchant>
CLOUD_BILLING_SUMUP_SANDBOX_KEY=<sandbox-key>
```

Use a restricted Stripe test key when available. Use `config --quiet` to
check the Compose configuration without printing the provider values. Apply
the settings with the Amazon deployment driver's `up` command below and the
currently deployed image. Allowlisted owners of test venues can then open the
payment controls.

Invalid payment settings stop the account service from starting. If the logs
say it refused the test payment configuration, check the mode and provider
settings and confirm the allowlist contains an account. To bring the service
back with payment setup off, set the
mode to `off`, remove the four provider settings and run `up` again.

On an authorised machine, use Certbot to obtain and renew the public certificate.
Its HTTP-01 challenge proves the name by serving a temporary response on port 80.
After successful renewal, run bootstrap with these same Compose files and settings,
then gracefully reload the proxy so existing connections can finish:

```sh
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml run --rm bootstrap
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml exec -T proxy kill -USR2 1
```

Do not use `docker compose kill` for the reload. Docker would then leave the proxy
stopped after a crash or a Docker restart.

For the authorised single test host, first create `/opt/waitron-cloud/acme-webroot`
and start `http-challenges` with the same Compose files, using `up --no-deps -d
http-challenges`. It has no account, proxy, database or worker dependency, so
account renewal still works while those services are stopped. Convert an existing
Certbot 4 certificate before starting the shared listener:

```sh
sudo certbot reconfigure --cert-name test-cloud.waitron.io \
  --webroot --webroot-path /opt/waitron-cloud/acme-webroot
sudo certbot renew --cert-name test-cloud.waitron.io --dry-run \
  --run-deploy-hooks --no-random-sleep-on-renew
```

Keep the existing Certbot account and copy/bootstrap hook; change its last action
to the graceful reload above. The handler serves only exact challenge GETs, with
separate read-only mounts for Certbot's webroot and venue challenge files. Only
the manifest worker can write the latter; it retains a separate private ACME
account key in the configuration volume and registers no email contact.

### Rehearse the synthetic venue’s live menu

Use the [live menu switches and block control](test-cloud-service-controls.md)
with a paired test box and a Connected trial. The [paired phone rehearsal](superpowers/plans/2026-11-25-d643-public-customer-menu.md#pr-1c-pair-and-enable)
covers the live link and QR code.
Use the [guest menu check](test-cloud-service-controls.md#check-the-public-menu-as-a-guest)
to verify the public pages, photo, phone QR scan and WhatsApp preview.

Migration 098 removes saved menu copies and keeps each venue’s live sharing
block. Take the coordinated backup for the upgrade. Recover an older image
with its matching pre-upgrade backup. [Database recovery](database-recovery.md)

The challenge listener still answers for `menus.test-cloud.waitron.io` so an
existing certificate covering both names can renew. At the booked rollout,
check which names the installed certificate covers. If it covers both names,
verify an account-only replacement and its renewal before removing the old DNS
record. Clear the obsolete `TEST_CLOUD_GUEST_MENU` setting from the host’s private
`test.env` during that rollout.

The venue zone is the account name, such as `test-cloud.waitron.io`; its wildcard
must already resolve to this host. No DNS credential is used. The Amazon worker
adopts that zone and tunnel endpoint only if no placement or stored venue name
exists. It preserves the gateway identity and refuses an occupied conflicting
cell. LAN keeps its private issuer. Public venue issuance defaults to Let's
Encrypt staging. After qualifying issuance and renewal there, set
`TEST_CLOUD_ACME_DIRECTORY=https://acme-v02.api.letsencrypt.org/directory` in the
host's private `deploy/test-cloud/test.env`, then recreate the manifest worker
and gateway with the same Compose files. The gateway uses Node's public roots
to verify upstream staff certificates with this issuer. Staging certificates
are not browser trusted.

After pairing a test venue, use the CNAME shown in its remote access settings to
point your custom hostname at the venue's assigned name. The worker checks that
record and asks the gateway to answer the certificate authority's TLS check on
port 443. The worker writes the temporary challenge and the gateway reads it.
The gateway writes readiness to a separate volume that the worker can read.
Assigned names still use the independent port-80 listener.

The local certificate test connects to the gateway's challenge responder through
a test-only forwarder. The real-domain trial checks the public proxy and the
gateway proxy on the Amazon host. Use a domain you control and the trusted issuer
setting above. Open your custom address on a phone using mobile data and check
the certificate name and page load.

Preserve the host's environment file when refreshing source. In particular,
configure `CLOUD_FACTOR_POLICY` using the [local authentication example](authenticator-app.md)
before starting the account service; keys alone do not enable sign-in. Keep that
policy, account keys, remote keys and ACME identity with your private database
backup. Do not overwrite them with the repository's default environment file.
The deployment driver refuses an image change on an existing journal. Follow the
[coordinated upgrade](#upgrade-the-shared-test-cloud-image) for a new image.

Landing these files does not qualify a public deployment. Rehearse account
renewal, staff/public issuance and renewal, and the existing remote off/on command
before the owner's pairing and mobile-data check. Provider access and opening
UDP 51820 on the existing security group need the recorded test-host authority.

Read captured mail privately over SSH, without publishing Mailpit. From the
same deployment directory and with the same settings, list messages through the
account container's internal network, then read the selected message:

```sh
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml exec -T account \
  curl --fail --silent http://mailpit:8025/api/v1/messages
# Use the returned message ID privately:
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml exec -T account \
  curl --fail --silent http://mailpit:8025/api/v1/message/MESSAGE_ID
```

Keep those messages and sign-in links out of logs and pull requests. For a fresh
public-name deployment the internal leaf lasts 365 days, matching the private CA's
one-year maintenance window. The LAN setting retains its thirty-day leaf. Expiry
still refuses bootstrap; automatic internal certificate rotation is not built.
No supported procedure here renews that internal CA; without further maintenance
work this test deployment expires after a year. Do not delete the configuration
volume, which also holds the account's keys.

The deployment driver accepts an explicit `amazon` target. Include
`deploy/test-cloud/compose.amazon.yaml` among the transferred files and set the
two HTTPS settings above before `up`:

```sh
node scripts/test-cloud-deploy.mjs preflight sha256:<reviewed-image-id> amazon
node scripts/test-cloud-deploy.mjs load sha256:<reviewed-image-id> amazon
node scripts/test-cloud-deploy.mjs up sha256:<reviewed-image-id> amazon
node scripts/test-cloud-deploy.mjs status sha256:<reviewed-image-id> amazon
node scripts/test-cloud-deploy.mjs stop sha256:<reviewed-image-id> amazon
```

Name `amazon` explicitly after the image ID on Amazon `preflight`, `load` and
`up` commands. `status` and `stop` identify containers from their recorded IDs and
need neither the target argument nor HTTPS settings. `stop` stops Cloud containers;
the Amazon machine stays running. The state
file keeps its existing format and does not remember this choice. On the
currently authorised 4 GiB machine, an omitted target cannot meet the LAN
requirement for 4,096 MiB available RAM. Revisit that assumption before changing
the machine size.

`load` still takes the image stream on standard input. The target selects only
the checked-in override and explicit settings; ambient Compose files, profiles,
build tokens and bind overrides remain excluded. Its initial-account admission
requires 2,048 MiB available RAM and 8 GiB free disk, and unused TCP ports 80/443
and UDP port 51820. The Amazon container budget is 2,304 MiB, including 256 MiB
for the manifest worker to issue certificates, 64 MiB for the independent
challenge service and 96 MiB for the email worker to encode an invoice with a
1 MiB PDF attachment. LAN retains its 2,048 MiB ceiling and 64 MiB email worker.
Monitoring aborts after three consecutive readings below 512 MiB or 4 GiB.
Owned out-of-memory events and protected Waitron regressions retain their original
refusal. The LAN command and its stricter original thresholds are unchanged.

These are chosen margins for the initial account stack, not a capacity proof.
The local amd64 images measured about 783 MB for Cloud, 433 MB for PostgreSQL and
60 MB for Mailpit; one idle configured-stack sample used 584.43 MiB across eleven
containers. No four-GiB Amazon machine or twenty-GiB disk has been measured here,
and backup verification and the later workflows remain unqualified.

The [owner’s Amazon access steps](test-cloud-amazon-access.md) are still required.
There is no dedicated launch profile yet. Do not substitute the staging or D618
profile, create the paid DNS zone or request production sending access.

## Upgrade the shared Test Cloud image

Book a shared Test Cloud window. Hold the deployment driver's [project lock](../scripts/test-cloud-project-lock.mjs)
during the upgrade. Record the current image ID, Compose files and overlays,
private environment file checksum, and database migration names and digests.
Check that `.local-stack/test-cloud-state.json` lists exactly the containers
labelled `waitron-cloud-test`. Confirm trusted account HTTPS, 2,048 MiB of
available memory and 8 GiB of free disk before the outage.

1. Build the image from the reviewed Cloud revision. Load it with `docker image
   load` and verify the full image ID and `linux/amd64` platform on the host. Render
   Compose with the active overlays and private settings. Compare the effective
   settings against the installed deployment and account for each expected change.
2. Stop the project's application services and wait for them to exit. Keep PostgreSQL
   running. Migration 144 releases addresses held by removed boxes. To go back to
   the previous release, restore the database backup taken before the upgrade.
   Stop the account server and the email worker before migration 135
   (`135_connection_sends_email.sql`) and before 138 (`138_venue_mail_choice_gone.sql`), which
   drops a column the older account server reads: the release before either cannot run after it, going back
   needs the backup, and an upgrade straight from before migration 122 during an account write
   can deadlock and roll back. Migration 135 keeps each restaurant's hourly count. A restaurant
   whose present owner had revoked its email on a box still connected stays
   [stopped](transactional-email-relay-contract.md#stop-and-resume-the-local-relay); a revocation
   made by a change of owner stops nothing, even if the new owner revoked the same approval
   again, unless the former owner has since got the restaurant back. Save a private custom-format `pg_dump` on the
   host. Restore the full archive into a temporary database with `pg_restore --exit-on-error
   --single-transaction` and compare every migration name and digest with the
   original. Remove the temporary database after verification and keep the dump.
3. Keep private settings and local overlays in place. Save the previous Compose
   files and deployment record alongside the dump, install the reviewed Compose
   files, and set `TEST_CLOUD_IMAGE` to the new image ID. Use the project's
   existing Compose options with `up --no-build --pull never --detach --wait
   --wait-timeout 120`. This runs the normal migration job before the consumers start.
4. Verify that every original migration digest matches and that the new migration
   names are present. Check the image on the running account and worker. Once the
   account answers over trusted HTTPS, atomically replace the recorded image and
   container IDs with the new image and current project IDs. Verify the record
   against Docker, then release the window.

Use the pre-upgrade dump and matching private settings to recover the older
image into a separate database. [Database recovery](database-recovery.md)

## Check a hosted till through the Test Cloud gateway

Use the agreed shared Test Cloud window. In the Waitron repository, build `deploy/Dockerfile` at revision `8d53ce8ceb9e712b3b60880ddcf7a6dc47026797` with `--platform linux/amd64 --target runtime` and load it on the existing host. Measure `MemAvailable` from `/proc/meminfo` on that host. Preflight requires 2,048 MiB available before the 768 MiB till starts. Keep the existing 512 MiB running floor. Follow the coordinated backup and image upgrade above if the current Cloud image lacks this gateway feature.

Pick one synthetic venue UUID. Use `staff-v-<uuid>.<account-host>` and check that DNS already resolves it to the Test Cloud host. Create the private `waitron-cloud-test_d115-till-state` volume with the Compose project label `waitron-cloud-test` and volume label `d115-till-state`. Mount it at `/state` in a one-shot container and generate the key and request there.

```sh
umask 077
install -d -m 0700 /state/tls
openssl req -new -newkey rsa:2048 -nodes -subj / \
  -addext "subjectAltName=DNS:$TEST_CLOUD_HOSTED_TILL_HOST" \
  -keyout /state/tls/privkey.pem -out /state/tls/request.pem
chown 10001:10001 /state /state/tls /state/tls/*.pem
chmod 0700 /state /state/tls
```

Issue the certificate before the till starts and before you pair the demo device. The gateway passes the TLS connection through to the till, which presents its own certificate. The Test Cloud hostname is 66 characters. The request names it in the DNS subject alternative name field because the Common Name field takes up to 64 characters. Use the approved one-shot ACME client with the existing Test Cloud account and the `/run/remote-challenges` HTTP challenge directory. Limit it to the exact DNS name in the request and use `https://acme-v02.api.letsencrypt.org/directory`. [Let's Encrypt certificate profiles](https://cps.letsencrypt.org/ca/docs/profiles/)

Send only the request to the issuer. Save the returned chain as `/state/tls/fullchain.pem`, owned by UID and GID 10001. The till needs the chain and matching private key to start. Record the certificate's expiry and public certificate log entry in the pilot receipt.

Run the deployment driver with the existing Cloud image ID and `amazon`. Supply the local Waitron image ID in `TEST_CLOUD_HOSTED_TILL_IMAGE` and the hostname in `TEST_CLOUD_HOSTED_TILL_HOST`. Supply `TEST_CLOUD_HOSTED_TILL_ROUTE` as the following JSON on one line, replacing the example UUID and hostname. The overlay gives the till one private address and publishes no port on the host.

```json
{"venueId":"00000000-0000-4000-8000-000000000115","hostname":"staff-v-00000000-0000-4000-8000-000000000115.cloud.example.test","address":"10.80.115.2","port":8443}
```

Start with an empty route. Prepare the [synthetic setup JSON](local-deployment.md#rehearse-a-hosted-venue-restart) with fresh test sign-in details, then send it through the gateway container’s private connection:

```sh
docker compose exec -T gateway curl --fail --max-time 115 \
  --connect-to "$TEST_CLOUD_HOSTED_TILL_HOST:443:10.80.115.2:8443" \
  -H 'content-type: application/json' --data-binary @- \
  "https://$TEST_CLOUD_HOSTED_TILL_HOST/setup-api/provision" < demo.json
```

Wait for the setup restart and check `/health` over the same private connection. Confirm the till’s restart count stays steady during the check. Publish the route only once setup is complete. From the Mac, check `/health` and `/pos` with `curl --write-out '%{http_code} %{ssl_verify_result}\n'` without suppressing certificate verification. Require HTTP 200 and TLS verification 0 for each. Sign in, save a cash demo sale and find it after reloading the till. Record the sale before inviting the owner to try the same address on a phone.

To withdraw the route, run the same driver command with `TEST_CLOUD_HOSTED_TILL_ROUTE=''` and the same image and hostname. Compare the sequence before and after the change. Read `/state/accepted.json` in the gateway container, decode its `payload` from base64url and require a newer sequence and version 1. Check that `/state/status.json` reports that sequence and `ready: true`. Open a fresh TLS connection from the Mac and require it to fail. Then run the same command with the empty route and `TEST_CLOUD_HOSTED_TILL_REMOVE=1` to remove the till container. Run the usual deployment command with the pilot settings unset to detach the gateway from the pilot network. Remove only the owned `waitron-cloud-test_d115-till` network and `waitron-cloud-test_d115-till-state` volume after the slot is released. The public certificate log keeps the issued name.

## Configure address lookup for test boxes

Address lookup starts disabled. For an approved rehearsal, wait fifteen minutes
after the final private-trial search, then put `GOOGLE_MAPS_SERVER_KEY` and
`CLOUD_ADDRESS_LOOKUP_SETTINGS` in the host’s private `deploy/test-cloud/test.env`.
Only the account process uses them. Set `CLOUD_ADDRESS_LOOKUP_SETTINGS` to the
JSON below on one line, with the agreed provider prices and spending limits.
This text-only example uses the illustrative settings from the
[address-service plan](superpowers/plans/2026-11-24-address-service.md).

```json
{
  "environment": "test",
  "suggestionMicros": 3113,
  "validationMicros": 18700,
  "paidVenueMonth": {"suggestions": 500, "validations": 100},
  "freeAccountMonth": {"suggestions": 100, "validations": 20},
  "cloudDay": {"freeSuggestions": 1000, "freeValidations": 500, "limitMicros": 1000000},
  "cloudMonth": {"freeSuggestions": 10000, "freeValidations": 5000, "limitMicros": 10000000},
  "freeDay": {"freeSuggestions": 333, "freeValidations": 166, "limitMicros": 333333},
  "freeMonth": {"freeSuggestions": 3333, "freeValidations": 1666, "limitMicros": 3333333}
}
```

One million millionths make one euro. Each search uses one Autocomplete request.
A selection by place ID can use both Place Details and Address Validation.
Before running an approved trial of that build, set `validationMicros` to the
combined selection price, keep the approved spending ceiling, and check the
free tier assumptions for both Google services. This also prices text selections
at the combined rate. The spending ceiling can stop the trial before its call
limits. The day and month limits start at Pacific midnight. To [stop lookups for one venue](address-lookup-trial.md#stop-or-resume-a-test-venue),
use its page in the LAN action demo or the database commands in other test
deployments. To stop lookups for every venue, remove the settings
and rerun the deployment driver’s `up` command so it recreates the account process.
Use `config --quiet` when checking the Compose configuration with the key set.

## Send account mail to the approved test mailbox

The Amazon test Cloud captures mail in Mailpit by default. The Stockholm Amazon
Simple Email Service (SES) switch sends Cloud account mail for the one verified
pilot mailbox through the sandbox. Operator notices, other Cloud account mail
and box mail still reach Mailpit. The switch checks a fingerprint of the
approved scope before it starts. A bad file makes the worker exit with
`Test email worker refused SES settings`. It restarts until you correct the
file or turn off the switch. Mail waits in the queues during that time. If
`up` fails its startup checks, the driver stops the recorded test Cloud
containers. Run it again with the last working settings.

After the coordinated backup and image upgrade, transfer
`deploy/test-cloud/compose.amazon-ses.yaml` with the deployment files. Keep the
root-owned settings file at mode 0600 in a private directory outside the
checkout. It holds the pinned `scope` from the trial readback, the `smtp` user and
password issued to the scoped sender, and a dedicated `recipientKeys` key set
with `activeKeyId` and `keys`. Retain the recipient keys with your private
configuration backup so earlier attempts remain matchable after rotation.
Run the normal Amazon command with the same image and HTTPS settings. Keep
every other add-on setting you use, including `CLOUD_TEST_AMAZON_VERIFIER_IMAGE`
for backups, and add the settings path only for `up`:

```sh
TEST_CLOUD_SES_SETTINGS_SOURCE=/root/waitron-test-mail/ses.json \
  node scripts/test-cloud-deploy.mjs up sha256:<reviewed-image-id> amazon
```

Check that the email worker stays running, then use ordinary Cloud signup
with the approved address. Confirm SES acceptance and ask the recipient to
check their inbox and share Gmail’s Show original privately. Keep addresses,
keys, tokens and mail contents out of shared receipts. To return every message
to Mailpit, run the same `up` with `TEST_CLOUD_SES_SETTINGS_SOURCE` unset.

Both private feedback queues were configured for four days of retention.
The hosted test worker sends and records acceptance. The mailbox and sandbox
restriction continues to apply throughout this trial. D102 still tracks
production feedback qualification.

## Read feedback for the Stockholm venue mail trial

One reader can apply feedback for both mail purposes even while account sending
is off. Use the reviewed Stockholm settings for the single trial venue, paired
box and approved inbox. The sender and the reader each compare their private
settings with a fingerprint in the reviewed build. The reader refuses a mismatch
before connecting to the database or queue. The watcher recorded the owner’s
Test Cloud decision in the [Stockholm trial plan](superpowers/plans/2026-11-28-paid-venue-email-stockholm-trial.md#approve-read-back-pin-then-send).

After [provider qualification](ses-feedback-qualification.md), use the same
pinned test Cloud image and Docker network as the account service. On the test
host, get the database URL from the running stack and check the schema before
you start the reader. Keep the result and the other settings files at mode 0600
outside the checkout. Proceed when this command succeeds.

```sh
(
  umask 077
  feedback_database=$(docker compose --env-file deploy/test-cloud/test.env \
    -f compose.yaml -f deploy/test-cloud/compose.yaml \
    -f deploy/test-cloud/compose.amazon.yaml exec -T account \
    node --input-type=module <<'JS'
import {checkConsumerDatabase, loadRuntime, runtimeEnvironment} from './deploy/local-stack/runtime.mjs';
const {DATABASE_URL} = runtimeEnvironment('email', await loadRuntime('/run/local-stack'));
await checkConsumerDatabase(DATABASE_URL, '/app');
console.log('DATABASE_URL=' + DATABASE_URL);
JS
  ) && printf '%s\n' "$feedback_database" > /root/waitron-test-mail/feedback-db.env
)
```

Save the reviewed queue and sender bindings from the qualification step as
`feedback.json`. In `feedback.env` set `CLOUD_SES_FEEDBACK_CONSUMER=enabled`. Copy
`recipientKeys.activeKeyId` and the full `recipientKeys.keys` object from the
sender’s private `ses.json` to `CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID` and
`CLOUD_MAIL_RECIPIENT_KEYS`. Write the keys as one JSON line. In
`feedback-role.env` put only the reader role’s `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`. Replace the session and recreate
the reader before the credentials expire.

```sh
docker run -d --name waitron-test-venue-feedback --restart unless-stopped \
  --init --read-only --stop-timeout 25 --memory 128m \
  --log-driver json-file --log-opt max-size=5m --log-opt max-file=2 \
  --network waitron-cloud-test_default \
  --env-file /root/waitron-test-mail/feedback.env \
  --env-file /root/waitron-test-mail/feedback-role.env \
  --env-file /root/waitron-test-mail/feedback-db.env \
  --mount type=bind,src=/root/waitron-test-mail/feedback.json,dst=/run/test-feedback.json,readonly \
  -e CLOUD_SES_FEEDBACK_CONFIG_FILE=/run/test-feedback.json \
  -e CLOUD_TEST_VENUE_SES_FEEDBACK=1 "$TEST_CLOUD_IMAGE" \
  node packages/registration/src/ses-feedback-cli.ts --test-venue
```

The scoped reader can [pause the test venue’s paid mail](transactional-email-relay-contract.md#handle-a-paid-venue-pause)
when feedback reaches the policy’s thresholds. This trial reader sends no pause
notices. Check the venue in the test operator console and choose **Resume paid
mail** once you have reviewed the feedback.

Stop and remove that reader with `docker stop waitron-test-venue-feedback`
and `docker rm waitron-test-venue-feedback` before taking down the test stack or
replacing the reader’s settings. Repeat the schema check after a test Cloud
image upgrade. The standard feedback command keeps its own production policy.

## Rehearse backup on the Amazon test Cloud

Use the exact [Amazon test verifier build](backup-verifier-containment.md#build-the-verifier-for-the-amazon-test-box),
with `--commit "$revision"` in place of `--amazon-test`. Build it on the machine you will run the checker switch from: the switch saves the ID it builds,
and a build on another machine can have a different one.
Transfer the image privately and confirm its full `sha256:` image ID on the
test host. Transfer `deploy/test-cloud/compose.amazon-backups.yaml` with the
other deployment files. Set `CLOUD_TEST_AMAZON_VERIFIER_IMAGE` to that ID for the
driver's Amazon `up`. Keep the SES settings path if you use the mail switch.
The override enables one storage upload path on the
existing account HTTPS name and starts the trusted backup worker. That worker
controls Docker and can act as root on the host. The proxy verifies the storage
server against the private local CA's certificate.
The restore child has no network, 1 GiB of RAM and one private 1 GiB disk
workspace. The worker has a separate 1 GiB disk for its staged download.
Use the existing host disk and keep at least 8 GiB free after allocating both
filesystems. Keep the trial archive small enough for its expanded data and
temporary copies to fit. The in-memory workspace is capped at 256 MiB and the
pinned Waitron release reserves 256 MiB free before it can expand a backup.
The disk workspace leaves room for expanded files within the existing RAM limit.

On first setup, run these commands on the test host as root. The `work`
directories live inside the mounted filesystems, so an absent mount leaves
Compose with no directory to bind.

```sh
(
  set -eu
  stages=/opt/waitron-cloud/amazon-backup-stages
  test "$(df -Pk /opt/waitron-cloud | awk 'END {print $4}')" -ge 10485760
  mkdir -m 0700 "$stages"
  for stage in worker verifier; do
    mkdir -p "$stages/$stage/mount"
    fallocate -l 1G "$stages/$stage/disk"
    mkfs.ext4 -q -m 0 "$stages/$stage/disk"
    mount -o loop,nodev,nosuid,noexec "$stages/$stage/disk" "$stages/$stage/mount"
  done
  install -d -m 0700 "$stages/worker/mount/work"
  install -d -m 0700 -o 1000 -g 1000 "$stages/verifier/mount/work"
  docker volume create --driver local \
    --label cloud.backup-verifier.scratch=waitron-cloud-test-backup \
    --opt type=none --opt o=bind --opt "device=$stages/verifier/mount/work" \
    amazon-test-verifier-scratch
  test "$(df -Pk "$stages" | awk 'END {print $4}')" -ge 8388608
)
```

After a reboot, remount the existing filesystems as root before starting the
backup worker.

```sh
(
  set -eu
  stages=/opt/waitron-cloud/amazon-backup-stages
  for stage in worker verifier; do
    mount -o loop,nodev,nosuid,noexec "$stages/$stage/disk" "$stages/$stage/mount"
  done
  test "$(df -Pk "$stages" | awk 'END {print $4}')" -ge 8388608
)
```

Wait until Juniper Test Cafe is paired, then privately confirm its active test
installation and Connected level. Use the following from the existing Amazon
deployment directory. Set `INSTALLATION_ID` to the confirmed installation ID.
It creates the venue's backup storage, and stops if any other venue has some,
because the checker you choose next applies to the whole test Cloud database.

```sh
docker compose --env-file deploy/test-cloud/test.env \
  -f compose.yaml -f deploy/test-cloud/compose.yaml \
  -f deploy/test-cloud/compose.amazon.yaml exec -T account \
  node --input-type=module - "$INSTALLATION_ID" <<'JS'
import assert from 'node:assert/strict';
import {Agent} from 'node:https';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {loadRuntime, runtimeEnvironment} from './deploy/local-stack/runtime.mjs';
import {openTestCaptureRuntime} from './deploy/test-cloud/service-runtime.mjs';
import {BackupCatalogue} from './packages/backups/src/catalogue.ts';
const [installation] = process.argv.slice(2);
const require = createRequire(process.cwd() + '/packages/backups/package.json');
const {Pool} = require('pg');
const {S3Client, CreateBucketCommand} = require('@aws-sdk/client-s3');
const directory = '/run/local-stack', mode = 'test-venue-levels';
const config = await loadRuntime(directory);
const pool = new Pool({connectionString: runtimeEnvironment('migrate', config).DATABASE_URL});
let runtime, storage;
try {
  const {rows: [venue]} = await pool.query(`
    SELECT v.id FROM venues v JOIN installations i ON i.venue_id=v.id
    WHERE i.id=$1 AND v.environment='test' AND i.revoked_at IS NULL
      AND i.superseded_by IS NULL`, [installation]);
  assert.ok(venue);
  const {rowCount} = await pool.query('SELECT 1 FROM backup_locations WHERE venue_id<>$1', [venue.id]);
  assert.equal(rowCount, 0);
  const bucket = 'venue-' + venue.id, endpoint = 'https://waitron.local:8333', region = 'local';
  const ca = await readFile(directory + '/lan/ca.pem');
  storage = new S3Client({endpoint, region, forcePathStyle:true, requestHandler:{httpsAgent:new Agent({ca})}, credentials:{
    accessKeyId:config.storage.accessKeyId, secretAccessKey:config.storage.secretAccessKey
  }});
  try { await storage.send(new CreateBucketCommand({Bucket:bucket}), {abortSignal:AbortSignal.timeout(10000)}); }
  catch (error) { if (error.name !== 'BucketAlreadyOwnedByYou') throw error; }
  runtime = await openTestCaptureRuntime({pool, directory, mode});
  await new BackupCatalogue(pool, runtime.options.vault, runtime.options.objects, mode)
    .provision(installation, {endpoint, bucket, region});
  console.log('Backup storage is ready');
} finally { runtime?.close(); storage?.destroy(); await pool.end(); }
JS
```

Then [switch the checker](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release)
to the commit in `deploy/backup-verifier/amazon-test-target.json`, against this
database. The image ID the command prints must be the verifier ID you used at startup.

Request one backup from the paired box. Read the capture's latest attempt in the
private database. Join `backup_points.last_attempt_id` to
`backup_verification_attempts.id` and compare the capture ID, archive digest and
byte count with the box's report. Require `admitted_at`, `status='passed'`,
`cleanup_confirmed=true`, the current policy revision and image, and each
required module's passing checks. Confirm the verifier child ID is absent from
Docker. Show the owner this result and confirm Staff access still works. The
switch saves the checker as release ready, so the portal shows a copy that
passes as verified and Cloud offers it for recovery.

To turn the route off, stop the backup worker from the owned deployment using
the same four Compose files. Pass `CLOUD_VERIFIER_IMAGE` with the worker's
current image ID to that Compose command. Stop the worker before unmounting
either disk workspace. Then unset
`CLOUD_TEST_AMAZON_VERIFIER_IMAGE` and run Amazon `up` again. Keep both `disk` files and the private storage,
configuration, verifier state and database volumes for rollback. Confirm an upload to the former public path
cannot reach storage and the account remains healthy.

## Trust the public CA

Bootstrap generates the account keys, database password, local CA and leaf private keys inside the private configuration volume. No generated secret is written into the host deployment directory. Restart keeps the same identity; partial state, changed certificates and weakened permissions fail closed.

Export only `/run/local-stack/lan/ca.pem` from a recorded Cloud container. Give that **public certificate** to your disposable browser profile and use `NODE_EXTRA_CA_CERTS` for disposable Node clients. Verify that `waitron.local` resolves to `192.168.10.10`. Keep normal certificate and hostname verification enabled. A browser certificate-warning bypass does not establish trust for passkeys.

The leaf certificate lasts thirty days and the CA lasts a year. Expired or damaged identity is refused, rather than silently replaced. In-volume renewal with the same CA remains a maintenance follow-up; do not delete the volume to obtain a new identity.

## What the local proof establishes

Run the optional real Docker tests with a locally built image containing the reviewed source and installed dependencies:

```sh
TEST_CLOUD_DOCKER_PROOF_IMAGE=<local-image> node --test \
  deploy/test-cloud/https-proof.test.mjs deploy/test-cloud/proxy-proof.test.mjs
```

The first proof starts a separate disposable Mac project with random loopback ports. It checks trusted HTTPS, normal refusal without the CA or with the wrong hostname, actual signup mail and its canonical link, proxy refusals, restart identity, account replacement without a proxy restart and a stop that preserves volumes. It then removes only its own test containers, network and volumes. The second runs the real TLS proxy against an independent backend, so backend security cannot hide a missing proxy check.

These HTTPS checks do not establish an amd64 test-box deployment, a connected Waitron venue, public remote access or measured box capacity. The separate storage proof below exercises free/paid withdrawal with signed Cloud clients. The final deployment runbook will add the two-organisation connection steps after those proofs pass. Keep the quarantined test-box venue and its containers unchanged.

## Direct storage authority

A plan change must reach storage itself because a venue can keep writing with credentials it already holds. The new private adapter records separate stream writer and recovery-reader identities, then publishes the storage permissions and checks them with signed requests. A downgrade disables the writer without discarding stored objects or its recovery reader. Explicit provisioning after an upgrade creates a fresh writer.

The plan wrapper checks the stored test venue and organisation revision before and after provider work. It also compares revisions during reconciliation, so a free-to-paid change between polls cannot restore an old writer. If the policy database fails, it withdraws existing writers before reporting the error. A failed provider reload is incomplete withdrawal; reopening reapplies the saved intent and checks the old credentials again. Missing state over an existing managed identity file is refused.

SeaweedFS 4.47 merges static identity reloads. Removing a writer from the file leaves its old key active, so the adapter replaces it with a disabled identity containing no credentials. The native storage test exercises both real refusals and the neighbouring paid venue on SeaweedFS 4.48. The persistent private issuer serves only public discovery and signing keys over trusted HTTPS; its capture and recovery policies remain restricted to the signed object scope.

Run the storage and policy checks through the isolated PostgreSQL runner:

```sh
node scripts/test-postgres.mjs exec node --test \
  deploy/test-cloud/storage-authority.test.mjs \
  deploy/test-cloud/service-runtime.test.mjs \
  deploy/test-cloud/storage-issuer.test.mjs \
  deploy/test-cloud/storage-cache.test.mjs
```

The separate expiry proof waits for a real fifteen-minute snapshot credential. It is deliberately outside ordinary CI runs:

```sh
TEST_CLOUD_REAL_STS_EXPIRY=1 node --test \
  deploy/test-cloud/storage-expiry-proof.test.mjs
```

Use `TEST_CLOUD_STS_EXPIRY_SECONDS=12` only for a short diagnostic of the provider's refusal. The output labels it separately; it cannot count as the fifteen-minute proof. The S3 request after an issued credential expires must return `403 InvalidAccessKeyId`. An expired identity token at the STS endpoint has a different error.

Run this proof from a clean, committed checkout. It now emits a redacted
`SNAPSHOT_LIFETIME_RECEIPT` after stopping its native storage process and checking
that the source stayed unchanged. The report records the checkout, runtime-file
manifest, measured storage-binary digest, accepted write and actual refusal.
It compares elapsed time from a monotonic clock, which advances independently of
wall-clock adjustments, with the request and refusal timestamps. An advertised
expiry alone cannot establish that the credential stopped working.

You can check the reader without starting storage:

```sh
node --test deploy/test-cloud/integration-lifetime-receipt.test.mjs
```

The committed candidate at `869d140e` passes both native operator checks on the
Linux test box. The twelve-second diagnostic remains `short-diagnostic`. The
full credential expires at `2026-11-02T01:55:03Z`; its original write is accepted,
and the request at `01:55:04.024Z` returns `403 InvalidAccessKeyId` after
900.464 seconds of measured elapsed time. All 1,694 runtime inputs match the
committed checkout. The 46 reader controls pass, and all 23 deliberate guard
omissions are caught in an installed copy. Independent inspection confirms the
recorded native process, temporary storage root and port claims are gone, with
protected Waitron IDs, start times and health unchanged.

This is a native provider-lifetime report. It supplies no withdrawal duration for
the separate paired downgrade, delivered-container qualification or published
release proof. Both `completeIntegration` and `shippingQualification` stay false.
Keep the earlier combined report's residual snapshot access and the shipping
resource gates separate.

The corrected fifteen-minute proof passed on 18 October 2026. Its write was accepted before the recorded `02:43:00Z` expiry; the request at `02:43:01.013Z` returned `403 InvalidAccessKeyId`. This measures an issued credential at the native storage boundary. The earlier run with an incorrect error predicate remains failed evidence; the short diagnostic is separate. The delivered container proof below also obtains and uses a real scoped grant from the persistent issuer, but it does not repeat the full-duration wait.

The dedicated storage process now runs the persistent issuer and SeaweedFS in the same container. Both use the private configuration volume. Inside the project, `waitron.local` resolves to storage; clients receive `https://waitron.local:8333` with the same trusted LAN CA. Account and storage containers have no Docker socket. The account asks for reload through a private Unix socket, a local connection stored in that volume. The storage process signals only the child it started, then the adapter verifies the changed permissions with signed requests.

At restart, storage begins without venue keys. In explicit test plan mode, current policy reconciliation restores permitted writers and recovery readers before its health check passes. Dormant mode uses the ordinary local authority without reading organisation plans. Account startup waits for healthy storage. In explicit test plan mode, the dedicated account process supplies the real snapshot authority and managed-stream adapter. The deployed flag remains `0`, so this does not activate plan enforcement.

Run the delivered container layout separately with a current native image:

```sh
TEST_CLOUD_STORAGE_PROOF_IMAGE=<local-image> node --test \
  deploy/test-cloud/storage-proof.test.mjs
```

This proof sends signed requests through the trusted HTTPS proxy. Free snapshot and stream requests return `403 permission_denied`; paid requests receive distinct scoped credentials. It tests a normal downgrade and one committed while storage is stopped. After restart, old writers fail at storage, the neighbouring paid writer still works, and explicit upgrade returns a fresh writer with the original recovery key, reader and retained data. It also checks normal TLS trust from a host client. Generated fixture keys stay inside the disposable private volume, and cleanup removes only this proof's project.

The backup worker selects the same canonical storage endpoint and LAN CA in explicit test plan mode. Its dedicated controller verifies a genuine paid snapshot in the joint local proof below. Ordinary recovery still needs separate fiscal authority. These storage checks do not prove LAN publication or test-box readiness. Keep plan enforcement off until the release gates pass.

## Local remote authority

A gateway must remove a route that was already working when its organisation becomes free. In explicit test plan mode, the test project's manifest worker now runs the real remote reconciler against the project database. It signs current route manifests with the private gateway key and issues local staff and public certificates under the LAN CA. Staff requests use the existing signed account exchange; public keys and requests stay in the private volume. Dormant mode keeps the ordinary empty-route publisher.

The assigned names end in `r.waitron.local`. This short suffix keeps the generated staff name within the certificate subject limit. These are local test names, with no public DNS or outside-home reachability. A mismatch between the saved cell, WireGuard key or signing identity is refused rather than overwritten. Startup preserves the signed sequence so an earlier empty manifest cannot supersede the real routes. The schema's existing provider field remains `aws`; this local cell creates no AWS resource.

The test gateway checks readiness for both empty and populated route sets and refuses status older than five seconds. It watches public certificate files and reloads its own proxy after replacement. The ordinary gateway does not enable that watch by default. Renewal of the LAN account/storage leaf and its CA remains the separate maintenance follow-up above.

Run the real worker and gateway together:

```sh
TEST_CLOUD_REMOTE_PROOF_IMAGE=<local-image> node --test \
  deploy/test-cloud/remote-proof.test.mjs
```

The downgrade case keeps generated fixture keys in its private volume. Two signed clients obtain trusted staff certificates and two WireGuard peers serve distinct venue bodies. The proof also checks public TLS and the browser-challenge endpoint, live public certificate replacement, actual route/peer removal on downgrade, a paid neighbour that keeps working, explicit reprovisioning after upgrade, and withdrawal committed while the reconciler is stopped. Free provisioning and signed certificate status return permission refusal. Cleanup removes only the recorded proof project and its peers.

The same command checks a planned move between two stand-in boxes at one Connected test venue. The test warms the first box’s menu cache and keeps a staff TLS connection open. It makes proxy validation fail after the gateway loads the spare’s tunnel key, then checks that both links refuse requests and the open connection closes. After retry and a gateway restart, the original addresses must serve the spare’s own menu and the staff certificate issued for it by the test fixture.

On 18 October 2026, the passing renewal proof observed route withdrawal in 1,162 milliseconds, including its operator-command time. An earlier clean repeat measured 4,655 milliseconds. The first run observed 1,868 milliseconds but failed during cleanup. These are local fixture observations, not a promised deadline or test-box measurements. The initial renewal check failed because the running proxy retained its old certificate; the passing check observes a different trusted certificate on a new TLS connection. A first proof also failed cleanup after listing peer IDs twice; its leftover owned network and volumes were removed before the clean repeat.

The gateway ports remain on loopback. This proof does not connect the quarantined box venue or provide public remote access. The complete local backup proof below supplies the disposable Waitron integration. Release qualification, the test box capacity proof and deployment approval still precede deployment activation.

## Backup verifier boundary

The owner-approved [backup-verification contract](superpowers/specs/2026-10-18-backup-verification-without-fiscal-authority.md)
checks whether an archive restores its data without giving Cloud permission to
activate a fiscal server. Its worked examples describe required outcomes, not
executed results. Earlier local PR5 candidate receipts reached genuine encrypted
capture and signed publication, then ordinary fiscal restore refused with
`restore.hook_failed / sif.allocation_invalid / reauthentication_required`.
The adapters have been reconciled with current Cloud main. Their earlier runtime
receipts remain historical evidence; reconciliation does not establish the new
verification path.

Waitron A850's interface landed in
[#1939](https://github.com/clintongormley/waitron/pull/1939) at
`5516dd57e9ae4c52e1a68f35f1e1860ff00e2faa`. The
[Cloud implementation plan](superpowers/plans/2026-10-21-cloud-backup-verification.md)
covers result validation, catalogue and recovery integration.
The interface's source release does not qualify a Cloud image or snapshot.
You can exercise the dormant native runner with
`pnpm --dir packages/backups exec node --test test/bound-waitron-verifier.test.ts test/verification-transport.test.ts test/verify-process.test.ts`.
It sends separate private request and key frames, checks the compiled target, and
validates output after process exit and scratch cleanup. The native path returns
only a data result; it cannot supply trusted Docker ownership evidence. Its pinned
bundle probe refused synthetic invalid bytes and a missing migration journal.
The controller accepts the exact bound request in its dormant interface. It
refuses mismatched cleanup, multiple same-token children, uncertain creation with
no discoverable child, and malformed private journals.
An unsuccessful create reply cannot prove that Docker will never create the child.
With no exact child to remove, the controller retains its intent after the deadline
and refuses restart. Do not delete that journal to resume work: a late child would
lose its ownership record. When the exact child appears, restart can remove it and
accept fresh work. Automatically settling a definitively rejected create remains
a follow-up; an unresolved outcome can stop verification indefinitely.
You can exercise the dormant Docker adapter with
`pnpm --dir packages/backups exec node --test test/bound-container-verifier.test.ts`.
It requires an immutable image ID and a matching controller scope. It checks the
actual child identity, request labels and isolation settings, waits for process
exit, then confirms removal before returning the data result and ownership
receipt. An uncertain removal overrides both passed and invalid results. Its
private request and key frames go directly to the compiled verifier; the archive
is staged once in the same quota-limited scratch filesystem. A supervisor with its own event loop stops even a CPU-blocked verifier after
its host dies, and restart reclaims only its recorded container.
The build archives the target manifest's pinned source revision, generates that
source's runtime stamp and compares the compiled complete target before producing
the local image. The pinned image refuses synthetic bad bytes and a missing real
migration journal. These checks do not establish genuine archive success or a
published release.
You can exercise the dormant database admission core with
`node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/verification-admission.test.ts test/claim-pipeline.test.ts`.
It prepares an immutable request for a live claim, then checks policy, venue, job,
point, publication metadata and the child receipt in one transaction. A blocked
write can outlast its lease or request deadline; a final time check rolls back the
whole outcome. Inconclusive checks remove current success while keeping historical
retention evidence, and a completed integrity failure remains failed. These tests
use synthetic child results to test admission; they do not prove archive recovery.
The `BackupCatalogue.verifyClaim` path connects that core to storage,
key unsealing and encrypted-stage disposal. It sends only the matching archive key
to the bound verifier and compares its measurement with the independent stage.
An inconsistent verdict, thrown error or uncertain cleanup cannot record archive
success or corruption. Cancellation during disposal still returns the retry
allowance; an expired claim changes nothing. A mismatch verdict requires
the bound child's completed measurement and confirmed cleanup.
The worker uses this path and no longer accepts callback completion as verification.
Both entry points open the bound verifier and pass its persistent controller scope.
A missing target policy leaves verification jobs unclaimed. Policy locks precede
job claims and retention venue locks, so a policy change cannot race an old claim.
When a claim has expired, verification results, cleanup errors and shutdown leave
job counters untouched.
You can check machine recovery negotiation with
`node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/recovery-v2.test.ts test/recovery-request.test.ts test/continuous-recovery.test.ts`
and the HTTP boundary with
`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/recovery-v2.test.ts`.
Version 2 binds the complete requested target to the fresh key and request ID.
Snapshot metadata and read grants return the selected attempt's stored descriptor,
so a retry cannot silently change targets or downgrade to version 1. Owner forms
keep their existing limits; only the machine route accepts the larger descriptor.
These tests use synthetic archive-verification evidence in disposable databases.
Every snapshot approval requires a persisted v2 request and current qualification.
Metadata, key delivery and restored reports keep the selected evidence when the
same copy passes another compatible check. You can continue without approving a
new operation. Replacement preparation, completion and retrieval of the completed
result also require the copy to be currently verified and compatible with the box.
Policy locks precede venue locks. A final check after database and provider waits
blocks release if approval expires, the chosen copy changes or it no longer qualifies.
A restored report alone changes no installation, backup key or route.
You can exercise these boundaries with
`node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/recovery-qualification.test.ts`
and
`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/recovery-qualification.test.ts`.
These are synthetic checks. Catalogue pages, verified timestamps, monitoring and
operator status use the same current evidence. An unavailable recheck keeps the
historical fallback, stored bytes and key dependencies. A completed invalid check
still counts as failed after an inconclusive retry. Delivery rechecks a queued
backup notice against the current point and the existing failure grace period.
You can run the reader and retention checks with
`node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/catalogue.test.ts test/key-operations.test.ts test/managed-streams.test.ts`
and the monitoring/history checks with
`node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/monitoring.test.ts test/history-cleanup.test.ts`.
The portal explains that a successful data restore check needs separate activation
permission. An unavailable check keeps the copy pending without calling it corrupt.
The English and Spanish browser checks cover current evidence, historical protection,
recovery controls and verified timestamps at phone and desktop widths in both themes.

You can run the schema-upgrade proof with
`node scripts/schema-upgrade-receipt.mjs /tmp/cloud-backup-schema-upgrade.json --backup-verification --old a31df0093529f5ebccc6fe3561dbcd194166ce48 --new <committed-candidate-SHA>`
and validate it with
`node scripts/verify-schema-upgrade-receipt.mjs /tmp/cloud-backup-schema-upgrade.json`.
The local run at `ee927ed9ac4486f4d9166e0c95ac661eab674bf5` passes.
Version 5 records the 42-to-43 migration, interrupted rollback, old-binary refusal,
legacy retention, matching external keys and restored v2 evidence. Its evidence is
synthetic and cannot qualify a genuine archive or release image. The earlier receipt
versions keep their original release pairs and assertions. The actual restore also
checks the new validation functions under PostgreSQL’s empty restore search path;
their nested helpers resolve in the schema where the migration created them.
The complete genuine joint proof is described below; release remains unqualified. Keep snapshots
unavailable and plan enforcement off.
You can exercise these rules with
`node scripts/test-postgres.mjs exec node --test packages/backups/test/worker-admission.test.ts packages/backups/test/worker.test.ts`.
The synthetic fixtures test admission and isolation; they cannot replace the genuine
capture-to-recovery proof below or qualify a published image.
The unavailable backup profile now mounts its own writable
`test-backup-verifier-state` volume at `/run/backup-verifier`. Configuration remains
read-only at `/run/local-stack`; only the enabled backup runtime receives
`CLOUD_VERIFIER_STATE_DIR`. The worker refuses missing, relative or overlapping
state paths before opening its database. This supplies private journal storage;
it grants no Docker socket or permission to enable the profile.
Keep snapshots unavailable and deployment
enforcement off until the implementation, full integration proof and release gates
pass. Ordinary fiscal restore still requires its existing activation authority.

An interrupted worker must recover its own verifier without removing another venue's or project's container. The dedicated test worker holds one database session lock, records each create attempt in its private volume, and uses the recorded container ID for attachment, inspection and deletion. Removal checks the owner, private project scope, attempt token and pinned image. An uncertain create reply keeps the attempt reserved; a missing journal over an existing child stops startup. After the sixty-second ownership deadline, startup can reclaim the exact recorded attempt. You must resolve an ownership refusal before restarting; deleting the journal does not authorise cleanup.

The trusted controller requires the Docker socket. The untrusted restore child receives no socket, network or host mount. Its memory is capped at 1,024 MiB, including a 256 MiB scratch filesystem. The image must have a complete image ID and the pinned Waitron revision label. The ordinary verifier retains its existing path. The backup profile remains unavailable in the deployment override, which still grants no Docker socket.

Run the controller's local Docker checks with:

```sh
TEST_CLOUD_VERIFIER_CONTROLLER_PROOF=1 node --test \
  deploy/test-cloud/verifier-controller.test.mjs
```

You can exercise genuine capture, signed publication, admission and target-bound delivery:

```sh
TEST_CLOUD_SNAPSHOT_PROOF_IMAGE=<local-cloud-image-id> \
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node --test deploy/test-cloud/snapshot-proof.test.mjs
```

The current candidate is the reviewed pairing-v2 build named in
`deploy/backup-verifier/target.json`. Its complete compiled target includes eight
module owners and core schema 1. The older A1004 descriptor remains a historical
control; it does not qualify the current runtime. The Cloud data-verification child
still denies worker threads.
The image build compares its complete compiled descriptor with the checked-in
manifest before accepting the candidate.

The scenario captures a genuine encrypted archive, publishes it through the signed
machine API, stages it from storage and verifies it through the delivered scoped
worker. It checks committed current evidence and confirmed child removal.
The owner API selects that snapshot as its default. The scenario compiles the unchanged
pinned Waitron recovery client and ordinary restore boundary with Waitron's build
tool and runtime identity, in a separate disposable target image. Its real v2
request receives owner approval for the exact committed verification attempt.
The client obtains target info and scoped storage access, independently checks the
download's digest and size, and compares the target before staging. Ordinary restore
then reaches the unchanged `FISCAL_RESTORE` refusal without separate fiscal authority.
It sends no restored report, replaces no installation and leaves no first-start marker.
This refusal does not prove successful ordinary recovery or authorised activation.
The same run also supplies a valid descriptor for a different runtime and refuses it
before any remote read. A damaged copy of the downloaded archive is refused after
the real storage grant and before staging. Both controls preserve the recovery
state, place no data and send no restored report. This checks an alternate target;
it does not claim to have executed a second runtime binary.
The temporary target receives the LAN CA and its own recovery state through private
input; it receives no Cloud configuration volume or master key.

Continuous stream objects and database pointers are checked absent at all nine
capture-to-recovery boundaries. This proof sets release readiness in its own
disposable database. On a deployed Cloud the
[checker switch](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release)
sets it. Enforcement stays off.

The capture fixture uses Waitron's existing synthetic certificate generator and
normal vault writer before capture. Without that certificate, the genuine archive
correctly returns `unavailable` / `secret_unavailable`. It never rewrites captured
fiscal evidence to obtain a pass. You can run the independent real-image controls
with the same verifier image:

```sh
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node --test deploy/test-cloud/verifier-genuine.test.mjs
```

Those checks require every owner's passed result, refuse a wrong recovery key and
changed archive bytes, then verify the untouched original again. No activation is
attempted. These local candidates remain unpublished and unqualified for release.
The historical joint proof in Cloud #307 (`121d162ed`) covers the v2 client,
owner approval, target delivery, separately authorised restore and the same-run
refusal controls described below. Earlier independent controls are not part of
that run. This record does not qualify current Waitron main or a published image.

You can qualify the separately authorised recovery fixture against the same image:

```sh
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node --test deploy/test-cloud/verifier-authorised.test.mjs
```

This reuses Waitron's existing `archiveHost()` and `archiveCommand()` from the
[authorised fixture recipe](https://github.com/clintongormley/waitron/blob/71ea6745700bf1076eccd28c55b8e94a87411fe9/docs/developers/authorised-cloud-restore-fixture.md).
Its original synthetic archive restores, but does not pass the complete data
verifier. The Cloud fixture instead captures the same disposable source through
Waitron's backup writer after normal node-identity and test-certificate setup.
The verifier requires every module check in `deploy/backup-verifier/target.json`
to pass. It prepares a new recovery operation for these
exact recaptured bytes, using the fixture's controlled later clock, and executes
the ordinary restore. The recovered counters stay at 123; the restored series
start at 1 and the database holds two fiscal allocations. A wrong recovery key and
a valid key without module preparation both refuse and preserve the destination.
No venue server starts, and generated keys stay inside the disposable container.

You can check the private delivery handoff, including changed bytes, a wrong
archive key and a wrong reported digest, with:

```sh
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node --test deploy/test-cloud/verifier-authorised-delivery.test.mjs
```

The joint scenario now uses that same authorised source. Its capture container
has no network. It waits while Cloud signs the publication, verifies the archive,
admits the result and delivers the selected point through the pinned compiled
v2 client. Only those independently delivered bytes and their archive key return
through a private pipe. The fixture checks them against its capture before it
prepares ordinary recovery. No fiscal authority enters the verifier or the client.

The receipt keeps the unchanged no-authority `FISCAL_RESTORE` result and adds
`authorisedRecovery` for the same run, point, attempt, digest and size. That object
records the separate ordinary fiscal activation, its retained counters and both
authority refusals. Cloud still reports no restored installation or route movement.
The placement and recovery phases cover that separately authorised operation; the
primary client's recorded placement stays `not-run` and its activation stays
`not_attempted`. Neither successful verification nor receipt certification grants
the primary client fiscal authority.

The same joint run also opens fresh verifier children for wrong-key, damaged-archive,
malformed-output, live timeout, full scratch, cancellation, forced-crash, uncertain-cleanup,
real memory exhaustion and unsupported-format controls. Each child uses the same immutable image and captured archive binding. A final
child verifies the untouched archive again. The receipt's `verifierControls` section binds
these outcomes to the admitted source request and records the distinct child IDs, claim
IDs, tokens and confirmed removal. A refused child supplies no accepted verdict. The
scratch control fills the existing 256 MiB filesystem to `ENOSPC`; it does not raise a
limit. The memory control makes the kernel kill its verifier at the unchanged 1,024 MiB
limit, including swap, and records Docker’s `OOMKilled` flag and exit 137 before removal.
The unsupported-format control changes only the declared format version to 2; the pinned
runtime returns `unsupported` with `archive_format_unsupported` for the same captured bytes.
The final child still verifies the untouched archive. These controls do not claim
to exercise a module's `needs_authority` outcome.

You can run these controls separately against a genuine disposable capture:

```sh
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node --test deploy/test-cloud/verifier-same-run-controls.test.mjs
```

The test runner splits large output lines. The joint scenario therefore sends its
redacted receipt in one compressed line, capped at 16 KiB. The producer limits the
decoded receipt to 2 MiB, rejects duplicate records and still requires one executed,
passing scenario with no skips. The saved JSON remains the readable receipt.

The current producer writes a version 2 receipt from the scenario's actual committed
request, result, selected recovery attempt and client assertions. It emits the receipt
only after confirming removal of its containers, networks, volumes and scratch.
Run it with both local candidates available:

```sh
TEST_CLOUD_SNAPSHOT_PROOF_IMAGE=<local-cloud-image-id> \
TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node scripts/backup-verifier-proof.mjs /tmp/cloud-backup-verifier-proof.json
```

The [guide at #307](https://github.com/waitron-io/waitron-cloud/blob/121d162ed2c0fbf0be6e9575178686c8b4da5f02/docs/test-cloud.md)
reports that the authorised disposable fixture saved the complete local receipt
and exited with status 0. That historical record is not a fresh run against your
selected image or current Waitron main. The receipt retains the primary fiscal refusal
alongside the separate successful recovery. A missing phase, failed scenario or
absent authority still refuses certification.
`scripts/verify-backup-verifier-proof.mjs` requires one run's genuine capture, signed publication, complete bound
module output, committed admission, v2 recovery and separately authorised ordinary
restore. It also checks continuous-source absence, named refusal assertions and
confirmed owned cleanup. You can validate a completed receipt with:

```sh
node scripts/verify-backup-verifier-proof.mjs /tmp/cloud-backup-verifier-proof.json
```

An explicit `FISCAL_RESTORE` refusal alone remains incomplete. Complete certification
also requires the same delivered archive's separately authorised restore and its
unchanged authority-denial checks. Local images remain
`unqualified` for publication. The historical two-venue producer and its original
resource and security assertions remain in `runLegacyBackupVerifierProof` for older
runtime investigations; they cannot certify the current version 2 contract.
Ordinary recovery keeps its separate fiscal authority requirement.
Keep snapshots unavailable and deployment enforcement off until the remaining Cloud
implementation, complete integration proof and release gates pass.
The [checker switch](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release)
makes snapshots available, so do not run it on a Cloud with real venues before then. The Amazon
test Cloud, with one synthetic venue, is the exception.

### Delete chosen backups

With its stand-in storage, Test Cloud offers deletion, so a venue's **Backups** page has **Select**. Tick the backups and
choose **Delete**; [what follows](authenticated-captures.md#delete-the-copies-an-owner-orders) needs the backup worker.

### Save a verified backup while the test box stays online

If you leave Test Cloud, use **Backups** to save a verified copy before the
recorded download deadline, 90 days after service ends. You can read the saved
database offline and, for a box that keeps its vault key in its settings file,
rehearse restoring the encrypted backup on an isolated replacement. Save and
check your copies before the deadline so you can use them after access closes.

With [private staging](local-backups.md#use-disk-stages-for-the-local-publication-trial),
you can also use **Download** for an unchecked or refused backup.
You need a usable restore key in the copy and the matching recovery pack to
open it. Saving a copy does not establish that it will restore. Cloud records
the download in Activity and queues an email to the owner before sending the
file, even if the transfer then stops. Retrying creates another entry.
See the [owner download checks](../packages/account-http/test/backups.test.ts).

Sign in as the owner of a synthetic test venue. Open the venue, choose
**Backups** and find a verified file. Select **Download database** to save the venue’s
SQLite database. If the sign-in prompt opens, confirm your sign-in to start
the download. If the download pauses, choose **Continue** to verify your identity and
resume the transfer. Closing the check leaves the download paused.
**Cancel download** discards it. After ten minutes without a read, Cloud
releases the copy and you need to start the download again.
Your browser checks and opens the encrypted copy on your computer. Keep the
saved database private because it can contain staff and customer records.

Select **Download**, then **Download backup manifest** to keep a version 2
encrypted copy of the same backup with its box state and checksum. Match the
displayed master key name to your recovery pack. An older backup can
name an earlier master key. A backup without a usable key record still offers
**Download database**. The manifest gives the capture time and SHA-256 checksum
of the file you just saved. Later changes may be missing. After
service ends, Backups reminds you to keep your fiscal records and check your copies
while the downloads are open. With private staging you can download an
encrypted backup from a source up to 512 MiB. For **Download database**,
set `CLOUD_EXIT_RANGE_DOWNLOADS=1` for verified archives over 16 MiB and
up to 512 MiB. Use a regular browser window for large saves so the browser
can stage them on disk. The browser saves SQLite databases up to 512 MiB
after opening. For a disk save, it keeps a temporary copy for ten minutes while
the portal stays open. It clears the copy
sooner if you save another database, sign out or change accounts. If the page
closes before clearing the file, opening the portal clears it. Opening another
portal tab leaves a save in an open tab alone.
On macOS, run `shasum -a 256 "path/to/your-backup.enc"` with your saved file's path. Compare the
first value in the output with `archiveSha256` in the manifest to check the saved file.

After saving the SQLite file, you can open it offline in read-only mode. If you
have the SQLite command-line tool, use your saved file’s path:

```sh
sqlite3 -readonly "path/to/your-backup.sqlite" 'PRAGMA integrity_check;'
```

The check returns `ok` when SQLite can read the saved database and its structure
is intact. The disposable rehearsal compares this database with the independent
opening of the matching encrypted archive using the master key.

If your box keeps its vault key in its settings file, the encrypted backup
includes the key. You can rehearse a cold restore on an isolated replacement
using the same backup and master key. Keep the source and its peers stopped
while you restore. Waitron setup **Restore** checks the upload and prepares
the filing operation after you confirm the two clocks and finish the wait.
The restore keeps the old invoice series for history and starts the new series
at one. Follow the [isolated recovery rehearsal](superpowers/plans/2026-11-27-d101-isolated-full-return.md)
and the pinned [Waitron recovery guide](https://github.com/clintongormley/waitron/blob/5cc7bf033ad3af159fd622ed7de210eb8bcf4124/docs/operations/hour-recovery.md).

The isolated replacement kept all ten practice sales and their filing
records and opened the certificate in its restored vault. The certificate
matched its saved fingerprint. The pinned version of setup accepts uploads
up to 256 MiB. [Waitron’s setup upload limit](https://github.com/clintongormley/waitron/blob/5cc7bf033ad3af159fd622ed7de210eb8bcf4124/apps/server/src/setup-request-fields.ts#L4)

If your box keeps its application vault key outside the backup, the pinned release
blocks this rehearsal before download. In the isolated run, the source opened its
filing certificate with the key and its version supplied privately to the process.
Capture required `secrets.env`. With that file present and the key kept outside it,
capture succeeded and the verifier returned `secret_unavailable` before any module
checks. The same source passed all 17 checks with its key in the encrypted backup.
[Waitron’s verifier](https://github.com/clintongormley/waitron/blob/5cc7bf033ad3af159fd622ed7de210eb8bcf4124/apps/server/src/backup-verification-secrets.ts#L78-L95)

Cloud restore requires a verified copy. The
[external vault archive contract](waitron-integration-contract.md#external-vault-archive-compatibility-dependency)
needs to be implemented before this layout can reach setup.

Use the disposable Cloud image and a verifier built from Waitron revision
`7db730462e733b409cd62cd54a3734eb2075368f`. Build against that revision’s own
verification target, which the rehearsal reads from the image.
On your disposable Docker host, give the verifier a private 1 GiB ext4 volume
using the [Amazon scratch settings](#rehearse-backup-on-the-amazon-test-cloud).
Use a unique volume name and separate private disk directories for the worker and
the account. The worker stages the archive for verification. The account stages
the verified copy for the browser.
Load `postgres:18-alpine` and `axllent/mailpit:v1.31.1` in Docker first because
the rehearsal starts with image pulls disabled. Install Chromium for the browser step
with `pnpm --dir apps/portal exec playwright install --with-deps chromium`.

```sh
TEST_CLOUD_INTEGRATION_IMAGE=<local-cloud-image-id> \
TEST_CLOUD_INTEGRATION_WAITRON_REVISION=7db730462e733b409cd62cd54a3734eb2075368f \
TEST_CLOUD_INTEGRATION_WAITRON_IMAGE=<local-verifier-image-id> \
TEST_CLOUD_EXIT_VERIFIER_VOLUME=<private-verifier-volume> \
TEST_CLOUD_EXIT_STAGE=<private-worker-staging-directory> \
TEST_CLOUD_EXIT_ACCOUNT_STAGE=<private-account-staging-directory> \
  node --test scripts/test-cloud-exit-download.test.mjs
```

The test matches each checksum to the actual browser save. With networking
disabled, the pinned Waitron opener uses the master key and compares every
opened byte with the stored copy. Chromium saves the SQLite
database for a small archive and for a second archive of about 20 MiB. The test
checks SQLite integrity and compares each file with the independently opened
archive. For the first save of each backup, it checks for one export and a first byte
within 60 seconds.
It records staging and transfer times for the larger database. It checks that the original box still serves with the same
installation after the downloads. It then ends
service for that same synthetic venue and records a fixed cutoff 90 days later.
The plan stays paid and a signed request for a new snapshot grant returns HTTP 403.
The fixture sets the end in the past so the cutoff is about 90 seconds away.
It simulates day 90 by advancing the time used to compare ordinary expiry. The
signed capture times stay intact. It then runs normal cleanup.
The older verified daily snapshot is past ordinary expiry and has no recovery hold.
Cleanup keeps both snapshots. You can still save the older backup in that window.
The page lists it below the larger one, which is now the newest. Before the cutoff, Chromium
saves the older backup again with **Download** and **Download database**. The test fails if
the page does not show it, or if the database differs from the first save.
After the cutoff, the three requests that supply the browser with the original
archive, key and manifest return HTTP 410. The dates stay visible and the stored
archive still matches its verified checksum. The receipt includes both lifecycle
dates, the cleanup time and the saved file’s size and checksum. It also gives the time of
the older backup’s second save, and that database’s size and checksum.

## Check real free and paid clients

You can prove the connection before testing paid services. The client runner creates
two accounts through HTTPS signup and reads their verification links from its own
Mailpit. It leaves one account free and sets the other paid with the existing operator
command. Each account pairs a separate disposable Waitron demo venue through the
normal manager login and pairing APIs.

Use immutable local image IDs, with the reviewed Cloud source and installed dependencies
in the first image. The second is the Waitron verifier image for the exact revision in
`deploy/backup-verifier/target.json`. The runner builds that pinned source's
dashboard without network access and runs its unchanged integration fixture with
its installed TypeScript loader. It creates no host venue or private key file.

```sh
export TEST_CLOUD_INTEGRATION_IMAGE=sha256:<your-reviewed-cloud-image-id>
export TEST_CLOUD_INTEGRATION_WAITRON_IMAGE=sha256:<your-pinned-waitron-image-id>
export TEST_CLOUD_PROTECTED_CONTAINER_IDS='["<full-container-id-to-preserve>"]'
node scripts/test-cloud-integration.mjs > /tmp/cloud-client-integration.json
```

List the existing containers whose running state and start time must remain unchanged.
Another lane may finish its own temporary containers during the proof. The runner
checks only your listed protected IDs and removes only resources it created.
If Docker refuses to remove one resource, cleanup still attempts the others and
the command refuses to issue a receipt. Preserve the exact remaining ID for
inspection. A retained network can reserve the stack's subnet even when Docker
lists no connected containers; arrange recovery of the shared Docker service
with the owner instead of pruning or restarting other lanes' workloads.

Both venues use `https://waitron.local:3000` with the project's public CA and normal
certificate verification. The proof also tries an untrusted CA and a wrong hostname;
both refuse. It observes successful signed pairing, renewal and configuration
responses, checks the persisted Cloud binding, and restarts each venue without
changing its local identity or installation. The real free client's snapshot reserve
returns `403 permission_denied`, with no grant or key. Private connection state stays
in disposable volumes; the receipt contains only IDs, hashes and fixed outcomes.

This command proves the client journey only. Its receipt has
`kind: "test-cloud-clients"` and `completeIntegration: false`. You still need the
same installations' paid snapshot and stream recovery, independent snapshot fallback,
remote withdrawal, measured resource budgets and complete rollback proof before the
final integration receipt can pass. Keep deployment plan enforcement off.

To exercise the paired paid venue's archive upload as well, use the same image
variables with:

```sh
node --test scripts/test-cloud-paid-snapshot.test.mjs
```

This extension passes on the isolated Linux test box with disposable Debian
images and the pinned Waitron source above. Its unskipped test observes genuine
capture, scoped upload, signed publication and an independent stored-byte check.
The eight native evidence checks and nine deliberate check omissions separately
qualify the evidence reader. Neither proof qualifies the pinned Alpine release
or ordinary recovery.

The campaign runner uses the owner's approved 10 GiB free-disk floor at start
and during this test-box run, with the existing memory limits and deadlines.
Across 28 samples, including both clients and capture, available memory stays
above 3,748 MiB and free disk above 15.67 GiB. No out-of-memory kill is observed.
These measurements do not cover an active verifier. The deployment helper keeps
its separate capacity checks.

The extension prepares backup state in the paid demo venue's own volume, trusts
that venue's public CA for its manager API and uses its existing signed Cloud
connection. After capture, upload and publication, Cloud independently reads the
stored object and compares its bytes, hash and source binding. Deliberately wrong
digest, organisation and source-node claims must refuse. A passing result still
records verification as pending and recovery as not run; the final receipt reader
continues to reject it as incomplete.

Inside the disposable venue, the account hostname points to the HTTPS proxy.
The storage client connects to the separate storage service while keeping the
canonical URL, signed host and TLS certificate name. Cleanup removes the owned
project, clients, volumes and image tags; the three existing Waitron containers
keep the same IDs, start times and health.


To include the delivered backup worker in the paired journey, run:

```sh
node --test scripts/test-cloud-paid-verification.test.mjs
```

This extension installs a test certificate in the disposable paid venue through
Waitron's normal vault writer before capture. The pinned fiscal verifier requires
that credential to check a complete preproduction archive. The fixture does not
change invoice allocation or captured fiscal records.

The real test worker reads the published object and delivers it to its bounded
verifier child. The independent evidence check requires the same paired source,
archive bytes and hash, pinned target and every module result in that target. It also requires
current catalogue admission, confirmed child cleanup and no activation attempt.
The trusted worker alone receives the Docker socket. Its verifier child keeps
its existing network, filesystem and resource restrictions.

The receipt records the worker's clean stop, the absent verifier child and that
child's ID in both cleanup lists. It checks that the source installation has no
replacement and that no recovery operation was created. Recovery still records
`not-run`, and the final integration reader still rejects this partial result.
Keep deployment plan enforcement off until the remaining PR7 checks pass.


The recorded historical Linux test-box run passed without skips in 125.2
seconds. Its 30 resource samples include the exact verifier child, with at least
3,627 MiB available memory and 12.38 GiB free disk. The 36 evidence checks and nine
cleanup-ownership checks pass locally; removing any of their 34 guards fails its
tests in a fully installed disposable checkout. These results cover this small
paired archive. You still need the full settled capacity checks, remaining
recovery journeys and pinned Alpine release qualification.

To exercise owner-approved recovery of that same paired archive, run:

```sh
node --test scripts/test-cloud-paid-recovery.test.mjs
```

This extension stops the disposable source and creates a separate recovery target.
The owner approves the verified snapshot through the normal HTTPS account API.
The compiled version 2 client downloads it and independently measures its digest
and size before placement. A summary-only response keeps archive bytes and keys
inside the target; the existing private-delivery fixture remains available to
its original caller.

The target must refuse an altered runtime before making another remote read and
must refuse damaged archive bytes before placement. It then stages the genuine
archive and attempts an ordinary restore without fiscal authority. Waitron's
fiscal hook must refuse with `FISCAL_RESTORE`. Successful data verification and
owner approval to download do not grant permission to activate fiscal state.

Cloud must still report the operation as pending. An independent database read
binds that state to the same organisation, venue, point, current verification
attempt and target. Deliberately wrong point, attempt and digest claims refuse.
The test closes the operation, restarts the original source and checks its saved
identity. It records neither restored status, replacement nor activation.

This check qualifies the download and refusal boundary. Use the extension below
to test recovery with separately prepared fiscal authority. Stream recovery and
independent snapshot fallback, remote isolation and withdrawal, complete capacity
checks, rollback and the pinned Alpine release remain open. The complete
integration reader continues to reject this partial result, and deployment plan
enforcement stays off.

The recorded historical Linux recovery-boundary run passed without skips in
146.5 seconds. Its 35 resource samples stay above 3,462 MiB available memory and
15.22 GiB free disk, with no out-of-memory kill among the sampled containers.
All 18 native recovery-evidence checks pass; removing each of their 17 guards
fails its tests in an installed disposable checkout. These measurements still
do not qualify the full settled or active-verifier capacity budget.

To prove ordinary recovery of the same paired snapshot with separate source
authority, run:

```sh
node --test scripts/test-cloud-paid-authorised-recovery.test.mjs
```

This extension creates the source's membership identity and recovery key through
Waitron's helpers before capture. With a Waitron image that uses a venue master
key for recovery, the fixture creates that key and tests refusal with a different
valid master key. Older images still exercise their node recovery key. The
verifier checks the captured archive. After owner approval, the compiled version 2
client delivers it privately inside the target, before the deliberate fiscal
refusal. Archive bytes and keys stay inside the disposable containers.

The ordinary restore fixture reads the source's installation codes from the
delivered database and prepares recovery for those exact bytes. It uses the
selected source's generated release stamp and a local clock observation. The default
image keeps the source-hour refusal and later-hour recovery. For an explicitly selected
newer image, the fixture uses Waitron's native clock comparison and minute waits,
then checks that restarting preparation requires a fresh comparison. Only the
isolated test process's clock advances; your host and the source server retain
their real clocks.

The wrong source recovery key and a restore without preparation must still refuse before
placement. The prepared restore must succeed, pass SQLite's integrity check and
preserve the source's sales, lines, tenders, settlements, fiscal records and
submissions. This uses a fresh demo venue; it does not qualify recovery of an
existing trading history. The restored node and venue must match the paired
source. No server starts, no Cloud credentials are restored and Cloud receives no
restored report or replacement request. The original source restarts with its
saved identity after the recovery operation closes.

The recorded historical Linux journey passed without skips in 168.6 seconds. Its 39
resource samples stay above 3,330 MiB available memory and 12.40 GiB free disk, without a
sampled out-of-memory kill. Sixteen native evidence checks pass and catch all 15
deliberate evidence-guard omissions in an installed disposable checkout. These
measurements do not qualify the full settled or active-verifier capacity budget.
Keep deployment plan enforcement off until the remaining integration and release
checks pass.

These paired journeys landed in #914 (`2208befc4`); #1088 (`3f2ca18fa`)
added reading the selected image's exact target. Kubernetes verification is also
available through #1125 (`223250abc`) in `scripts/kubernetes-check.mjs:201`.
The commands and historical measurements above do not qualify current-Waitron
compatibility, release, publication or deployment. They do not exercise a module's
`needs_authority` outcome. No new archive run was made for this documentation correction.

To capture a continuous stream from that same paired paid source, run:

```sh
node --test scripts/test-cloud-paid-stream.test.mjs
```

Use the same explicit image inputs as the snapshot proof. To test a newer Waitron
image, set `TEST_CLOUD_INTEGRATION_WAITRON_REVISION` to its full Git commit hash.
The image's `cloud.waitron-revision` label must match exactly. Leave it unset to
keep the current default in `scripts/test-cloud-integration.mjs`. This setting applies to
all client runners in that shell; combined evidence assembly still accepts only
the default revision. For a newer selected revision, the disposable verification
policy uses the target exported by that image's compiled verifier. Cloud checks
its revision and recomputes its hashes before admission. The production target
and release-readiness rules stay pinned; this test does not qualify a production
release. The proof requires the complete owner list from the selected target;
the current default keeps its fixed eight-owner check. This opt-in image adds
the checksum-verified Linux x86-64 Litestream release named by the paired image's
`LITESTREAM_VERSION`. The fixture supports 0.5.17 and 0.5.18; an unknown version
refuses the build until you add its verified checksum. The disposable venue forwards
its canonical Cloud hostname to fixed API and storage services through private TCP
bridges. These bridges carry TLS bytes; the clients still verify the certificate
and hostname and sign requests for the original HTTPS destination.

The fixture supplies the setup steps for the selected source; it does not qualify
an automatic managed-stream setup journey. It seeds the source's normal membership
document, obtains managed stream
configuration through the existing signed machine protocol and saves the bucket
through Waitron's management API. It waits for the native stream host to confirm
an upload. Cloud must then observe the source's signed generation, the identifier of one
uninterrupted stream. A separate
account process reads it again through Cloud's normal observer, checks the same
source and venue, and independently reads the retained verified snapshot's bytes.
False source, generation and observation-time claims must refuse.

The ordinary snapshot recovery path still runs with its separate source authority.
This stream observation does not qualify continuous restore or a snapshot fallback
with continuous data absent. Use the following extension for those checks. Remote
boundaries, complete capacity, rollback and the pinned release remain before
deployment plan enforcement.

The Linux journey passes one case without skips in 169.5 seconds. Its 38 samples
stay above 3,351 MiB available memory and 13.21 GiB free disk, without a sampled
out-of-memory kill. The same run completes separately authorised snapshot recovery.
Thirty-four focused local checks cover stream evidence, private transport, retained
snapshot evidence and filtered diagnostics. Removing each of 28 guards in installed
disposable copies fails the owning checks. Full settled and active-verifier capacity
remain unqualified.

To exercise the existing owner-approved continuous recovery protocol from the
same paired source before trying independent snapshot fallback, run:

```sh
node --test scripts/test-cloud-paid-continuous-recovery.test.mjs
```

Use the same explicit image inputs. This extension asks Cloud for a version 1
continuous recovery kit, stops the source and passes the kit to the pinned
Waitron bucket restore engine. The separate source recovery key supplies ordinary
recovery authority. Independent database reads must confirm that Cloud keeps the
operation pending until you close it, without replacing the source installation.
The later fallback removes only this disposable test's stream objects and pointer
row, then requires the original verified snapshot and its stored bytes to remain
unchanged during snapshot recovery.

The extension passes one real Linux journey without skips in 254.4 seconds.
Both restore paths preserve the source node, venue and six record tables. The
continuous restore also checks the exact missing-preparation and wrong-key
refusals. A refused restore may leave the copied database in place, but must leave
no trading identity, first-start marker, Cloud connection or ready file. The same
record and identity checks apply after the wrong-key refusal.

The two clients share Cloud's recovery request limit. The combined runner waits
61 seconds after closing continuous recovery before starting the snapshot
handshake, so the earlier client's request window can expire. It generates fresh
signed requests after that wait. The production limits and refusal checks remain
unchanged. Without that gap, the combined check reached HTTP 429 on its final
snapshot information read, before placement.

The fallback checks absent stream objects and pointers before its request, after
its read and after its separately authorised restore and closure. No server
starts, no source installation is replaced and Cloud receives no restored report.
The 55 resource samples stay above 3,337 MiB available memory and 13.42 GiB
free disk, without a sampled out-of-memory kill. Owned resources are removed and
the three protected Waitron containers remain unchanged.

This proof uses a fresh demo venue and disposable Debian measurement images.
Only the isolated recovery target's clock advances. Existing trading history,
the shipping Alpine release, remote boundaries, full settled and active-verifier
capacity, rollback and the complete combined receipt remain unqualified. The
complete integration reader still refuses partial evidence, and deployment plan
enforcement stays off.


To exercise remote refusals from the paired free venue, run:

```sh
node --test scripts/test-cloud-free-remote.test.mjs
```

Use the same immutable Cloud and pinned Waitron image inputs. The operator
provisioning call must refuse `permission_denied`. The venue creates its staff
certificate request with Waitron's native helper, keeping the private key in its
own state directory. It signs submit and status requests with its actual pairing
key and lease. Both must return `403 permission_denied`; a damaged signature must
return `401 invalid_proof` so authentication failure cannot stand in for a plan
refusal. Cloud independently validates the certificate request's signature and
hostname, then reads the database again. No placement, hostname, certificate
request or remote job may exist, and the installation's remote configuration
must be unchanged.

One real Linux journey passes without skips in 107.3 seconds. Both signup-created
venues still pair, renew, fetch configuration and retain their identity after
restart. Its 26 resource samples stay above 3,984 MiB available memory and
12.80 GiB free disk; owned resources are removed and the protected Waitron
containers remain unchanged. The receipt contains only public observations.
The paired paid extension below covers LAN routes, staff/public isolation and
withdrawal after worker restart. These small journeys do not qualify full
capacity, rollback, the shipping release or deployment activation.

To exercise the paired paid venue through the LAN gateway, run:

```sh
node --test scripts/test-cloud-paid-remote.test.mjs
```

Use the same immutable Cloud and pinned Waitron image inputs. The runner first
repeats free remote refusals, then provisions the paid installation with a peer
key created inside its actual venue. Waitron's native helpers create the staff
certificate request and install the returned certificate. The fixture signs the
existing submit/status protocol with the pairing key and current lease. The
pinned Waitron source has no automatic exchange caller, so this is explicit
fixture orchestration. A TLS adapter forwards requests to the running demo
venue, and a real WireGuard peer connects it to the gateway. The adapter supplies
no application responses. You can also combine remote access with snapshot
publication or both recovery paths on the same HTTPS venue, as shown below.

The staff route returns the venue's native availability response and requires
authentication for its private status path. The public route refuses that
private path with HTTP 404. Its availability path requires the browser challenge;
the fixture solves it locally and then gets the same native response. This
qualifies the protocol, not a browser session. Both free-neighbour hostnames
refuse, and untrusted or wrong-host certificate checks fail. The staff
certificate observed through the gateway matches the one installed in the venue.

The runner stops its remote worker while the paid route is live, changes that
organisation to free and restarts the same worker. It checks a newer actual
start time, staff/public refusal, peer removal and a healthy gateway. It then
replays the exact signed configuration request admitted while paid; the reply
must mask the old remote configuration. A new signed certificate-status request
must return `403 permission_denied`. Fresh native configuration is also empty,
and both the Cloud installation and paired venue identity remain intact.

One real Linux journey passes without skips in 115.0 seconds. Withdrawal takes
2.064 seconds from the plan setter's return, including worker startup. Its
27 samples stay above 3,860 MiB available memory and 13.92 GiB free disk. Owned
resources are removed and the three protected Waitron containers remain
unchanged. These disposable Debian images and the partial receipt do not qualify
the shipping Alpine release, full settled or active-verifier capacity, rollback,
the complete producer or deployment activation. Plan enforcement stays off.

To publish a snapshot and exercise remote access from the same paid venue, run:

```sh
node --test scripts/test-cloud-paid-snapshot-remote.test.mjs
```

Use the same immutable image inputs. This journey starts the HTTPS venue used
for real backup capture, publishes its encrypted archive, then checks the remote
routes and paid-to-free withdrawal against that same paired installation. The
adapter trusts the venue's own certificate authority when forwarding HTTPS
requests. Native checks reject missing or unrelated trust and the wrong hostname;
they also check HTTP forwarding for the simpler demo venue.

One real Linux journey passes without skips in 132.4 seconds. Its 31 samples
stay above 3,600 MiB available memory and 14.30 GiB free disk. Remote withdrawal
takes 2.201 seconds from the plan setter's return. The archive remains pending
verification and this journey performs no recovery. Owned resources are removed
and the three protected Waitron containers remain unchanged. The next journey
combines recovery with remote access. Full capacity, rollback, the shipping Alpine
release and the complete receipt remain open. Keep plan enforcement off.

To exercise both recovery paths before remote access on the same paired source,
run:

```sh
node --test scripts/test-cloud-paid-recovery-remote.test.mjs
```

Use the same immutable image inputs. This journey verifies the published archive,
restores the continuous copy, removes that test's stream and restores the unchanged
snapshot with separate source authority. It then restarts the original source,
checks its remote routes and withdraws them after downgrade and worker restart.
The free neighbour must still refuse both backup and remote access. Both recovery
operations close without starting a recovery target's server, replacing the source
or sending a Cloud restored report.

One real Linux journey passes without skips in 290.8 seconds, within the unchanged
300-second limit. Remote withdrawal takes 2.639 seconds. Its 63 resource samples
stay above 3,213 MiB available memory and 12.55 GiB free disk, with no observed
out-of-memory kill. Owned cleanup and the protected Waitron containers are checked.
This fresh demo and isolated recovery clock do not qualify existing trading
history. Shipping-image capacity, schema-changing rollback and the strict complete
receipt remain open. Keep plan enforcement off.

## Measure settled and active-verifier capacity

You need measurements while Cloud is settled and while its verifier runs; container
memory limits alone do not establish actual use. On an isolated Linux Docker host,
with the same immutable image variables and protected-container list above, run:

```sh
node --test scripts/test-cloud-capacity.test.mjs
```

The opt-in journey pairs both venues, publishes the paid archive, samples a full
settled minute, then runs the existing worker against those same bytes. It reads
Linux memory accounting directly, including temporary files in memory, and measures
each owned data volume once. It requires Cloud at or below 2,048 MiB, at most one
1,024 MiB verifier, temporary memory at or below 256 MiB and fixture data at or below
1 GiB. A missing active child, a sampling gap above five seconds, an out-of-memory
kill or a protected-container change refuses the result. A measurement failure stops
the owned worker and waits for its operation to finish before project cleanup.

The disposable test-box run measured 62.4 settled seconds and two samples of the
exact admitted verifier child. Its 27 samples were at most 3.1 seconds apart.
Peak Cloud memory was 999.3 MiB; the verifier used 174.5 MiB, including 15.8 MiB of
temporary memory. Owned volume data stayed below 197 MiB, with at least 3,637 MiB
available host memory. The journey passed in 189.3 seconds under its 300-second
limit, and its resource cleanup completed.

This is a disposable Debian-image measurement under the owner's campaign-only
10 GiB disk policy. It leaves `completeIntegration` and `shippingQualification`
false. You still need the pinned Alpine release, its deployment capacity check,
schema-changing rollback and the complete integration receipt. Keep enforcement off.

### Host disk measurements during the capacity proof

The disposable capacity journey records available host memory and disk before it
creates containers, in each settled and verification sample, and after owned
cleanup. Disk is measured on the filesystem containing Docker's data directory,
reported by `docker info`, so a checkout on another disk cannot supply the result.
Missing memory data, an inaccessible data directory or a relative directory
refuses the run.

A shipping-Dockerfile capacity run on the test box passed in 200.1 seconds under
the unchanged 300-second limit. It records 27 samples with gaps at most 3.2
seconds and 62.6 settled seconds. Free disk is 15.54 GiB before startup, at least
15.32 GiB during measurement and 15.53 GiB after cleanup. Available memory stays
above 3,887 MiB during the measured window. Peak Cloud memory is below 879 MiB; the
verifier stays below 184 MiB, including 19.7 MiB of temporary memory. Both samples
of the active verifier identify the admitted child.

The journey also records a separate `capacity.startup.samples` sequence from
before Compose allocates containers through a final reading after readiness.
It measures the same host disk, memory, owned container memory and private-volume
sizes as the settled window. Missing readings, a gap over five seconds, budget
violations or changed protected containers refuse startup. The sampler stops and
waits for its own startup operation before cleanup, so Compose cannot continue
creating containers during cleanup.

A later shipping-image run passed in 195.2 seconds, without skips, under the
unchanged 300-second bound. Twelve startup readings span 18 seconds, with gaps
at most 3.3 seconds; the final reading follows readiness. The same project then
records 62.9 settled seconds and two active-verifier samples. Free disk starts
at 14.25 GiB and stays above 14.04 GiB. The first startup run refused a generic
Docker exec. A diagnostic repeat does not reproduce that refusal; its cause
remains unknown. Keep its failed receipt and capture the refused command's
category and container state on its next occurrence.

These measurements do not qualify the full deployment. The receipt continues to
report `shippingQualification: false` and `completeIntegration: false`. The
combined journey below adds continuous integration sampling and direct storage
withdrawal. The published-release upgrade, complete receipt and unchanged
20 GiB startup / 15 GiB running floors remain required.

## Stop and restart Cloud without losing pairings

You can check a same-image rollback without extending the combined recovery test:

```sh
node --test scripts/test-cloud-rollback.test.mjs
```

Use the same immutable image inputs. The journey stops only its recorded running
Cloud containers and preserves their volumes. It restarts the same containers,
reads the proxy's newly assigned loopback port and checks trusted HTTPS again.
Image IDs, volume bindings, the schema ledger, private runtime configuration and
public CA must match their observations before stopping.

Both paired venues must then complete fresh successful renewal and configuration
requests with their original identities. A private fixture queues the native
renewal request without replacing the saved lease; Waitron's unchanged client
signs, sends and saves it. This explicit fixture step exercises renewal while the
existing lease is still valid. It does not qualify automatic lease expiry.

One Linux journey passes without skips in 122.4 seconds. All 11 Cloud containers
restart, and both pairings survive. Its 29 resource samples stay above 3,903 MiB
available memory and 13.98 GiB free disk, with no observed out-of-memory kill.
Owned cleanup and the protected Waitron containers are checked. This proof makes
no schema change. A schema upgrade still needs its matching private database,
configuration and storage backup/restore proof. Shipping-image capacity and the
strict complete receipt remain open. Keep plan enforcement off.

## Restore the matching private volumes after a controlled schema change

A database backup alone cannot recover the configuration keys and stored objects
that belong with it. Check their recovery together in a disposable project:

```sh
node --test scripts/test-cloud-schema-rollback.test.mjs
```

Use the same immutable image inputs as the other client journeys. The proof stops
the recorded Cloud containers, then saves the configuration, PostgreSQL, storage
and gateway volumes into a private backup volume. It records archive checksums,
file contents, ownership and permissions. Before replacing any volume, it checks
all four archives and their extracted contents.

With only PostgreSQL running, the fixture adds a disposable table and migration
entry. The normal consumer schema gate must refuse that database. It also changes
the private configuration file and adds a storage marker. After another stop, the
proof restores the complete saved set and checks the original schema before
starting Cloud consumers. Their image IDs, volume bindings, runtime configuration
and public CA must match their earlier observations.

Both original paired clients must then complete fresh native renewal and
configuration requests. The longer outage can leave a request pending in Waitron's
ordinary background worker. The fixture first asks the unchanged native client
to complete its saved work, then queues its explicit renewal. The existing check
that refuses to overwrite pending work remains in place.

One Linux journey passes without skips in 134.6 seconds. Its 31 outer resource
samples stay above 3,936 MiB available memory and 12.08 GiB free disk. This uses
the campaign's temporary disk policy and supplies no shipping capacity approval.
The schema change is a controlled fixture; an upgrade between published releases
still needs its release qualification. The complete producer receipt, pinned
Alpine image and deployment remain open. Keep plan enforcement off.

If a post-rollback renewal refuses, use its filtered diagnostic to find the failed
step. For example, `integration.rollback_refused:drain:cloud.busy` means the native
client found another operation holding the same saved-state lock before it could
drain pending work. `prepare` identifies the private renewal preparation; `renew`
identifies the subsequent native refresh. Only fixed step names and known error
codes cross the private socket and command boundary. Unknown errors become
`unknown`; their messages and saved credentials stay private.

A Linux run reproduced that lock conflict during the drain. The fixture now waits
up to two seconds for `cloud.busy` to clear on each native refresh. Other errors
still refuse immediately, and persistent contention keeps its diagnostic. The
pending-request check still prevents preparation from replacing saved work. A
separate disposable control forces overlapping genuine native refreshes; its
complete restore journey passes in 137.7 seconds under the unchanged 300-second
limit. The normal journey also passes in 131.0 seconds with the same paired-client
and matching-volume checks. An earlier undiagnosed refusal remains historical evidence without an
assigned cause; this result does not identify that earlier occurrence.

## Check the shipping Cloud image in isolation

A disposable probe image can hide a missing Alpine dependency. Build Cloud with
the [shipping Dockerfile](../deploy/local-stack/Dockerfile), then use that immutable
image for the existing capacity and matching-backup journeys:

```sh
node --test scripts/test-cloud-capacity.test.mjs
node --test scripts/test-cloud-schema-rollback.test.mjs
```

The candidate built from Cloud commit `765417e043b8d1eccd0c51de6997bf2ec81bcba9`
matches all 1,676 recorded runtime source inputs inside the image. On the isolated
Linux box, capacity passes in 198.4 seconds and controlled rollback in 131.4 seconds,
each under its existing 300-second limit with no skips. Capacity has 26 samples,
62.5 settled seconds and gaps no larger than 3.2 seconds. Observed Cloud memory
peaks at 996.9 MiB; one sample observes the admitted verifier at 140.5 MiB, with no
temporary-memory use observed in that sample. Owned volume data stays below
197 MiB, and available host memory stays above 3,983 MiB in the capacity samples.

Rollback restores the same four private volumes, removes the controlled extra
migration and completes fresh exchanges from both original pairings. Independent
cleanup checks find both disposable projects and all 39 recorded container IDs
absent, with the three existing Waitron IDs, start times and health unchanged.

These runs use the campaign-only 10 GiB disk policy and a disposable Debian-based
Waitron image pinned to `ec91a9e34d2daba146f4ee61850ea4136ad5cfb7`. They establish
compatibility with this Cloud image, while `completeIntegration` and
`shippingQualification` remain false. You still need the combined receipt,
published-release upgrade checks and deployment qualification under the unchanged
20 GiB start and 15 GiB running disk limits. Keep plan enforcement off.

## Run the journeys in one project

Separate successful runs cannot show that recovery, remote withdrawal and rollback
leave the same pairings usable. With the immutable Cloud and Waitron image variables
from the earlier commands, run:

```sh
export TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT=/path/to/pinned-waitron
node --test scripts/test-cloud-combined.test.mjs
```

This command requires continuous recovery, independent snapshot fallback, free remote
refusals, paid remote withdrawal, settled and active-verifier capacity, and matching
database/configuration/storage rollback in one disposable project. Its ten-minute
limit covers all those stages; the separate journeys keep their existing limits.

The combined command also collects `capacity.integration.samples` from before the
client journeys through the final rollback exchange. Each reading names its stage,
so you can distinguish recovery, remote withdrawal and rollback from the separate
settled window. Missing readings, gaps over five seconds, resource-budget failures
or changed protected containers stop and drain the owned journey before cleanup.
The complete receipt and shipping deployment qualification remain separate gates.

Recovery deliberately stops its source. The integration sampler keeps counting that
source's retained data through a networkless, read-only helper with a 32 MiB limit.
One helper reads all unique volumes together, so a cold rollback does not pay a
separate container start for each volume. The five-second sample bound stays fixed.
An unavailable Docker daemon, changed volume ownership or a malformed or failed
measurement still refuses the reading. Each helper is recorded and removed before
its reading returns; it never starts the original source.
If a process disappears during rollback, the sampler rechecks Docker's container,
image, labels and out-of-memory state. A confirmed stop contributes no process
memory; a confirmed restart is measured from its new process. An unchanged process
ID, substituted identity or unavailable inspection still refuses the reading.

Another queued archive can become eligible while the selected archive is being
verified. The fixture runs ordinary one-job worker commands until the selected
archive is admitted, then waits for shutdown without taking another job. It still
requires every verifier child to be absent before shutdown. Capacity inspection
accepts a child removed between listing and inspection only after confirming that
its exact ID is absent. A present child, an unavailable Docker daemon or a malformed
inspection still refuses the measurement.

The shipping-Dockerfile candidate at `085569cf` passes the genuine combined journey
on the isolated Linux box in 396.5 seconds under the unchanged 600-second limit.
Both test cases execute without skips. The image matches all 1,681 tracked runtime
inputs from the independently measured checkout. Twelve startup readings span
19.8 seconds; 172 integration readings span 364 seconds, with gaps at most 3.73
seconds. Every named stage is measured. The same project records sixty settled
seconds and the admitted verifier, withdraws remote access in 5.47 seconds, then
completes fresh exchanges from both original pairings after restoring four volumes.

Available memory stays above 3,425 MiB and disk above 12.48 GiB in the integration
samples. Disk is 12.92 GiB before startup and 12.88 GiB after cleanup under the
campaign-only disk policy. Independent cleanup checks all five attempted projects
and 306 recorded container IDs, with protected Waitron IDs, start times and health
unchanged. The output keeps `completeIntegration: false` and
`shippingQualification: false`. The strict complete receipt, published-release
upgrade and the unchanged shipping 20/15 GiB floors remain open. Keep plan
enforcement off.

### Check direct storage after downgrade

An API refusal cannot stop a key that already writes directly to storage. The
combined journey keeps the paired source's original stream key in its private
venue volume, then uses it against the real storage server. Before downgrade,
it writes and reads probe bytes and requires permission refusals outside its
prefix and at its neighbour's bucket.

The journey stops storage before committing the downgrade and starts that same
container again afterward. Both the old write and the old read must receive
`403` from storage within thirty seconds of the committed change. A network
error cannot stand in for that refusal. Cloud then reads the same probe bytes
through its saved reader reference and checks the original installation key,
venue and organisation. Private keys and credentials stay in private volumes.

You can check the refusal, timing, stored-byte and identity controls without
starting containers:

```bash
node --test deploy/test-cloud/integration-storage-withdrawal.test.mjs
```

The shipping-Dockerfile candidate at `af33ad0b` passes both combined cases without
skips in 416.0 seconds under the unchanged 600-second limit. Its
`paidStorageWithdrawal` result records accepted writes and reads before the
change, both old-key refusals after 3.444 seconds, an observed storage
restart and the retained probe bytes under the original reader and installation.
Remote access withdraws in 3.135 seconds during that same downgrade. Both
original pairings still complete fresh exchanges after the four-volume rollback.

The 38 focused controls pass; all 22 deliberate guard omissions fail in an
installed disposable checkout. The output still declares incomplete integration
and shipping qualification. Snapshot credential expiry keeps its separate
provider-lifetime proof, and the published-release upgrade, strict complete
receipt and shipping resource floors remain open. Keep plan enforcement off.

### Check snapshot access that survives downgrade

A snapshot upload has temporary credentials with their own lifetime. Withdrawing
the stream writer does not establish when those credentials stop working. The
combined journey keeps the original snapshot credentials in its private venue
volume after capturing the archive, then tries the same archive and incoming key
after the paired organisation's downgrade and storage restart. It checks the
original installation, venue, public identity, archive digest and storage scope
before sending that request. A separate signed reserve request must return
`403 permission_denied` without issuing a fresh grant.

Read `paidSnapshotExposure` alongside `paidStorageWithdrawal`. Its `writeStatus`
records the actual snapshot write response, and `remainingMs` records the
milliseconds from that response to the original announced `expiresAt`. An accepted
write before expiry keeps `expiryObserved: false`. Only storage's actual
`403 InvalidAccessKeyId` response after expiry can establish observed expiry.
A network failure, another provider error or a write accepted after expiry refuses
the observation. Keep the separate fifteen-minute provider proof when assessing
the maximum access window; the combined journey has a ten-minute limit.

You can check the snapshot binding, timing and refusal controls without containers:

```bash
node --test deploy/test-cloud/integration-snapshot-exposure.test.mjs
```

The shipping-Dockerfile candidate at `984a6f8a` passes both combined cases without
skips in 420.6 seconds under the unchanged 600-second limit. Its original snapshot
credential still accepts the archive write after downgrade, with 618,671
milliseconds of announced validity remaining. The new signed reserve is refused.
The same run withdraws the stream key in 3.477 seconds and remote access in 3.166
seconds, then preserves both original pairings through matching-volume rollback.
All 1,689 measured runtime inputs match the independently captured checkout.

The protected-container inventory now inspects process state only for the three
protected IDs. It retains every listed ID for the original cleanup check. A
captured failure identified another container disappearing between the full list
and inspection; a controlled Docker test reproduces that boundary and passes
with the new reader. The 57 snapshot and inventory controls pass, and 25 guard
omissions fail in an installed disposable copy. Older generic startup and
inspection failures still lack attribution.

The run records 182 whole-journey readings over 389 seconds, with gaps at most
3.72 seconds, alongside startup, 63 settled seconds and the admitted verifier.
Baseline disk is 13.46 GiB, below the unchanged 20 GiB shipping startup floor.
Complete integration and shipping qualification remain false. Keep enforcement
off until the strict complete receipt and release/deployment gates pass.

### Bind completion to the paired withdrawal

A complete receipt must describe the withdrawal observed by its own paired
installation. The separate native provider-lifetime test cannot establish when
that installation's snapshot credentials stopped working.

The final assembly command accepts a JSON object with two fields: `receipt`, the
complete observation record in the existing strict format, and `withdrawal`, the
source-bound paired withdrawal component. Both readers must accept their record,
and the run, Cloud commit, tree, image and paid installation must match. The paired
snapshot must have an observed post-expiry refusal. Its reported withdrawal time
is the time from downgrade to that refusal observation, an upper bound on when
access ended. Advertised lifetime and remaining validity cannot replace it.

Once a producer supplies that complete observation bundle, you can assemble it
without starting containers:

```bash
node scripts/complete-test-cloud-receipt.mjs /private/completion-input.json > /private/complete-receipt.json
```

On refusal, the command emits no receipt and exits with status 1. It prints a fixed
message without echoing the rejected input. You can exercise this boundary with
synthetic observations:

```bash
node --test deploy/test-cloud/integration-completion.test.mjs
```

The combined journey does not yet produce this complete input bundle. Its raw
client report remains incomplete, and its paired snapshot observation still
records residual access. Do not fill missing observations with synthetic values
or attach the independent provider test as paired expiry. Complete observation
collection, published-release qualification and the unchanged shipping resource
floors remain required. Keep plan enforcement off.

### Observe the paired snapshot grant until expiry

The ten-minute combined journey ends while its saved snapshot grant still works.
To measure when that same grant expires, use the separate operator journey with
the same pinned image variables and protected container IDs:

```bash
export TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT=/path/to/pinned-waitron
TEST_CLOUD_PAIRED_EXPIRY=1 node --test scripts/test-cloud-paired-expiry.test.mjs
```

This journey keeps its original paid installation and private grant through the
real remaining lifetime. It compares the wall clock with an elapsed-time clock,
then asks storage to use the original grant again. A changed point, owner, grant
lifetime or downgrade time refuses the result. Only the existing provider check's
post-expiry `403 InvalidAccessKeyId` can establish expiry. The journey then restores
its matching four-volume backup, checks both original pairings and removes its
owned resources. Resource observations continue during the wait.

The operator case has its own twenty-minute deadline and an explicit opt-in. The
original combined case keeps its ten-minute deadline and residual-access checks.
You can exercise the new observer's clock and identity controls without images:

```bash
node --test deploy/test-cloud/integration-paired-expiry.test.mjs
```

At source `59f33cfc`, both Linux operator cases pass without skips in 1,053.2
seconds. All 1,699 runtime inputs match the committed checkout. The paired grant
expires at `2026-11-02T03:38:52Z`; storage returns `403 InvalidAccessKeyId` at
`03:38:53.342Z`. The time from downgrade to that observation is 625.605 seconds.
Both original pairings make fresh exchanges after the matching four-volume
rollback. The 470 whole-journey resource readings have gaps at most 3.990 seconds.
All 27 observer controls pass; ten deliberately omitted guards fail in an
independently installed checkout, then the restored controls pass again.

The operator still emits an incomplete client report. Its 13.376 GiB baseline
fails the unchanged 20 GiB shipping start floor. Complete resource chronology,
release/generated-asset provenance, matching deployment identity, published-release
upgrade and shipping resource qualification remain required.

### Read resource windows on one clock

The startup, settled, verification and whole-journey samplers each retain their
own elapsed times. You cannot join those times directly because each starts at
zero. The client report now also records `capacity.chronology` using one
monotonic clock, which measures elapsed time independently of wall-clock changes.
Each entry gives the phase, actual read start and finish times, and captured
resource values. Concurrent samplers take turns collecting a reading, so their
Docker and volume observations cannot overlap.

Inspect the shared intervals for gaps; the collector preserves them without
interpolation or invented readings. A failed read makes the chronology unusable.
The original sampler assertions and deadlines remain. The additional
`capacity.observations` record includes timed host readings before image preparation
and after owned cleanup. Each sample includes the protected containers' measured
names, IDs, running state and health. The collector also compares their real
process start times, so a restart refuses the observation even when health returns.
Docker configuration and private environment values never enter this record.

Run the focused collector controls with:

```sh
node --test deploy/test-cloud/integration-resource-observations.test.mjs
```

These controls cover protected changes, read intervals, boundary readings and
unfinished observations. At source `1c7b725`, Linux passes all 35 collector and
chronology controls and both combined tests without skips in 416.8 seconds. The
shipping-Dockerfile image matches all 1,702 runtime inputs. The run records 209
shared observations across all four phases, including the admitted verifier;
the three protected containers keep their measured identities and health.
Both pairings survive matching rollback. An independent audit verifies two
projects and all 249 recorded owned container IDs absent, including the earlier
interrupted attempt.

The record preserves a 2.114-second preparation gap before its first sample and
a 6.511-second cleanup gap before the final host/protected reading. Its 14.632 GiB
baseline is below the unchanged 20 GiB shipping startup floor.

### Convert measured resources for the complete receipt

The complete reader needs one ordered resource sequence. Save the report's
`capacity.observations` object as `observations.json`, then run:

```sh
node scripts/test-cloud-resource-evidence.mjs observations.json > resources.json
node --test deploy/test-cloud/integration-resource-evidence.test.mjs
```

The command emits only the `baseline`, `samples` and `after` resource fields.
It uses each read's completion time from the original shared clock, rounded up
to a whole millisecond. It checks the precise intervals first, so rounding cannot
hide a gap or turn a short settled window into sixty seconds. Every boundary and
sample must complete within five seconds of the preceding reading. Measurements,
protected identities and resource limits keep their original values.

The saved `1c7b725` observations print `Test Cloud resource evidence refused`
because their disk baseline is below 20 GiB. Their cleanup gap also exceeds five
seconds. Keep the raw record; do not adjust values or insert samples to obtain a
resource section. These focused tests use synthetic measurements and do not
qualify a new image or deployment. The command does not produce a complete
integration verdict. A genuinely passing resource record, measured Waitron and
generated assets, actual matching deployment identity, published-release upgrade
and shipping qualification remain open.

### Measure the generated files in each image

Source checks do not cover the files produced by a build. The combined runner
also measures the Cloud portal bundle and the Waitron dashboard and server
builds inside the selected images. Its `assets` record includes each relative
path, byte count and SHA-256 hash, plus a hash of the sorted manifest. The
Waitron record names both the derived client image and its selected base image.

You can run the same reader from the image's checkout root:

```sh
node deploy/test-cloud/test-fixtures/integration-assets.mjs cloud
node --test deploy/test-cloud/integration-assets.test.mjs
```

For Waitron, the runner streams the reader into a disposable container rooted
at `/waitron` and selects `waitron`. Both probes have no network or host mounts,
a read-only filesystem and a 128 MiB memory limit. They enter the run's owned
cleanup set before starting. Missing or empty builds, symlinks, hidden paths,
excessive file counts and oversized data refuse measurement. The command prints
`Integration assets refused` without file contents or private paths on failure.

These hashes identify the built bytes. You still need separate evidence that
the Waitron source tree and published release match them. The raw combined
report remains incomplete until resource, deployment and release qualification
pass; an asset manifest alone supplies none of those verdicts.

The combined report publishes each image's file count, total bytes and manifest
hash. Per-file paths stay in the standalone reader's output, so build filenames
cannot enter the report's restricted fields.

On Linux, the shipping Cloud Dockerfile produces three measured portal files
totalling 278,240 bytes. A disposable image built from pinned Waitron source
`ec91a9e` produces 772 measured dashboard/server files totalling 198,965,873
bytes. The same Cloud image matches all 1,708 current runtime inputs. Both
asset probes use the committed reader's code; all 18 focused Linux controls
pass without skips. This separate image check does not requalify the combined
journey, the Waitron source tree or an upgrade between published releases.

### Bind the Waitron image to its complete source tree

An image label names a revision without proving which files the image contains.
Capture a manifest from a clean checkout at the pinned Waitron commit before
adding proof fixtures. The manifest lists every tracked regular file, its
executable permission and its SHA-256 hash. It includes the tracked environment
examples, but refuses environment files and symbolic links in the manifest.
Keep tracked build configuration unchanged when preparing fixture images. Use a
Dockerfile-specific ignore file for fixture exclusions; replacing the tracked
`.dockerignore` changes the source tree and refuses the image.

```sh
node deploy/test-cloud/test-fixtures/integration-waitron-source.mjs capture \
  /path/to/pinned-waitron <pinned-Waitron-revision> \
  > /tmp/waitron-source.json
node --test deploy/test-cloud/integration-waitron-source.test.mjs
```

The image probe streams this manifest and the reader into a disposable container
rooted at `/waitron`. It has no network or host mounts, a read-only filesystem
and a 256 MiB memory limit, and enters owned cleanup before execution. The reader
checks the actual bytes and executable permissions, then reconstructs Git's tree
hash. Missing files and changed bytes refuse even if someone updates the manifest's
individual hashes to match. Generated and proof-only files may be present in
addition to the tracked source; measure generated assets separately.

The reader processes one file at a time, with a 64 MiB per-file bound, a 512 MiB
cumulative processing bound and at most 20,000 files. Those limits bound source
inspection, independently of the deployment's startup and running resource floors.
The command prints only `Waitron source refused` on failure. To use the check
within the combined journey, set `TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT` to your
clean checkout at the pinned commit. The runner captures its manifest before any
Docker command, measures both the selected base image and derived client image,
then checks the checkout again after owned cleanup. A missing checkout, a
different commit or a failed image check refuses the run. Each probe enters
owned cleanup before it starts, so a failed read still releases its container.

The raw report records both measurements under `waitronSource.base` and
`waitronSource.client`, including the actual image IDs, commit, tree, file count
and manifest hash. The final complete receipt remains unbuilt. These checks do
not qualify a published release or an upgrade between releases.

A separate Linux qualification checks all 9,357 tracked files at `ec91a9e`
against both the base image and its derived proof client. Both reconstruct tree
`8e833687e870cc3939d23bbb31e2e6bb88f60b2d`. Their 772 generated dashboard/server
files have the same measured manifest, covering 198,965,873 bytes. All 25 focused
Linux controls pass without skips. Independent cleanup checks find all four
recorded containers and both owned tags absent, with the quarantined Waitron
containers unchanged.

The combined candidate at `5ef3a0ce` now passes both Linux cases without skips in
436.4 seconds. Its selected base and client images match that same complete
Waitron source manifest, and its raw report measures three Cloud and 772 Waitron
generated files. Both pairings survive matching-volume rollback. Independent
cleanup checks find all 258 recorded container IDs absent across the attempts,
with protected Waitron IDs, start times and health unchanged.

The strict resource mapper still refuses the measured 13.191 GiB baseline. The
raw chronology preserves an 18.332-second preparation gap and a 7.192-second
cleanup gap, both beyond the five-second limit. Keep these incomplete measurements
at their actual source; they do not qualify deployment, a published release or
the complete integration receipt.

### Observe preparation before starting Cloud

Image source checks and client-image preparation can take longer than the five-second
sampling interval. Startup monitoring now begins before that work and continues
through Compose readiness, using the same clock as the baseline. If a reading
refuses during preparation, the runner waits for its in-flight work to finish and
does not start the Cloud project. Its normal cleanup removes owned scratch and
leaves neighbouring files in place.

You can exercise the timing and refusal paths without starting Docker:

```bash
node --test deploy/test-cloud/integration-preparation-capacity.test.mjs deploy/test-cloud/integration-preparation-monitoring.test.mjs
```

These six controls use controlled readings and an isolated command boundary.
They do not replace a genuine image-backed journey or change any resource floor.
The saved `5ef3a0ce` preparation and cleanup gaps remain visible at that source.
Complete cleanup sampling, matching deployment identity, published-release
upgrade and shipping qualification remain open.

### Resource readings during cleanup

Container removal takes time, and the after-cleanup reading alone leaves that
interval unmeasured. The runner now reads resources between Docker cleanup
commands on the same clock as startup and the journey. It records these readings
in `capacity.cleanup.samples` and includes them in the full chronology. Detached
project volumes still count until Docker removes them. Resource inspection cannot
race the cleanup commands or recursively measure its own Docker commands.

A refused reading stops further measurements but lets every independent cleanup
step finish. The runner then refuses the report. A cleanup command failure keeps
its own error. These focused controls use controlled Docker boundaries and real
subprocesses and files; they do not certify the shipping disk floors or close a
historical gap. Long individual commands remain visible in measured intervals
and must pass the unchanged five-second check.

The shipping-Dockerfile run at `2e46a9b0` passes the genuine combined journey in
463.4 seconds under its unchanged 600-second deadline. All 1,718 Cloud runtime
inputs and both complete pinned Waitron source trees match. Its 231 shared-clock
readings, including eight during 14.1 seconds of cleanup, have no interval above
4.394 seconds. The first preparation reading begins 0.86 milliseconds after the
baseline; the final boundary starts 8.1 milliseconds after the last cleanup read.
The final cleanup sample reports zero owned container memory and fixture data.
Independent audit finds all 238 recorded owned container IDs absent and the
protected Waitron IDs, start times and health unchanged.

The earlier observations still refuse `resource_evidence.baseline`: their measured
13.799 GiB disk baseline is below 20 GiB, and their after-cleanup reading is
13.686 GiB. Keep those original results attached to their source.

After the owner-authorised test-box cleanup, a fresh run from `4c21d45e` passes
both combined cases without skips in 460.4 seconds. You can validate its raw
measurements with `node scripts/test-cloud-resource-evidence.mjs <observations.json>`.
The strict reader accepts all 239 readings with the original 20/15 GiB disk and
4,096/2,048 MiB memory floors. No interval exceeds 3.649 seconds. Available memory
stays above 3,061 MiB; disk measures 50.784 GiB before and 50.671 GiB after.
Peak Cloud memory is 1,046.3 MiB; the verifier reaches 276.2 MiB, including
7.852 MiB scratch. Fixture data peaks at 416,915,456 bytes. The seven cleanup
readings end with zero owned memory and fixture data. Independent audit verifies
all 247 recorded owned container IDs absent and the protected Waitron IDs, start
times and health unchanged.

These readings qualify resources for this disposable run and its exact measured
source. They do not certify the fixed deployment project or a published-release
upgrade. Complete integration and shipping qualification stay false; enforcement
stays off. Historical gaps remain attached to their earlier sources.

## Prove the fixed project without adopting an existing deployment

A randomly named integration project cannot prove that the fixed project keeps
its private identity. Use the separate fixed-project proof on an empty Docker
namespace, with immutable Cloud and pinned Waitron images:

```sh
TEST_CLOUD_INTEGRATION_IMAGE=sha256:<cloud-image> \
TEST_CLOUD_INTEGRATION_WAITRON_IMAGE=sha256:<waitron-image> \
TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT=<clean-pinned-checkout> \
TEST_CLOUD_PROTECTED_CONTAINER_IDS='<three-protected-ids-as-json>' \
node --test scripts/test-cloud-fixed-project.test.mjs
```

The proof uses the actual Compose name `waitron-cloud-test` throughout creation,
measurement, matching backup restore and cleanup. The proof and deployment CLI
share `~/.local/state/waitron-cloud/test-project.lock`, independent of checkout or
temporary directory. The lock lasts through cleanup. Admission refuses existing
project containers, networks, volumes, fixture image tags and resources carrying
verifier or integration ownership labels. A failed inspection refuses admission.
The pinned Waitron checkout is checked before admission inspects Docker.

SIGINT and SIGTERM cancel Docker commands, HTTPS requests, mail fetches and polling
waits. The runner then drains owned cleanup, removes its scratch and releases its
lock; another signal does not interrupt that cleanup. Failed verifier stop or scope
reads retain the durable ownership state for inspection.

After an uncatchable kill or host crash, the lock can remain. Do not remove it to
force admission. Check for both active drivers on this host, inspect the fixed
project and ownership-labelled resources read-only, and reconcile their recorded
IDs. If you cannot establish that every driver has stopped and ownership is known,
retain the lock and state for the owner. After that inspection, an operator may
remove only the empty stale lock with `rmdir ~/.local/state/waitron-cloud/test-project.lock`.
This does not authorise deleting a deployment or any unknown resource.

This remains a temporary integration proof with random loopback ports. It does
not publish the LAN service or enable plan enforcement in a deployed release.
The existing combined proof retains its randomly named project and all its
checks.

At source `6d04d3e3`, both fixed-project cases pass without skips in 459.9 seconds.
The image matches all 1,721 committed runtime inputs. Both original paired clients
complete fresh renewal and configuration exchanges after restoring the matching
configuration, database, storage and gateway volumes. The strict resource reader
accepts 237 observations, with no interval above 3.061 seconds. Available memory
stays above 3,019 MiB; disk measures 48.842 GiB before and 48.728 GiB after.
Eight cleanup readings end with zero owned memory and fixture data. An independent
audit finds all 246 recorded owned container IDs absent, no owned project resources
or tags, and the protected Waitron IDs, start times and health unchanged.

This proves the fixed project identity in the temporary journey. Use the next
command to observe the paired snapshot grant expiring in that same fixed project.
Published-release upgrade, complete receipt assembly and the later LAN deployment
remain open. Keep complete integration and shipping qualification false, and
deployed plan enforcement off.

### Observe expiry in the fixed project

A separate expiry run cannot prove withdrawal for the fixed project's paired
client. Run the combined fixed-project expiry case with the same immutable images
and clean pinned Waitron checkout:

```sh
TEST_CLOUD_PAIRED_EXPIRY=1 \
TEST_CLOUD_INTEGRATION_IMAGE=sha256:<cloud-image> \
TEST_CLOUD_INTEGRATION_WAITRON_IMAGE=sha256:<waitron-image> \
TEST_CLOUD_INTEGRATION_WAITRON_CHECKOUT=<clean-pinned-checkout> \
TEST_CLOUD_PROTECTED_CONTAINER_IDS='<three-protected-ids-as-json>' \
node --test scripts/test-cloud-fixed-paired-expiry.test.mjs
```

You need an empty `waitron-cloud-test` project. The proof retains the exclusive
project lock, original fifteen-minute snapshot grant, resource limits and
20-minute expiry-test deadline. It observes the same grant being refused after
expiry, then restores the matching backup of configuration, database, storage and
gateway. Both original clients must complete fresh renewal and configuration
exchanges. The ordinary fixed-project
and disposable expiry entry points keep their existing behaviour.

At source `31c3f834`, both cases pass without skips in 1,083.6 seconds. Storage
refuses the original paired grant after expiry, and both original clients complete
fresh exchanges after matching rollback. The strict resource reader accepts all
533 observations, with no interval above 4.546 seconds. Available memory stays
above 3,292 MiB; disk measures 46.128 GiB before and 46.054 GiB after. Independent
audit finds all 539 recorded owned container IDs absent, no owned project resources
or tags, and the protected Waitron IDs, start times and health unchanged.

This closes the same-run expiry check for that temporary fixed-project journey.
Published-release upgrade, strict complete receipt assembly and later LAN deployment
remain open. Keep complete integration and shipping qualification false, and
deployed plan enforcement off.

### Assemble the local evidence before release qualification

You need one fixed-project journey containing recovery, remote withdrawal, actual
snapshot expiry and matching rollback. Run the free-service fixture proof from
that journey's exact clean Cloud commit and tree, then join the two reports:

```sh
evidence_dir=$(mktemp -d)
node scripts/test-postgres.mjs exec node scripts/test-cloud-free-services.mjs > "$evidence_dir/free-services.json"
node --input-type=module - /path/to/journey.json "$evidence_dir/free-services.json" > "$evidence_dir/assembly-input.json" <<'JS'
import {readFile} from 'node:fs/promises';
const [journey, freeServices] = await Promise.all(process.argv.slice(2).map(async path =>
  JSON.parse(await readFile(path, 'utf8'))));
console.log(JSON.stringify({journey, freeServices}));
JS
node scripts/assemble-test-cloud-evidence.mjs "$evidence_dir/assembly-input.json" > "$evidence_dir/evidence.json"
```

Keep the reports outside your checkout so the free-service proof can require a
clean source tree.

The assembler checks both revisions, the measured Cloud and Waitron images,
generated assets, the paid archive and recovery bindings, free-service refusals,
the actual verifier's resource readings, the four saved volumes and fresh
exchanges from both original clients after rollback. Every resource reading keeps
its original clock and limits. Keep both raw reports alongside the assembled
evidence so you can trace each observation to its executing command.

The output is `test-cloud-pre-release-evidence`. It retains
`completeIntegration: false`, `shippingQualification: false` and
`publication: "unqualified"`. The original complete-receipt reader and deployment
gates remain in place. Published-image qualification, a supported release upgrade,
final complete receipt and later LAN deployment still need their own evidence.

The saved fixed-project journey at `31c3f834` passes this assembly with a separate
Linux free-service proof at the same commit and tree: all seven groups pass,
255 tests execute without failures or skips, and the three protected Waitron
containers retain their IDs, start times and health. Its 533 resource readings
pass unchanged. This qualifies those recorded inputs; keep deployed plan
enforcement off.

The recorded version 2 pairing and managed-stream rehearsal used matching Waitron and Cloud builds.
Before pairing, the native fixture's `ready.venueId` is null. Use the completed
registration id after pairing; a restarted fixture reads it from the venue database.
The rehearsal's `streamId` is the same Cloud venue id observed by the native client.
Historical verifier targets remain separate controls; they do not qualify this
paired-client cutover.

The current slice qualifies pairing, native stream observation and archive recovery
separately. On 14 November, with the native candidate
`5e67b8eb8efc3ea7c868c7d129547d291c64e037`, its locally prepared v2 signing package
and both image variables set, `node --test scripts/test-cloud-paid-stream.test.mjs`
passed 1/1 with no skips in 178 seconds. The combined continuous/restart command
`node --test scripts/test-cloud-paid-continuous-recovery.test.mjs` failed 0/1 with
no skips at `integration.command_failed:client-refresh` after 259 seconds.
That phase still lacks child details; the cause remains unestablished. Its checks
remain for the next slice. Keep continuous recovery unavailable: the ordinary
`captureRuntime` does not configure a managed-stream reader, and the read endpoint
returns 503 without one. The explicit test-only adapter supplies one for these
proofs. These local results qualify no deployment or published image.

## Ask whether a test box may send email

Your paired test box asks with its signed `configuration` action. The
[relay contract](transactional-email-relay-contract.md#what-the-box-is-told) gives the request
and the answer. The [local operator commands](test-cloud-service-controls.md)
control guest pages, independent remote-access and backup off/on, and the sending switches.
The configured test layout captures box email in Mailpit through its account and email processes.

## Rehearse synthetic Cloud actions

To see a failed workload restart automatically, use the explicit local action demo.
It owns one small child process beside the account service, in `demo-cell`. It
cannot restart a venue, a container or a real Cloud service. Ordinary launches
leave it off, and `NODE_ENV=production` refuses it.

Create a synthetic operator account and verify its `.test` email through Mailpit,
following [the local operator setup](local-deployment.md#review-country-repair-proposals).
Export its UUID as `CLOUD_OPERATOR_ACCOUNT_ID` and export `CLOUD_ACTION_DEMO=1`
before you recreate the LAN account service with your chosen local image. Only the account
service receives these settings. That account then also gets the
[daily backup problems email](authenticated-captures.md#get-told-about-backup-problems) in Mailpit. A private `test-cloud-action-demo` volume
keeps the synthetic outcomes separately from PostgreSQL. No new service or
Docker socket is needed.

With that local Compose project running, inject a failure from inside its account
container. Use the same Compose arguments and project name as your LAN launch:

```sh
docker compose --env-file deploy/test-cloud/test.env -f compose.yaml \
  -f deploy/test-cloud/compose.yaml exec account \
  node deploy/test-cloud/runtime.mjs action-demo
```

The command prints `Synthetic workload failure queued`. The account-side loop
stops only its own child, saves an automatic `cloud_restart` proposal and restarts
that workload in place. Sign in at `/operator/actions` and refresh: the proposal
shows “Synthetic action confirmed” (or “Acción sintética confirmada”). Its
operator notice uses the existing Mailpit queue. Read the saved result on the operator page.

Dispatch is committed before the effect. If the reply or report is lost, the
worker observes the saved effect identity instead of starting another restart.
An unknown result keeps another disruption in that cell waiting. This demonstration
does not qualify real executors or deployment.

To try an action that needs your approval, queue a drain instead:

```sh
docker compose --env-file deploy/test-cloud/test.env -f compose.yaml \
  -f deploy/test-cloud/compose.yaml exec account \
  node deploy/test-cloud/runtime.mjs action-demo --drain
```

The command prints `Synthetic drain proposal queued`. It proposes stopping only
the owned demo child. Open `/operator/actions`, refresh and inspect the exact
incident, target and evidence before you approve it. The child keeps running
while the proposal waits, including when you close the console. Approval lasts
15 minutes and never extends on refresh or replay. The worker refuses expired
approvals, changed evidence and approvals from a different configured operator.
The normal fresh-sign-in check applies when you approve; keeping the browser
open is not required to carry out that saved decision.

Refresh after approval to read the confirmed synthetic result. If the approval
reply is lost, reload the page: the saved decision retains its identity and expiry.
If the controller stops after the effect, its next pass reads the separately saved
result instead of executing again. Without that result the request stays
unconfirmed, holding its cell; an unknown outcome never means recovery.
Restarting the account service also starts a fresh demo child, so a still-pending
drain naming the old child's random identity cannot stop the new one, even when
its numeric process ID is reused. Queue a new drain
and approve that proposal if you want to stop the new child.

If you queue another drain after the child has stopped, the command still reports
it queued the drain. The account log then records the failed synthetic action;
no additional proposal is saved. Inspect the saved result before starting a
new demo child.

Run the recovery journey against a throwaway database and Mailpit:

```sh
pnpm --dir apps/portal build
node scripts/test-postgres.mjs exec pnpm --dir apps/portal exec node --test \
  test/cloud-actions-journey.test.ts
```

That journey closes the console before approval, drops a committed approval's
reply, interrupts reporting after the effect and reopens the workload before
reconciling. The worker/store tests additionally retain unknown completion and
replay an identical serialized C39-shaped fact with its original timestamp and notice; C39's producer
is not connected by this demo.

## Check a small compressed backup

Use the local Cloud image, Waitron image and revision from the exit download
rehearsal above. Set the local sign-in policy from [Authenticator app](authenticator-app.md).
Use the [private disk commands](backup-verifier-containment.md#use-a-private-disk-for-the-venue-level-trial)
twice with different names and paths. Keep the example owner label for both.
Set `TEST_CLOUD_SMALL_VERIFIER_VOLUME` to the 1 GiB volume and
`TEST_CLOUD_EXIT_VERIFIER_VOLUME` to the 16 GiB volume. Set
`TEST_CLOUD_EXIT_STAGE` to a separate private 5 GiB download directory.

```sh
node --test --test-name-pattern='ordinary worker checks' scripts/test-cloud-paid-verification.test.mjs
```

Look for one pass with no skips. The production command must refuse the small
disk and start with the larger one. The trial then runs the same command on a
paired test backup. It expects a resource limit with 256 MiB of temporary
memory and a verified copy on disk. It makes no exit download.
