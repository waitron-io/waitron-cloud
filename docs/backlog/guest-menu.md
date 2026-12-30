# Guest-menu delivery and online ordering

On 24 November 2026 the [customer-menu design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan) chose live delivery from the serving box with HTTP caching. This replaces the offline-copy decision below for customer menus. Follow the [Cloud build plan](../superpowers/plans/2026-11-25-d643-public-customer-menu.md) for the live gate and hosted-copy retirement.

## Hosted copy retirement

Waitron stopped the sender in [#4266](https://github.com/clintongormley/waitron/pull/4266). Cloud migration 098 removes the saved pages and keeps existing venue blocks. The old `/m/<venue>` address retires before the [paired phone rehearsal](../superpowers/plans/2026-11-25-d643-public-customer-menu.md#pr-1c-pair-and-enable). Use the [test Cloud guide](../test-cloud-service-controls.md) for the live block control.

## Handover and the Spain guest check

The 14 December paired [planned handover](../superpowers/plans/2026-12-02-d684-menu-handover.md)
restored the original guest and staff addresses on the spare over trusted HTTPS.
The guest probe saw 18 failures between successful replies 183 seconds apart.
Both links still reached the spare after the former box was wiped and rejoined.
The 5 December early-reset refusal evidence still stands. The 14 December probe
missed the hold when the spare's local certificate changed, so the planned reset during the hold needs a fresh
observation. A late confirmation
after the former box returns still needs a same-pair check.

The 14 December [emergency takeover](../test-cloud-service-controls.md#rehearse-the-public-links-after-an-emergency-takeover)
restored both original links on the nominated spare. The former box stepped
down after reading the signed chart over its separate Cloud connection, and both
links kept working on the spare after the former box rejoined. The guest probe
saw 20 HTTP 503 replies between confirmed successes 67.406 seconds apart. A
cached guest response arrived while the route changed. The staff probe
reconnected during the run, so closure of one continuously held connection needs
a fresh observation. The separate emergency switch defaults to off. Recovery at
the same address in production still needs qualification.

The production pilot switches default to off. Before switching on Spain's
production menus, qualify the production box, worker and gateway together.
Check that the deployed account can reach the guest gateway over trusted HTTPS
and that the live dish link and preview photo load while staff access stays closed.
That check uses one box paired through Prepare and the ordinary menu settings.
Once it passes, remove the three pilot settings together: `CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID`,
`CLOUD_PRODUCTION_TUNNEL_CELL_ID` and `CLOUD_NAMED_TEST_BOX_INSTALLATION_ID`. [Pilot switches](../waitron-integration-contract.md#live-guest-menu-controls) ·
[Live guest check](../test-cloud-service-controls.md#check-the-public-menu-as-a-guest)

## Links, withdrawn names and the Call button (D764, D800, D801, D802)

Local [gateway checks](../../packages/remote-access/test/public-gate.test.ts) cover language-first menu,
ordering and dish links (D801) and the offline **Call** button (D802). Waitron sends the
links, the collection flag and the collection number since [#7592](https://github.com/clintongormley/waitron/pull/7592).
Upgrade the gateway to a version with both D801 and D802 before a connected box runs it.

Local D764 checks cover the proxy accepting a withdrawn printed name and the gateway
returning menu and ordering cards until the last signed route expires. A gateway restart loses that
temporary name. D800 checks the chosen name in the gateway's retry list on whole-route withdrawal
and excludes a disputed name and a custom domain. The full proxy check for a chosen name remains open.

## Live ordering

[Waitron A509](https://github.com/clintongormley/waitron/blob/main/docs/backlog/till.md#a509-online-ordering-for-collection-at-the-counter) owns online ordering. The 13 November 2026 design expected a stored read-only fallback for menus. The 24 November customer-menu design above supersedes that choice.

The owner’s 13 November direction still applies: “Online ordering requires forwarding cloud requests to the server.”
The [ordering contract](../waitron-integration-contract.md#online-ordering-version-1) (D751, cleared by the watcher on 22 December 2026) gives ordering its own
allowances, apart from the menu’s, and does not use the browser check. Cloud’s half, in
`packages/remote-access`, is built except for SumUp’s [notification](../waitron-integration-contract.md#sumups-notification). Built are the
pages and reads; the sends, which let a guest’s phone order, change and pay; and the
[page with the venue’s phone number](../waitron-integration-contract.md#when-the-box-cannot-be-reached).
No box may offer ordering until its venue’s gateway runs the sends, nor hold an order for staff to approve (A2360) until
it runs the two paths for [a waiting order](../waitron-integration-contract.md#an-order-that-waits-for-staff). The menu’s
own allowance is 1,200 a minute (D746). The load test with 60 phones at one address, run so far only against a stand-in box, and SumUp’s first real notification come before a customer uses it.
Before a second customer, settle the [known limits](../waitron-integration-contract.md#limits): one outsider can keep a venue’s guests
from reading their orders, a few can delay new ones, and one with two addresses can close every venue’s menu and
ordering while they keep it up. The tills are not affected. The same list has two limits of waiting for a place. Settle one more by then: after a box is replaced,
an order whose answer was lost can be taken twice. After the first venue’s first weeks, look again at a
[table link kept from an earlier visit](../waitron-integration-contract.md#the-visitors-pass).
