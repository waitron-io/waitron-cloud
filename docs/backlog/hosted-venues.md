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

Local rehearsals pass for [two demos from one template](../local-deployment.md#rehearse-a-hosted-venue-restart),
[isolation between them](../local-deployment.md#rehearse-isolation-between-hosted-venues),
[placement by busy hours](../local-deployment.md#rehearse-hosted-venue-placement-by-busy-hours) and
[a stopped demo's backup](../local-deployment.md#verify-a-hosted-demo-backup-in-a-fresh-pod). Open:

- Replace the local template with workloads from the production release when the deployment renderer supports them.
- Qualify runtime, storage and resource limits, and all network boundaries, on the production layout. The EKS
  template leaves Amazon VPC CNI policy enforcement off
  ([defaults](https://docs.aws.amazon.com/eks/latest/best-practices/network-security.html)); check venue-to-worker
  traffic, and review any plugin replacement as a separate design choice.
- Production load measurement, the threshold for measured busy hours, and moves between workers.
- The [running-backup check](../superpowers/plans/2026-12-04-d115-running-managed-backup.md) stopped at Cloud password
  sign-in because the local account pod had no email sign-in policy. Supply the Test Cloud policy and repeat it.
- The [Test Cloud till rehearsal](../test-cloud.md#check-a-hosted-till-through-the-test-cloud-gateway)
  still needs the shared-cell sale, trusted TLS, route withdrawal and the owner’s phone check.
- Production venue-to-prefix assignment, activation and recovery. The country deployment starts no backup verifier.
  Use bounded disk scratch when wiring it: the
  [256 MiB memory setting](../test-cloud.md#rehearse-backup-on-the-amazon-test-cloud) leaves no room to unpack a backup.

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

## Connected Go live (A2581)

Connected Go live passed
[local rehearsals](../waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks), which read storage directly
and did not start a restored box. Keep it off until a released Waitron box supports it. Before enabling it:

- Require zero rows from the [practice billing check](../../deploy/one-host/README.md#take-a-preparation-venue-live).
- Check the deployed gateway and a restore on a released box.
- Cover a switch that Cloud never accepts after Live opens. The owner must be able to finish it after practice
  and its key are gone, and Cloud must retire the old registration and show the Live box. An offline label
  alone leaves the owner looking at the practice registration (`packages/registration/src/pairing.ts:241–247`,
  `apps/portal/src/installation-screen.ts:18–23`).
