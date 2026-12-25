# Spain pilot and independent countries (P3, D112-S)

The
[Replacement P3](../superpowers/plans/2026-10-22-cloud-global-country-split.md)
leaves public hosting beyond the Spain account portal, DNS/certificate delivery and
provider qualification open.
The [one-host account setup](../../deploy/one-host/README.md) covers local
HTTPS and signed pairing, an email worker, and signup limited to one invited
address. On 22 December 2026 an invited owner signed up, paired a Waitron
server run from source and reset a password on this stack in a local rehearsal with a captured mailbox. The Spain pilot
still needs the owner to do the [live email step](../production-email-implementation.md#what-the-live-step-needs)
at Amazon Paris (the code accepts it),
a real snapshot upload and restore across [go-live](../../deploy/one-host/README.md#take-a-preparation-venue-live)
before `CLOUD_PREPARATION_GO_LIVE` is turned on,
a Waitron release that reads [`wentLive`](../waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks), also before that setting is turned on,
the guest-only tunnel and menu switch qualified on the Spain deployment,
a public guest check on the production setup, and the open backup steps below.
Also open on the live machine: update the account service, then set `pendingLifetimeMs` to 900000
([why in that order](../authenticator-app.md#configure-a-local-account-worker)).
The whole stack fitted a local virtual machine of the pilot machine's size (2 GB) on 22 and 23 December 2026,
with about 1,000 MB to spare. With one address flooding the menu, the portal just missed its speed target.
Still open: confirm the speed from the pilot machine's own processor figures.
On 22 December 2026 the [menu gateway and certificate worker](../../deploy/one-host/README.md#add-the-guest-menu)
served real Waitron boxes in a local rehearsal, and one venue kept its menu address
at go-live. It used stand-ins for AWS, Let's Encrypt, the tax agency check and the Waitron release.
The [deployed check](../test-cloud-service-controls.md#check-the-public-menu-as-a-guest) uses the ordinary
settings. The D713 named-box exception goes, with the other pilot settings, once it passes.
[D716](../superpowers/plans/2026-12-11-d716-one-cloud-venues.md) still needs
the matching Waitron release that reads the Cloud demo expiry before opening
demo signup.
The ordinary customer menu path assigns new addresses from the production DNS
zone. Preparation boxes can publish verified snapshots and recover them on a
replacement box in the local rehearsal. The local go-live checks cover signed
owner-approved pairing, recovery of a lost completion reply and the first real
backup reservation. Go-live keeps the printed menu address and assigns the
new staff address in the production zone in the local rehearsal. The deployed
gateway check, a go-live with an unmodified Waitron release, and a paired snapshot
upload and restore remain open.

Before a second customer: after a venue goes live, its menu stays down at least until our
operator [switches the gateway](../../deploy/one-host/README.md#change-cell-turn-the-menu-off-or-restore-the-database)
by hand, and nothing tells the operator. For the pilot the owner does that step themselves.

Before opening demo menus, reuse tunnel addresses freed by expired demos and
retire their public DNS records. Keep ordinary customer admission off while
the gateway and demo onboarding checks are open.
The billing slice will add free promotions for preparation and real venues.
The [nightly backup](../database-recovery.md#nightly-backup-to-madrid-and-paris) and a restore of
its Paris copy passed a local rehearsal on 22 December 2026, with a local folder in place of
Amazon. A second rehearsal that day reopened a paired box's guest menu at its printed address, with
the machine's public address kept. If that address changes, boxes with
[Waitron #6884](https://github.com/clintongormley/waitron/pull/6884) find the new one by themselves; on an earlier version,
[restart the box or turn remote access off and on](../database-recovery.md#open-traffic). Still open: switch-on, one
real restore from Paris, one night skipped on purpose to see the alert, a tested repair for a box
paired after the backup, a list of deletions kept outside the database to repeat after a restore,
and moving the machine's Amazon address.
[Automatic renewal of the portal's certificate](../../deploy/one-host/README.md#renew-the-certificate)
passed a local rehearsal on 22 December 2026. Switch-on is open, so the live certificate still
ends on 7 March 2027. The [outside monitor](../../deploy/outside-monitor/README.md) can email the
operator once at 21 days or fewer left. Its host gets this when the installer is run again.
The [D116 local rehearsal](../database-recovery.md#latest-local-one-host-run)
restored a pending pairing in a fresh database and observed the outage on the test host.
Rebuilding Spain in Paris, monitoring from a second EU provider and amending
the D101 data rule remain open.
The worldwide deployment request has local coverage. When booking the live
rehearsal, ask the owner to approve a dedicated GitHub App installed only on
waitron-cloud, its repository Actions write grant, protection for the reviewed
and request branches, and one live synthetic dispatch.
No country customer/venue copies or country operator authority belong worldwide.
D608 owns the one-owner rule and swap-owner function. P7 owns wider outside monitoring.
Provider operations, deployment, spending and live email retain separate authority gates.
