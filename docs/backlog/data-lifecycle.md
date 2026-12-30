# Data lifecycle

The [venue lifecycle journal](../data-lifecycle-journal.md) records fixed cancellation
deadlines, worker claims and uncertain effects. When test Backups offers downloads,
it reads the journal's deadline for the verified archive, key and manifest. The browser
uses those same downloads to open the venue database on your computer. The disposable
rehearsal records when service ends. Full exit, resubscription and all-copy purge
stay open. Local capture, retention, verification, recovery, key rotation
and history cleanup are implemented ([proof](../local-backups.md),
[captures](../authenticated-captures.md), [containment](../backup-verifier-containment.md),
[recovery code keys](../recovery-code-keys.md)).

**Decisions and limits.** The [weekly rehearsal](../waitron-integration-contract.md#weekly-backups-a2330-local-only)
keeps the previous file until a newer weekly file from the same box passes, and, while weekly service is on, an unchecked one at least until its month has a copy in Paris that counts or 12 months pass. Keep weekly service off until
the box uses the new schedule and three monthly files survive weekly cleanup. The portal and operations count use eight days in local checks. Outside that rehearsal,
daily retention is 30 days and monthly 12 months, with daily timing at
the venue's business-day cutover. The last verified snapshot is protected from automatic expiry
while the backup subscription is active. An ordinary backup download does not satisfy a future
hosted target with an external application-vault key: that stays blocked on
`external-vault-archive-v2` and explicit on-premises re-encryption. Give each worker a distinct
owner. Restore verification stays separate from upload freshness, and completion reports from
activation.

## Open

- **Expired copies destroyed in both places (D782).** The worker's step, guard and emails are
  [built and proved locally](../authenticated-captures.md#delete-expired-copies-for-good), and the deletion
  [passed one try at Amazon](../aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage) with made-up backups.
  Its [rights](../aws-infrastructure.md#what-the-backup-worker-may-do-in-storage) with our own encryption keys are checked
  only as mocked plans. Open, with the owner's approval: a try with those keys that also fetches a month back from Paris
  and restores it, then the live step, with the settings of the worker and of the account server.
- **Cloud takes in and gives back a copy on Amazon (D782).** The account server signs in under its own role and asks
  Amazon for a 15-minute key to one file for each restore. The code and
  [the declared rights](../aws-infrastructure.md#what-the-account-server-may-do-in-storage) are proved only against
  imitation storage on one computer. Open:
  - For the owner, before anything is switched on: all restaurants share one pair of buckets, so a wrong setting there
    hurts every one (chosen by the watcher, 27 December 2026); whoever takes over this server can read every restaurant's backups;
    where backups run first, since these roles work only in the cluster; and a try in Staging with two throwaway
    roles, one bucket and one key.
  - The cluster files give the server no backup settings yet.
  - A signed download link would replace the restore role, but a box reads a restore only with a key, so Waitron needs a
    release first.
- **Backups an owner deletes (D780).** The server's part is
  [built and proved locally](../authenticated-captures.md#delete-the-copies-an-owner-orders), and an order given on the page
  [passed one try at Amazon](../aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage) with made-up backups. The page shows Select only where
  the list offers deletion. Open: the [live step](../authenticated-captures.md#switch-deletion-on-in-a-running-cloud), with the owner's approval and
  after D782's rights; and last, the [two settings](../../packages/account-http/README.md#browse-backups) that make the account
  server offer deletion. The window asks for the passkey or code, but not again within
  ten minutes of the last check (owner, 2026-12-26). For "all" it sends the ids of the list, which comes whole in one answer of up to 400.
  Before unpaid plans or ended service apply to customers, the clean-up must also put back a
  [hidden copy](../authenticated-captures.md#delete-the-copies-an-owner-orders) there when no copy is listed.
- **The continuous copy (D779).** Before enabling it, prove the box renews its 15-minute
  permissions and restarts without sending a second full copy. Check recovery after a writer
  replaces or deletes a file. The proposed Spain rules keep old versions for one day and
  send only snapshots to Paris. See [storage](../aws-infrastructure.md#keep-venue-storage-encrypted-and-its-retained-versions-recoverable).
- **An account that is switched off.** Today only a change typed into the database can switch one off.
  The box can still save copies, and nobody can sign in to list or download them. Whoever builds this
  must keep the copies downloadable and tell the restaurant when new ones stop. **Closure:** new copies stop
  at the end of the time paid for, and the owner can still sign in and download for 90 days, as
  [approved](../superpowers/specs/2026-10-22-cloud-data-protection-design.md). **Theft (proposed, not yet put
  to the owner):** copies go on until Waitron gives the account back or closes it by a set date. How the
  restaurant downloads them meanwhile is not settled.
- **Backup problems emails (D760, D767).** Built and tested locally: the account server
  [tells the operator](../authenticated-captures.md#get-told-about-backup-problems) about refused,
  unchecked and large copies, about a monthly backup that has not reached the second place
  23 hours after its check, about a kept weekly backup whose check gave up, and once when a connected box with scheduled backups configured
  stops sending copies or never sends one.
  Switching on Cloud backups still needs `CLOUD_OPERATOR_ACCOUNT_ID`, the
  email service, the backup settings in the one-host Compose file, which today passes only the folder, the checker's private disk space and a
  [checker built from the boxes' release](../backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release).
  The Amazon and LAN checkers (`amazon-test-target.json` and `streamed-target.json`) are built from
  Waitron `d6f5035eb5`, which also accepts a box number that starts with the venue's letters, and
  [passed copies made by it](../backup-verifier-containment.md#change-the-worker-with-the-checker)
  on a Mac. That commit is an unmerged Waitron pull request (#7932): once it lands, build both files again
  from the landed commit. The Amazon test Cloud and the LAN worker still have to be switched to them, and
  the service rehearsals that read these files have not been run with them. A later Waitron can need another rebuild even
  without a database change:
  [when to switch](../backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release). `target.json` stays at Waitron `8eed667ab0`, repeated in
  `backup-verifier-runtime.mjs` and `verification-target.ts`, because the older rehearsals use it.
  Nothing emails the operator when a box loses contact altogether: a closed restaurant
  looks the same. At the first size warning, start the year-sized work below.
- **Year-sized backups.** Keep the test Cloud's 512 MiB limit until a genuine year-sized backup
  passes capture, retained verification, preview and staging. Use Lane M's trimmed 3.31 GB
  synthetic database, about 1 GB compressed, and ask Lane I for private transfer into one isolated
  55-minute Linux slot (an estimate). At the measured growth a venue reaches the 4 GiB expanded
  limit after about 15–16 months; Cloud then reports capture failure and keeps the last copy.
  The earlier LAN checker, from Waitron `71daa2410a`, verified an encrypted archive of exactly
  512 MiB with a 1 GiB memory limit and private disk scratch following the
  [local qualification](../superpowers/plans/2026-11-26-d642-large-download-qualification.md#verify-a-512-mib-backup-on-the-lan-worker).
  The year-sized capture, preview and staging still need testing. Copies over 512 MiB also wait for the
  machine's size (watcher, 28 December 2026): a check of 1 GB ran past Cloud's 270 seconds on a busy Mac, and by
  the documents the checker does not fit beside the Madrid server's other programs.
- **Fiscal verification** passed on a small synthetic Spanish archive with that earlier LAN
  checker during the same local qualification. Qualification in the deployed service stays open.
- **Deployment measurements:** uplink bandwidth, spool volume, shutdown latency during copy and
  encryption, provider policies, transfer interruption, expiry and cancellation at scale, worker
  counts and scheduling for the real venue distribution. The
  [capacity guide](../local-backups.md#measure-local-transfer-capacity) records local numbers.
- **Amazon's speed from the one-host server** is unmeasured; each storage call in publishing has 30 seconds.
- **Custody and isolation:** production master-key custody and rewrapping, dynamic writer/reader
  credential delivery, rotation and revocation (static or renewable), a journey that applies
  Cloud's stream settings on the source box without showing credentials to the browser, alerts
  for missing stream observations, the provider's prefix and conditional-write
  semantics, production host/kernel verifier hardening, hostile exploits and fleet sizing.
  From go-live, a verifier upgrade must still check retained archives of every schema a live venue
  may hold.
  Qualify untrusted diagnostic forwarding before widening the trusted-local adapter.
- **Policies:** production cutoffs, recovery-request and audit retention, account deletion,
  cancellation, what survives subscription termination and for how long,
  longer paid retention for selected snapshots, and storage costs before pricing. Validate the
  hourly stream snapshot and 30-day stream retention baseline. Treat recovery guess limits as an
  ingress and request-reissue decision, not a reason to raise the allowance. Planned final-write
  handover comes before activation. Define the external-key format extension.

- **Before enabling scheduled uploads:** supply the backup settings to the deployed account server and check the upload
  against the provider. The [operator command](../authenticated-captures.md#assign-storage-to-a-real-venue) uses an existing
  bucket; the local file restore used in-memory object storage. The production worker requires a
  [private disk](../backup-verifier-containment.md#prepare-a-customer-worker).

## Weekly and monthly copies (A2330)

Built and checked locally: weekly warnings, the signed file check, the
[monthly copies and recovery from them](../waitron-integration-contract.md#weekly-backups-a2330-local-only), and a
[command](../authenticated-captures.md#switch-a-restaurant-between-daily-and-weekly) that switches one restaurant to weekly
and back. Do not use the command until the owner approves weekly backups. Before switching on either schedule:

- Deploy the worker first, then the server and portal. The replacement box needs a release with
  [Waitron #7752](https://github.com/clintongormley/waitron/pull/7752).
- Check the [listing permission](../aws-infrastructure.md#what-the-account-server-may-do-in-storage).
- Clean up old versions and abandoned uploads and agree the timing.
- Follow the conditions beside the [command](../authenticated-captures.md#switch-a-restaurant-between-daily-and-weekly).

Known gaps:

- Downloading a month from Paris through Cloud was not tried. The copy to Paris
  [passed one try at Amazon](../aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage) with made-up backups.
- The worker looks a last time seven days after a deletion. A copy that arrives later can escape that check.
- If clean-up empties Spain but loses the record, and the restaurant goes live before the next pass, Cloud looks in Spain
  for a practice month that is only in Paris. This affects practice data only.
- After a 503, the portal can omit the refusal when you first approve with only checked copies or when you approve again
  (`apps/portal/src/recovery-controller.ts:88`).
- When daily backups resume with the same key, the operator can get a warning before the next copy arrives.

## Backups from before a box was replaced (D782)

Nothing to build now (watcher, 26 December 2026).
- For the day an empty box may join an existing restaurant: keep the old box's last good backup 30 days, and
  email the owners at once, 7 days before and 1 day before it is deleted, with the date and the download link.
  Delete nothing if no email was sent. The owner, 26 December 2026 at 12:49: "Send emails to the customer saying the the
  download will be deleted on day X and that they should download it before then." It cannot happen today,
  because Cloud registers an empty box as a new restaurant and the old one keeps its last backup.
- A box restored from an older copy loses Cloud's newer copies on their ordinary dates, with no warning.

## Unexplained failures

Keep every assertion, ownership rule, removal policy and deadline.

- Process-verifier CPU case: `backup.verifier_timeout` instead of `backup.verifier_resource` in a
  full local run (21 October). Capture child CPU, resource-signal delivery and close timing.
- Container-worker verdict: [CI run 36702956368](https://github.com/waitron-io/waitron-cloud/actions/runs/36702956368/attempts/1)
  expected a failed archive check and found it pending. Use the outcome and queued-job state on the
  next natural failure.
- Reclamation tests over their 13-second checks (14.57 and 14.82 seconds): capture image
  inspection, enumeration, removal, verification and host scheduling.
- The heap-refusal crash-collection (run 39111146785), container start and image-build timings
  behind older CI failures are unproved. Shared-daemon loss during cleanup, host crashes and production recovery
  timings are unmeasured.

## Cloud backup box identity (D451)

Current-Waitron runtime compatibility, production time sources, published-image
qualification and deployment remain unqualified. The [existing joint and paired proofs](../test-cloud.md#backup-verifier-boundary)
record historical local verification and separately authorised recovery; they do not
exercise a module's `needs_authority` outcome. The [legacy local runner](../local-backups.md#run-the-proof)
still reaches ordinary fiscal restore's deliberate refusal without allocation authority.
That refusal is not missing D79 verification work. Keep snapshots unavailable and
deployment enforcement off until the remaining integration and release gates pass.
