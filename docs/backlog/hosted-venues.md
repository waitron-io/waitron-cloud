# Hosted venues and the box tunnel

## Hosting (D88, P6/D115)

The owner requires `.local` for venue devices and public menus, online
bookings and orders, and table-QR ordering with the Cloud step soon after go-live, not
go-live itself. The [hosting design](../superpowers/specs/2026-10-21-cloud-hosted-venue-design.md),
[conditional outline](../superpowers/plans/2026-10-21-cloud-hosted-venue-design.md) and the
[public access/A951 contract](../waitron-integration-contract.md#public-access-and-a951-proposed)
record the scope. D88's duplicate design-approval gate is closed: the approved production
design settles per-venue gVisor runtimes on shared machines, country cells, cold recovery,
Spain/Paris, per-action automation, per-cell releases and quiet-hour moves. The owner's
24 October decisions put accounts, sign-in and recovery in-country with one owner per
customer per country, no invitations or manager accounts. D112-S's 16 November direction
keeps countries independent, including billing and customer email; worldwide is limited to
a small admin passkey console for health and deploy starts plus the apex/Spain redirect,
with no country customer data or operator authority. A future owner transfer must be
country-scoped verified transfer or recovery, without a second owner or automatic support
takeover. P6/D115 owns delivery with P1/P4/P7, D608's owner checks, A951 and D101.
The [local hosted venue rehearsal](../local-deployment.md#rehearse-a-hosted-venue-restart)
renders two gVisor demos from one template. Each keeps its data through reapply and
replacement of one pod, with its own storage claim backed by a directory on the same
kind node. The [local isolation rehearsal](../local-deployment.md#rehearse-isolation-between-hosted-venues)
checks that the two demos on one worker keep separate disks, accept connections
from the cell client and cannot reach the other test targets. Calico blocks connections
to the shared worker in that cluster. Both demos have CPU and memory limits, and
one stays responsive while the other reaches its CPU limit. Replace the local template
with workloads from the production release when the deployment renderer supports
them. Qualify runtime, storage and resource limits, and all network boundaries on
the production layout. The EKS template leaves Amazon VPC CNI policy enforcement
off. Start with that networking design and check venue-to-worker traffic as part
of production qualification. Review any plugin replacement as a separate design
choice. [EKS network policy defaults](https://docs.aws.amazon.com/eks/latest/best-practices/network-security.html)
The [local placement rehearsal](../local-deployment.md#rehearse-hosted-venue-placement-by-busy-hours)
uses sample busy hours and spare capacity to place new demos on two workers. Production
load measurement, the threshold for measured busy hours, and moves between workers remain open.
The [local backup rehearsal](../local-deployment.md#verify-a-hosted-demo-backup-in-a-fresh-pod)
checks a stopped demo's backup under a synthetic venue grant's storage prefix and
restores it into a fresh verification pod. The [running-backup check](../superpowers/plans/2026-12-04-d115-running-managed-backup.md)
passed the private TLS and network isolation checks and stopped at Cloud password
sign-in before pairing the demo. The local account pod had no email sign-in policy.
An isolated account check reproduced HTTP 503 with those settings and received an
email challenge after supplying the existing Test Cloud policy. The [Test Cloud
till rehearsal](../test-cloud.md#check-a-hosted-till-through-the-test-cloud-gateway)
still needs the shared-cell sale, trusted TLS, route withdrawal and the owner’s
phone check. Production venue-to-prefix assignment, activation and production
recovery remain open. The country deployment starts no backup verifier. Use bounded
disk scratch when wiring it. The [test verifier notes](../test-cloud.md#rehearse-backup-on-the-amazon-test-cloud)
explain why the 256 MiB memory setting leaves no room to unpack a backup.
The [first hosted venue plan](../superpowers/plans/2026-11-30-d115-first-hosted-venue.md)
still calls for two checks. Measure recovery time and missing sales after host loss.
Cut power with a sale in flight and check that every acknowledged sale returns once.
The [hosted source draft](../waitron-integration-contract.md#move-a-hosted-venue-to-an-on-site-box-d634-and-a1505)
identifies an emergency move’s source by StatefulSet UID, Cloud installation and allocation number.
Reliability promises and pricing await measurements at launch. A1018's design, examples
and defaults are approved at Waitron `060966c2b3e9203acf0849042814997307cae463`. The joint
format pin, compatible A947 amendments, separate A1018 build authority and runtime proof
remain open.

## Box tunnel and staff certificate (A951)

Waitron owns the lasting tunnel and certificate client; its accepted
implementation and landing pin remain required. The owner parked the earlier D582 protocol
work on 6 November; its [Cloud build plan](../superpowers/plans/2026-11-05-a951-cloud-tunnel.md)
and the contract's D123, D130, D132, D136 and D560 responses keep their scopes and
acceptance limits (complete appliance acceptance and both executable consumers: none).
D582-S ran the two-venue proof and connects a real browser through the existing gateway;
that path now works in test, including certificate status by lost request ID. Joint reboot,
renewal, revocation, offline sales, signed tunnel provisioning, connected-machine isolation
and deployment of the lasting gateway remain open. Waitron (E) owns local permission
decisions, provisioning, private keys, client and native confinement. The missing approval
channel, revised full appliance and complete signed corpus must precede affected adapters.
The first target is one fixed box with opt-in test staff access on Debian 13; gates G2–G7
keep their scopes, and G4/G5 are outside the first target. Admission stays CLOSED and
`.local` independent.
