# Prove managed backups locally

This guide records the legacy two-server runner and its historical results.
For non-activating archive verification and separately authorised recovery, use the
[existing joint and paired proofs](test-cloud.md#backup-verifier-boundary).
The legacy runner creates no AWS resources and requires no live customer credentials.

## Check practice backups after go-live

Run the [account test](../packages/account-http/test/backups.test.ts) from the repository root.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test --test-name-pattern='only an unexpired practice' test/backups.test.ts
```

The test switches a practice venue to production, then moves the deadline
to check access on either side while the file remains in storage.

## Exercise test free and paid plans

The opt-in test plan boundary rejects new backup provisioning, capture reservation,
publication, key rotation, stream configuration/observation and recovery access for a
free organisation. Ownership and signed machine proofs still apply to paid accounts.
A refused machine backup request returns `403` with `{"error":"permission_denied"}`;
it creates no storage grant or recovery key. Ordinary deployments retain their existing
permissions. Keep the deployment flag off until the remaining gateway, direct-storage
and integration work in the [test Cloud plan](superpowers/plans/2026-10-17-test-cloud-free-paid.md) is complete.

Use the [operator command](local-deployment.md#inspect-the-test-organisation-plan)
to switch a test organisation between free and paid. A real change advances each
installation's configuration revision once. Downgrading clears backup and remote setup,
so replaying an old machine response cannot recover its paid configuration. You can
still inspect stored snapshot metadata, check a recovery's status and close it. New
recovery reads and replacement completion require paid permission, including retries.

Stored snapshots and key versions survive a downgrade. In the opted-in test mode,
retained-snapshot expiry pauses while free; verification of admitted snapshots and
abandoned-upload cleanup can finish. This preserves test data without choosing a
customer cancellation or retention policy. An expiry operation already deleting an
object holds policy until it finishes, so the downgrade cannot commit ahead of it.

In both test plan modes, ordinary cleanup stops starting snapshot deletions at
recorded service end, even while the plan includes snapshots. You can save an
available verified snapshot in the opt-in exit rehearsal until the fixed download
deadline. The pause continues after downloads close so later deletion can follow
the exit rules.

After upgrading, explicitly provision the existing backup location again, then configure
the managed stream with the current installation revision and its original source
binding. Those operations restore cleared setup while preserving snapshots and keys.
Paid status alone creates no provider resources and does not withdraw credentials that
storage has already accepted. Direct-storage withdrawal and fresh writer identities
remain a separate test-deployment step.

To run the database and signed-request permission checks locally:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test --test-timeout=30000 test/plan-permissions.test.ts
```

Trusted callers pass `planMode: 'test-free-paid'` explicitly to the account app and the
matching stores. `BackupCatalogue`, `ManagedStreams`, `BackupRecovery`, `RecoveryRequests`
and `ReplacementStore` default to ordinary mode. The backup worker CLI validates
`CLOUD_TEST_SERVICE_PLANS` at startup and passes its mode to the catalogue, including
retention work; an injected worker uses its catalogue's mode. The lock order is request/session and membership first where needed,
then organisation policy, installations in UUID order and existing service/location
locks. The plan setter takes no account locks. Its policy lock allows foreign-key
checks to complete while still fencing policy readers. Keep organisation writes in
the setter: two shared policy readers that both try to update that organisation
can deadlock while upgrading their locks.

## Use disk stages for the local publication trial

Use disk stages when a backup would put pressure on the process's RAM-backed
temporary directory. The test account in venue-level mode and the local backup
worker each use a separate disk filesystem. Each file is private, and
publication checks the exact length and SHA-256 before making the retained copy.
If storage saved the file but its reply never arrived, the retry checks the
saved file against the signed length and SHA-256. A match lets Cloud finish
without reading the upload again. A mismatch stops publication.

Create one image for each service on a disposable Linux host that has space
for both filesystems. Run these commands as a user who can mount a loop
filesystem.

```sh
stages=$(mktemp -d "$PWD/backup-stages.XXXXXX")
for service in account worker; do
  mkdir "$stages/$service"
  fallocate -l 5G "$stages/$service.ext4"
  mkfs.ext4 -q -m 0 "$stages/$service.ext4"
  sudo mount -o loop,nodev,nosuid,noexec "$stages/$service.ext4" "$stages/$service"
  sudo install -d -m 0700 "$stages/$service/work"
done
export TEST_CLOUD_ACCOUNT_BACKUP_STAGE="$stages/account/work"
export LOCAL_BACKUP_WORKER_STAGE="$stages/worker/work"
```

If the first lookup returns 403 or 404, Cloud checks the upload
and tries to create the retained copy. If the file already exists, Cloud must
read it back while it still holds the upload. Use
the container process's UID for the private directory if it runs as a different
user. Append `-f deploy/test-cloud/compose.backup-stage.yaml` to the local Compose
command so it mounts those existing directories. In test Cloud, the venue-level
account worker uses the account mount. In the base local stack, the backup
worker uses the worker mount. Use the venue-level fixture settings for the test
account and its storage service. The 5 GiB account stage fits one near-2 GiB
publication at a time in the raised-ceiling trial. After the trial, stop the services using the mounts before
unmounting the two filesystems. Remove only the stage directory you created.

For an owner download, allow just over 1 GiB for a 512 MiB copy. Cloud stages
the source and the finished encrypted file together. One download at a time
uses this space, including the test database download. Cloud gives storage up to
180 seconds to supply the owner's copy, then stops and frees the space. The account server
uses `CLOUD_BACKUP_STAGE_ROOT` with backup storage configured
([server setup](../packages/account-http/src/server-cli.ts)).
The LAN test worker uses `CLOUD_EXIT_STAGE_ROOT` instead. Keep
the account mount private so only its worker can use it. Both launchers require
Linux `flock` for this option. At startup the [worker](../packages/account-http/src/exit-stage.ts) locks
the directory, then clears what a killed server left there: an `exit-download` stage and any
`cloud-backup-object-…` folder of a copy being published. Give the backup worker a different directory, because its
own downloads have the same names. A second
account server using the same directory refuses to start. The account server creates the directory if
only its last folder is missing. Export `CLOUD_EXIT_RANGE_DOWNLOADS=1`
before starting either LAN test account mode with this overlay to accept verified
encrypted archives up to 512 MiB.

Run the signed TLS publication and retry proof.

```sh
node scripts/test-postgres.mjs exec node --test deploy/test-cloud/backup-publication.test.mjs
```

For a near-2 GiB measurement, use a disposable checkout with just the shared
object ceiling set to 2 GiB. Run the same proof with
`TEST_CLOUD_PUBLISH_BYTES=2146435072` and
`TEST_CLOUD_PUBLISH_STAGE` set to the account's private disk stage. It also checks
that publication in the test free/paid mode refuses an archive over 512 MiB.

## Run the proof

Install both repositories with their frozen pnpm lockfiles. Use Node 26 with network permission support for the restore verifier (tested with
26.7.0), Docker, OpenSSL and network access for the pinned test binaries. Point to a
Waitron checkout that includes `apps/server/scripts/cloud-backup-fixture.ts`,
`apps/server/scripts/cloud-capture-client-fixture.ts` and
`apps/server/scripts/cloud-recovery-client-fixture.ts` with replacement commands. Export that path as
`WAITRON_CHECKOUT`, and build both portals before starting the servers:

```sh
pnpm portal:build
pnpm --dir "$WAITRON_CHECKOUT" --filter @waitron/dashboard build
node scripts/test-backup-storage.mjs > /tmp/cloud-storage-contracts.json
WAITRON_CHECKOUT=/absolute/path/to/waitron \
  BACKUP_TRANSFER_RECEIPT=/tmp/cloud-backup-transfer-receipt.json \
  pnpm test:backup-transfers
WAITRON_CHECKOUT=/absolute/path/to/waitron \
  BACKUP_RECEIPT=/tmp/cloud-backup-receipt.json \
  node scripts/test-postgres.mjs exec node scripts/test-local-backups.mjs
```

With the pinned fiscal runtime, `scripts/test-local-backups.mjs:515–530` calls
ordinary restore hooks before the bound container verifier. Without allocation
authority, that restore deliberately refuses `restore.hook_failed` for
`fiscal-verifactu` with `sif.allocation_invalid`. Preserve that refusal: verification
does not authorise fiscal activation. This command is not the current joint proof.
The two-venue wrapper below calls this same runner
(`scripts/cloud-two-venue-milestone-receipt.mjs:48`) and inherits its limitation.
Its older successful measurements below are historical, not current qualification.

To run the complete two-venue milestone, build the local gateway image first, then
run all three phases through one command. The command writes the final receipt only
after the transfer, remote-access and managed-recovery receipts have all passed their
strict validators:

```sh
docker build -t waitron-cloud-local-remote:dev -f deploy/local-remote/Dockerfile .
WAITRON_CHECKOUT=/absolute/path/to/waitron \
  CLOUD_MILESTONE_RECEIPT=/tmp/cloud-two-venue-milestone.json \
  pnpm proof:two-venue-milestone
pnpm verify:two-venue-milestone \
  /tmp/cloud-two-venue-milestone.json
```

The combined milestone receipt is version 2 from D28 onward because it embeds the
version 3 managed-recovery boundary evidence. Earlier version 1 milestone receipts
remain historical results; the current verifier rejects them instead of silently
treating their version 2 managed-recovery component as equivalent.

Use clean Cloud and Waitron checkouts when the receipt is release evidence. A clean
2026-09-27 run at Cloud `6a7fac4` and Waitron `8dea39b` moved 4 MiB, replaced the
gateway in 14,967 ms, reconnected a moved venue in 1,570 ms, restored continuous
data in 1,743 ms, restored a retained snapshot in 1,432 ms and completed managed
replacement in 8,346 ms. These are measurements from one local Docker run, not
production service objectives.

The runners own their temporary databases, files, servers and containers and remove
those resources on exit. Downloaded, digest-checked binaries stay in the temporary
binary cache. The native SeaweedFS 4.48 fixture serves verified HTTPS and its admin
gRPC port on loopback. Its cleanup helper stops the native store if the fixture
process is killed. The temporary OIDC issuer gives scoped credentials through its
security-token service. macOS runs
Litestream in a disposable pinned Linux container with the private CA mounted,
without modifying your system trust settings. This needs Docker Desktop's
`host.docker.internal` bridge. Native Linux uses the pinned Linux binary. The complete
runner also removes its private component-receipt directory on success or failure; the
file named by `CLOUD_MILESTONE_RECEIPT` is the only receipt it keeps.

## What the checks establish

- Capture credentials can write only their incoming object. They cannot read it,
  remove retained snapshots or cross a venue boundary. Restore credentials are read
  only. Each static local stream writer and reader is restricted to one venue prefix.
  Crossed reads, writes and listings fail, and a reader cannot write. The provider
  refuses changed roles and expired identities. The storage-contract runner also issues
  a real 12-second credential, waits for its expiry and proves that the provider refuses
  another write. It rotates a separate venue-scoped writer through the live provider
  configuration, proves that the replacement works and proves that the old key stops working.
- The native storage check requires SeaweedFS to accept one writer in an eight-request create-only race and one writer
  in an eight-request compare-and-swap replacement race. A stale entity tag receives
  HTTP 412. With bucket versioning enabled, the three accepted writes remain as three
  distinct versions, while refused writes add no version. These are provider-contract
  checks. Cloud's retained-snapshot adapter uses create-only objects and does not expose
  an unused replacement method.
- The provider requires the correct SSE-C key for stream objects. Snapshots use
  Waitron's encrypted archive format and independent immutable retained objects.
- Cloud downloads provider objects into mode-0600 private stages while computing
  SHA-256 and enforcing the declared length, 30-second deadline and existing
  512 MiB ceiling. Publication uploads that same immutable stage and reopens it
  from byte zero for a bounded retry; verification pipelines it into the isolated
  verifier's scratch directory. A 32 MiB SeaweedFS fixture on an Apple M5 Pro
  observed 5,975,936 bytes of peak ArrayBuffer growth and 26,968,064 bytes of RSS
  growth on 2026-09-26. These are local measurements, not provider or capacity
  promises; each run prints its current receipt. An upload stream that fails after its
  first chunk now aborts the provider request without crashing the Cloud process, and
  the provider holds no partial object.
- The transfer-budget runner puts 4 MiB through a controlled local HTTPS storage
  endpoint in 64 KiB chunks. It injects one HTTP 503 into both directions, then
  records the measured upload and download rates rather than treating the configured
  chunk delay as a bandwidth promise. Separate stalled upload and download requests
  use a 120 ms operation deadline; both are refused and the download leaves no partial
  stage. A missing object is refused as well. These short local deadlines prove
  cancellation wiring and cleanup, not suitable production timeout values.
- A real PostgreSQL catalogue proves that a lost reply after an acknowledged upload
  creates one retained object and one point, while an exact publication retry neither
  recopies nor duplicates it. It also refuses a missing object and the existing
  24-hour capture expiry. A shutdown during a slow Cloud download releases the claim
  immediately without recording a verification failure or consuming a retry.
- The same receipt runs Waitron's landed snapshot worker through its public dependency
  boundary. A renewed credential reuses the one durable archive, a lost publication
  reply does not upload twice, and aborting during a controlled 160 ms archive wait
  permits no later upload or publication. This bounds worker behavior around database
  copy/encryption waits; it does not measure a deployment database or cryptographic
  throughput. Use the full two-venue runner above for real archive and restore evidence.
- The independent verifier passes each real Waitron snapshot through compatibility
  checks, SQLite integrity checks, migrations and module restore hooks, including
  the fiscal module. That fixture
  never starts the restored server or its workers. It checks that ordinary Node
  network connections, subprocesses, host-file reads and writes outside the private
  restore directory are denied. The TypeScript loader retains worker-thread access;
  the fixture therefore proves the boundaries used for trusted Waitron code, not a
  hostile-code sandbox.
- Actual source Cloud connection credentials and staff TLS keys stay out of the
  archive. A captured `backup.env` is discarded when restoring this managed test
  replacement, so it cannot resume an old destination. Customer-managed archive
  restore behavior is unchanged.
- The version 3 receipt makes the secret and identity boundaries explicit. The
  application vault file in `secrets.env` does not contain the managed recovery key and
  restores byte for byte. The receipt rejects inherited backup destinations, Cloud
  machine authority or staff TLS material. It also rejects either restore path if it
  changes the recovered local node ID, while requiring a fresh Cloud installation and
  machine public key for the replacement.
- After stopping the source servers, a disposable process runs Waitron's production
  snapshot worker, exits after upload and resumes from the same encrypted file in a
  fresh process. No new archive is created; the published monthly snapshot restores
  independently, and another restart before the next due time stays idle.
- Litestream 0.5.17 streams a committed change from each real venue database through
  encrypted, scoped storage. Cloud reads and verifies each signed Waitron pointer, then
  records its pointer time as the recoverable time. After both source servers stop, the
  runner approves one exact generation and feeds its recovery kit to Waitron's
  `restore --from-bucket` command. It interrupts the first attempt, checks that no target
  database remains, retries, and compares a deterministic database head with the source.
- The runner deletes the other venue's continuous prefix without changing its neighbour.
  Explicit snapshot fallback then restores that venue through Waitron's archive worker.
- An owner can recover an older-key snapshot after rotation with both original servers
  stopped. A wrong recovery key leaves the replacement database absent. No recovery
  grant activates trading, changes routing, retires an installation or re-enrols a node.

- The guided path uses owner HTTP approval and the production Waitron replacement
  client in fresh processes. It resumes the same request after restart, reconciles
  a lost approval reply, downloads the bound object, stages it and runs the actual
  cold-restore entry point. Venue contents, source identity and module hooks are
  checked. Cloud stays pending through staging and changes only after the local
  restore has succeeded and the replacement sends its completion report.

- After the restored test server requests reconnection, the original Cloud owner
  confirms the displayed old installation. Fresh client processes import one durable
  registration, renew a lease and publish a snapshot that restores independently.
  The venue, retained history, hostnames and tunnel address stay the same; installation
  and tunnel keys change. The old installation cannot obtain new capture credentials,
  and the other venue's route is unchanged. Closing the recovery download does not
  undo a completed replacement.

The replacement check exports the new gateway manifest; it does not install a
WireGuard interface or staff HTTPS certificate on the appliance. Use the existing
[operator remote-access procedure](local-remote-access.md) for that local setup.
Cloud registration does not change Waitron's trading or fiscal activation rules.
Production replacement and planned final-write handover remain separate work. The local
proof restores continuous data but deliberately records `activation: not-performed`.

The managed-recovery JSON receipt records exact repository heads, dirty flags,
continuous and snapshot restore timings, total replacement time, one-way digests of
the old and new recovery authorities, route preservation and a fresh post-replacement
snapshot restore. A dirty receipt is useful during development; use clean heads for
release evidence. Its checks require the real Waitron restore and verifier-process
isolation phases. The validator also refuses reused recovery authority, live old
authority or any claim that activation happened. Timings measure the local fixture,
not a production recovery target.

The transfer-budget JSON receipt separately records the exact fixture byte count,
configured chunk and deadline limits, measured rates, retry counts, lifecycle outcomes
and shutdown latency. Validate it independently with:

```sh
node scripts/verify-backup-transfer-receipt.mjs /tmp/cloud-backup-transfer-receipt.json
```

## Measure local transfer capacity

Use the disk-backed capacity profile when you need evidence for larger transfers.
It exercises Cloud's real `BackupObjects` client against a disposable TLS endpoint
at 32, 128 and 512 MiB **per venue**, with two venues uploading together and then
downloading together. It does not assemble or restore a Waitron archive.

```sh
pnpm proof:backup-capacity /tmp/cloud-backup-capacity-receipt.json
node scripts/verify-backup-transfer-receipt.mjs /tmp/cloud-backup-capacity-receipt.json
```

You need Node 26 and OpenSSL. No database, container, provider credential or Waitron
checkout is used. Before each size, the runner checks available memory and disk.
It requires 1 GiB available memory and eight times the fixture size plus 256 MiB
of free disk. These are conservative fixture admission checks, not deployment
requirements. A resource shortage records that size as skipped with its reason and
measured resources. The validator requires a result or skip for every size; a skip
does not prove that size works. If all sizes are skipped, cleanup is `null` because
no fixture ran. Each executed size must independently pass its cleanup assertions.

The version 2 receipt records the Cloud commit and dirty state, per-venue SHA-256
and byte counts, concurrent upload/download times, and memory and disk observations.
It samples process resident memory (RSS), ArrayBuffer memory, logical scratch bytes
and allocated disk blocks every 20 ms, with extra samples at completed downloads.
The process includes both TLS server and clients; these are observed peaks, not
hard memory limits or per-worker estimates. The source files, stored objects,
in-progress stages and TLS files all count towards disk use. Operating-system
caches and live-provider resources are outside those process measurements.

Each size uses different payloads and credentials for the two venues. The endpoint
verifies request signatures and enforces a venue prefix before reading or writing.
Crossed reads and writes and a correct access-key ID with the wrong secret are
refused. Uploads publish only after a full private stage passes its length check.
The runner interrupts an upload after receiving part of its body, checks that its
partial stage was removed before the retry, and verifies the retried stored object.
It breaks a download mid-body and verifies the retried digest and length. Separate
upload and download cancellations leave no partial publication or download stage;
both clients can subsequently read their original objects. Truncated downloads are refused at the transport boundary; separate clean finite
sources that are one byte short or long prove application length checking independently. A
create-only retry with another venue's bytes are refused. Before deleting its
exact temporary directory, the runner checks the store's exact object list and
empty partial/download directories. It then closes clients, requests and sockets
and verifies that the directory is gone.

The [2026-09-30 clean-commit receipt](receipts/backup-capacity-2026-09-30.json)
records Cloud `a365a142b508d9cb6f0c844650e6d5e131cd3310` on macOS arm64 with Node v26.7.0.
All sizes ran. Times below are per-venue ranges from one run; memory and disk
are the sampled combined-process/fixture peaks. MiB and GiB use powers of 1024.

| MiB per venue | Upload ms | Download ms | Peak RSS MiB | Peak ArrayBuffer MiB | Scratch GiB | Allocated disk GiB |
| --- | --- | --- | --- | --- | --- | --- |
| 32 | 139.2–140.1 | 103.6–104.3 | 182.4 | 49.3 | 0.188 | 0.188 |
| 128 | 430.0–430.5 | 352.5–353.0 | 196.5 | 56.2 | 0.750 | 0.750 |
| 512 | 1682.9–1683.4 | 1367.5–1368.2 | 228.0 | 58.8 | 3.000 | 3.013 |

This is a controlled object-store policy, not a provider implementation. Continue
running the SeaweedFS credential and conditional-write contract above, and repeat
both proofs against the selected provider before claiming provider isolation or
capacity. The existing version 1 transfer receipt still covers catalogue publication,
credential renewal, expiry and worker shutdown. CI runs the capacity boundary checks
at 1 MiB; the larger measurements are an explicit local command, with no performance
target. Live uplinks, provider throttling and durability, fleet concurrency, Waitron
archive assembly/encryption/restore and customer cancellation policy remain unmeasured.

## Internal API and retained data

`@waitron-cloud/backups` provisions storage for `test` installations in the
engineer fixtures. In customer settings, Cloud accepts a preparation venue
with a `test` lease or a real venue with a `production` lease through the
[authenticated installation adapter](authenticated-captures.md). The verifier
checks the archive against the venue's environment. The venue's owner approves
recovery and confirms the replacement in that same environment. The paired real
Waitron box check is still required before go-live.
The caller supplies a persistent 32-byte master key outside PostgreSQL; key versions
are encrypted and authenticated against their venue and version. Losing this master
key loses access to those backups. Rotation retains old versions; deletion is absent.
Use the read-only [managed-key check and recovery drill](managed-key-operations.md)
before restarting workers from a restored Cloud database or considering key retirement.

The catalogue separates upload completion from a trusted worker's verified restore
of the exact digest. Owner-authorised catalogue reads return snapshot capture times and
signed continuous recovery evidence. The portal recommends a fresh continuous source
and keeps verified snapshots as an explicit fallback. Status
contains no secret key values. Recovery targets prove possession of a fresh bound
Ed25519 key that has never been used by another recovery operation. Owner removal, account disabling, closure and expiry stop new access;
already-issued storage credentials remain usable until their 15-minute expiry.

Outside the [weekly schedule](authenticated-captures.md#delete-expired-copies-for-good), daily points expire after 30 days, monthly points after 12 calendar months, counted from the
later of the box's date and the day Cloud received them. Cleanup protects active recovery
references. Except for practice copies after go-live and [copies that their owner ordered deleted](authenticated-captures.md#delete-the-copies-an-owner-orders), it deletes nothing until Cloud's record says that another
snapshot passed its latest check and stays. After a database restore that record can be out of date;
[the rules, what they miss and the reasons it waits](authenticated-captures.md#delete-expired-copies-for-good)
are in the captures guide. It retries interrupted object deletion and removes
the incoming copy after publication; a failed removal is retried by publication. On storage that keeps
versions this only hides the incoming copy; the worker destroys it about a day after the upload began. Recovery
start and cleanup close expired operations, including those whose owner is disabled.
Verification releases the venue lock during the restore and rechecks the point before
recording the result. After a master-key error, a copy that had passed goes back to pending. Subscription
cancellation is not implemented. An owner's deletion of chosen backups works on the server and on the restaurant's page, where the list
[offers it](authenticated-captures.md#switch-deletion-on-in-a-running-cloud). Cloud's retained-snapshot
publication, conditional-conflict comparison, verification and local recovery proof stream
through bounded private stages. The end-to-end archive ceiling remains 512 MiB because
Waitron archive assembly and restore clients have not yet been proved beyond it. Production
has local synthetic transfer/concurrency evidence through that ceiling; deployment
uplinks, actual archive assembly/restoration and live-provider validation remain open.
Callers own and close their object clients.

## Recover a restaurant from Cloud

Start with **Restore from Waitron Cloud** on the replacement server's setup screen.
Open its Cloud link, sign in as an owner and enter the eight-digit code shown on the
replacement. The link identifies the request; it deliberately excludes the code.
Under **Businesses**, choose the name and then the restaurant. In customer mode, use a checked daily
or monthly backup for a Live or Preparation restaurant. In trial mode, you can
recover only a test restaurant. If the test request uses continuous recovery,
check the recoverable time before accepting the loss of later changes.
Confirm that the old server and any surviving server with newer data are stopped
or permanently unavailable. Choose **Authorise recovery**. If Cloud asks you to
verify your identity, completing that check sends the approval. Closing the
window cancels the check and leaves the request open.

Return to the replacement after approval. For a snapshot, choose a checked copy
in setup, enter that copy's master key or choose its recovery pack, review its capture
time and confirm the restore. Refresh the list if
the copy is no longer available. Waitron validates the encrypted archive after
downloading it. If Waitron refuses the copy during **Review backup**, choose another
checked copy in setup. The same approval covers it until Cloud records the restore,
the request closes or one hour has passed since approval. If the sign-in that approved
it has ended, approve the same request again first. Waitron's setup restores only
snapshots from Cloud; it has no continuous recovery from Cloud yet.
Recovery keys and storage credentials go to the replacement server.
The authorised status in Cloud means the replacement has permission to recover.
Check the result in setup before you trade.

An unapproved request lasts fifteen minutes and permits five incorrect codes. An
approved operation lasts one hour and stays bound to its replacement key.
If an approval reply is lost, the page checks the saved request. If you reload
the page, reopen the link from the replacement and enter its code again.

If another recovery blocks approval, the refusal shows when it expires. You can
close it sooner through its original link. Once it closes, start a fresh request
on the replacement server and keep the old server stopped.

Use the original recovery link to close recovery access. Closing it, losing owner access,
or disabling the account stops new downloads. Storage credentials already issued
can remain valid for up to fifteen minutes, and data already downloaded cannot be
recalled. A replacement rechecks its approval after download before staging the restore.

The [recovery contract](superpowers/specs/2026-09-24-customer-recovery-design.md)
describes the signed machine requests. Cloud approval never fences the old server,
changes routing or enrols the replacement. Complete the replacement's local checks
before trading. Production activation and planned handover still depend on the Waitron
contract described below.

## Still required before production

The historical local run recorded backup continuity across a real local gateway
replacement and restoration of a fresh snapshot published by the replacement. It exercised
Waitron's stream supervisor, signed pointer, sealed recovery kit and cold database
restore. It does not activate the target or prove that a planned source stopped at a
final write. Production replacement still needs final-write and quiescence evidence,
automatic tunnel and certificate installation, retirement of every old provider and
deployment credential, and explicit Waitron activation. Recording a `planned` mode or
an owner's confirmation does not establish those conditions.

The installation-authenticated capture/renewal adapter and Waitron client are implemented.
Scheduled capture with durable local archive spooling is implemented for test installations.
In customer mode, the owner can approve checked Live or Preparation snapshots by code.
The local worker schedules verification, retention
and abandoned-upload cleanup; the customer catalogue is paginated. Define cancellation,
production master-key custody and rewrapping, and deployment container/VM resource quotas for the
isolated verifier. The local managed-key drill now proves backup of the Cloud master key can
reopen every retained backup-key version after restart. The real recovery receipt separately
restores an older key-version snapshot after rotation. Neither proof chooses a vault provider
or adds an in-place rewrap. Run the
same provider tests against the selected Spain-region store before any deployment.
The separate [AWS Stockholm sandbox rehearsal](aws-storage-rehearsal.md) now proves
real S3 storage boundaries and local archive/continuous restoration, including actual
role-session expiry and revocation. New buckets require explicit SSE-C enablement for
the existing stream format. The rehearsal supplied the assumed-role session token
directly; the managed-stream credential interface still needs token delivery and
renewal, coordinated with Waitron. It makes no Spain-location or Google claim.
Production still needs
dynamic writer and reader credential delivery and revocation, live DNS and ACME,
production secret custody and deployment, plus the same scoped rotation, expiry,
versioning, interruption and conditional-write checks against each selected provider.
It also needs measured continuous retention, monitoring and scheduling, management-
database recovery, the planned final-write handover and target activation.
The current managed archive contains the application vault key inside Waitron's encrypted
state. A hosted target that keeps that key externally remains blocked on the
`external-vault-archive-v2` compatibility contract in the
[integration contract](waitron-integration-contract.md#external-vault-archive-compatibility-dependency).

## Run background maintenance locally

Apply all current migrations. Configure `DATABASE_URL`, a persistent
64-hex-character `CLOUD_BACKUP_MASTER_KEY`, a built `CLOUD_VERIFIER_IMAGE`, and a stable
`CLOUD_VERIFIER_OWNER` unique to this worker slot. With `NODE_ENV=production`, also set
`CLOUD_VERIFIER_SCRATCH_VOLUME` and `CLOUD_BACKUP_STAGE_ROOT` as described in
[Prepare a customer worker](backup-verifier-containment.md#prepare-a-customer-worker).
The worker needs the Docker CLI and
access to your local Docker daemon. Build the image with the
[container setup instructions](backup-verifier-containment.md#run-the-boundary-locally). Storage uses `CLOUD_BACKUP_ENDPOINT` (verified HTTPS),
`CLOUD_BACKUP_REGION`, `CLOUD_BACKUP_ACCESS_KEY` and `CLOUD_BACKUP_SECRET_KEY`.
Set `CLOUD_BACKUP_SESSION_TOKEN` when needed and `CLOUD_BACKUP_CA_FILE` for a private
local CA. The worker refuses catalogue endpoints or regions that differ from these
operator settings before sending storage credentials. `CLOUD_BACKUP_SECOND_ENDPOINT` and
`CLOUD_BACKUP_SECOND_REGION` name the second storage place; storage in the region `local` has none.
On the account server the two settings also make the list of backups
[offer deletion](authenticated-captures.md#switch-deletion-on-in-a-running-cloud).

```sh
pnpm backup:worker --once
pnpm backup:worker
pnpm backup:status
pnpm backup:worker --retry-failed
pnpm backup:worker --allow-cleanup "$venue_id" 11
```

[When to allow a clean-up](authenticated-captures.md#delete-expired-copies-for-good) explains the last command.
Status and manual retry require only database access. Retry resets at most 100 failed
jobs per command. Continuous mode processes one job at a time; `--once` schedules
bounded work and attempts one job. The queue reports pending, running, failed and
completed counts, due work (including expired leases), attempts across runs and the
oldest due time. Inspect `backup_jobs.last_error` for fixed diagnostic codes.

Only configured test venues are eligible. Verification runs immediately for new
snapshots. After success, only files from the usual schedule get routine rechecks every
seven days. A change to the checker still queues both kinds of file again
(`packages/backups/src/verification-admission.ts`, `setVerificationPolicy`).
Retention and upload cleanup run every minute.
Failures retry after 30 seconds, doubling up to 15 minutes. Verification stops after eight
attempts; retention and upload cleanup never stop. A pass starts no further copy after a minute. A search in
storage is given up after 20 to 40 seconds and a deletion after 20, each about 25 more if the database does not answer.
Until then, or longer if the network fails without closing the connection, the venue is locked: a new backup,
a restore or a go-live waits up to 10 seconds, then is refused and must be tried again. Connect for a replacement
box waits 2 seconds, then finishes without moving the backup place. Storage can still carry out a deletion already sent.
A random claim and 120-second lease fence database mutations so a late verifier cannot
replace a newer result. Crashes leave work reclaimable after lease expiry. Deletes
can repeat after interrupted work; retained snapshot protection still applies, except to a deletion already sent.

Unpublished capture requests expire after 24 hours. Cleanup waits a further 16 minutes
for issued upload authority to expire, records a tombstone, then deletes incoming
data. A stored snapshot without a point is kept and reported to the operator. Published points
keep their snapshot. Tombstones prevent capture-ID reuse, while exact committed publish retries
remain valid. Future authenticated grant issuers must enforce that same capture deadline.

Each verification imports Waitron's actual validation and restore hooks in a separate
process, checks archive identity and capture time, and restores SQLite into a fresh
private temporary directory. Keys travel through stdin and application secrets are not
inherited. The fixed Node policy reads only the installed Waitron checkout, its verifier
entry point and the private restore directory; it writes only that directory and grants
no network, subprocess or native-addon permission. The TypeScript loader keeps its
worker-thread permission.

The child has a 512 MiB V8 heap ceiling, at most 25 seconds of CPU time, a 30-second wall deadline,
a 512 MiB per-file limit, at most 128 open files and 64 KiB total output. Cancellation
kills its process group and waits for close before the private directory is removed.
Malformed archives produce a fixed failure code, resource ceilings produce a distinct
resource code, oversized objects are refused at the 512 MiB catalogue/storage boundary,
and a worker restart retries the durable job without trusting the old result. Focused
process tests exercise the fixed permission and resource policy with real children; the
database suite covers object-size refusal, while the two-venue runner exercises the loader
policy around Waitron's real restore hooks.

The legacy process-only `createWaitronVerifier` adapter cannot restore the current durable
Waitron flow: Node's permission mode refuses directory sync with `ERR_ACCESS_DENIED`.
The older native runner also retains the ordinary fiscal-authority refusal described above;
it does not qualify current recovery. Use the [test Cloud's authorised joint proof](test-cloud.md#check-real-free-and-paid-clients)
for current capture, data verification and separately authorised restore.
The backup worker CLI requires `CLOUD_VERIFIER_IMAGE`
and `CLOUD_VERIFIER_OWNER` and uses `createBoundContainerWaitronVerifier` to run the data
verifier inside a disposable container. There is no process-only fallback. Follow
[the container setup and executed proof](backup-verifier-containment.md) for total memory,
scratch, restart cleanup and deployment limits. `WAITRON_CHECKOUT` still selects the
checkout for development proofs and image builds; the deployed worker uses the image.

## Reconnect after a test snapshot restore

After Waitron starts from the verified managed restore, sign in as a local manager
and request Cloud reconnection from Cloud settings. Keep the original recovery
request open in your Cloud account. Confirm that the displayed old installation has
been taken out of service, then confirm replacement. Return to Waitron and check the
result. If a reply is lost, check again; the same request imports the same registration.

The proposal contains public installation and tunnel keys, the restored venue and
source node identifiers, and the original recovery deadline. Both the restore key
and the fresh installation key sign it. Owner confirmation replaces Cloud authority
in one database transaction, rotates the key used for new snapshots and retains old
keys for historical snapshots. Ordinary pairing still refuses a second current
installation, including when the current installation has been revoked.

Prepare/status use `/api/replacement/prepare` and `/api/replacement/status`. Owner
confirmation uses `/api/account/recovery/replace`; the existing recovery inspect
response includes the proposal and completed result. These routes remain limited
to verified test snapshots. An expired or closed recovery cannot start a replacement,
but an exact completed result remains retrievable while its installation is active.

If Waitron cannot read its saved request, choose **Get a fresh reconnection request**
on the primary box. After the hour expires, choose **Connect to Cloud** and select
the existing restaurant (Waitron `docs/developers/cloud-connection.md:775–785`).
Cloud accepts `POST /api/replacement/reissue` when the separate
recovery key remains usable and the restored recovery is still open within its
original hour. Sign the ordinary nine-field v2 replacement payload with action
`reissue`, using that recovery key and a fresh installation key. Generate a fresh
tunnel key too; retaining the pending proposal’s tunnel key is refused. Cloud returns
`state: "awaiting_owner"` with the new public keys; it keeps the recovery ID,
venue, source node and deadline. It does not activate the keys or retire the old
installation until you confirm replacement through the existing recovery page.

The box must move the unreadable replacement file aside and save its fresh keys
before sending. Retry a lost reply with those same keys. An identical retry returns
the saved proposal, or its completed result if you have since confirmed it;
different keys after completion return `409 conflict`. Requesting new keys while
the recovery page is open means your confirmation applies to its latest proposal.
Missing recovery authority, expired or closed recovery and lost keys after
completion cannot use this repair. No production recovery is enabled.

## Managed-stream identity

Use the same Cloud venue id for pairing, streaming and recovery. The stream configure
request carries its configuration revision, source node id and pointer signer; Cloud
derives `streamId` from the authenticated installation. The returned bucket prefix is
the full `streams/<Cloud venue id>/` folder. Read `current.json` directly in that folder.
Managed recovery emits only `WAITRON-RECOVERY-KIT-2` with `version:2` and `streamId`;
old kits cannot be used with the v2 Waitron reader.

Migration 064 clears old pointer observations and closes unfinished continuous
recoveries, so observe a new signed pointer and authorise recovery again after the
cutover. It expires unclaimed recovery codes and deletes pending replacement
proposals. It retains completed replacement results, venues, installations, stored
backup objects and keys. The PostgreSQL checks are in
`packages/registration/test/pairing-v2-migration.test.ts`.
