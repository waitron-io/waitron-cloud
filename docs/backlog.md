# Waitron Cloud backlog

## Disposable test slots and repository runners (D592)

One controller on NEW owns the only job ledger and hands CI jobs to two machines, NEW and BENCH (A1479).
The [controller guide](../deploy/disposable-tests/README.md) owns its behaviour and limits. Keep contributor
approval and the accepted public-repository limits.

**Open:** measure GitHub usage against D852’s target of under 3,800 requests per login in a busy hour,
check that waiting server-labelled `changes` jobs start before tests and that long scans still fill free places,
verify that the separate 4,000-request hold publishes zero capacity, qualify the hosted-routing window, dashboard shards 5–6 and full browser coverage; watch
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
  outside the template's allowed type and length. A code is digits and a time is a time.
  The exception is a staff member’s reason for declining a booking, up to 200 characters
  of plain text (30 December 2026, booking design, picture 19).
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
- You may remove a venue while its trial or paid period runs. The confirmation says what
  stops (owner, 19 November 2026 at 19:23, choosing this over refusing removal). It says that
  charges continue only for a venue that is paid for, or will be when its trial ends
  (owner, 30 December 2026 at 11:35).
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

Start with the isolated restart and refresh check, then rehearse a full live restore in Test Cloud (A2330).
Before you enable continuous recovery, give practice and Live separate backup
folders and check that restoring Live cannot replay practice writes. Go live keeps
the venue ID, which Waitron uses for the folder (`apps/server/src/cloud-stream.ts:50`).
Continuous recovery stays unavailable until the
[full pairing journey](backlog/deployment-qualification.md#pairing-and-continuous-recovery) passes.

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

**Account portal (D813, D820, D834).** The [sign-up](../apps/portal/test/journey.test.ts) and
[box connection](../apps/portal/test/connect-password-browser.test.ts) checks cover the initial
service alert language. [Sent reports](../apps/portal/test/sent-reports-browser.test.ts) opens
from More in one press. [Venue details](../apps/portal/test/backup-list-browser.test.ts) hides the internal venue ID.
The local [wording check](../apps/portal/test/locale.test.ts)
checks English and Spanish portal text for the retired terms “organisation” and “restaurant”.
The [Business browser test](../apps/portal/test/account-businesses-browser.test.ts)
checks the business name and tax ID, the country in **Add business** and the entries
you keep if registration fails. The [keyboard checks](../apps/portal/test/venue-fit-browser.test.ts)
cover skipping the menu and adding a business with Enter without choosing a group.
The [Account API checks](../packages/account-http/test/account-businesses.test.ts)
cover exact retries across groups and registration during an offer.
The [pairing checks](../packages/account-http/test/pairing.test.ts) cover
adding a business through **Add business**, setup or automatic Go live during
a transfer. The sender keeps the new business when the recipient accepts.
The pairing tests also finish two setups for one tax ID in either order and
retry a refused setup after the owner cancels the offer.
The [transfer](../packages/registration/test/owner-transfer.test.ts),
[billing](../packages/account-http/test/billing-account.test.ts) and pairing checks
cover duplicate tax IDs at acceptance, on billing edits and during provisional setup.
[Box recovery](../packages/registration/test/owner-recovery.test.ts) restores your
current memberships across businesses once you enrol again.
The [upgrade check](../packages/registration/test/owner-transfer.test.ts) covers
refusing shared groups before enforcing one business per group.
The [handover checks](../apps/portal/test/owner-transfer-browser.test.ts) cover naming
the business in the offer. The local [Activity history test](../apps/portal/test/staff-history-browser.test.ts)
checks the venue or business name and who acted in each entry. The local
[venue list tests](../apps/portal/test/account-pages-browser.test.ts) cover grouping
by business, showing the worst problem first and giving one next step per venue. The local
[guest address check](../packages/account-http/test/installations.test.ts)
distinguishes a timeout after opening from a switched-off menu. The venue
page shows **Guest menu off** for a front-page 404 at the current address.
Venue details show **Configured** once a scheduled backup exists during setup.
The local
[backup list](../apps/portal/test/backup-list-browser.test.ts) shows check results in
English and Spanish and says when the recovery time is unknown. Live backup is still
off for real venues (D779). Check its failure warning there when the service
becomes available.

**Account portal pages (D814).** The account opens on your venue, or on the list when you have several.
A venue shows its connection, remote access, live backup and backups in one card. Backups,
Remote access and Venue email have their own addresses. You manage email under **More** → **Venue email**.
The [address tests](../apps/portal/test/remote-address-browser.test.ts) check that switching to Remote access
while Cloud checks your email domain leaves your typing alone. The [venue menu test](../apps/portal/test/venue-menu-browser.test.ts)
checks that you see the section name on the page and in the browser tab while the venue list loads.
Remove shows the venue name once the list arrives. The [sign-in test](../apps/portal/test/return-after-sign-in-browser.test.ts)
checks that Backups, Remote access and Venue email reopen on the same venue after sign-in.
Choose **Business** or **Businesses** in the menu. Open **Account settings** from the person button.
The [Business page test](../apps/portal/test/account-pages-browser.test.ts) checks that you see the
selected business’s tax number and venue link after a reload. An unknown ID opens the list.
The same test checks that closing **Add business** discards your entries and Enter saves them.
With several businesses, you add another from the **Businesses** list. With one, you use
**Add business** below its cards.
Open the business you want to hand over and choose **Transfer business** under its tax ID.
You see its name and venues before you confirm. Your other businesses stay with you. Both transfer windows explain that
acceptance clears venue email settings and removes the payment method and the choice of paid plan.
You can check the deadline of an offer you sent and cancel it on **Business** or **Businesses**.
Open **Past transfers** there to see earlier offers, even after you transfer your last business.
The [Connect test](../apps/portal/test/pairing-no-business-browser.test.ts) opens that window from **Connect**.

- In [Account settings](../apps/portal/test/account-pages-browser.test.ts), switch between
  **Sign-in** and **Email alerts** with the arrow keys. The window fills the screen on a phone.
  The [sign-in test](../apps/portal/test/return-after-sign-in-browser.test.ts) checks that you return
  to the alerts tab after signing in at `/account/settings/alerts`.
  Choose **View** beside **Signed-in devices** to see your active sign-ins. The
  [device count](../packages/identity/src/sessions.ts#L152) includes each sign-in separately,
  even when you use two browsers on the same device.
- You can [copy the record name and target](../apps/portal/test/remote-hostname-enter-browser.test.ts)
  before you apply a domain change. The [address checks](../apps/portal/test/remote-address-browser.test.ts)
  cover copying the current link and an older address that Cloud has yet to open.
  The [status checks](../apps/portal/test/forwarding-causes-browser.test.ts) cover the reason beside
  **Not working** and when it disappears.
  If you stopped sharing your menu through Cloud, you can [share it again](../apps/portal/test/guest-menu-browser.test.ts).
  A [block by Waitron](../apps/portal/test/menu-block-browser.test.ts) still shows the notice without that button.
  The [guest address checks](../apps/portal/test/remote-real-venue-browser.test.ts) cover
  returning to the Waitron address before choosing another domain on the guest panel.
  The [Choose name window](../apps/portal/test/remote-address-browser.test.ts) lets you check the full
  address and go back to edit it before you commit to a permanent name.
  On the guest panel, [Use your own domain](../apps/portal/test/remote-real-venue-browser.test.ts)
  opens a window with the record to add, even when you cannot choose a Waitron name.
  **Back** keeps the address for editing.
  **Continue** and **Check and use** wait while Cloud refreshes the venue list.
  If you can only remove an existing staff domain, **Stop using** names it and asks you to confirm.
  On test venues where you can change the staff address, you can
  [open the local network help with Enter and close it with Space](../apps/portal/test/remote-changeable-names-browser.test.ts).
  For either address, [Stop using](../apps/portal/test/remote-real-venue-browser.test.ts) names
  the active domain. You can cancel or confirm the return to the Waitron address.
  Choose Staff or Guests before opening **Use your own domain**. The window warns
  about the local network only when you change the staff address.

Open, from the
[design](superpowers/specs/2026-12-28-portal-layout-design.md):

- Cloud still checks the staff address of a venue in Preparation, though nobody there can use it. A failed
  check keeps the venue at **Setting up**, shows under **Venue details** and sends the alert email.
- Reloading the sign-in page, or leaving it for sign-up or a password reset, loses the page you opened
  and ends on the first page. Signing in from another tab leaves the first tab on the sign-in page.
  Back after signing in shows the sign-in page once.

**Hosted venues (D88, P6/D115).** The owner requires `.local` for venue devices; public menus,
online bookings and orders, and table-QR ordering through Cloud come soon after go-live, not at go-live. The production design is approved, and the hosted
venue is rehearsed locally only. Open: the production runtime, storage, resource and network limits;
moves between workers; the running-backup check and the Test Cloud till sale; recovery time and missing
sales after host loss; a power cut with a sale in flight; and the joint handover formats with Waitron
(A1018). [Hosting state and open checks](backlog/hosted-venues.md).

**Online booking (D826).** The [guest gateway](waitron-integration-contract.md#online-booking-version-1)
passes booking requests in local tests with a stand-in box, including a booking's key when a guest
asks for days and times. The box pages,
live booking email and a check together before launch remain open. Booking is included at no extra charge in the trial and paid plans.

**Gateway limits, warnings and staff access (D761, D792, D827, A2407).** Built and tried locally, with no production
trial. Guests who share an address share its ordering limits across venues, and one address can tie up the free
collection times with unpaid orders. Keep the production pilot guest-only: finish the
[till and memory checks](superpowers/plans/2026-12-27-d792-office-limits.md) and check the
box's access switch, outside sign-in and interrupted backup downloads through the paired gateway before switching on
outside staff access. The limit warnings must work there too; today only the guest-only gateway sends them. [Limits, warnings and open checks](backlog/gateway-limits.md).

**Box tunnel (A951, A2581).** The two-venue path works in test, and connected Go live passed
[local rehearsals](waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks), which read storage directly
and did not start a restored box. Keep it off until a released Waitron box supports it. Before enabling it:

- Require zero rows from the [practice billing check](../deploy/one-host/README.md#take-a-preparation-venue-live).
- Check the deployed gateway and a restore on a released box.
- Cover a switch that Cloud never accepts after Live opens. The owner must be able to finish it after practice
  and its key are gone, and Cloud must retire the old registration and show the Live box. An offline label
  alone leaves the owner looking at the practice registration (`packages/registration/src/pairing.ts:241–247`,
  `apps/portal/src/installation-screen.ts:18–23`).

Joint reboot, renewal, revocation, offline sales, signed tunnel provisioning, connected-machine isolation and
deployment of the lasting gateway remain open. Admission stays CLOSED.
[State and gates](backlog/hosted-venues.md#box-tunnel-and-staff-certificate-a951).

**Data protection and venue exit (D101).** The owner lets this proceed in cleared slices, on our best
reading of the rules, with a specialist confirming later. Local tests cover the owner's
download, and approval and reconnection in [recovery by code](superpowers/plans/2026-12-27-d793-live-recovery.md); a
disposable Test Cloud rehearsal covers the 90-day deadline. Before enabling recovery by code, release a compatible box and
finish the [settings on both servers](backlog/data-protection.md#owner-download-and-recovery-by-code-d765-d769-d793). Open: deployment configuration and the joint restore rehearsal, support and machine-key controls
before a real exit, paid-month cancellation, the external vault archive format, sealing and deletion, slice 5's
production enforcement, and all six lawyer questions. AI sending and the final destruction step stay disabled.
[Decisions, limits and open work](backlog/data-protection.md).

**Email bounces and complaints (D102).** The [one-host reader](../deploy/one-host/README.md#read-returned-mail-in-paris) is off. Before a second customer, Cloud needs an
approved design for retiring and recovering keys, and must delete each send-attempt record when its time
is up, at the latest December 2029; today the database refuses to delete them. Provider samples,
permissions, live qualification and independent alerts are open. The
[pilot exception](production-email-implementation.md#what-the-owner-allowed) covers one owner.
[Decisions and open work](backlog/email-feedback.md).

Snapshots remain unavailable in the delivered deployment and plan enforcement stays off
until release qualification. Recheck active migration reservations before new database work.

## Public customer menus (D643)

**Before rollout:** check [dispute handling](menu-blocks.md#disable-a-disputed-address) for chosen names (D800) and follow the
[upgrade order](#upgrade-cloud-before-boxes-run-a-newer-waitron). Before switching on Spain's production menus,
verify that the deployed account can reach the guest gateway over trusted HTTPS and that the live dish link and photo load.
Handover checks, the full proxy check for a chosen name, production recovery at the original address,
and the Test Cloud rehearsal and switch-on of box moves (A1818) also remain open. [Menu backlog](backlog/guest-menu.md)

## Upgrade Cloud before boxes run a newer Waitron

Each line names what Cloud needs before a box runs that Waitron change.

| Waitron | Cloud first |
| --- | --- |
| A2677 monthly hours reminders | Upgrade the mail workers, then the API, to accept [links to the closing month](transactional-email-relay-contract.md#paid-venue-notices-in-test-cloud). Until both are live, boxes send `/hours` through Cloud. |
| [#7592](https://github.com/clintongormley/waitron/pull/7592): language-first links, collection flag and phone number | A gateway with D801 ([#1819](https://github.com/waitron-io/waitron-cloud/pull/1819)) and D802 ([#1820](https://github.com/waitron-io/waitron-cloud/pull/1820)) |
| [#7575](https://github.com/clintongormley/waitron/pull/7575): grouped temporary passwords and login codes | The mail workers, then the API, with [A2407 login codes](transactional-email-relay-contract.md#proposed-wire-exchange). Check the full reset on a test box and test Cloud before release |
| [#7569](https://github.com/clintongormley/waitron/pull/7569): linked password resets, greetings, built-in roles, refund details and invoice languages | The mail workers, then the API, at `c38938115` or later. Clock emails without a staff name also need [#1881](https://github.com/waitron-io/waitron-cloud/pull/1881) |
| [#7557](https://github.com/clintongormley/waitron/pull/7557): every connected venue may send | [#1797](https://github.com/waitron-io/waitron-cloud/pull/1797), test and production alike |
| [#7595](https://github.com/clintongormley/waitron/pull/7595): the restored box's signed list, before the first Live box | [#1823](https://github.com/waitron-io/waitron-cloud/pull/1823) |

Once every box sends grouped passwords and queued resets have drained, remove six-digit support for forgotten
passwords. Keep six digits for invitations, login, PIN recovery and email changes.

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

Every connected venue may send through Cloud (D779), after the [upgrade](#upgrade-cloud-before-boxes-run-a-newer-waitron).
**Open:** the owner's step of switching on real sending,
[paired and live delivery checks](backlog/venue-email.md#paired-and-live-delivery-checks), and the production hourly
limits that booking emails, order notifications and receipts share. Check the seven
[booking messages](transactional-email-relay-contract.md#booking-emails) with a paired box.
Open a private link in a browser set to a different language and check that
the booking opens in the language of the email, including Valencian (`ca-ES-valencia`).
Real booking mail waits for D102. [What is left](backlog/venue-email.md) ·
[relay contract](transactional-email-relay-contract.md)

Add Basque invoice emails (D784).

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
   separate go-ahead. The [silent box warning](backlog/service-monitoring.md#silent-box-warning) is part of the one-host email profile. The operator still needs to check recipients and start it on the live machine.
   The local build pages nobody. Open: Waitron's "can trade" check and updater holding a
   version, the triage agent, hosted measurements and targets, live status publication, accounts,
   suppliers and drills. [Detail](backlog/service-monitoring.md#alerting-paging-and-the-status-page).
3. **Billing — DESIGNED AND APPROVED (2026-10-29).** Built and off: slices B, C, D, E and J of the
   [build plan](superpowers/plans/2026-10-29-cloud-billing.md). Billing cannot go live before the Waitron
   company exists to issue invoices, and that billing software needs its own declaración responsable.
   Prices and allowance sizes wait for measurement, except [traffic limits](#remote-access-traffic-limits-per-level-d733)
   and the decided [SMS figures](superpowers/specs/2026-11-07-cloud-venue-sms-gateway-design.md). Live
   accounts, collection, invoices, lapse and resubscription, and hosted enrolment are open.
   The [Billing page](superpowers/plans/2026-12-30-d825-billing.md) stays limited to listed
   test accounts. The API supplies the last free day after a trial ends
   (`packages/account-http/test/billing-account.test.ts`, expired trials).
   The [method route tests](../packages/account-http/test/billing-method-routes.test.ts)
   cover a direct debit confirmed after signing back in and refusal for a replacement owner.
   The [first payment test](../packages/account-http/test/billing-start.test.ts) checks an
   immediate refusal and one four days after service began. The [portal tests](../apps/portal/test/billing-steps-browser.test.ts)
   check both messages in English and Spanish.
   The same API test file checks Cancel and Keep during the first debit and at a
   second venue that joined the paid month for free. It also checks that a pending card blocks Cancel
   and a refusal leaves the free days intact. The portal tests cover Back, Cancel and
   one-press Keep, including a lost cancellation reply and a refusal that leaves the venue named
   in the question. The card journey continues through Cancel, Keep and a second Cancel.
   After the cancellation takes effect the page shows the plan’s last day. The API test
   processes the cancellation manually. Automatic endings remain open.
   Keep live card payments off. The portal’s [form policy](../packages/account-http/src/portal.ts)
   does not list real banks’ confirmation addresses. The test form follows the
   [documented 202 response](https://developer.sumup.com/api/checkouts/process)
   as reported by the watcher on 31 December at 21:08. A real response and bank
   return still need checking. Check whether SumUp repeats the bank step when
   you close the window. Without it you can only refresh until the payment ends.
   The [local card test](../packages/account-http/test/billing-method-client.test.ts)
   checks the customer flag and return address against a substitute.
   Before live charging, implement [scheduled deletion](backlog/data-protection.md)
   and check that a returning venue can start again after deletion.
   When plans take effect, the customer gateway must use one shared check to require an active trial or paid plan for guest menus, online ordering and booking.
   [Detail](backlog/billing.md).
4. **Terms, the data processing agreement and service promises.** These are needed before
   the first customer, paid or not, and a lawyer is needed for each, so the questions should
   go out early. The [launch evidence](launch-evidence.md) requires "lawyer-reviewed terms",
   and the D101 design lists six open lawyer questions. Missing: terms of service, the data
   processing agreement with each venue, and the promises Cloud makes about how quickly a
   venue is recovered, how much data a failure can lose, and uptime. The terms must also
   carry the content rules the EU Digital Services Act requires
   ([D731](#eu-digital-services-act-duties-d731)).
   Ask the privacy adviser to review the [draft menu translation notice](cloud-processing-annexes.md) against the [retention rules](../packages/translation/README.md#spending-and-retained-text). Check how to explain that each agreement records all three possible providers even though the page names none.
6. **Support and the operator console.** The owner approved the
   [D609 design](superpowers/specs/2026-11-07-cloud-operator-console-support-design.md) on 8 November 2026.
   Sending reports, voting and anonymous comments work in local rehearsals.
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

Still to design with the owner: the limit for each level, what a venue sees as it nears and reaches it, and what
stops at the limit. Reaching it never touches selling on the box (the billing design's first anti-goal).
[What the traffic costs](backlog/billing.md#remote-access-traffic-limits-d733).

## First working milestone

**Open; the combined milestone is local evidence only.** Repeat the venue connection,
remote access, backup, replacement and gateway checks against the selected deployment
before launch. Live providers, deployment and secret custody, database recovery,
final-write handover and automatic appliance setup remain open; see the
[milestone requirements and remaining qualification](backlog/first-milestone.md).

## Translate all: approved design, implementation still open

Before using [version 2 jobs](waitron-integration-contract.md#translate-all-version-1),
connect Waitron and run the owner's
quality and cost trial for descriptions, repeats and main-language improvements.

Keep translation off until the remaining Cloud, joint Waitron and release checks,
owner-only quality trials after 2026-11-02, and commercial and production decisions
are complete; preserve the approved cap, admission, consent and paging rules in the
[translation requirements and open work](backlog/translation.md).
The [manual interruption check](local-pairing.md#prove-translation-survives-interruptions)
uses a local stand-in for the translator. It does not assess translation quality.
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
Confirm the rule for tax numbers when a venue reconnects under a new owner. Filing
a new tax number when you own several organisations remains open.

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
  implemented. Production ingress, email and key qualification, password screening
  operations, retention, platform/support permissions and legacy-account recovery
  remain open. See [requirements, remaining work and deliberate limits](backlog/identity-and-organisations.md),
  including the email-region decision and the boundaries of local browser evidence.
- **Cloud identity checks still on the page (D812).** Move these to the verification
  step when each flow changes. Sign-in protection during enrolment keeps its own page.

  | Where | Action |
  | --- | --- |
  | Operator | Propose or decide a change |
  | Operator venues | Switch a venue, enable paid email or hide a request or comment |
  | Enrolment | Add the first passkey or authenticator |

- **Subscriptions and billing.** Listed test accounts can start a Connected trial
  and see its last free day, including after it ends. The [browser checks](../apps/portal/test/billing-browser.test.ts)
  cover trial dates and prices. The [payment checks](../apps/portal/test/billing-methods-browser.test.ts)
  cover hidden controls without a price. With a paid test venue, the [method checks](../apps/portal/test/billing-steps-browser.test.ts)
  cover changing cards and returning from direct debit setup with simulated providers.
  The [tax checks](../apps/portal/test/billing-tax-details-browser.test.ts) cover editing saved details.
  The [local Start checks](../packages/account-http/test/billing-start.test.ts) cover paying for the month after a trial, keeping the free days on refusal and rejecting a changed price.
  Start and method changes work in local tests. Renewal and lapse also run only locally. The local portal checks cover Cancel and Keep during the first debit and Cancel during a trial. Account closure, supplier
  qualification and production billing remain open. See [launch item 3](#launch-platform-work-in-priority-order)
  and [the detail](backlog/billing.md#portal-pages-and-test-payments).
- **Venue and node registration.** The sign-in of a new box is proved by browser tests against a local Cloud, not
  with a released Waitron box (D773). Open: qualify it, sign-up and the setup services on a released box; on the live
  machine, update the account service, then set `pendingLifetimeMs` to 900000; rehearsing and switching on box moves, diagnostics, retention,
  key provisioning and rotation, deployment qualification and production activation. Qualify continuous writer
  withdrawal and rebinding together with the pairing continuous restart journey, and keep the A1018 retirement adapter
  separate. [Detail](backlog/venue-registration.md)
- **Provisioning and placement.** The [Spain rehearsal](backlog/production-deployment.md#provisioning-and-placement)
  passed its three machine stops, two of them on a retry; a staff HTTPS reset after recovery is still
  unexplained. Open: live permission enforcement, production provider identity, capacity, the expiry
  drill, weekly automation, release waves, repeatable resource creation, customer movement and
  promises about portal outages.
- **Spain pilot and independent countries (P3 / D112-S).** The [one-host setup](../deploy/one-host/README.md)
  passed a local rehearsal of sign-up, pairing and password reset. The live portal has no customers.
  Connected Go live stays off until its [checks](#current-state) are done.
  [Practice billing](backlog/billing.md) needs automatic settlement before it opens to customers.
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
- **Provider integration.** The local storage contract and the [Stockholm sandbox rehearsal](aws-storage-rehearsal.md)
  pass; neither says anything about Spain or a production deployment. Open: repeat the qualification in Spain and
  separately for Google; production custody, credential delivery and renewal, web identity, the recovery journey,
  retention, monitoring and activation. Before enabling live copies, prove that Waitron renews temporary credentials and
  resumes the same copy after an ordinary restart.
  [Detail](backlog/operations.md#provider-integration)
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
- **Data lifecycle.** Local backup capture, retention, verification and recovery are implemented. Before enabling
  scheduled uploads, supply backup settings to the deployed account server and check an upload against the provider. Open:
  production custody,
  release qualification, provider isolation, capacity, lifecycle policies and fiscal verification in the deployed service.
  Keep [weekly and monthly copying](backlog/data-lifecycle.md#weekly-and-monthly-copies-a2330) off until its checks are done
  and the owner approves weekly backups.
  Raising the 512 MiB ceiling still needs year-sized recovery. Box identity (D451) is unqualified.
  [Requirements and limits](backlog/data-lifecycle.md)
- **Backups from before a box was replaced (D782).** Nothing to build now (watcher, 26 December 2026). The owner's
  [decision for the day it can happen](backlog/data-lifecycle.md#backups-from-before-a-box-was-replaced-d782) is kept.

## CI and test failures without a known cause

**Open.** When one of these recurs, start from its record: keep the original assertions, deadlines,
ownership rules and cleanup checks, capture the diagnostics it names, and reproduce the cause before
you change anything. A passing rerun repairs nothing.

| Area | What is unexplained |
| --- | --- |
| Tests on PostgreSQL | [Migration setup timeouts](backlog/worker-scheduling.md#migration-setup-timeout-remains-unexplained-d530) on registration shards 1, 2, 3 and 5 (D530), the [operations scale test](backlog/ci-failures.md#operations-scale-test-timeout), and [local handles, capacity and fixture timing](backlog/package-ci-runtime.md#other-fixture-causes-still-unknown). |
| Email in tests | Missing [portal and account reset emails, and two five-second Mailpit sends](backlog/mail-capture.md), and the [portal journey failure](backlog/mail-capture.md#portal-journey-failure-at-journeytestts68). |
| Authenticator browser test | The Spanish dark desktop case in `authenticator-browser.test.ts` exceeded 120 seconds on #1835. The cause remains open. If it recurs, check the last stage logged, including which cleanup step finished. |
| Portal browser tests | [First signed-in screen](backlog/portal-session-startup.md), [recovery, remote-name, passkey and sign-out waits](backlog/portal-panel-waits.md) (D530), [lost replies and consent waits](backlog/portal-lost-reply-ordering.md), and [email-proof confirmation and sign-in](backlog/identity-and-organisations.md#shared-action-proof-email-confirmation-in-ci). A new sign-out timeout needs priority root-cause work. For a password change, distinguish a missing session read from a repeated password request that gets 401. See the lost-reply cases in `apps/portal/test/account-security-browser.test.ts`. |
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
  [five minutes](backlog/ci-cache-saving.md#portal-shard-job-budget-d546-qualification) (D546). [`monitoring.test.ts` alone](backlog/package-ci-runtime.md#allocate-work-by-elapsed-file-time) sets the longest expected registration job; split it if that job keeps exceeding five minutes. For a recurring account HTTP slowdown, check the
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

Cloud provisioning and trial onboarding, Cloud-only redundancy, the current-generation pointer, remote support, managed
devices and archive advice came from [Waitron's backlog](https://github.com/clintongormley/waitron/blob/830cf71fe854c7aa0b0d8c95078d3fe49ca05a10/docs/backlog.md).
All are open, and none declares Waitron's own prerequisites implemented. Remote support is an unapproved
proposal, and each use would need the customer's explicit approval for one server and a limited period. A running follower
needs separate future approval. [Each item and its limits](backlog/from-waitron.md)

## A way forward after every refusal (D254)

Most rows of the [refusal audit](refusal-self-service-audit.md) are delivered, and it records their limits. The
[points still open](backlog/refusals.md) (R5, R8, R9, R10 and R11) are separate small changes with tests first.
Authentication, recovery, tenant permissions and fiscal changes keep their full review and owner gates.
