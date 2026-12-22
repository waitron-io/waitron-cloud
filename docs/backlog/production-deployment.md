# Production deployment

## Design, AWS layer and recovery (P1, P2, P6, P7)

**Production deployment — DESIGNED AND APPROVED (2026-10-22).** The
[design](../superpowers/specs/2026-10-22-cloud-production-deployment-design.md) was approved by
the owner for building and rehearsing locally; opening AWS accounts, spending money and
production schema changes need a separate go-ahead (its section 12). Its section 3 replaces
the statements in C39, C41 and the hosting proposal that put the owner's approval on every
step. The build is [seven plans](../superpowers/plans/2026-10-22-cloud-production-deployment.md),
each written when its turn comes; D112-S replaces the old P3 migration programme.
P2's [AWS layer](../aws-infrastructure.md) is built as mocked plans and offline checks, not a
deployment. Open: account and state custody, populated secrets, actual service and
collector permissions, recovery and provider availability under separate authorisation;
state qualification (first initialization at an absent key, separate bootstrap-key
creation, later deployment-role refresh); database recovery grants (P7); and the
cause of the provider startup failure in nightly 43495535547.
The owner approved gVisor for P6 and running Spain from Paris for P7 on
2026-10-23. P6 still waits for P1/P4, the accepted Waitron handover contract
(A1018) and D608's owner checks. P7 recovers a self-contained
country without P3 permits; P2 and legal/provider gates remain. The
[Spain outside checker](../../deploy/outside-monitor/README.md) covers portal readiness
and one operator email per outage, and can warn once about the certificate after its next
install. It has run on its host
since 7 December 2026, when the owner received one controlled alert. It still needs an
independent check of the checker. Neither answer grants live/provider authority.
Cloud agrees the [revised A1018 direction](../waitron-integration-contract.md#handover-between-local-and-hosted-machines-a1018)
at Waitron `d9252ac34f2b7e946e1154dd5af1a443c2c39ad4`, including the owner’s
15:37 correction: after controlled or emergency takeover M2 alone handles AEAT.
Copied and later-returned originals retain their generating fiscal identities;
M1 returns missing originals, all received outcomes and uncertainties without
AEAT contact. The rejected emergency predecessor ownership hold is removed;
temporary per-chain apply pauses and domain filing-case holds remain. Fresh
target chains, fiscal-only return and the visible business gap stay. This
supersedes #312’s M1 filing assignment and #300’s external stop proof. Waitron
records the owner’s 24 October design approval. The shared formats, account-to-venue
permission, A947 fiscal-only transfer amendments, authorised A1034 test-service
receipts, build authority and all eight scenario/direction runtime checks remain open. Country
rebuild and action status supply no venue declaration or activation authority.
[D634 and A1505](../superpowers/plans/2026-12-04-d634-a1505-cloud-to-box.md) add the
[hosted-to-box cases and draft signed example](../waitron-integration-contract.md#move-a-hosted-venue-to-an-on-site-box-d634-and-a1505).
Their build plans wait for D115 and the shared formats.

## Provisioning and placement

The owner approved the
[production deployment design](../superpowers/specs/2026-10-22-cloud-production-deployment-design.md)
for local building and rehearsal. D110's
[P1 country-cell plan](../superpowers/plans/2026-10-22-cloud-country-cell.md) was rehearsed in
private Kind and passed once on three Stockholm machines on 27 November 2026.
The [Spain rehearsal plan](../superpowers/plans/2026-11-30-d667-real-spain-layout-cost.md)
sizes the missing wiring and prices one three-stop rehearsal with managed services.
The owner accepted the estimate. The
[cleared build plan](../superpowers/plans/2026-11-30-d667-spain-layout-build.md) shows how to
render the pinned workloads, migration, country service accounts, service settings and gateway
ports. The mocked Spain OpenTofu plan checks all three worker groups attach to both target groups.
The rendered node collector targets the Spain failed-node alarm. The mocked cell plan checks
the operator session through an existing worker to the private API on port 443. The mocked
edge plan checks the aliases and handoff for `d667-practice.waitron.io`. The rendered proxy
selects that name and mounts its certificate Secret read-only. On 2 December in Spain Staging,
`aws sns get-topic-attributes` returned the explicit topic policy and `aws cloudwatch
get-metric-data` returned failed-node samples. The private `kubectl get nodes` check and the
paired staff HTTPS baseline passed. `node scripts/d667-spain-rehearsal.mjs` passed stop one.
The first attempt at stop two failed with 87 of 170 staff checks and 7 of 14 sign-ins after
initial recovery. Lane G restored the same workloads and paired a replacement synthetic box.
The observer passed stop two on retry and stop three on its second attempt. The first attempt
at stop three failed 12 of 177 staff checks after initial recovery. The retry signup diagnostic
timed out.
The staff HTTPS reset after recovery in a later free rehearsal remains unexplained. Keep that
gateway investigation separate from the rehearsal relay's initial timeout. See the
[Stockholm result and limits](../launch-evidence.md#the-stockholm-machine-loss-rehearsal-passed-once).

The [practice-account setup](../d618-account-setup.md) covers roles, budget, keys and owner-run
checks. Live permission enforcement, production provider identity, capacity, cost assumptions,
the independent expiry drill, offline ARM inputs and peak resource measurements remain open.
Qualify sign-in, pairing, the placed-box connection and the failed-node metric with the rendered
settings before production launch. Use the [approved Spain sign-in policy](../superpowers/plans/2026-11-30-d667-spain-layout-build.md#spain-sign-in-policy).
Weekly automation needs scoped access and the [weekly plan](../superpowers/plans/2026-11-04-kubernetes-weekly-proof.md).
[Release waves](../superpowers/plans/2026-11-17-d114-release-waves.md), hosted venues and regional
failover remain open.

Also open: the country/provider/cell registry, repeatable resource creation, recovery from
partial failures, capacity and customer movement. Repeat the local two-cell movement proof
with provider-native cells, live adapters and appliance configuration before choosing a
recovery-time target, and the [control-plane outage drill](../control-plane-outages.md) with the
selected deployment database, gateway reconciler and provider-native storage before setting
an availability promise. Define how established connections and backups continue during a
portal outage, including credential expiry and revocation.

## Repair actions and Cloud controller (P4)

The [country-local plan](../superpowers/plans/2026-10-22-cloud-action-controller.md)
leaves C39's future fact feed, real executors, the Spain layout rehearsal, hosted
handover and regional failover open. The local release rehearsal recorded the
three service checks and kept the second cell at baseline through the outages.
Recovery from a lost patch reply still depends on reading back the original
effect. Choosing a newer release while one is held needs a separate decision.
[Local release rehearsal](../local-deployment.md#rehearse-a-pinned-account-release)
Allocate migrations against the
live manifest/reservations. Production operator selection and provider
delivery remain operating decisions; local synthetic/Mailpit rehearsal
authorises no provider operation, spending, deployment or live mail.
