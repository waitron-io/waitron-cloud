# D115 first hosted venue

Rehearse one synthetic venue in one Spain cell (a group of machines operated together).
Run its own Waitron server on a shared machine, inside a gVisor sandbox with its own
namespace, network rules and durable disk. [Production design §5](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)

## Two must-pass checks

1. **Machine loss mid-service.** Record the saved sales outside the host, then stop it
   abruptly while the till is trading. Start the clock at machine loss. Pass if within
   **5 minutes** the till saves a new sale through the normal staff route on a different
   machine in the same infrastructure zone, using the original durable disk. Waitron must
   confirm that only the replacement can write, including when the old host returns.
   Every previously saved sale must appear exactly once with the same ID, amount and
   fiscal record. Five minutes is a proposed rehearsal target for the owner to decide. [Hosted failure cases](../specs/2026-10-21-cloud-hosted-venue-design.md#failures-must-leave-evidence-not-a-second-primary)
2. **Sudden power loss.** In a separate run, cut power with a sale request in flight,
   without a clean shutdown or extra flush. Keep sale IDs, till acknowledgements and cut
   time outside the affected power supply. Pass if the recovered disk contains every
   acknowledged sale exactly once with matching amounts and fiscal records. Use existing
   Waitron checks to resolve requests with no till reply against durable records by original
   request ID, without replay or fiscal changes. [Waitron recovery checks](../../waitron-integration-contract.md#recovery-verification-and-failure-handling)

## What must be ready

Both runs need P1 packaging, P4 authorised actions, a trading hosted runtime, its disk
and database journal, a certified till route and spare same-zone capacity. Confirm the
same-disk restart and writer control with Waitron first. Emergency handover or cold
restore from backup accepts a possible gap in recent sales and is a separate recovery
case. Cloud owns placement, storage and routing. Waitron owns restore, writer authority
and fiscal checks. [Hosted contract](../../waitron-integration-contract.md#hosted-lifecycle-and-promotion-proposed)

Require jointly accepted A1018 handover formats, compatible A947 amendments and separate
hosted adapter build authority, then joint runtime qualification before enablement. Keep
D608's country owner checks, one-owner rule and verified owner swap. A951 access, D101 data
protection, P7 recovery, isolation and production qualification still apply. Provider access,
spending and production resources require separate owner permission. [Production gates](../specs/2026-10-22-cloud-production-deployment-design.md#12-what-approving-this-design-allows-and-what-is-left-open)

Use one reviewed release for the one-cell rehearsal. D114 stages releases across cells
and the P6 build order names P1 and P4 alongside its hosted-specific gates. Recommend treating D114 as a scheduling
choice for this rehearsal. Keep the current delivery order until the watcher settles it.
[Build order](2026-10-22-cloud-production-deployment.md#order)
