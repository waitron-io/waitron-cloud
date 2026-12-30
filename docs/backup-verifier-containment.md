# Bound a backup restore without taking down its worker

A restore allocates native buffers and creates many files. A JavaScript heap limit and a
per-file size limit leave both totals open. The backup worker now sends each downloaded
snapshot into its own disposable Docker container, so a failed restore can release its
resources without taking down the worker.

## Run the boundary locally

Build the image and enable the optional profile as described in
[local deployment](local-deployment.md#enable-integration-profiles-deliberately).
The builder archives one committed Waitron revision and installs its Linux dependencies.
Untracked files, local credentials and venue data never enter the build context. Supply a
trusted image; changing an image tag after worker startup does not change its pinned image ID.

For a worker outside Compose, set `CLOUD_VERIFIER_IMAGE` and a stable, unique
`CLOUD_VERIFIER_OWNER` for that worker slot. It needs the Docker CLI and access to the local
daemon. Missing configuration fails before claiming a backup job. Only the recovery key,
source node identity, module versions, capture time and encrypted snapshot travel through
stdin. Database, provider, stream and master keys stay with the trusted worker.

The container runs as uid 1000 with no capabilities, no network, no shared
memory segment and a read-only root filesystem. It retains the Node permission,
CPU, file, descriptor, heap and output limits. The loader needs worker threads, so Node's
permission model alone is not the security boundary. Docker also denies external network
and image writes when a test deliberately bypasses the Node permissions.

The default is 1024 MiB total memory, including scratch, with memory-plus-swap set to the
same value. Without a disk, the test worker has 256 MiB of temporary memory for files. That cannot verify compressed backups from Waitron #4204 onward. Use disk-backed scratch wherever you verify those backups. Docker documents these controls in
[resource limits](https://docs.docker.com/engine/containers/resource_constraints/) and
[tmpfs mounts](https://docs.docker.com/engine/storage/tmpfs/). The input and restored copy
both count against scratch. The ceilings are independent: a tight memory setting may
fail before the scratch quota is full. The 512 MiB catalogue limit is an upload ceiling, not a promise
that a snapshot of that size fits this verifier configuration.

## Build the verifier for the Amazon test box

The Stockholm and Kind service rehearsals and the single-host Amazon backup worker share the
[Amazon test target](../deploy/backup-verifier/amazon-test-target.json). It pins the Waitron
release and backup format, which the build checks against the compiled verifier.

For the single-host test Cloud upgrade after Stockholm, use the matching Cloud image, verifier
image and database policy. Follow [these steps](#change-the-worker-with-the-checker).

On your isolated Linux Docker host, set `WAITRON_CHECKOUT` to a checkout that
contains the pinned commit and set `NODE_AUTH_TOKEN` as for a local verifier
build. From the Cloud repository, fetch the exact source if needed and build
the image. The default tag is `waitron-backup-verifier:amazon-test`. Set
`CLOUD_VERIFIER_IMAGE` to use a different tag.

```sh
revision=$(node -p 'require("./deploy/backup-verifier/amazon-test-target.json").runtime.revision')
git -C "$WAITRON_CHECKOUT" fetch --no-tags https://github.com/clintongormley/waitron.git "$revision"
node scripts/build-backup-verifier.mjs --amazon-test
```

This builds a local image from the committed target. It does not change which checker the
database names. The Amazon trial needs a separately configured upload
and test backup worker before a paired box can use it.

`--commit "$revision"` builds the image that the
[checker switch](#switch-to-the-checker-from-another-waitron-release) builds. Its ID differs from
the `--amazon-test` image because it writes its own description instead of checking the committed one.

## Switch to the checker from another Waitron release

The checker is the verifier image, built from one Waitron release. After a release that changes
Waitron's database or backup format, copies from updated boxes are refused until you switch to
a checker built from that release. Also switch after a release that changes a module's data checks,
package version, dependencies or check version without a new migration: copies can still pass then,
so no [warning email](authenticated-captures.md#get-told-about-backup-problems) is sent, but updated
boxes are offered none. One command builds the checker, prints how it differs from the one in
use, and saves it after you type `yes`.

Run it from a clean checkout of this repository on a machine with Docker, using the same
processor type as the Cloud host. `WAITRON_CHECKOUT` is a Waitron checkout that contains the release,
`NODE_AUTH_TOKEN` can read its private packages, and `DATABASE_URL` is the Cloud database.

```sh
git -C "$WAITRON_CHECKOUT" fetch --tags https://github.com/clintongormley/waitron.git
node packages/backups/src/checker-switch-cli.ts v1.2.3
```

Give the version as its tag or as a full 40-character commit. The command lists each module that
was added or removed, has a higher or lower database number, has the same number with changed
contents, or has other changed details. `yes` saves the checker as the one in use and as
**release ready**, which lets Cloud offer the copies it passes. Do not run it on a Cloud with real
venues until the [release gates](test-cloud.md#release-driver-handoff) allow snapshots there.
Any other answer changes nothing. An unknown version, a failed build or an invalid description also changes nothing. Running it
again with the same description and image says that the checker is already in use. If Docker no
longer has the earlier build in its cache, a new build can have a different image ID, and the
command then asks again.

**Choose the moment.** After a switch every copy is checked again, one at a time, and none is
offered for a restore from Cloud until it has passed. Meanwhile the owner can still download a copy
from the venue's page, whatever its check result, and restore that file. A
venue whose copies have not passed again can also count as having no checked copy from the last
48 hours, and its owner can get that email. Have the new worker ready before you type `yes`.

Some copies can never pass the new checker. Until its first real venue, Waitron rewrites its starting
database in place, so a copy made before the last such change is refused (`target_incompatible`) for as
long as the new checker is in use. Reset the boxes onto the new release first (this erases their data; an
update alone will not start), then switch the same day and take new copies. A weekly copy the earlier
checker called invalid counts as failed, and the clean-up keeps only copies still waiting for their check: if
the switch waits into the next month and a newer copy passes first, the older one can be deleted before it is
checked again.
A box set up with letters in its invoice codes on a Waitron from before #7932 filed its number without them:
its copies fail (`module_integrity`) until it is reset.

An open recovery pauses until the same copy passes again. If the box accepts the new
checker’s result, it can then report the restore and finish replacing the old box while
the recovery is still open. Cloud uses the box description saved at approval.
If it is incompatible with the new checker, that recovery stays blocked under
that checker even if you update the box. Before you switch, wait until this lists nothing:

```sql
SELECT id, venue_id, status, expires_at FROM backup_recoveries
WHERE source_kind='snapshot' AND status<>'closed' AND expires_at>now();
```

A finished recovery stays listed until its hour is up. Also check that any box just replaced shows
that it is connected. A switch can delay or block collection of its new registration.

### Change the worker with the checker

The command changes the database only. The backup worker keeps the image it was started with, and
an image that does not match the database checks nothing. For the Amazon test Cloud, do the rest
by hand in this order:

1. Run the command and answer `no`. Note the image ID it prints after `local.waitron-verifier@`.
   The image is tagged `waitron-backup-verifier:<commit>`.
2. Save the checker's description into this repository, and get that change reviewed and merged.
   The worker refuses a checker whose Waitron commit is not the one in this file.

   ```sh
   docker run --rm --network none --entrypoint cat <image ID> /verifier/target.json \
     > deploy/backup-verifier/amazon-test-target.json
   ```

3. Build the Cloud image from that change. Load it and the checker image as in step 1 of the
   [image upgrade](test-cloud.md#upgrade-the-shared-test-cloud-image); the deployment driver
   refuses a changed Cloud image. Confirm that the host shows the same checker image ID. A
   different ID does not match what the command saves.
4. Stop the `backup-worker` container, then resolve any
   [unfinished check](#use-a-private-disk-for-the-venue-level-trial) with the old image. Then do
   step 2 of the image upgrade, which stops the other services and keeps PostgreSQL running.
5. Set the old checker's state aside. The worker refuses to start with state saved under another
   checker image. `<Cloud image ID>` is the old or the new one.

   ```sh
   docker run --rm --network none --user 0 --entrypoint mv \
     -v waitron-cloud-test_test-backup-verifier-state:/state <Cloud image ID> \
     /state/verifier-controller /state/verifier-controller-<old Waitron commit>
   ```

6. Run the command again and type `yes`. Check that it prints the image ID you loaded.
7. Do steps 3 and 4 of the image upgrade. Include `deploy/test-cloud/compose.amazon-backups.yaml`
   among the Compose files, and set `CLOUD_VERIFIER_IMAGE` to the new checker image ID.
8. Confirm that the worker passes a copy.

To go back, stop the services, resolve any unfinished check and set the new state aside in the
same way. Run the command with the earlier release and compare the image ID it prints with the
earlier checker's. If they match, rename the old state back to `verifier-controller`. If not, load
the image it built and leave both states aside. Then start that checker with the earlier Cloud
image. If the new Cloud image added a database migration, the earlier one refuses to start: build a
Cloud image from the current source with the earlier `amazon-test-target.json` instead. Every copy
is checked again then too.

A worker started outside Compose with `pnpm backup:worker` takes the checker's commit from
`CLOUD_VERIFIER_WAITRON_REVISION` instead of the file in step 2. Without that setting it accepts only
the commit in `deploy/test-cloud/backup-verifier-runtime.mjs`, or the one in `streamed-target.json` when
`CLOUD_VERIFIER_SCRATCH_VOLUME` is set. The local stack's `backups` profile does not pass the setting,
so it cannot follow a switch. Before starting such a worker with another checker image, stop it,
resolve any unfinished check and rename `verifier-controller` in its `LOCAL_STACK_CONFIG_DIR`. A venue-level test worker started with
`node deploy/test-cloud/backup-worker.mjs` takes it from `streamed-target.json`. A Cloud with no
backup worker checks nothing, so a switch there leaves every copy unchecked.

The Amazon host publishes no database port. Reach it from the build machine through SSH: forward
a local port to port 5432 at the address `docker inspect` gives for the `postgres` container, and
use `runtimeEnvironment('migrate', …)`'s `DATABASE_URL` with that local port in place of
`postgres:5432`. Keep the URL out of shell history and logs.

On 24 December 2026 the command was run on a Mac against a throwaway database, from the
Amazon release pinned then, `71daa2410a`, to Waitron `280095271b`. It built the image, listed the
changes, kept the policy after `no`, saved it after `yes` and then reported it as already in use. Renaming the state was
tried on a Mac: the worker's state check then accepted the new image, and the old one again after
the rename back. The steps on the Amazon host, the SSH route and a check of a real copy with that
image were not run.

Later that day the command built the checker from Waitron
`948e12ea6ecf19b3b126a0c74a9734e1de491875`. After `no`, its description was saved as both
`amazon-test-target.json` and `streamed-target.json`, and the `--amazon-test` and `--streamed`
builds accepted it. On the same Mac the worker's own container call then checked copies made by
that Waitron's Cloud backup code, one of a practice venue and one of a venue with four fiscal
records. With 1 GiB of disk scratch, the new checker passed both. It refused the second copy
without its `backup-mark.json` (`archive_invalid`) and passed the same copy repacked with it. The
`71daa2410a` checker refused both copies (`archive_invalid`). With the default 256 MiB in-memory
scratch, both checkers stopped at `resource_limit` on that second copy. These runs used no Cloud database job, no
upload and no Amazon host. The service rehearsals that read these files, through `integration-verification-target.mjs` or the
[release rehearsal's](local-deployment.md) `--streamed` build, were not run with them. A later Waitron can need another rebuild even
without a database change: [when to switch](#switch-to-the-checker-from-another-waitron-release).

On 30 December 2026 both files were rebuilt from Waitron `d6f5035eb5896410fb382644df0e6d1eaf65824a`,
the open pull request #7932, whose checker accepts a box number that starts with the venue's letters
(`B2-0FY3V`). The `--amazon-test` and `--streamed` builds accepted them. **Do not switch a Cloud to this
build.** Wait until #7932 has landed and both files are built again from the landed commit: the worker
compares the whole commit, so switching now would mean switching twice.

With `<checker image ID>` from the `--amazon-test` build, this checks that such a copy passes, and one
without letters too. Ordinary CI skips it, because no workflow builds a checker image. Run it by hand each
time these files are rebuilt:

```sh
TEST_CLOUD_WORKER_VERIFIER_IMAGE=<checker image ID> \
  node --test deploy/test-cloud/verifier-box-number.test.mjs
```

It uses the worker's own container call with 1 GiB of scratch, but no Cloud database job, upload or
Amazon host. A checker built from `2d591d0d5a`, the commit #7932 starts from, refused the copy with letters
(`module_integrity`) and passed one without.

## Prepare a customer worker

With `NODE_ENV=production`, give each worker its own 16 GiB ext4 disk.
Use the [disk commands below](#use-a-private-disk-for-the-venue-level-trial)
with a unique path and volume name. Replace the example label value with
that worker’s unique `CLOUD_VERIFIER_OWNER`. Set `CLOUD_VERIFIER_SCRATCH_VOLUME`
to the volume name. Run the worker as user 1000, group 1000, and keep the work directory private to that user.
After a reboot, remount the same disk on the Docker host with the same flags
and path. The worker must see that directory at the same absolute path.
Set `CLOUD_BACKUP_STAGE_ROOT` to an absolute directory on a separate 5 GiB
disk for downloads. You provide the separation.

At startup, backup checks and deletions wait until the disk is available. The worker
prints a startup error and exits with code 1. Even a first start refused
for low space can bind the controller to that volume.

Before adding the first disk or changing the volume or image, stop the worker, resolve unfinished
checks and set aside its `LOCAL_STACK_CONFIG_DIR/verifier-controller`
directory. [Match the checker to Waitron](#switch-to-the-checker-from-another-waitron-release).
For a disk worker the default revision comes from `streamed-target.json`.

At startup, after reclaiming old work, the production worker requires
9,472 MiB free. That allows 512 MiB each for the encrypted and decrypted
files, 4 GiB each for the expanded archive and database, and 256 MiB
kept free. The worker runs one check at a time per database schema.
Budget 1 GiB for the checker plus memory for the worker. The
[local check](test-cloud.md#check-a-small-compressed-backup) caps the worker
at 256 MiB. It does not measure a full-size backup or a production host.
You can still inspect status and retry failed jobs without the disk.

## Use a private disk for the venue-level trial

Keep the encrypted input and unpacked database on a dedicated scratch filesystem so
they fit beside the verifier's 1 GiB memory limit. On your isolated Linux Docker host,
allocate a 16 GiB filesystem for the named scratch volume. The filesystem bounds total
writes, including the input, the unpacked archive and the restored database.

```sh
scratch=/absolute/path/to/worker-verifier-scratch
size=16G
volume=streamed-verifier-scratch
mkdir -m 0700 "$scratch"
mkdir "$scratch/mount"
fallocate -l "$size" "$scratch/disk"
mkfs.ext4 -q -m 0 "$scratch/disk"
sudo mount -o loop,nodev,nosuid,noexec "$scratch/disk" "$scratch/mount"
sudo install -d -m 0700 -o 1000 -g 1000 "$scratch/mount/work"
docker volume create --driver local --label cloud.backup-verifier.scratch=waitron-cloud-test-backup \
  --opt type=none --opt o=bind --opt "device=$scratch/mount/work" "$volume"
```

The switch command below builds the paired Waitron image.
When you update the image, stop the worker. After an unclean stop, wait for the old attempt's
deadline, up to five minutes. From the previous Cloud checkout, run
`node deploy/test-cloud/backup-worker.mjs --once` with the old image, controller state and policy.
It reclaims expired work and may process one job. Confirm
that the verifier container has stopped and its scratch directory is empty before switching.
Start the new image with a fresh controller state directory and the matching policy below.
Keep the old checkout, image and state for rollback. Rolling back also requires its old policy, and
copies checked only under the new policy then need rechecking.

Cloud does not offer a retained copy for a restore, or for **Download database**, until it passes
the new check. Its owner can still use **Download**. To find disposable
venues that need a reset and fresh backup, run this against the test database after rechecking.

```sql
SELECT DISTINCT p.venue_id FROM backup_points p
JOIN backup_point_qualification q ON q.point_id=p.id
WHERE q.last_reason='target_incompatible' AND p.deleted_at IS NULL;
```
Run the venue-level test worker as uid 1000 on the same Linux host as its database
so the worker can clear scratch and both use the same clock. Put the pinned image ID in
`CLOUD_VERIFIER_IMAGE`, its own controller state directory in `CLOUD_VERIFIER_STATE_DIR`,
the volume name in `CLOUD_VERIFIER_SCRATCH_VOLUME` and the worker's separate 5 GiB
[staging directory](local-backups.md#use-disk-stages-for-the-local-publication-trial) in
`CLOUD_BACKUP_STAGE_ROOT`. The trusted worker accesses the mounted directory on
the host. Keep the loop mount's `nodev,nosuid,noexec` flags when remounting it. The
child sees the volume as its only writable mount at `/scratch`.

Before starting the worker, [switch its disposable database](#switch-to-the-checker-from-another-waitron-release)
to the release named in the streamed target. The policy pins the target and image together
so a different image cannot qualify a snapshot. With `DATABASE_URL` pointing at the
venue-level test database, `WAITRON_CHECKOUT` and `NODE_AUTH_TOKEN` set as for a build, run
this from the repository root. Then set `CLOUD_VERIFIER_IMAGE` to the image ID it prints,
the part after `local.waitron-verifier@`.

```sh
node packages/backups/src/checker-switch-cli.ts \
  "$(node -p 'require("./deploy/backup-verifier/streamed-target.json").runtime.revision')"
```

```sh
CLOUD_VENUE_SERVICE_LEVELS=test node deploy/test-cloud/backup-worker.mjs --once
```

The worker has six minutes to keep its claim on a job. Verification has five
minutes, with the final 30 seconds reserved for cleanup and recording the result.
The controller confirms the exact child is gone, restores write permission on any
read-only scratch directories and removes their contents without following links.
When you restart the worker with the same image, use the same volume and controller state
to reclaim expired work. If you reboot the host, remount the same filesystem at the same path before
starting the worker. If the controller cannot confirm the child's removal or the
volume's emptiness, it withholds the result.

The disk-full test needs a separate, disposable filesystem. Repeat the filesystem
setup with `scratch=/absolute/path/to/throwaway-verifier-scratch`, `size=64M` and
`volume=streamed-verifier-test-scratch`. Use the same format, mount, directory ownership
and volume options. Run the test as uid 1000 so it exercises unreadable scratch folders
with the worker's permissions. This case runs on demand on Linux.

```sh
TEST_CLOUD_VERIFIER_SCRATCH_VOLUME=streamed-verifier-test-scratch \
  node --test --test-name-pattern='disk-backed verification exposes' \
  packages/backups/test/bound-container-verifier.test.ts
```

## Failure and restart

Memory exhaustion or a full scratch volume refuses verification with
`backup.verifier_resource`. A deadline is reported as `backup.verifier_timeout`, not as
proof of a memory boundary. The scratch diagnostic is advisory: child error text can also produce a resource code.
A completed restore refusal, including resource and deadline limits, remains a failed
verification. It means that this copy did not restore within the configured limits, not
necessarily that its bytes are corrupt. Archive output and error details are not returned
in diagnostics.

The process adapter recognises V8's fatal heap-exhaustion report as it arrives and
kills the child, then waits for its process and output pipes to close. Linux crash
collection can delay a fatal process exit even with core-file size set to zero, so
waiting for exit alone can turn a known resource refusal into a watchdog timeout.
The same output bound still applies, and private error text stays inside the parent.
This is an advisory stderr classification: a child that prints a matching fatal line
is stopped even if it would otherwise return valid JSON. The marker is not an
independent measurement of memory use.
You can exercise delayed exit and split diagnostic chunks with
`node --test packages/backups/test/verify-process-heap.test.ts`.
The detector scans new text with a bounded phrase suffix. Run
`node --test packages/backups/test/verify-process-scanning.test.ts` to exercise
one-byte delivery, line boundaries and the scan-work limit.

For a resource refusal, you can compare the container entry process and child process
IDs, the child exit or signal, and fixed heap, scratch and file-limit indicators.
The legacy container adapter also reports Docker state and Linux memory-event
counters before and after verification when its cgroup exposes them. Missing counters
remain unknown. The child indicators and exit 73 are advisory; they do not establish
that the kernel killed the container. The adapter itself sends SIGKILL when it detects
a fatal heap report. Scratch and file-limit indicators come from child text, so they
cannot independently prove exhaustion. Raw child text stays private. Run
`node --test packages/backups/test/*resource-diagnostics.test.ts` to check the report
through controlled child, entry and Docker boundaries without a Docker daemon.

A failed download, Docker connection or start, container cleanup, configuration, input
transfer or result protocol leaves a refused copy refused and sets a copy that had passed back to pending.
The worker records `verification_unavailable` and retries the same snapshot. It does not
write a `backup_verifications` row or turn an uncertain copy into a failed-copy alert.
A new copy stays pending. While no copy has a current pass, clean-up deletes no expired copy, except practice copies.
Custom restore adapters must use `backup.verifier_*` codes for infrastructure failures.
Only `backup.verifier_failed`, `backup.verifier_resource` and `backup.verifier_timeout`
within that namespace mean completed refusals; an unfamiliar code stays uncertain.
An ordinary restore exception still means a completed refusal under that interface.
Stage cleanup cannot replace a primary refusal or cancellation. When the restore succeeds
but its stage cleanup fails, the job retries as unavailable.

Retries keep the existing eight-attempt budget and exponential delay from 30 seconds to
15 minutes. An exhausted job appears as parked in operations status. Once you restore the
service, use `pnpm backup:worker --retry-failed` to retry parked jobs. Cancellation returns
the claim without spending an attempt. If PostgreSQL goes away before the result can be
committed, the worker cannot release its claim immediately; another pass can reclaim it
after the existing 120-second lease expires. The snapshot receives no invented verdict.
Apply migration 029 before starting this worker so the job table accepts the new code.

The adapter keeps `docker start -ai` attached while it starts the container.
Archive input waits until inspection reports that startup has completed. The runtime can install its OOM watcher
only after the process starts. Sending archive bytes during that interval lets a
fast restore exhaust memory before the watcher exists. In a local Docker 28.0.4
probe, delaying the runtime start return by two seconds reproduced a resource
refusal with exit 73 and `OOMKilled=false`. The same probe with start acknowledged
before archive input reports `OOMKilled=true`; scratch refusal and a later valid
restore also pass. All memory, scratch, network, mount and deadline checks remain.
The original Ubuntu failure lacks these timing details, so this probe establishes
an executable failure mechanism rather than its exact historical trigger.

Cancellation removes the container and waits for its local attach process to exit. A
30-second watchdog inside the container also ends work if the parent is killed. Startup and each new restore
reclaim only containers carrying its owner label whose 60-second ownership deadline has
expired. It leaves recent results alone while another pass reads them. Once ownership expires,
cleanup removes the container even if it is still running; a stalled pass cannot retain
resources indefinitely. If another pass removes a listed container before reclamation
inspects or removes it, the exact missing-container diagnostic for that ID is accepted.
If Docker reports that removal of that exact container is already in progress,
reclamation retries within one ten-second removal budget. It fails if removal does
not finish within that budget.
A missing container during active result inspection still fails verification as
unavailable, and other Docker errors still fail. Do not scale the Compose backup service without assigning
distinct worker owners. Use a different
owner value for each worker slot. An abandoned container retains its scratch until removal;
the next restore or startup after its deadline reclaims it. You can also remove that exact
owned container explicitly. Cleanup failure
is an infrastructure error, never successful verification. If Docker is unreachable during
cleanup, removal must wait for the daemon to recover and an owner-matching startup or
restore to reclaim the expired container. The adapter bounds each Docker command to ten
seconds; an unreachable host cannot promise immediate cleanup.

## Executed proof

Run the focused hostile fixtures and PostgreSQL worker test:

```sh
pnpm --dir packages/backups exec node --test test/container-verifier.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/container-worker.test.ts
TEST_CLOUD_SNAPSHOT_PROOF_IMAGE=<local-cloud-image-id> \
  TEST_CLOUD_SNAPSHOT_VERIFIER_IMAGE=<pinned-verifier-image-id> \
  node scripts/backup-verifier-proof.mjs /tmp/backup-verifier-proof.json
```

The current producer runs the target-bound scenario described in the
[test Cloud guide](test-cloud.md#backup-verifier-boundary). It saves incomplete
version 2 evidence and exits with status 1 while ordinary recovery lacks its
separate authority and the remaining same-run controls are unfinished. The older
two-venue assertions remain in `runLegacyBackupVerifierProof`; the historical
results below do not qualify the new contract.

The 2026-09-29 local run used Docker 29.3.0. Native `Buffer` allocations hit the 192 MiB
memory limit with Docker `OOMKilled=true`. Many 512 KiB files hit the 16 MiB total scratch
limit with `OOMKilled=false`; both returned resource refusal. A separate Docker-exec
probe measured the full scratch filesystem as 16,777,216 bytes total and zero bytes
available while the allocating child was still alive. The same parent subsequently
verified a valid snapshot. Input staging exhaustion, interrupted upload, cancellation,
worker kill/restart and simultaneous venue fixtures also ran. A PostgreSQL worker recorded
three failed verifications (memory, scratch and wrong identity), then verified valid work
without mixing the two venues.

D37's executable outage proof runs with:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test --test-timeout=120000 test/verification-infrastructure.test.ts test/worker.test.ts
```

The local proof stops and restarts its own PostgreSQL container after a successful restore
but before recording the result, then expires the lease in SQL and retries the same copy.
The initial run recovered in 1.38 seconds; it does not measure the normal 120-second lease
wait. A separate case points only the worker's Docker client at a missing socket, restores
its connection, and verifies the same snapshot. The other organisation's malformed
snapshot remains separate and gets a real failed result. The shared Docker daemon is never
stopped. A Docker CLI fault wrapper also refuses `start` on a real created container and
checks that it is removed. An external SIGKILL of a running container returns an
infrastructure error and removes that container. Injected fixed cleanup/configuration/input/output errors prove
retry budgets and preservation of a previously verified fallback; they do not simulate a
physical host crash. Existing container-death and expiry tests prove later reclamation.

The real-restore proof used Waitron `00496fcd182a5c2c9189cc3faf0f8f22d3baf8ac` and image
`sha256:f2ccb8b08b814f5130604984a89e198f3c91f64780320d5d219a8317ea987867` with 1024 MiB
memory and 256 MiB scratch. Two independently captured encrypted snapshots passed SQLite
integrity and the fiscal restore hook. Swapping venue keys/identity failed; a later valid
restore passed. No owned container remained. No restored primary was activated and no production
resource was used.

These receipts establish local resource enforcement and the tested restore path. They do
not establish kernel escape resistance, hostile native exploit containment, production
host configuration, fleet concurrency capacity or the memory needed by large venue archives.
The trusted orchestrator still has Docker authority. Keep production deployment and host
hardening as separate work.
