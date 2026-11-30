# D115 first hosted venue

Rehearse one synthetic venue in one Spanish country cell, a group of machines operated
together. Give its Waitron server the approved gVisor sandbox, network rules and durable
disk. [Hosted runtime design](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)

## Two must-pass checks

For both checks, record each sale’s identifier, amount and till acknowledgement outside
the affected machine and power supply, continuously up to the cut. Include a request
whose reply is lost. The recovered sales must contain every acknowledged sale exactly
once, with matching amounts and fiscal records. An unacknowledged sale may be absent
or present once. Reconcile it against the recovered records before making another
attempt. Keep uncertain payments on Waitron’s existing recovery path.
[Handover and till rules](../../waitron-integration-contract.md#handover-between-local-and-hosted-machines-a1018)

1. **Machine loss during service.** Stop the host abruptly while the till is trading.
   For this unreachable-host case, propose the A1018 emergency handover path and
   a **five-minute** target from the loss. The clock includes the authorised person’s
   declaration, recovery and activation. Pass when the till saves a new sale through the
   normal staff route on the authorised replacement within that time, the old server
   stays restricted, and the sale comparison passes. Missing acknowledged sales fail
   the check even if the selected recovery copy was eligible. Settle the eligible copy
   and the proposed time with the owner and Waitron before the run.
   [Hosted host-loss rules](../specs/2026-10-21-cloud-hosted-venue-design.md#recover-without-creating-two-writers)
2. **Sudden power loss.** In a separate run, cut power abruptly with a sale in flight.
   Use ordinary recovery from the surviving durable storage after power returns. Pass
   if the same sale comparison succeeds, including the last acknowledgement before
   the cut. [Recovery checks](../../waitron-integration-contract.md#recovery-verification-and-failure-handling)

## What must be ready

Use one reviewed release for the synthetic rehearsal. D114 release waves are an ordering
choice for that rehearsal. Real rollout follows the release policy, including widening
a wave with owner approval and upgrading forward once a venue trades.
[Build order](2026-10-22-cloud-production-deployment.md#order) · [Release policy](2026-11-17-d114-release-waves.md)

Keep the P6 gates, including jointly accepted A1018 formats, compatible A947 amendments,
separate authority to build the hosted adapters, and D608’s country owner checks and
one-owner rule. Cloud supplies the hosted runtime, storage and route. Waitron supplies
writer authority, activation and fiscal checks. Provider access, spending and production
resources need separate owner approval. [P6 gates](2026-10-22-cloud-production-deployment.md#order)
