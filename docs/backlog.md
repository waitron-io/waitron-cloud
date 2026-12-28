# Waitron Cloud backlog

## Disposable test slots and repository runners (D592)

One controller on NEW owns the only job ledger and hands CI jobs to two machines, NEW and BENCH (A1479).
The [controller guide](../deploy/disposable-tests/README.md) owns its behaviour and limits. Keep contributor
approval and the accepted public-repository limits.

**Open:** measure a full busy hour against GitHub's request quota and the automatic switch to zero
capacity; qualify the hosted-routing window, dashboard shards 5–6 and full browser coverage; watch
natural pickup, retries, cancellation and stale runs on the live controller (A1473, A1810). Main pushes,
schedules and manual runs still need hand moves. [Everything open](backlog/disposable-test-slots.md).

## How to keep this file honest

- Delete finished entries after checking main, the named pull requests and the code.
  Name the delivery pull requests in your commit body; keep each remaining open point
  as a short entry.
- For an entry longer than about ten lines, keep its title, status and one to three
  sentences here. Move the full detail to an area file under `docs/backlog/` and link it.
- Remove proof-of-work such as test counts, run IDs, signed commits and measurement
  narratives. Keep what is still open and why; receipts belong with the delivery.
- Keep owner decisions you still cite under `Decisions and deliberate limits`.
  Never remove a recorded decision with finished work.

## Decisions and deliberate limits

- The owner changed the cost rehearsal's acceptance rule on 6 November 2026: functional
  checks still fail, while cost-accounting problems are reported with named gaps in every
  mode. This replaces the proposed retry, uncertain-read cap and maintenance-completion
  gate. Sales, uploads, stop, restore, SQLite and fiscal integrity, cleanup, request caps
  and deadlines remain required. An unknown figure stays unknown, and a run with gaps
  cannot replace a published cost figure.
- The owner rejected a custom Litestream binary on 25 October 2026. Keep the official
  release and its pins ([detail](backlog/cost-stack-replication.md)).
- Every message Cloud sends for a venue uses a fixed Cloud template (owner, 2026-11-08),
  for email and SMS. Callers supply a template name and values; refuse free text and values
  outside the template's allowed type and length. A code is digits; a time is a time.
- A venue's own mail server always sends its email (owner, 2026-11-21). Without one, Cloud
  sends [every email of a connected venue](transactional-email-relay-contract.md#a-connected-box-may-send)
  (owner, 2026-12-26), from the venue's own domain or a Waitron address. The venue decides what
  to do about bounces. [Detail](backlog/venue-email.md).
- Email resend waits belong to each address and operation (owner, 2026-10-25).
  Correcting an address allows an immediate send; returning to it keeps its wait.
  A server Retry-After still blocks every address for that operation.
  This also means a refusal in another operation cannot transfer or clear that wait.
- Cloud backups are streamed as whole files (owner, 17 November 2026 at 23:16). The trial
  bounds lanes G and J agreed within it are 2 GiB of ciphertext and 4 GiB expanded; linear
  growth reaches the expanded limit at about 15–16 months. The shipped ceiling stays 512 MiB.
- Guests open a venue's shared menu only while it has an active Connected or Hosted trial
  or paid level: “Only with the trial” (owner, 20 November 2026 at 14:13). The menu page
  follows the phone's languages: “we should fix the cloud's menu page to follow the phone
  langs” (owner, 17 November 2026).
- The box registers quietly when you sign in at the start of setup, with no account-only key:
  “I'd like the quiet at the end option, but i think it needs to be earlier, at the start of
  setup, because we need access to address completion and emails during setup” (owner,
  20 November 2026 at 13:11). Remote access still needs a trial or paid level.
- You may remove a venue while its trial or paid period runs. The confirmation says the venue
  is hidden and its connection stopped, but charges continue and Billing still lists it (owner,
  19 November 2026 at 19:23, choosing this over refusing removal).
- Live Google address completion serves “Yes, every registered box”, inside each box's existing
  limit (owner, 21 November 2026 at 10:34). The private launcher still serves one approved box;
  [what is left](backlog/free-services.md).

- The owner approved skipping the Connected or Hosted plan check for the first
  guest-menu venue until production billing is available (3 December 2026).
  [Pilot decision](superpowers/plans/2026-12-03-d676-production-menu-switch.md#settings-cleared-by-the-watcher-at-1504).

- **Repository licence.** The root `LICENSE` is Waitron's Elastic License 2.0 text, without Waitron's separate grants.
  The owner and watcher control the repository's visibility.
- **Fiscal allocation registry.** Retired: Waitron generates time-based codes, and the
  [removal design](superpowers/specs/2026-10-29-remove-fiscal-registry-design.md) records the
  boundary. Migration 038, its dormant tables and stored rows stay unchanged; the
  [registry reference](fiscal-allocation-registry.md) keeps the withdrawn contract. Destructive
  retirement of stored records or shipped migration history needs a separate owner decision.

### CI policy

- The owner closed D69 on 20 October 2026 with "run all when unsure" and accepted
  the wider unresolved-reader fallback. Do not extend the syntax recogniser one
  written form at a time. Precise bindings, generated inputs, directory options,
  parser performance and reading only reached helpers remain optional efficiency
  work; keep the [reader limits](ci-package-readers.md) and conservative fallback.
- The parked `feat/precise-ci-selection` branch remains reference material.
  Rebase it over the six-partition portal allocation before any authorised resumption;
  retain its [design](superpowers/specs/2026-10-14-precise-ci-selection.md) and [plan](superpowers/plans/2026-10-14-precise-ci-selection.md).
- CI owns mandatory package suites (owner, 18 October 2026); run focused checks
  locally and read every exact-head and independent merge job.
- The [nightly full backstop](ci-nightly.md) follows the owner's 4 November decision.
- The owner's target remains at most five minutes per work job and about ten
  minutes per complete run, including setup and queueing; keep the eight-minute
  work-job cap, except twelve for account HTTP (campaign watcher, 25 December 2026).
  Passing local checks do not establish hosted duration or savings.
- Pull requests test only the packages they change: “yes, same rule”; “if code in package
  X changes then run the tests for package X ... and then catch anything else in the
  nightlies.” (owner, recorded 9 November 2026). Omitting the audited root suites was
  approved with “9% is significant, I'd build it as long as it doesn't add fragility.”
  (owner, 9 November 2026 at 22:22): uncertainty runs everything, and an advice failure
  runs the original command.

### Service monitoring

Owner decision, 8 November 2026:

No cost alert until a real cost figure exists: the calculator over committed inputs
cannot see a cost change (about 90% of its USD 18.44/month is one fixed server
charge; 100 times the orders moves it 5.7%). Reopen with measured storage and
request counts priced nightly. If it reopens, the owner's earlier rule (8 November 15:03,
as the watcher relayed it) was an alert and email at 10% or more above the last alert,
including slow creep, with the first measurement saved silently.

## Deployment qualification

**Open.** Qualify each locally checked feature against the selected deployment.
The [table of local checks and limits](backlog/deployment-qualification.md) has the commands.

Start with the isolated restart and refresh check. Keep continuous recovery unavailable
until the [full pairing journey](backlog/deployment-qualification.md#pairing-and-continuous-recovery) passes.
The [local live recovery checks](../packages/backups/test/continuous-recovery.test.ts)
cover selecting a live copy by code, renewing temporary access and switching to
a checked scheduled copy. They also check that the warning clears when a signed
live copy goes from two minutes ahead to one minute ahead.
Before enabling live recovery, rehearse a full restore
in Test Cloud with temporary access that cannot write or delete (A2330).
Check the newest upload time against real storage in that rehearsal. Keep the
[Spain configuration](../deploy/kubernetes/render.test.mjs) off until a backup worker checks scheduled copies and [Billing](backlog/billing.md) applies service changes.
Include [resuming live uploads on the replacement](backlog/venue-registration.md)
with temporary access in that rehearsal.
The older two-restaurant run stops at `scripts/test-local-backups.mjs:523` because it expects `secrets/backup.env` among the unpacked files while Waitron reports sealed recovery data (`apps/server/scripts/cloud-backup-fixture.ts:133–152` at `126e901474`).

Before public deployment, check [gateway limits](backlog/deployment-qualification.md#public-gateway-limits-d191)
under pressure and with real IPv6 traffic.

## Current state

**Only the Spain account portal is deployed:** it has
been publicly reachable at `es.waitron.io` since 7 December 2026, with signup closed and no
customers. Live providers, account email and the other public services remain open. This
file owns Cloud product and platform work; Waitron's backlog owns the on-prem application
and its side of the integration. Start with the [product discussion](product-and-platform.md); the
[launch evidence boundary](launch-evidence.md) separates local proof from what public
exposure still needs.

**Hosted venues (D88, P6/D115).** The owner requires `.local` for venue devices; public menus,
online bookings and orders, and table-QR ordering through Cloud come soon after go-live, not at go-live. The production design is approved, and the hosted
venue is rehearsed locally only. Open: the production runtime, storage, resource and network limits;
moves between workers; the running-backup check and the Test Cloud till sale; recovery time and missing
sales after host loss; a power cut with a sale in flight; and the joint handover formats with Waitron
(A1018). [Hosting state and open checks](backlog/hosted-venues.md).

**Metered gateway (D792).** With up to one second for the proxy to open its socket, the [local metering check](../packages/remote-access/test/gateway-traffic-finish.test.ts) kept the first reading and signed end with a 350 ms socket delay and recorded a gap when the socket never opened.

**Online orders (D761, D792).** In the local [gateway tests](../packages/remote-access/test/public-gate.test.ts),
the gateway refused the 61st collection attempt in ten minutes without an ID from one address and still passed table orders and valid retries.
It also refused the 61st collection price check in a minute from one address and still passed table checks and orders (D770).
Guests who share an address on Wi-Fi or a mobile network share both limits across venues on that gateway. One address can tie up available collection times with unpaid orders. Several can use up the box’s collection price checks. No production trial yet.
The [two-proxy check](../packages/remote-access/test/fixtures/one-address-haproxy.ts) fills two places locally and checks the guest retry card and order retries.
The [operator check](../packages/account-http/test/limit-notices.test.ts) checks the first refusal per gateway and UTC day for each of five limits, including [four request rates](superpowers/plans/2026-12-27-d792-warnings.md).
The unmetered gateway logs exit codes and signals outside planned stops and replacements. During replacement it still reports a proxy killed by SIGKILL.
For those five limits the operator sees only the first restaurant and refusal time each UTC day, without a total or separate messages for other restaurants.
The [socket check](../packages/remote-access/test/traffic-socket.test.ts) warns at 320 of 400 guest connections. The two-proxy check uses smaller limits. The operator check covers separate daily messages for open connections, connection starts and occupancy, without a restaurant name. A sample can miss a short peak or connections on a retiring proxy.
Keep the warnings working when outside staff access is enabled. Today only the guest-only gateway sends them.
[Protection for tills, memory under full load, staff connection limits, address tables and the 240 sends per minute](superpowers/plans/2026-12-27-d792-office-limits.md) remain open.

**Box tunnel (A951).** The two-venue path works in test. Joint reboot, renewal, revocation, offline
sales, signed tunnel provisioning, connected-machine isolation and deployment of the lasting gateway
remain open. Admission stays CLOSED. [State and gates](backlog/hosted-venues.md#box-tunnel-and-staff-certificate-a951).

**Data protection and venue exit (D101).** The owner lets this proceed in cleared slices, on our best
reading of the rules, with a specialist confirming later. The [local owner export](waitron-integration-contract.md#owner-backup-download-d765-local)
covers practice and real venues in account tests. After go-live you can download
practice backups for 30 days. In local English and Spanish browser tests, the selected backup
or database downloads when you confirm your sign-in (D769). If Cloud could not check your
sign-in and you used **Try again**, press Download again after confirming.
Before enabling [recovery by code](superpowers/plans/2026-12-27-d793-live-recovery.md),
release a compatible box and [configure storage, the verifier and recovery keys](authenticated-captures.md#enable-the-local-adapter).
Set `NODE_ENV=production` on both the account server and the backup worker. The local browser test
covers approval and reconnection after a lost reply. In the [local account tests](../packages/account-http/test/venue-service-replacement.test.ts),
you can reopen the link after the same backup passes again, close the recovery and
approve another immediately. D795 checks the restore,
sale, next backup and reconnection after expiry on a box.
Deployment configuration and the joint restore
rehearsal remain open. The Test Cloud rehearsal also covers the 90-day deadline. Before the
deadline, it saves the older of two backups in a browser (D772). Open: support and machine-key controls before a real exit, paid-month cancellation,
the external vault archive format, sealing and deletion, slice 5's production enforcement, and all six
lawyer questions. AI sending and the final destruction step stay disabled.
[Decisions, limits and open work](backlog/data-protection.md).

**Email bounces and complaints (D102).** The [one-host reader](../deploy/one-host/README.md#read-returned-mail-in-paris) is off. Before a second customer, Cloud needs an
approved design for retiring and recovering keys, and must delete each send-attempt record when its time
is up, at the latest December 2029; today the database refuses to delete them. Provider samples,
permissions, live qualification and independent alerts are open. The
[pilot exception](production-email-implementation.md#what-the-owner-allowed) covers one owner.
[Decisions and open work](backlog/email-feedback.md).

Snapshots remain unavailable in the delivered deployment and plan enforcement stays off
until release qualification. Recheck active migration reservations before new database work.

## Outside Dashboard access (A2407)

Keep the production pilot guest-only. The [gateway](../packages/remote-access/src/gateway-cli.ts)
forwards assigned staff addresses in production only with `GATEWAY_PRODUCTION_STAFF=1`.
Before enabling it, check the box’s access switch, outside sign-in and interrupted backup
downloads through the paired gateway. Finish the [D792 till and memory checks](superpowers/plans/2026-12-27-d792-office-limits.md)
before switching staff access on. In a local proxy trial with four restaurants holding 80 staff
connections each, 20 of 400 guests waited over a second. A reload briefly let one restaurant
reach 158 connections across two proxy processes. If an office loses Wi-Fi, silent connections
can count against its allowance for a minute.

The [proxy test](../packages/remote-access/test/fixtures/one-address-haproxy.ts)
checks that one address can open 64 staff connections to one venue and the gateway refuses
the 65th. An IPv6 network shares that allowance across its /64. Each venue has 80 places per proxy process,
so two addresses can fill them. In the unmetered test, a caller within its own allowance
waits for a free place. The proxy closes the connection after about three seconds if none opens.

## Public customer menus (D643)

**Readable venue names (D800).** Build the [one-time address choice](superpowers/plans/2026-12-28-d800-venue-name.md)
before venues print table codes. Local [replacement tests](../packages/backups/test/replacement.test.ts)
check that the new box keeps the printed address, chosen name and custom domain.
The local [certificate tests](../packages/remote-access/test/public-certificates.test.ts)
check that a gateway move waits for the chosen name’s certificate and disabling that
name keeps the printed and custom certificates.
The [menu checks](../packages/remote-access/test/guest-readiness.test.ts) exercise
each address and keep the chosen name after its first successful opening. Local
[account tests](../packages/account-http/test/remote-access.test.ts) cover checking and claiming a name.
[Gateway tests](../packages/remote-access/test/public-gate.test.ts) check a disputed name
against a cached menu. [DNS tests](../packages/remote-access/test/name-records.test.ts)
use a local stand-in. Finish the portal and check [dispute handling](menu-blocks.md#disable-a-disputed-address) before rollout,
then add the reminder approved on 28 December.

Local [gateway checks](../packages/remote-access/test/public-gate.test.ts) cover language-first menu,
ordering and dish links (D801). Upgrade the gateway before Waitron publishes them. D802 checks the offline
**Call** button locally. A2523 still needs to send the collection flag and number from the box.

In the 14 December Test Cloud rehearsals, both original links reached the spare
after a planned move and an emergency takeover, including after the former box
rejoined. The planned reset during the hold and the emergency staff connection
closure need fresh observations. A late confirmation after the former box
returns still needs a same-pair check.
Before switching on Spain's production menus, verify the deployed account can
reach the guest gateway over trusted HTTPS and the live dish link and photo load.
Local D764 checks cover the proxy accepting a withdrawn printed name and the gateway
returning menu and ordering cards until the last signed route expires. A gateway restart loses that
temporary name. D800 checks the chosen name in the gateway's retry list on whole-route withdrawal
and excludes a disputed name and a custom domain. The full proxy check for a chosen name remains open. Production recovery at the original address remains open.
[Menu backlog](backlog/guest-menu.md)

## EU Digital Services Act duties (D731)

Before the first customer, have the terms lawyer confirm [which duties apply](backlog/digital-services-act.md)
and cover them in the terms and operating procedures. The local [menu blocks and reports](menu-blocks.md)
still need deployment, links from the box’s menus, company details, a choice of `CLOUD_CONTACT_EMAIL`,
permission to email beyond the pilot owner and a worker to send those messages (D747).

## Custom domains with one record, and names that follow the venue

All eight slices of the [Cloud plan](superpowers/plans/2026-11-17-custom-domain-one-record.md)
for the [approved design](superpowers/specs/2026-11-17-custom-domain-one-record-design.md)
are built; the [local two-cell proof](local-remote-access.md#run-the-proof) covers them.
**Open:** the [Amazon test Cloud](test-cloud.md#configure-a-separate-https-test-name)'s
real-domain trial still needs a certificate readback and a page load on mobile data;
automatic staff certificate installation on the appliance needs qualification. Waitron owns
taking its staff name from Cloud. The country manifest runs its
local signer with the default container resources. Size the live issuer when wiring
production certificate issuance. Live Let’s Encrypt, Route53, production keys and
multi-gateway coordination remain production gates.

## Venue email from Cloud, sent as the venue's own domain

Every connected venue may send through Cloud (D779). **Open:** change the box's side in Waitron, and the owner's step of switching on real
sending. [What is left](backlog/venue-email.md).
[Check paired and live delivery](backlog/venue-email.md#paired-and-live-delivery-checks) for staff codes, reports,
PDFs and collection orders. Decide the production hourly limits that order notifications and receipts share.
See the [relay contract](transactional-email-relay-contract.md). After the Cloud update, have the box send the verified Dashboard address for password resets and the greeting for staff codes, built-in roles for invitations and cancellation details for corrective collection receipts (D784).
Have the box request each invoice’s language where supported. Add Basque invoice emails.

## Launch platform work, in priority order

Ordered at the owner's request on 2026-10-22. The order follows what stops the first real
venue using a paid service. Each area gets its own design session with the owner, in this
order. Remote access matters most because Waitron's customer-facing features wait on it
(Waitron A951, A1013, A508, A509, A1012).

1. **Production deployment — DESIGNED AND APPROVED (2026-10-22).** The owner approved the
   [design](superpowers/specs/2026-10-22-cloud-production-deployment-design.md) for building and rehearsing
   locally; opening AWS accounts, spending money and production schema changes need a separate go-ahead.
   Open: account and state custody, populated secrets, real service permissions, state and provider
   qualification, database recovery grants, an independent check of the outside checker, and the joint
   handover with Waitron (A1018, D634, A1505). [Detail](backlog/production-deployment.md).
2. **Production monitoring, alerting and the status page — DESIGNED AND APPROVED (2026-10-24).** The owner
   approved the [design](superpowers/specs/2026-10-24-cloud-monitoring-alerting-status-design.md) for building
   and rehearsing locally; the paging, outside-machine and Anthropic accounts, and any spending, need a
   separate go-ahead. The [silent box warning](local-monitoring.md#when-a-box-stops-calling-cloud)
   stays off in production. Owners with no saved preference now qualify for warnings,
   including those whose boxes have been silent for months.
   Before enabling it, check the public readiness address from the monitor's network.
   A working readiness page can miss an outage affecting only box calls. Measure the
   quarter-hour history reads with longer histories, decide how to handle old silences
   and history cleanup, then connect both workers to the switch.
   The local build pages nobody. Open: Waitron's "can trade" check and updater holding a
   version, the triage agent, hosted measurements and targets, live status publication, accounts,
   suppliers and drills. [Detail](backlog/service-monitoring.md#alerting-paging-and-the-status-page).
3. **Billing — DESIGNED AND APPROVED (2026-10-29).** Built and off: slices B, C, D, E and J of the
   [build plan](superpowers/plans/2026-10-29-cloud-billing.md). Billing cannot go live before the Waitron
   company exists to issue invoices, and that billing software needs its own declaración responsable.
   Prices and allowance sizes wait for measurement, except [traffic limits](#remote-access-traffic-limits-per-level-d733)
   and the decided [SMS figures](superpowers/specs/2026-11-07-cloud-venue-sms-gateway-design.md). Live
   accounts, collection, invoices, lapse and resubscription, and hosted enrolment are open.
   [Detail](backlog/billing.md).
4. **Terms, the data processing agreement and service promises.** These are needed before
   the first customer, paid or not, and a lawyer is needed for each, so the questions should
   go out early. The [launch evidence](launch-evidence.md) requires "lawyer-reviewed terms",
   and the D101 design lists six open lawyer questions. Missing: terms of service, the data
   processing agreement with each venue, and the promises Cloud makes about how quickly a
   venue is recovered, how much data a failure can lose, and uptime. The terms must also
   carry the content rules the EU Digital Services Act requires
   ([D731](#eu-digital-services-act-duties-d731)).
6. **Support and the operator console.** The owner approved the
   [D609 design](superpowers/specs/2026-11-07-cloud-operator-console-support-design.md) on 8 November 2026.
   Local rehearsals cover sending reports, voting and anonymous comments. The
   [test command](local-monitoring.md#inspect-staff-problem-reports) lists automatic codes across
   versions. [New code notices](box-error-reports.md#new-codes) queue for both environments.
   Production reads still need approval, an audited country route and command support. Open: Waitron's feature form, production automatic
   receipts and private bug status, operator access, privacy, retention and erasure rules, and a mail
   route for operator notices. Settle comment retention and erasure before enabling comments beyond the
   disposable demo. [Detail](backlog/operator-console.md).

Production email (D102: bounces and complaints) is already tracked and is not repeated here.

## Remote-access traffic limits per level (D733)

The owner, 15 December 2026: "we should introduce the limits now so the customer knows about
it and we can enforce it". Each paid level gets a monthly remote-access traffic limit. The
price list and the terms (launch item 4) state it from launch, and Cloud enforces it. For
traffic, this replaces the billing design's plan to set allowances only once venues are live
(§3 and §11).

Amazon bills every byte that leaves its network: replies to guests and staff, and requests
forwarded down the WireGuard link to the box ($0.09 per GB in Spain for the first 10 TB a
month; incoming bytes are free). A bot the public challenge stops costs only the challenge
page, but staff passthrough traffic is not inspected.

Still to design with the owner: the limit for each level, what a venue sees as it nears and
reaches it, and what stops at the limit (public pages, staff access, or both). Reaching it
never touches selling on the box (the billing design's first anti-goal).

## First working milestone

**Open; the combined milestone is local evidence only.** Repeat the venue connection,
remote access, backup, replacement and gateway checks against the selected deployment
before launch. Live providers, deployment and secret custody, database recovery,
final-write handover and automatic appliance setup remain open; see the
[milestone requirements and remaining qualification](backlog/first-milestone.md).

## Translate all: approved design, implementation still open

Keep translation off until the remaining Cloud, joint Waitron and release checks,
owner-only quality trials after 2026-11-02, and commercial and production decisions
are complete; preserve the approved cap, admission, consent and paging rules in the
[translation requirements and open work](backlog/translation.md).
The separately scoped [owner's demo-menu trial](../packages/translation/README.md#try-the-owners-demo-menu)
still needs the server-only key, its live provider result and the joint Waitron handoff;
ordinary-client refusal and public privacy, supplier and release work remain open.

## Initial focus

**Open; local building only.** Launch first in Spain on AWS and keep routine customer
journeys self-service. Qualify remote access, replacement recovery, hostnames, cell
movement and outage behaviour against the [requirements and deliberate limits](backlog/initial-focus.md).

## Cloud signup and business moves

[Qualify Turnstile and operator warnings](backlog/identity-and-organisations.md#signup-checks-and-operator-warnings)
before enabling them. Repeat the [Stockholm setup](superpowers/plans/2026-11-21-cloud-setup-qualification.md#stockholm-result-21-november-2026)
on a released Waitron box, including setup services.
Confirm the rule for tax numbers when a venue reconnects under a new owner. Moving
one business by itself and filing a new tax number when you own several organisations
remain open.

## Free services for open-source Waitron

Cloud accounts can try address suggestions and email without a subscription
on Test Cloud. Finish the connected-box address and email checks, and
qualify provider terms, quotas, allowances and abuse limits before production.
[Free services backlog](backlog/free-services.md).

## Decisions in progress

**Open; individual decisions and qualification gates still apply.** Keep the customer,
staff-access, residency, cell, provider, package, usage, Waitron-boundary, server-lifecycle
and recovery choices together in the [decision table](backlog/decisions-in-progress.md).
The table preserves the agreed direction and identifies what still needs a decision,
implementation or production evidence.

## Platform work to scope

- **LAN test Cloud with free and paid organisations.** The fixed project is
  `waitron-cloud-test`; protected Waitron containers are never adopted, and the existing
  Waitron venue is quarantined: use disposable venues and leave its containers and data alone.
  See [open test deployment and release-driver qualifications](backlog/test-cloud.md).

- **Operating cost.** The complete bill remains unknown: missing prices, minimums and blank
  inputs stay named gaps, and neither a priced subtotal nor a passing command means a
  complete or provider-validated budget. See [remaining costs and rehearsal investigations](backlog/operating-cost.md).

- **Shared packages (D579).** Review each new UI and signing release against the
  [release guide](shared-ui-release.md) before adopting it. [Current pins](backlog/shared-ui.md).
- **Identity and organisations.** Local signup, box and delayed email recovery, passkeys, authenticator
  controls, account sessions, pairing approval and encrypted transactional mail are
  implemented. Sign-in, sign-up, password reset and owner recovery use the shared password eye. The
  [browser cases](../apps/portal/test/red-line-browser.test.ts) check reset and owner recovery in both
  languages at 390 pixels with doubled text. Production ingress, email and key qualification, password screening
  operations, retention, platform/support permissions and legacy-account recovery
  remain open. See [requirements, remaining work and deliberate limits](backlog/identity-and-organisations.md),
  including the email-region decision and the boundaries of local browser evidence.
- **Subscriptions and billing.** The Connected trial chooser and test-only saved cards work for configured
  synthetic accounts. Paid-plan choices and tax details, cancellation, account closure, supplier
  qualification and production billing remain open. See [launch item 3](#launch-platform-work-in-priority-order)
  and [the detail](backlog/billing.md#portal-pages-and-test-payments).
- **Venue and node registration.** Qualify the installed-box sign-in with the released
  Waitron client. Setup can sign in to Cloud during Prepare; qualify that, sign-up and the setup
  services on a released Waitron box. A box's sign-in request lasts one hour, and the
  page returns to the box by itself when it ends (D773). An account's first passkey or app
  connects the box without a second sign-in, and an app's key can last 15 minutes. Still open: on the
  live machine, update the account service, then set `pendingLifetimeMs` to 900000. Without the passkey, the password and the
  emailed code connect it, with a recovery code if any is unused; with an app, the password and
  the app's code or a recovery code. The box's link opens
  `/connect-box`, where a new owner connects with one email and one password. This is proved by browser
  tests against a local Cloud, not with a released Waitron box.
  Planned handover, diagnostics, retention, key provisioning
  and rotation, deployment qualification and production activation remain open.
  Qualify continuous writer withdrawal/rebinding together with the pairing continuous restart journey.
  Check [shared addresses and replacement boxes](backlog/venue-registration.md#shared-addresses-and-replacement-boxes)
  and keep the A1018 retirement adapter separate.
- **Provisioning and placement.** The [Spain rehearsal](backlog/production-deployment.md#provisioning-and-placement)
  passed its three machine stops, two of them on a retry; a staff HTTPS reset after recovery is still
  unexplained. Open: live permission enforcement, production provider identity, capacity, the expiry
  drill, weekly automation, release waves, repeatable resource creation, customer movement and
  promises about portal outages.
- **Spain pilot and independent countries (P3 / D112-S).** The [one-host setup](../deploy/one-host/README.md)
  passed a local rehearsal of sign-up, pairing and password reset. The live portal has no customers.
  Open before the pilot: the owner's
  [live email step](production-email-implementation.md#what-the-live-step-needs) at Amazon Paris,
  a real snapshot upload and restore across go-live, the menu switch and a public guest check, and
  switching on the nightly backup with one real restore from Paris. Once backups and restaurant email both
  work for a practice box, Waitron's setup can use the sentence "Waitron Cloud can keep backups off the
  box and send the restaurant's emails." **The live portal certificate
  ends on 7 March 2027** unless automatic renewal is switched on. [Every open step](backlog/spain-pilot.md).
- **Repair actions and Cloud controller (P4).** C39's fact feed, real executors, hosted handover and
  regional failover are open; local rehearsal authorises no provider operation, spending, deployment or
  live mail. [Detail](backlog/production-deployment.md#repair-actions-and-cloud-controller-p4).
- **Provider integration.** Storage, compute, email, notifications, jobs, keys and
  telemetry, with AWS and Google implementations where needed. The local SeaweedFS contract
  and the [Stockholm AWS sandbox rehearsal](aws-storage-rehearsal.md) pass. New S3 buckets need
  explicit SSE-C enablement for the existing stream format. Before enabling live copies, prove that Waitron
  renews temporary credentials and resumes the same copy after an ordinary restart. Repeat the deployment
  qualification in Spain and separately for Google; production custody, credential
  delivery and renewal, web identity, the recovery journey, retention, monitoring and activation
  remain open. The Stockholm rehearsal makes no claim about Spain or a production deployment. The
  [MinIO prototype results](https://github.com/clintongormley/waitron/blob/830cf71fe854c7aa0b0d8c95078d3fe49ca05a10/docs/research/2026-09-16-sqlite-failover-prototype.md)
  are historical evidence.
- **Operations.** Local status, deployment, database recovery and schema-upgrade
  rehearsals are implemented. Production deployment, provider-native recovery,
  recovery objectives, portal resilience and operator controls remain open;
  see [the requirements and deliberate limits](backlog/operations.md).
- **Self-service journeys.** Define completion and failure paths for setup, account
  and billing changes, diagnostics, restore and cancellation. Verify customers can
  complete routine flows without staff, including recovery from interrupted operations.
  Give exceptional failures useful diagnostics for investigation under the support policy.
  Account sessions, passkeys and a redacted installation diagnostic are self-service already.
- **Service monitoring.** Check representative operations from outside the affected
  cell; track errors, response times, queued work, backup freshness and capacity.
  Production observation, phone delivery, recovery targets and C39 plan/build approval
  remain open; see [the requirements and deliberate limits](backlog/service-monitoring.md).
  See [the cost-alert decision](#service-monitoring).
- **Usage metering.** The server keeps totals off the owner pages. Local totals cover snapshot storage and transfer, installation
  operations, monitoring probes and administrative alerts. Production deployment,
  monitoring and additional service units remain open; define costs, allowances and
  outage policy before using totals for billing. See [scope and remaining work](backlog/usage-metering.md).
- **Data lifecycle.** Local backup capture, retention, verification and recovery are
  implemented. The [operator command](authenticated-captures.md#assign-storage-to-a-real-venue)
  uses an existing bucket. The local file restore used in-memory object storage.
  Supply backup settings to the deployed account server and check the scheduled
  upload against the provider before enabling it. Production custody, release
  qualification, provider isolation, capacity and lifecycle policies remain open.
  The production worker requires a [private disk](backup-verifier-containment.md#prepare-a-customer-worker). Raising the 512 MiB
  ceiling still needs year-sized recovery. The earlier LAN checker, from Waitron
  `71daa2410a`, verified a small Spanish archive. Fiscal verification still needs qualification in the deployed
  service. [Box identity](backlog/data-lifecycle.md#cloud-backup-box-identity-d451) (D451) is unqualified: keep
  snapshots unavailable and deployment enforcement off until its gates pass.
  See [the requirements and deliberate limits](backlog/data-lifecycle.md).
- **Backups from before a box was replaced (D782).** Nothing to build now (watcher, 26 December 2026).
  - For the day an empty box may join an existing restaurant: keep the old box's last good backup 30 days, and
    email the owners at once, 7 days before and 1 day before it is deleted, with the date and the download link.
    Delete nothing if no email was sent. The owner, 26 December 2026 at 12:49: "Send emails to the customer saying the the
    download will be deleted on day X and that they should download it before then." It cannot happen today,
    because Cloud registers an empty box as a new restaurant and the old one keeps its last backup.
  - A box restored from an older copy loses Cloud's newer copies on their ordinary dates, with no warning.

## CI and test failures without a known cause

**Open.** When one of these recurs, start from its record: keep the original assertions, deadlines,
ownership rules and cleanup checks, capture the diagnostics it names, and reproduce the cause before
you change anything. A passing rerun repairs nothing.

| Area | What is unexplained |
| --- | --- |
| Tests on PostgreSQL | [Migration setup timeouts](backlog/worker-scheduling.md#migration-setup-timeout-remains-unexplained-d530) on registration shards 1, 2, 3 and 5 (D530), the [operations scale test](backlog/ci-failures.md#operations-scale-test-timeout), and [local handles, capacity and fixture timing](backlog/package-ci-runtime.md#other-fixture-causes-still-unknown). |
| Email in tests | Missing [portal and account reset emails, and two five-second Mailpit sends](backlog/mail-capture.md), and the [portal journey failure](backlog/mail-capture.md#portal-journey-failure-at-journeytestts68). |
| Portal browser tests | [First signed-in screen](backlog/portal-session-startup.md), [recovery, remote-name, passkey and sign-out waits](backlog/portal-panel-waits.md) (D530), [lost replies and consent waits](backlog/portal-lost-reply-ordering.md), and [email-proof confirmation and sign-in](backlog/identity-and-organisations.md#shared-action-proof-email-confirmation-in-ci). A new sign-out timeout needs priority root-cause work. |
| Remote browser journeys | [Reconnect and socket resets](backlog/browser-reconnect.md) (D201, D373) and [remote fixture startup](backlog/ci-failures.md#remote-fixture-startup). |
| Translation | [Launcher startup, which keeps recurring](backlog/translation-startup.md) (D574) and the [worker disconnect case](backlog/translation.md#unexplained-test-failures). |
| Backup verifier | [Fixture builds and image inspection](backlog/verifier-build.md) (D312, D636), [child cleanup](backlog/verifier-build.md#bound-verifier-test-failure-cleanup-d530) (D462), the memory-refusal flag (D335) and [older timing failures](backlog/data-lifecycle.md). |
| Test storage server | [Ports, sockets, admin startup and archive downloads](backlog/storage-cache-fixture.md) (D441, D499, D530-4, D575) and [startup readiness](backlog/storage-authority-timeout.md) (D212). On a new archive download failure in healthy CI, check whether longer pauses between attempts would help (D585). |
| Service proofs | [Restart readiness and the 330-second limit](backlog/ci-failures.md#service-proof-failure-diagnostics-d530). |
| Cost rehearsal: replay | [Ownership](backlog/isolated-replay-ownership.md) (D294) and [altered results](backlog/isolated-replay-result-boundary.md) (D297), [listener shutdown](backlog/cost-conformance-fixtures.md#admin-listener-shutdown-and-paced-replay-d581) (D581), and [refusals by stage](backlog/operating-cost.md#unexplained-rehearsal-refusals), including deletion (D344, D351). |
| Cost rehearsal: Litestream | [Interruptions, late uploads and late lists at stop](backlog/cost-stack-replication.md) (D152, D352, D391, D393) and [transport close and result assembly](backlog/cost-conformance-fixtures.md#litestream-conformance-transport-close-refusal-d141) (D141, D513, G474). |
| Cost rehearsal: setup | [Image pulls](backlog/cost-image-acquisition.md) (D135, D137), [source installs](backlog/cost-setup-timeout.md) (D131), [archive downloads](backlog/cost-conformance-fixtures.md#fixture-archive-download-retries-d311) (D311) and [Mailpit startup](backlog/ci-failures.md#cloud-cost-mailpit-fixture-startup). |
| CI machinery | [pnpm setup and nested installs](backlog/ci-pnpm-setup.md) (D154, D530), [cache uploads](backlog/ci-cache-saving.md#historical-upload-transport-cause-d507) (D507), [GitHub's job records](backlog/ci-job-record-publication.md) (D573, D586), [browser download sources](backlog/linux-download-supervision.md) (D126) and [the registration slowdown](backlog/package-ci-runtime.md#what-remains-unexplained). |
| Everything else | [Single observations and the closed sweep](backlog/ci-failures.md). |

The [closed review campaign](backlog/retrospective-reviews.md) (D535) lists what the reviewed test
fixtures still do not check.

## CI time and maintenance

- **Unnecessary CI work (D613).** The
  [9 November report](ci-proof-selection.md#remaining-ci-work-measured-on-9-november-2026-d613)
  closes the accepted measurement. **Open:** measure the first root cut's hosted job-minute saving on a
  healthy natural eligible PR, review the retained receipt fallback and weekly cost-check policy, and
  sample infrastructure and cost-input PRs as they arrive naturally; no measurement-only reruns.
  Agree the pairing boundary if a [registration package split](backlog/package-ci-runtime.md#allocate-work-by-elapsed-file-time)
  becomes necessary.
- **Job time budgets.** Qualify package and whole-run duration against the
  [owner's targets](#ci-policy), and [healthy cache-miss runs](backlog/ci-cache-saving.md#cache-miss-job-budget-qualification-d507)
  for the definitions sampled only on hits (D507). Keep measuring portal jobs against five minutes even with the 12-minute limit (D792). Portal and registration jobs still pass
  [five minutes](backlog/ci-cache-saving.md#portal-shard-job-budget-d546-qualification) (D546). For a recurring account HTTP slowdown, check the
  [measured allocation](ci-package-selection.md#keep-slow-files-apart).
- **Browser setup.** Hosted browser qualification still owns removal of the retained
  apt-only setup. Qualify changed [browser sources and Linux supervision](backlog/linux-download-supervision.md#browser-source-qualification-still-open),
  preserving signature checks, waits and cleanup. Record D614's first natural proof-only PR hosted selection.
- **Worker shutdown (D459).** Qualify later signing queries, provider calls and receipt writes,
  silent PostgreSQL connections and first-time relay key creation on a writable Kubernetes mount.
  [What is measured and what is left](backlog/worker-scheduling.md#worker-shutdown-during-polling-and-error-reporting-d459).

## Initial services and future candidates

**Open; local implementations do not approve production enablement.** Remote access
and backups are the initial paid services; other services retain their individual
design, integration and launch gates. Read the [service requirements and future
candidates](backlog/service-candidates.md) for the full table, including the owner’s
rota, comparison and supplier-service decisions.

## Items transferred from Waitron

The source is [Waitron's backlog at `830cf71fe854`](https://github.com/clintongormley/waitron/blob/830cf71fe854c7aa0b0d8c95078d3fe49ca05a10/docs/backlog.md).
Its section titled "The cloud primary" mixed cloud services with core SQLite work.
The [ownership map](documentation-ownership.md) records what remains in Waitron.

- **Cloud provisioning and trial onboarding.** Own the service that creates a
  customer's resources and supplies configuration and credentials to Waitron, plus
  the hosted trial entry path. The local integration contract is mapped and proved;
  provider provisioning, the paid lifecycle and the hosted trial remain open.
- **Cloud-only redundancy.** Implement and qualify the approved failure and recovery
  direction through P6/D115 and P7. The [reconciled Cloud hosting design](superpowers/specs/2026-10-21-cloud-hosted-venue-design.md)
  uses the owner-selected cold recovery shape and the revised A1018 controlled or
  explicit emergency handover where selected ([its terms](backlog/production-deployment.md)). Human shutdown declarations do not prove an isolated M1 stopped.
  A running follower needs separate future approval. The old managed-Postgres framing
  is historical; Waitron targets SQLite and Litestream.
- **Promoted cloud generation and current pointer.** The local proof follows a signed
  `current.json` generation through Waitron's cold restore. It does not activate the
  replacement or prove that the replacement begins streaming a new generation. Add
  that promotion proof to the production handover and activation work.
  Cloud now [passes the signed list of boxes after a confirmed Live restore](waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks)
  to the old box. Sending the list and stopping sales after verifying it belong to Waitron A2550.
- **Remote support.** On-prem SSH support is a candidate capability requiring
  explicit customer approval for a specific server and limited period, separately
  from cloud data access. Scope the connection mechanism, server permissions, audit,
  early revocation and termination of active sessions on expiry. The
  [maintenance discussion](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/specs/2026-09-11-box-maintenance-and-remote-support.md)
  remains an unapproved implementation proposal and also covers local OS maintenance.
- **Managed devices.** Android Management API enrolment is a cloud candidate.
  Device hardware, kiosk behaviour and the local operating-system image remain
  Waitron work.
- **Archive and hosting advice.** Review the cloud assumptions in Waitron's advisor
  questions and the historical storage document's section 8a before a fiscal archive
  design. Do not treat migrated legal conclusions as a current assessment.

Waitron retains the SQLite storage change, safe promotion and rejoin behaviour,
on-prem mirrors, fiscal filing recovery, offline log growth, local credentials,
box image networking and the end-to-end selling proof. These cloud entries do not
declare those core prerequisites implemented.

## A way forward after every refusal (D254)

The [self-service refusal audit](refusal-self-service-audit.md) traces current
English/Spanish portal messages, public pages and account emails to their server
causes; most rows are delivered and it records their limits. Authentication, recovery, tenant
permissions and fiscal changes keep their full review and owner gates. Still open, each a
separate small change with tests first:

- R2: concurrent background passkey list reads are unqualified.
- R3: the box button to set aside an unreadable reconnection request belongs to Waitron.
- R5: customer plan, setup and restart controls and membership changes need real product
  paths.
- R8: same-account membership and business creation during connection.
- R9: private forwarding evidence ([approved plan](superpowers/plans/2026-10-26-private-forwarding-causes.md),
  [guide](local-monitoring.md#private-gateway-forwarding-collection)) needs container mounts,
  primary-only reads and P1 country backup integration qualified; reporting stays disabled in
  deployments.
- R10: other browser engines, screen readers, production timing and other historical
  page/script versions are unqualified. An older script can leave static advice visible while
  checking, and a mixed rollout can keep previous advice until reload.
- R11: owner-facing repair controls, appliance certificate delivery, production certificate
  delivery and live provider activation.

**"Server" in English on the recovery page.** Many of its sentences still say "replacement server", "old server" or "restored server"
where Waitron says "box"; others already say "box" (D780). The menu translation consent also says "your server". The Spanish keeps «servidor».
