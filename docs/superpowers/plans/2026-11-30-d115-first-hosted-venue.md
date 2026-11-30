# D115 first hosted venue

Rehearse one synthetic venue in one Spanish country cell, a group of machines operated
together. Give its Waitron server the approved gVisor sandbox, network rules and durable
disk. [Hosted runtime design](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)

## Two must-pass checks

For both checks, record request IDs, amounts and Waitron’s saved replies as received by
the till outside the affected host and power supply, continuously up to the cut. Include
a request with a lost reply. Every acknowledged sale must appear once, with its original
amount and fiscal identity. An unacknowledged sale may be absent or present once. Hold
unresolved sales for reconciliation, including records returned by the old server.
[Handover and till rules](../../waitron-integration-contract.md#handover-between-local-and-hosted-machines-a1018)

1. **Machine loss during service (open).** Stop the host abruptly while the till is trading.
   For this unreachable-host case, propose the A1018 emergency handover path and
   a **five-minute** target from the loss. Include the authorised stop in the Amazon
   console and the venue actor’s fresh authentication and declaration. A Cloud operator
   may stop the machine. The authorised venue actor makes the emergency declaration. Pass if the till saves a new sale under
   the authorised replacement’s own identity within five minutes and the sale comparison
   passes. After takeover, verify that the old server returns restricted. An eligible copy
   can still lack acknowledged sales. The owner and Waitron must settle whether the
   surviving disk can supply a complete emergency copy and whether five minutes is the
   right target. A missing acknowledged sale fails this check.
   [Hosted host-loss rules](../specs/2026-10-21-cloud-hosted-venue-design.md#recover-without-creating-two-writers)
2. **Sudden power loss.** In a separate run, cut power to the venue server’s host
   abruptly with a sale in flight and discard volatile writes. Restart the same server
   on its original host and disk. Pass if the sale comparison succeeds, including the
   last acknowledgement before the cut. [Recovery checks](../../waitron-integration-contract.md#recovery-verification-and-failure-handling)

## What must be ready

Deploy one reviewed release through P1 for the synthetic rehearsal. A real first venue
in one group can launch before D114 release waves. P6 must support forward-only
upgrades before that venue receives its second release.
[Build order](2026-10-22-cloud-production-deployment.md#order) · [Release policy](2026-11-17-d114-release-waves.md)

P6 needs P1 packaging, P4 action permissions, jointly accepted A1018 formats including
the Cloud-to-venue permission binding, compatible A947 amendments, separate adapter
build authority, and D608’s country owner checks and one-owner rule. Preserve runtime
qualification and the A951 access, D101 data protection and P7 recovery gates. Provider
access, spending and production resources need separate owner approval. [P6 gates](2026-10-22-cloud-production-deployment.md#order)
