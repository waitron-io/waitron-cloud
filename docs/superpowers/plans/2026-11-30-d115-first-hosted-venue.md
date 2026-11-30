# D115 first hosted venue

Rehearse one synthetic venue in one Spanish country cell, a group of machines operated
together. Give its Waitron server the approved gVisor sandbox, network rules and durable
disk. [Hosted runtime design](../specs/2026-10-22-cloud-production-deployment-design.md#5-placing-venues-and-moving-them-before-machines-get-hot)

## Two must-pass checks

For both checks, record request IDs, amounts and Waitron’s saved replies as received by
the till outside the affected host and power supply, continuously up to the cut. Include
a request with a lost reply. Use the record to compare sales after recovery. An
unacknowledged sale may be absent or present once. Hold unresolved sales for
reconciliation, including records returned by the old server.
[Handover and till rules](../../waitron-integration-contract.md#handover-between-local-and-hosted-machines-a1018)

1. **Machine loss during service.** On the real layout, stop the host abruptly while
   the till is trading and follow the approved A1018 emergency handover. A Cloud operator
   may carry out a separately authorised stop in the Amazon console. The authorised
   venue actor authenticates again and makes the emergency declaration, accepting that
   the recovery copy may be missing recent sales. Pass if the till saves a new sale
   under the authorised replacement’s own identity, the old server returns in its
   restricted role, and recovered sales appear once with their original amounts and
   fiscal identities.
   Report any missing acknowledged sales. Measure from host loss until the till receives
   its first new saved reply, including the time for the authorised stop, authentication
   and declaration. Compare the measured time with five minutes before setting a
   recovery target.
   [Hosted host-loss rules](../specs/2026-10-21-cloud-hosted-venue-design.md#recover-without-creating-two-writers)
2. **Sudden power loss.** In a separate run, cut power to the venue server’s host
   abruptly with a sale in flight and discard volatile writes. Restart the same server
   on its original host and disk. Pass if every acknowledged sale appears once with
   its original amount and fiscal identity, including the last acknowledgement before
   the cut. [Recovery checks](../../waitron-integration-contract.md#recovery-verification-and-failure-handling)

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
