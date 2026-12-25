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
- A venue's own mail server always sends its email (owner, 2026-11-21). Without one,
  the free scope covers account emails, including PIN recovery codes, and staff notices,
  including a manager replacing a PIN. The paid scope covers every venue email, from its
  own domain or a Waitron address. The venue decides what to do about bounces. [Detail](backlog/venue-email.md).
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

**Open.** These features passed local checks only. Qualify each against the selected deployment;
the [table of local checks and limits](backlog/deployment-qualification.md) has the commands.

- **Installation:** server permissions, local confirmation and live delivery.
- **Pairing:** the same three, plus the combined continuous-recovery journey through its final
  source restart and refresh. Keep that service unavailable until then. The next slice starts
  with an isolated restart/refresh diagnostic. Local Chromium checks cover changing the
  business on the same request after the owner sees a mismatch (D764). Going live has its
  own business check and still gives the general refusal for a wrong business. An owner who
  chose the right business is told when the venue is already live, for a test box or a second
  go-live request (D773).
- **Alert preferences:** server authority, deployed browser integration and production mail delivery.
- **Translation consent:** server authority, deployed browser integration and
  [translation release checks](backlog/translation.md#translation-consent-deployment-qualification).
- **Diagnostic download:** server redaction, genuine browser downloads and production-network behaviour.
- **Usage:** server authority and [production metering](backlog/usage-metering.md#usage-deployment-qualification)
  before you use totals for billing or enforcement.
- **Backup catalogue:** server permissions, deployed browser integration, computer sleep and genuine
  restore or recovery.
- **Recovery:** server permissions and genuine restore or recovery. The client checks give no
  activation authority or proof that the old server has stopped.
- **Remote hostname save:** live DNS and certificate issuance, browser integration and deployment, then
  reboot, renewal, revocation, offline sales, connected-machine isolation and
  [moves between name suffixes](backlog/deployment-qualification.md#remote-hostname-save). Production
  installation refusal remains in place.
- **Remote status and DNS preview:** live DNS, certificate issuance, browser integration and deployment.
- **Public browser check:** the supported browsers and production networks, before public exposure.
- **Public gateway (D191):** fairness for customers sharing addresses, admission when all 4,096 source
  buckets are full, limits across gateways, HAProxy table pressure and a check with real IPv6 traffic, before public
  deployment. See [the gateway limits](backlog/deployment-qualification.md#public-gateway-limits-d191).

## Current state

Accounts, sign-in and recovery, pairing, remote access, backups with verified restores,
monitoring, email, guest menus, translation, handover and the test-only billing pages are
built and exercised by local or test-Cloud checks. The portal has Account, Venues, Remote
access and, for eligible accounts, Billing. In the local build, use the sidebar or the phone
Menu to switch pages. In Venues, choose a restaurant to check its box and remote access.
Open More for details and the actions available to your account. Owners can download a file by date
under Backups, Older backups or Preparation backups
([browser checks](../apps/portal/test/backup-browser.test.ts)).
Open Your account to change language or sign out
([browser checks](../apps/portal/test/account-pages-browser.test.ts)).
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

**Online orders (D761).** In the local [gateway tests](../packages/remote-access/test/public-gate.test.ts),
the gateway refused the 21st collection attempt without an ID from one address and still passed table orders and valid retries.
It also refused the 61st collection price check in a minute from one address and still passed table checks and orders (D770).
Guests who share an address on Wi-Fi or a mobile network share both limits across venues on that gateway. Several addresses can still fill slots or use up the box's collection price checks. No production trial yet.

**Box tunnel (A951).** The two-venue path works in test. Joint reboot, renewal, revocation, offline
sales, signed tunnel provisioning, connected-machine isolation and deployment of the lasting gateway
remain open. Admission stays CLOSED. [State and gates](backlog/hosted-venues.md#box-tunnel-and-staff-certificate-a951).

**Data protection and venue exit (D101).** The owner lets this proceed in cleared slices, on our best
reading of the rules, with a specialist confirming later. The [local owner export](waitron-integration-contract.md#owner-backup-download-d765-local)
covers practice and real venues in account tests. After go-live you can download
practice backups for 30 days. In local English and Spanish browser tests, the selected backup
or database downloads when you confirm your sign-in (D769). If Cloud could not check your
sign-in and you used **Try again**, press Download again after confirming.
Deployment configuration and the joint restore
rehearsal remain open. The Test Cloud rehearsal also covers the 90-day deadline. Before the
deadline, it saves a backup from **Older backups** in a browser (D772). Open: support and machine-key controls before a real exit, paid-month cancellation,
the external vault archive format, sealing and deletion, slice 5's production enforcement, and all six
lawyer questions. AI sending and the final destruction step stay disabled.
[Decisions, limits and open work](backlog/data-protection.md).

**Email bounces and complaints (D102).** Built locally and off. Before a second customer, Cloud needs an
approved design for retiring and recovering keys, and must delete each send-attempt record when its time
is up, at the latest December 2029; today the database refuses to delete them. Provider samples,
permissions, live qualification and independent alerts are open. The
[pilot exception](production-email-implementation.md#what-the-owner-allowed) covers one owner.
[Decisions and open work](backlog/email-feedback.md).

Snapshots remain unavailable in the delivered deployment and plan enforcement stays off
until release qualification. Recheck active migration reservations before new database work.

## Public customer menus (D643)

In the 14 December Test Cloud rehearsals, both original links reached the spare
after a planned move and an emergency takeover, including after the former box
rejoined. The planned reset during the hold and the emergency staff connection
closure need fresh observations. A late confirmation after the former box
returns still needs a same-pair check.
Before switching on Spain's production menus, verify the deployed account can
reach the guest gateway over trusted HTTPS and the live dish link and photo load.
Local D764 checks cover the proxy accepting a withdrawn printed name and the gateway
returning menu and ordering cards until the last signed route expires. A gateway restart loses that
temporary name. Custom addresses are outside this check. Production recovery at the original address remains open.
[Menu backlog](backlog/guest-menu.md)

## EU Digital Services Act duties (D731)

The Digital Services Act covers Cloud: backups and hosted or demo venues count as hosting, and
public pages passing through Cloud count as caching. Before the first customer, Cloud needs
published contact points for authorities and customers, content rules in its terms, a form
anyone can use to report illegal content, a written reason sent with every block or suspension,
and procedures for official orders and threats to life. Small providers are exempt from the
yearly reports and the online-platform duties. The classification is our reading; the terms
lawyer confirms it. [Detail](backlog/digital-services-act.md).

The command that blocks a venue's menus is built and tested locally, but not deployed. It records the
reasons and emails them to the owner, and the portal shows them. [Its guide](menu-blocks.md) covers
official orders and danger to life. The report and contact pages and their server are built and
tested locally: what was typed is emailed to the contact address, and the person who reported gets a
receipt. Still open: the links to the report page on the box's menus, the choice of `CLOUD_CONTACT_EMAIL`,
the company's details, permission to send real email to people other than the pilot's owner, and a
deployed worker to send the emails (D747).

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

Check live Amazon delivery with PDFs up to 1 MiB and open them in mail apps.
With a local mail server, `pnpm --dir packages/registration exec node --test test/relay-ses-smtp.test.ts`
received matching PDFs for an invoice, a correction and a receipt through the SES sender.
The daily report arrived with totals and a dated link, without a file.

The relay reports permanent recipient refusal in message status. Verify the
protected report download and repeat the paired delivery checks. With Waitron A2010,
check that staff can use the emailed invitation digits to choose a first PIN on a
paired till or set a password on the Dashboard. Check the time zone on each code’s expiry time.
Check that the digits from the two recovery emails work in **Forgot PIN?** on the till and in the **Password** field on the Dashboard sign-in screen.
Qualify live invitation delivery, feedback, retry, shared signing and key rotation. Production mail still needs notice
delivery, processor terms and the
[paid mail cleanup option enabled in the country render](history-cleanup.md#paid-venue-mail).
Cloud can send a collection order’s receipt with its link, and its “order ready” email. Local Mailpit tests cover both; check them with a paired Waitron box on Test Cloud.
The production mail limits are undecided; “order ready” emails share the monthly allowance, the bounce pause, the hourly limit per recipient and the queue’s size with receipts, so they can stop receipts too.
Add invoice emails in Catalan, Valencian, Galician and Basque, then switch the box to the matching template.
[Venue email backlog](backlog/venue-email.md).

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
   separate go-ahead. The local build pages nobody. Open: Waitron's "can trade" check and updater holding a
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
   Local rehearsals cover sending reports, voting and anonymous comments. Open: Waitron's feature form, production automatic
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

Qualify and enable Turnstile for public sign-up, password-reset and code email, reports and contact messages. The account
service and both test launchers support opt-in configuration. Deployments continue
to use the existing email confirmation and connection, mailbox and domain limits
until keys are set. Qualify the live widget with the portal's content security and
referrer policies, record supplier and cookie evidence, and wire the keys and outbound
HTTPS in Kubernetes before enabling it. Complete the evidence placeholders and have a
lawyer review the [draft browser-check privacy notice](cloud-processing-annexes.md#4-onward-processing-and-supplier-changes)
before publishing it. High sign-up volume writes
one operator warning to the account log each UTC day. Local tests delivered the
warning to a configured operator over SMTP, including the Amazon SES delivery path
with a local relay. The hosted pilot keeps these notices in its local inbox and
sets the operator account only in action-demo mode. No deployment emails this
warning today. Spain still needs an approved mail route, live SES qualification
and `CLOUD_OPERATOR_ACCOUNT_ID` wiring in Kubernetes.

The [Stockholm rehearsal](superpowers/plans/2026-11-21-cloud-setup-qualification.md#stockholm-result-21-november-2026)
covered sign-in after Admin and return to the original tab on a synthetic box.
Qualify the same setup on the released Waitron box, including the setup services.
Confirm the rule for tax numbers when a venue reconnects under a new owner. Moving
one business by itself and filing a new tax number when you own several organisations
remain open.

## Free services for open-source Waitron

Cloud accounts can try address suggestions and staff email without a subscription
in the test pilot. Finish the connected-box address and staff email checks, and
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
  implemented. Production ingress, email and key qualification, password screening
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
  the app's code or a recovery code. A first sign-in with one email
  and one password is still to build: Cloud can email its code, check it and take the password, but no
  page uses it.
  Planned handover, diagnostics, retention, key provisioning
  and rotation, deployment qualification and production activation remain open.
  Qualify continuous writer withdrawal/rebinding together with the pairing continuous
  restart journey. An owner can approve a new box in place of one still registered,
  and it keeps the guest and staff addresses; this is proved locally only.
  On shared Wi-Fi, address limits can still block backups, relay, translation,
  billing display, error reports, tunnel setup, staff certificates, address lookup,
  owner recovery and handovers. A known box ID can exhaust the preliminary checks
  for contact too. Keep installation IDs out of guest pages, headers and replies.
  Slow uploads on other paths can still occupy all eight account requests and delay contact.
  See [D758](superpowers/plans/2026-12-23-d758-box-allowance.md).
  Planned and emergency moves to a spare still work on Test Cloud only. The A1018
  retirement adapter remains separate. See [the requirements and deliberate limits](backlog/venue-registration.md).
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
  switching on the nightly backup with one real restore from Paris. **The live portal certificate
  ends on 7 March 2027** unless automatic renewal is switched on. [Every open step](backlog/spain-pilot.md).
- **Repair actions and Cloud controller (P4).** C39's fact feed, real executors, hosted handover and
  regional failover are open; local rehearsal authorises no provider operation, spending, deployment or
  live mail. [Detail](backlog/production-deployment.md#repair-actions-and-cloud-controller-p4).
- **Provider integration.** Storage, compute, email, notifications, jobs, keys and
  telemetry, with AWS and Google implementations where needed. The local SeaweedFS contract
  and the [Stockholm AWS sandbox rehearsal](aws-storage-rehearsal.md) pass. New S3 buckets need
  explicit SSE-C enablement for the existing stream format. Cloud must extend its
  managed-stream credential contract to carry and renew session tokens, coordinated
  with Waitron, before using assumed roles through that adapter. Repeat the deployment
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
  The venue-level test worker can use bounded disk scratch. Raising the 512 MiB
  ceiling still needs year-sized recovery. The earlier LAN checker, from Waitron
  `71daa2410a`, verified a small Spanish archive. Fiscal verification still needs qualification in the deployed
  service. [Box identity](backlog/data-lifecycle.md#cloud-backup-box-identity-d451) (D451) is unqualified: keep
  snapshots unavailable and deployment enforcement off until its gates pass.
  See [the requirements and deliberate limits](backlog/data-lifecycle.md).

## CI and test failures without a known cause

**Open.** When one of these recurs, start from its record: keep the original assertions, deadlines,
ownership rules and cleanup checks, capture the diagnostics it names, and reproduce the cause before
you change anything. A passing rerun repairs nothing.

| Area | What is unexplained |
| --- | --- |
| Tests on PostgreSQL | [Migration setup timeouts](backlog/worker-scheduling.md#migration-setup-timeout-remains-unexplained-d530) on registration shards 1, 2, 3 and 5 (D530), the [operations scale test](backlog/ci-failures.md#operations-scale-test-timeout), and [local handles, capacity and fixture timing](backlog/package-ci-runtime.md#other-fixture-causes-still-unknown). |
| Email in tests | Missing [portal and account reset emails, and two five-second Mailpit sends](backlog/mail-capture.md). |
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
  for the definitions sampled only on hits (D507). Portal and registration jobs still pass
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

- **Historical cost fixtures.** Their `venue.location` and
  `provisioned.locationId` inputs match the pinned Waitron releases.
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
