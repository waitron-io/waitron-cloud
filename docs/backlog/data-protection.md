# Data protection and venue exit (D101)

**D101 data protection can proceed in cleared slices.** The owner lifted the
9 November pause on 2026-11-24 at 17:46 (lane G questions): “Yes, and let's not be blocked
by the privacy specialist. search the gdpr rules to find answers. let's go with our
best guess and ask for confirmation from the specialist later”. The
[provisional privacy answers](../superpowers/specs/2026-11-24-d101-privacy-answers.md)
record the research for the specialist to confirm. The
[test-Cloud owner download](../test-cloud.md#save-a-verified-backup-while-the-test-box-stays-online)
covers a verified version 2 backup, its checksum manifest and a browser save of the venue’s
SQLite database through the fixed 90-day deadline in a disposable owner-only rehearsal.
Recording service end also stops new snapshot grants and publication in the test modes
while the venue keeps its paid plan. Ordinary cleanup stops starting snapshot deletions
at that time. The rehearsal runs cleanup on a simulated day 90 and saves an older
verified snapshot that would have expired under the daily retention rule.
In an opted-in LAN test account, the [private stage](../local-backups.md#use-disk-stages-for-the-local-publication-trial)
holds a single verified copy for 4 MiB replies. The
[LAN checker pinned then](../superpowers/plans/2026-11-26-d642-large-download-qualification.md#verify-a-512-mib-backup-on-the-lan-worker), from Waitron `71daa2410a`,
verified a 512 MiB synthetic archive. The
[matched browser runs](../superpowers/plans/2026-11-26-d642-large-download-qualification.md#isolate-and-fix-browser-memory-growth)
saved identical SQLite from a near-508 MiB archive, with peak memory above idle of 189 MiB in
Chromium, 333 MiB in Firefox and 459 MiB in WebKit. The watcher accepted those
measurements before the HTTPS rehearsal. That rehearsal compared browser
saves of the encrypted archive and SQLite from a second snapshot of about
20 MiB while the original box stayed online.
Real venue exit still needs the
[support controls](../superpowers/plans/2026-10-22-cloud-data-protection.md#slice-6-every-action-support-audit-cancellation-and-emergency-route)
and [machine-key controls](../superpowers/plans/2026-10-22-cloud-data-protection.md#slice-7-machine-scoped-key-service-separate-human-paths).
An allowlisted owner can schedule the backup cutoff and download deadline in
[Test Cloud Billing](../test-cloud.md) at the end of a Connected trial.
Billing’s future unpaid-expiry step sets the unpaid-trial deadline by writing the
existing cancel instruction at expiry. Paid-month cancellation still needs a
reachable settled-payment path. The 90-day exit route is the verified download and
offline restore. The [exit guide](../test-cloud.md#save-a-verified-backup-while-the-test-box-stays-online)
covers reading the saved database and matching the backup’s master key name to the venue’s
recovery pack. The [file-backed vault rehearsal](../superpowers/plans/2026-11-27-d101-isolated-full-return.md)
used the saved version 2 copy to prepare filing authority, restore with the
source down and open the replacement’s filing certificate. The verifier
refused a captured backup with its vault key kept outside the archive,
returning `secret_unavailable` before download. That layout
waits for the
[external vault archive contract](../waitron-integration-contract.md#external-vault-archive-compatibility-dependency).
The design also tracks a [download audit](../superpowers/plans/2026-11-24-cloud-exit.md#first-usable-slice-on-test-cloud).
Resubscription, sealing and deletion follow [Billing slice G](../superpowers/plans/2026-10-29-cloud-billing.md#the-slices-in-order) and use the [exit rules](../superpowers/plans/2026-11-24-cloud-exit.md#later-retention-and-deletion).
The roadmap’s [slice 5 country-policy work](../superpowers/plans/2026-11-04-cloud-country-flow-enforcement.md)
remains separate. Bring later plans to the watcher one at a time for clearance.

## Owner download and recovery by code (D765, D769, D793)

The [local owner export](../waitron-integration-contract.md#owner-backup-download-d765-local)
covers practice and real venues in account tests. After go-live you can download
practice backups for 30 days. In local English and Spanish browser tests, the selected backup
or database downloads when you confirm your sign-in (D769). If Cloud could not check your
sign-in and you used **Try again**, press Download again after confirming.
Before enabling [recovery by code](../superpowers/plans/2026-12-27-d793-live-recovery.md),
release a compatible box and [configure storage, the verifier and recovery keys](../authenticated-captures.md#enable-the-local-adapter).
Set `NODE_ENV=production` on both the account server and the backup worker. The local browser test
covers approval and reconnection after a lost reply. In the [local account tests](../../packages/account-http/test/venue-service-replacement.test.ts),
you can reopen the link after the same backup passes again, close the recovery and
approve another immediately. D795 checks the restore,
sale, next backup and reconnection after expiry on a box.
Deployment configuration and the joint restore
rehearsal remain open. The Test Cloud rehearsal also covers the 90-day deadline. Before the
deadline, it saves the older of two backups in a browser (D772). Open: support and machine-key controls before a real exit, paid-month cancellation,
the external vault archive format, sealing and deletion, slice 5's production enforcement, and all six
lawyer questions. AI sending and the final destruction step stay disabled.

## Decisions and limits

- The owner approved the D101/D88 [design](../superpowers/specs/2026-10-22-cloud-data-protection-design.md)
  on 2026-10-22 around 08:30 **for build planning only**, then the
  [roadmap](../superpowers/plans/2026-10-22-cloud-data-protection.md) and slice 1 that day, and
  local slices 2–5 on 2026-10-23. Slices 6–12 remain unauthorised until each plan is cleared. It uses
  [A980 section 2](https://github.com/clintongormley/waitron/blob/96a1129e385447e9b9a6dc545673009953a2c551/docs/superpowers/specs/2026-10-22-a980-data-protection-design.md#2-the-data-map)
  as the single application map.
- Built, disabled in production: slices 1–4 (outbound AI refusal, the
  [register](../cloud-data-processing-register.md) and [draft annexes](../cloud-processing-annexes.md),
  the [country decision](../country-policy.md), the [venue lifecycle journal](../data-lifecycle-journal.md))
  and slice 5's first task, internal stored-policy admission that no product adapter calls
  yet. Test Backups reads the journal's cutoff where downloads are enabled. The disposable
  rehearsal records the service end and checks that new snapshot grants stop. Qualified flows
  for the production Spain default and an effects worker remain open.
- Open in slice 5 ([plan](../superpowers/plans/2026-11-04-cloud-country-flow-enforcement.md)):
  placement and credential enforcement, production assignment, provider retirement,
  destructive-retention coordination and mail retry semantics. The retention and mail worker
  integrations stop until their existing guarantees have a compatible design. The later exit
  adapter must keep priority for an earlier verified delete, do an independent status
  lookup and qualify finer deadline comparisons if another producer writes timestamps beyond
  milliseconds.
- One venue approval permits at most **24 hours** of support access, shorter where practical
  and fresh approval to extend. **Paris `eu-west-3`** is the approved extra encrypted backup
  destination, subject to service, contract and recovery qualification; Spain data, logs and
  keys remain in `eu-south-2`.
- The 21 October exit decision includes a full download and fixed UTC 90-day
  read-only recovery. On 2026-11-24 at 17:58 the owner said “yes to all” to the
  three changes (lane G questions). Close venue access on day 90 and destroy
  all copies eligible for deletion by day 120. On 2026-12-25 at 14:19 the owner
  answered “Yes, delete by day 120 (Recommended)” (lane B questions): backups go by
  day 120 even if the venue never downloaded one. The page shows the date from the
  start and an email goes out a week before; neither is built. For other venue data,
  require proof of return before destruction, and seal it if it has not been returned.
  Spanish law may forbid destroying data the venue must keep, and the
  [question drafted for the lawyer](../superpowers/specs/2026-11-24-d101-privacy-answers.md#1-the-agreement-the-90-days-and-return-before-deletion)
  is still open. Keep billing records and one sealed
  file of Cloud’s own account and security evidence for three years per event or
  five years for contract evidence, with no venue content. The owner also said
  “invoices may be kept in europe”. P6/P7 own the future hosted signup and failover
  checks, including evidence that a hosted venue notified Spain’s tax agency before
  keeping invoices abroad. Earlier verified deletion, copy evidence and unchanged
  fiscal rows remain requirements. O1 is answered.
- AI stays disabled until separately privacy-reviewed eligibility rules, positive/refusal
  examples and documented limits receive owner acceptance. All six lawyer questions (reusing
  [adviser confirmation P8](https://github.com/clintongormley/waitron/blob/2a4443a2ba01676e51fdb119a82d224f9d1cece7/docs/compliance/2026-11-06-adviser-questions.md#for-the-privacy-specialist),
  still awaiting legal confirmation), KMS deletion-waiting policy, exact
  provider/entity/access-location evidence, D102 email qualification and runtime proof
  remain open. The final production destruction step, AWS key deletion and AI sending stay
  disabled. Product repair uses records stripped of personal data.
- Broader D88 hosting, isolation and shared contracts, spending, deployment and provider
  resources still require their own approvals. The C39 monitoring design remains approved
  for planning only, subject to the production deployment and monitoring designs'
  corrections. The [alerts plan](../superpowers/plans/2026-10-22-cloud-monitoring-thresholds.md#global-constraints)
  keeps the exact daily UTC backup schedule, first due slot and first monitored
  group subject to owner approval before enablement.
