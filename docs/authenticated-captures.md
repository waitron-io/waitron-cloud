# Deliver snapshots from a connected Waitron server

Cloud accepts signed snapshot uploads from paired preparation and real boxes
after you provision their storage with the trusted operator API. Engineer test installations can do the same in their local and Test Cloud
settings. The installation cannot choose its destination, read retained archives
or mark an upload as verified.

## Enable the local adapter

Apply all current migrations, including 016. Configure the account server's usual
email, rate-limit and installation-issuer settings, plus these, named as for the
backup worker: `CLOUD_BACKUP_MASTER_KEY`, `CLOUD_BACKUP_ENDPOINT`, `CLOUD_BACKUP_REGION`,
`CLOUD_BACKUP_ACCESS_KEY`, `CLOUD_BACKUP_SECRET_KEY` and optional
`CLOUD_BACKUP_SESSION_TOKEN` / `CLOUD_BACKUP_CA_FILE`. The master key is the same for
both. On Amazon the storage key is not. Leave out the second storage place's two settings,
`CLOUD_BACKUP_SECOND_ENDPOINT` and `CLOUD_BACKUP_SECOND_REGION`, until
[deletion is switched on](#switch-deletion-on-in-a-running-cloud).

In Amazon's cluster leave out the access key, the secret key and the session token: at
`https://s3.<region>.amazonaws.com` each program then uses the role it runs under, the server's with
[its rights](aws-infrastructure.md#what-the-account-server-may-do-in-storage) and the worker's with
[other ones](aws-infrastructure.md#what-the-backup-worker-may-do-in-storage). On a machine without such roles give
each program a key of its own: the worker's cannot store copies. Half a key, an empty
access or secret key, an empty session token without a key, any other address under `amazonaws.com` or
`amazonaws.com.cn`, or no key at any other storage stops the start. If the server finds no role, it starts and logs
`Account server could not sign in to Amazon for backup storage`. Until it can sign in, every upload, download and
restore fails.

`CLOUD_BACKUP_AUTHORITY` says how the server gets a key for a restore. On Amazon use
`{"restoreRole":"arn:aws:iam::<account>:role/waitron-es-<cell>-restore"}`.
The server also accepts `streamRole` alongside `restoreRole`, with the full name
`arn:aws:iam::<account>:role/waitron-es-<cell>-stream`. Leave it out until the
box can renew its permissions and the paid restart check passes.

The [Spain rehearsal template](../deploy/kubernetes/country-runtime.mjs)
sets the account service to production mode when you select `liveBackups`.
It configures both scheduled and live storage. Supply `password-corpus` in
`spain-rehearsal` and `backup-master-key`, `recovery-active-key-id` and
`recovery-keys` in the `spain-account` secret. The password list shares the
[1 MiB ConfigMap limit](https://kubernetes.io/docs/concepts/configuration/configmap/)
with the other settings in `spain-rehearsal`. Leave the option off until
you have a backup worker to check scheduled copies and
[Billing applies service changes](backlog/billing.md).

For any other storage, set `CLOUD_BACKUP_AUTHORITY` to a JSON
object with `issuer`, `audience`, `keyId`, `privateKey` (RSA PEM, at least 2048 bits) and `roles` with `capture`,
`stream` and `restore` role names. The server refuses to start with the wrong form or with both.

For imitation storage, configure that issuer's public JWKS and matching scoped policies
in your local storage provider. Treat this setting as a secret. The executable
[local proof](local-backups.md) creates the disposable issuer/provider configuration
for you; this does not configure an AWS account.

Run `pnpm account:serve`. With no backup settings, capture endpoints return 503.
Partial settings fail startup. Cloud pins object access and upload signing to the
operator's configured storage endpoint and region. It asks for restore keys at the same
endpoint, but on Amazon at the region's own address for them, such as
`sts.eu-south-2.amazonaws.com`.

For a customer-shaped local rehearsal, run both the account server and
`packages/backups/src/worker-cli.ts` with `NODE_ENV=production` and the existing
local storage settings and [private verifier disk](backup-verifier-containment.md#prepare-a-customer-worker). Keep the engineer plan settings unset.
The rehearsal provisions a real venue through `BackupCatalogue.provision` with
customer snapshot mode enabled.
A preparation venue uses a signed `test` lease and a `preproduction` archive.
A real venue uses a signed `production` lease and a `production` archive. For
recovery, configure the account server's `CLOUD_RECOVERY_ACTIVE_KEY_ID` and
`CLOUD_RECOVERY_KEYS` as well. The venue's owner must approve the v2 snapshot
recovery. The replacement signs for the same environment. You configure backup
storage and the verifier for the one-host deployment. A real box must pass the
paired Waitron upload and restore check before venue go-live.

## Assign storage to a real venue

Configure the account server first. The [one-host stack](../deploy/one-host/README.md#take-a-preparation-venue-live)
does not supply backup settings. Use the server’s own environment, including
`DATABASE_URL` and the same backup master key.

All venues are to share the one pair of snapshot buckets that the
[Amazon set-up](aws-infrastructure.md#keep-venue-storage-encrypted-and-its-retained-versions-recoverable) makes, in Spain and
in Paris. Give each venue the name of the bucket in Spain. The set-up gives the pair its protections, its copy rule, an
alarm for a failed copy, and the rights of the [backup worker](aws-infrastructure.md#what-the-backup-worker-may-do-in-storage)
and the [account server](aws-infrastructure.md#what-the-account-server-may-do-in-storage). Each file has its own random name,
and each venue's files are locked with its own key.

**A wrong setting on the shared pair hurts every venue at once.**

At Amazon, the command refuses a venue's first assignment to any other name, because Cloud could not fetch monthly backups
from it. The name must be `waitron-es-snapshot-<account>-eu-south-2`, with the account number in Cloud's restore role. You can
still repair a location already assigned under another name.

Check the first assignment carefully. Confirm the venue ID, check that the bucket
exists, and verify the endpoint and region. The
command cannot tell that the bucket is missing or that the master key is different on first use.
It cannot change the bucket later. Run this from the Cloud checkout with the
venue ID and bucket name.

```sh
node packages/backups/src/provision-snapshot-cli.ts "$venue_id" "$bucket"
```

The command records the location for the active box. It does not contact storage.
Check the venue, box and location in the JSON it prints. If the command fails,
read the reason on standard error. Use the same bucket to repair a location left on a retired box. Repeating the
command on the same box leaves its service state alone, including a failure.

After a file restore, approve **Connect** for the same real venue. Cloud moves
the existing location to the replacement with a new key. If the move fails,
Connect can still finish. The same happens when Cloud [moves to a restaurant's new box](../deploy/one-host/README.md#move-cloud-to-a-restaurants-new-box): the box moves and the location can stay behind. This can also happen when the clean-up is deleting a copy at that moment. Look for `Cloud backup transfer failed` and the venue
ID in the account server log. Cloud queues an email for the configured, verified
operator when available. The log may be your only warning. Until you repair
the location, scheduled uploads stop and a Cloud restore can fail at replacement
confirmation (`packages/backups/src/replacement.ts`, `complete`).
At startup, the server logs missing `CLOUD_BACKUP` settings if a real venue
already has a location.

Run the account HTTP tests in `test/pairing.test.ts` and `test/server.test.ts`
with `--test-name-pattern='snapshot place'` for local checks of these paths.

## Switch a restaurant between daily and weekly

**Do not use this until the owner says that weekly backups may start.** Every restaurant is on daily backups until then.

Before you switch a restaurant to weekly:

- The restaurant needs a working live backup. Without one, its box keeps sending a copy every night, and Cloud then keeps
  only the newest file and the monthly ones.
- The backup worker needs `CLOUD_BACKUP_SECOND_ENDPOINT` and `CLOUD_BACKUP_SECOND_REGION`. Without them no monthly copy
  reaches Paris and nothing is deleted. **With them the worker can delete expired copies of every restaurant for good**, so
  follow [Switch deletion on](#switch-deletion-on-in-a-running-cloud) to set them.
- The running backup worker must be one that looks in Paris just before it deletes a month's file in Spain, and that keeps a
  weekly file with no check result while its month is not in Paris. An older worker can delete the last file of a month.
- Finish the [deployment order](waitron-integration-contract.md#weekly-backups-a2330-local-only), the move to the
  [daily filter](aws-infrastructure.md#keep-venue-storage-encrypted-and-its-retained-versions-recoverable) in Amazon's copy
  rule and the [listing check](aws-infrastructure.md#what-the-account-server-may-do-in-storage).

The command checks none of these. Run it from the Cloud checkout with the account server's environment and the venue ID:

```sh
node packages/backups/src/snapshot-schedule-cli.ts "$venue_id" weekly
```

Use `daily` to go back. That needs only `DATABASE_URL`, so it works even when the storage settings are wrong. If the command
fails, it says why and whether anything changed. If it says that the database did not confirm the switch, run it again: it
says `Already on` when the first try worked.

The box asks for its settings every minute, and the new schedule applies from its next nightly backup. Cloud fixes a backup's
schedule when it starts to save the file, so a backup that the box is still sending takes the new one.

Switching deletes nothing by itself. Daily copies keep their 30 days. On weekly, the oldest month in Paris can go once three
newer months have passed their check. Back on daily, a month in Paris stays for its 12 months, and a weekly file left in Spain
until its usual date. A weekly file with no check result that Cloud kept past that date can go at the next clean-up, so get it
checked before you switch back. If the files of more than ten days are then due at once, clean-up waits, and
[the daily email](#get-told-about-backup-problems) gives the command that allows it. Going Live puts a restaurant back on daily.

After a switch back to daily, the portal can warn at once if the last copy that passed its check is over 48 hours old, until a
newer one passes. The operator can get one email if the last copy is over three days old, and another when the next one arrives.

For local checks, run the account HTTP tests in `test/pairing.test.ts` with `--test-name-pattern='backup schedule'`.

## Delete expired copies for good

On the daily schedule the backup worker deletes an expired copy from both storage places, the second one first. **Nobody can bring
a deleted copy back.** Whoever takes over the worker, or the account server, which uses the same database user,
could destroy every venue's Cloud copies.

Give the worker the second place's address with `CLOUD_BACKUP_SECOND_ENDPOINT` and `CLOUD_BACKUP_SECOND_REGION`.
Amazon's own copy rule on the first storage says which storage there holds the copies: one enabled rule for
`snapshots/`, either the whole prefix or the [daily filter](aws-infrastructure.md#what-the-backup-worker-may-do-in-storage).
The worker uses the same key, or the same role, in both places. If a setting or the rule is missing, or the
rule is off or uses an unrecognised filter, the worker still checks copies but deletes none of them. A rule that names
the wrong storage does not stop it: see below. If that key or role may delete versions only in the second place,
one copy per venue loses its second file and waits, half deleted. Storage in the region `local` has one place. A
worker with only the ordinary delete right deletes nothing.

The worker looks only in the storage named today. After a change it would record a copy as deleted while its old
file remains. A backup location belongs to one venue. The copy rule applies to every venue in that bucket, and the two
settings to every venue in Cloud. To change any of them, stop the worker and make the change. If the files' storage stays
the same, remove nothing. If it changes, first check that each copy still needed is in the new storage. Then remove from
the old storage, [version by version](database-recovery.md#check-the-venues-stored-backups), the files of every venue that
the change touches. Take each `id` from `backup_captures` for those venues (`snapshots/<id>` and `incoming/<id>`), never
everything in the bucket. Then start the worker.

In the weekly rehearsal, Cloud keeps a file in Spain until a later weekly upload from the
same box passes. Cloud orders these uploads by when it reserved them. Files from a
previous box, or left after a return to daily, use the usual expiry dates.

A weekly file with no check result stays longer while weekly service is on, also one from a previous box. This includes a
file that passed before, when a new check of it had no result. It stays until its month (UTC, by when Cloud reserved it)
has a copy in Paris that counts, or for 12 months after the later of the box's date and the day Cloud reserved it. Then the
rules above apply. Once it passes, Cloud copies it to Paris like any other month. Once it fails its check, the rules above
apply at once. A month's copy in Paris still counts after its owner deleted it, and while a new check of it has no result.

A check stops after eight tries. While such a file stays, [the daily email](#get-told-about-backup-problems) then names the restaurant.
Find out why the checker failed, then start the stopped checks again:

```sh
pnpm backup:worker --retry-failed
```

It restarts at most 100 stopped checks at a time, of all restaurants. A change of checker also restarts them.
The email repeats each day until you restart the check, the owner deletes the file, or the file no longer needs to stay.

An unfinished upload, a failed check or an open restore leaves the previous file in place.
The monthly mark on a weekly file does not extend its stay in Spain.
Keep weekly and monthly copying off. In the [local rehearsal](../packages/backups/test/worker.test.ts)
the worker records the time before it sends a monthly copy. If storage refuses it,
the worker can try again. If the reply goes missing, the worker looks for the file
on later passes and checks its size and checksum before it counts the month.
After 24 hours of empty checks it can try again. Even if that retry succeeds,
the worker keeps the address for the final check seven days after deletion.
It leaves the copy alone while it is listed.
Use two storage locations for the weekly rehearsal. The worker keeps the first
available checked file of each UTC reservation month in Paris.
It compares the stored size and checksum before counting a month.
On the weekly schedule, the worker looks in Paris again just before it deletes a month's file in Spain,
and compares the size and checksum. If the right file is not there, the file in Spain stays. Once it has
passed its check, the worker tries to copy it to Paris again in the same pass, and may delete the Spanish file
only on a later pass. A wrong file already in Paris blocks that copy until someone removes it by hand. If Paris
does not answer, the file in Spain stays too, and the owner may not see that month until a later pass gets an
answer. If Spain has no usable file and Paris holds only a deletion mark or a wrong file, the month stays hidden
and no email says so. The same happens to a weekly file with no
check result that was marked for deletion before it had to stay. This second copy was tried only on local storage.
After three newer
months pass, the oldest can go. An explicit deletion order covers both places.
A deleted month keeps its reservation for that month. Returning to daily gives
the retained months the usual 12-month expiry. See the [worker checks](../packages/backups/test/worker.test.ts).
When the Spanish file retires, its verification job closes. In the
[local recovery test](../packages/backups/test/recovery-v2.test.ts), selecting
an older month that needs a fresh check puts that job ahead of queued Spanish
checks. The [worker storage test](../packages/backups/test/destroy.test.ts)
reads one synthetic file from the second location on a local server.
For an approved download or export of a Paris-only month, the account server
uses the restore role for that file. See the [download check](../packages/backups/test/catalogue.test.ts).
See the [weekly replacement test](../packages/backups/test/catalogue.test.ts)
and the [transfer and rotation tests](../packages/backups/test/worker.test.ts).

On the usual schedule a copy expires 30 days, or 12 months for a monthly one, after the later of two dates: the box's, and the day
Cloud received it. It goes only while another copy stays that passed its latest check, is not over a day late for
its next one, and whose file is seen in both places for a daily upload or in Spain for a weekly upload. The pass must be from a check in the last eight days.

Practice copies go 30 days after a restaurant goes live, whatever the state of the real copies. They hold practice
sales only and cannot stand in for the real restaurant's.

These rules do not catch every mistake. A wrong date that makes up to ten days' copies due deletes them. If the
checker wrongly refuses every new copy for 30 days, those copies go and an older one stays. Files that an older
worker deleted remain as old versions; this worker does not go back to them.

Without an owner's order, the last good copy can still go in three rare cases:

- **The database was put back to before the kept copy failed its check.** Cloud counts the old pass again. After a
  database restore, before the worker starts,
  [have every copy checked again](database-recovery.md#check-the-venues-stored-backups).
- **The kept copy's file was damaged since its last check and is still the same size.** For the kept copy, the
  clean-up compares only the size; the next check reads the contents.
- **A deletion was already under way when the database connection dropped or the worker gave up waiting.** Storage can
  still carry it out. If the kept copy then fails its check, no good copy is left. The worker sends no further
  deletion once it has lost the connection that holds the venue's locks.

The daily email gives the reason when copies wait:

| Reason in `backup_jobs.last_error` | What to do |
| --- | --- |
| `no_checked_copy` | Find out why no copy passes its check or reaches the second place. No further copy is deleted until one does, except practice copies. A copy already half deleted may have only its file in the first place. |
| `too_many_due` | Copies from more than ten days are due. A pass after many failed weekly uploads can release them together. Check the clock and the copies' dates first. If the number is right, allow it once with the command below. |
| `clock_wrong` | The worker's clock differs from Amazon's or the database's by over five minutes. Correct the wrong one. |
| `second_place_unknown` | Check the two settings and the copy rule. |
| `copy_on_its_way` | The worker is waiting for a second copy. For a monthly transfer it may have lost the reply. Check both locations for the backup identifier. |
| `copy_state_unknown`, `copy_still_stored` | One copy is stuck; the others still go. If it lasts, Cloud's owner removes every version of that file by hand, in both places. The next pass then records it as deleted. |
| `storage_refused` | Amazon refused to sign the worker in under its role, or the worker's key or role lacks a right: listing versions in both places, reading the copy rule and each version's copying state in the first, reading a month's checksum in the second (`s3:GetObject`), or `s3:DeleteObjectVersion` on `snapshots/` in both and on `incoming/` in the first. |
| `operation_failed` | A storage place or the database did not answer, or failed, or the worker has no key in its settings and found no role to sign in with. It can also mean that a wrong file in Paris blocks a month's copy: compare that month's file in both places. |
| empty, or no such job | No clean-up has finished for a day. Check that the worker is running. |

```sh
pnpm backup:worker --allow-cleanup "$venue_id" 11
```

It answers `{"allowed":true}` only for the exact number the worker was refused at. If more days fall due
before the copies are gone, the worker stops again and needs the new number.

If you revoke a box while it uploads a new backup, storage can finish writing
before Cloud [refuses publication](../packages/backups/test/venue-service-backups.test.ts).
When the account server knows this attempt created the file and publication failed,
it marks the upload as expired. Restoring access does not reopen that attempt.
The worker checks the removal mark and the absence of a backup record again
before it removes the file. If Cloud lost the database reply or found an existing
file, it leaves the file alone.

Cloud keeps an unrecorded file without a removal mark. That can be a good copy
after a database restore, or what an interrupted save left. The email names up to five files each day. To see them all:

```sql
SELECT venue_id, 'snapshots/' || id AS file FROM backup_captures WHERE unrecorded_at IS NOT NULL AND cleaned_at IS NULL;
```

First check whether the database was restored to a moment before Cloud recorded this copy, even if the upload had
already begun: the file may then be the venue's newest good copy. If so, leave it. If it is not needed,
[remove every version of it by hand](database-recovery.md#check-the-venues-stored-backups) from both places. Cloud
looks again a day after its last look and closes the finding.
A file sent wholly after the moment a database was restored to is unknown even here.

Stop the older worker before migration 130: its ordinary delete hides a file and records the copy as deleted.
Update the account server before or together with the worker. A venue taken live after that migration by an older
account server leaves practice copies that this worker does not delete, and no email says so. Find them:

```sql
SELECT venue_id, id, keep_until FROM backup_points WHERE keep_until IS NOT NULL AND NOT practice AND deleted_at IS NULL;
```

If they are from such a go-live, set `practice` to `true` on those rows. The worker then deletes them after `keep_until`.

These rules are proved locally with imitation storage (`packages/backups/test/destroy.test.ts` and
`cleanup.test.ts`). At Amazon, [one try](aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage) with made-up
backups covered the deletion itself, the monthly copy to Paris and the replacement of weekly and monthly files, not each rule.

## Delete the copies an owner orders

A venue's owner can order copies deleted, the last good one too. Cloud's server takes the
[order](../packages/account-http/README.md#browse-backups). The venue's Backups page sends one from **Select** and **Delete**, which it shows
only once [deletion is switched on](#switch-deletion-on-in-a-running-cloud), or with stand-in storage. Each ordered copy gets a date in
`backup_points.ordered_at`. `deleting` alone hides a copy and is not an order: the clean-up can put such a copy back.

Backup checks and deletions, including orders from an owner, wait if the production worker
cannot start with its [private disk](backup-verifier-containment.md#prepare-a-customer-worker).
The worker prints the startup error and exits with code 1.

The backup worker carries out orders before the clean-up above. The plan, the copy's age, the ten-day limit and the need
for another good copy do not hold them back. A wrong clock, or missing or wrong settings for the second place, still
does. For each copy it destroys every version of three files, in this order: `snapshots/<id>` in Paris,
`snapshots/<id>` in Spain, then `incoming/<id>` in Spain, the box's original upload. Only then does it record the copy as gone. Until then the owner's list shows it as being deleted, and
nobody can download or restore it.

- If storage refuses a deletion, the other orders can still go ahead.
- For a monthly transfer with no reply, the worker looks in Paris on each pass.
  If every look finds nothing, it finishes deletion once 24 hours have passed
  since it recorded the attempt. We chose 24 hours. Amazon makes no such promise.
  The worker keeps the address and checks again seven days after deletion.
  It removes late arrivals and logs the backup identifier. A file arriving after
  that last check can remain in Paris. See the [restart tests](../packages/backups/test/worker.test.ts).
- A copy that a restore is using cannot be ordered. The whole order is refused.
- An order that leaves the venue no listed copy also takes the hidden ones, if one of the copies just ordered had passed
  its check. If none had, a hidden one may be the last good copy, so it stays. The clean-up puts it back on the page if
  its file is whole. While the plan is unpaid or after the service has ended, the clean-up does not run: the copy stays
  stored and hidden, and no email says so. Only the test plan modes know such a plan.
- The [daily alarm](../packages/account-http/src/backup-alarm.ts) checks for a day
  without successful clean-up. The [worker](../packages/backups/src/worker.ts)
  records only the first error of a pass. It can hide a later failure.
- After a database restore, [ask the owners](database-recovery.md#check-the-venues-stored-backups) what they deleted since.

An order must not look like a box that stopped or a bad backup. So an ordered copy still counts as sent, and still
counts for the checks while its own pass would. In the owner's alerts and in `pnpm operations:status` that pass ends
when the checker changes. In the daily email it hides an older refused copy until a newer copy has a check result.

These rules are proved locally with imitation storage (`packages/backups/test/order.test.ts`). At Amazon,
[one try](aws-infrastructure.md#try-the-workers-deletion-once-on-real-storage) with made-up backups covered orders given
on the page and their deletion, not each rule.

### Switch deletion on in a running Cloud

This is a live step that nobody has run: the owner approves it first. Keep this order.

1. Give the backup worker [its rights](aws-infrastructure.md#what-the-backup-worker-may-do-in-storage) on every pair of
   buckets in use, and set `CLOUD_BACKUP_SECOND_ENDPOINT` and `CLOUD_BACKUP_SECOND_REGION` **on the worker only**. On
   the account server the same two would offer deletion to owners.
2. If the release also brings migration 135 or 138, first
   [stop the account server and the email worker](test-cloud.md#upgrade-the-shared-test-cloud-image): step 4 runs every
   migration in the release. Then [back up the database](database-recovery.md#rebuild-the-one-host-account-service-from-a-backup). An older Cloud
   refuses to set up a database that has a newer migration, so this copy is the way back.
3. Stop the older backup worker. It ignores orders and can put an ordered copy back on the page.
4. Run migration 134 (`pnpm db:migrate`), **before anything of the new version**: the backup worker, the monitor
   (`pnpm monitor:worker`), the email worker, the account server and `pnpm operations:status` all read `ordered_at` or
   need what the migration allows.
5. Start the new backup worker, then the monitor and the email worker, then the account server. An older email worker
   cannot send the email about a deletion. The [one-host stack](../deploy/one-host/README.md) starts neither a backup
   worker nor the monitor today.
6. On the test account, order two copies deleted with a direct request to `/api/account/backups/delete`, because the
   page shows no **Select** before step 7: one three days old and one just sent. List every version under
   `snapshots/<id>` in both places and under `incoming/<id>` in Spain, as in
   [this check](database-recovery.md#check-the-venues-stored-backups), until nothing is left. Write down how long each took.
7. Once step 6 has passed and the owner agrees, give the account server the same two settings and restart it.
   Owners then see **Select** when they next open or refresh a venue's Backups page.

## Get told about backup problems

The account server checks once a minute and sends the operator one email a day at most while a venue
has a backup location, a box that has not been removed and any of these problems:

- the newest copy with a check result was refused;
- a copy whose upload began more than 24 hours ago is unchecked, and no newer copy has passed;
- a copy that passed has waited more than 24 hours for its next check, after a checker change
  or a routine recheck fell due, and no newer copy has passed;
- the checker's settings are saved as not release ready and the venue has a copy over 24 hours old;
- the newest copy is over 256 MB. The limit is 512 MB. If the owner deleted a newer copy, that one must be over
  256 MB too;
- a monthly backup has not reached the second storage place 23 hours after it passed its check. This one is
  also named for a venue whose box was removed. It does not cover a month that reached Paris and has since
  gone from there;
- the check of a weekly backup [gave up after eight tries](#delete-expired-copies-for-good), and Cloud keeps the file
  because its month has no copy in Paris that counts. This one is also named for a venue whose box was removed, and after a newer
  copy has passed.

If the month's file is gone from Spain, the warning about a monthly backup can stop after the next weekly backup passes its check. If that
backup belongs to a later month, the missing month is still not in the second place.

The same email says when copies due for deletion are not being deleted, also for a venue whose box was removed:

- copies from more than ten different days are due at once, with their number;
- the clean-up, or a deletion that an owner ordered, has not finished without a problem for 24 hours, with the reason;
- the storage holds a file that Cloud has no record of, with the names of up to five.

[Deleting expired copies](#delete-expired-copies-for-good) and [an owner's order](#delete-the-copies-an-owner-orders) explain them.

The email lists every such venue by ID, practice venues included. A problem that starts after that
day's email waits for the next one. If copies are refused, or still unchecked a day later, soon after
a Waitron release, the checker is probably older than the box.
[Switch to the checker from that release](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release).
No email comes if copies still pass, which can happen when a release changes a module's checks, package
version or dependencies without a new migration. Updated boxes are then offered none.

A separate email tells you once when a connected box with scheduled backups configured
has sent no copy for over three days (nine on the weekly schedule), and once when a
copy arrives again, whatever its check says. The days count from when the upload of its last copy began, or
from when its present box got its backup location if that is later or no copy was ever sent. A box just back
from a closure gets about a day to send first, unless it was also switched on earlier, two days or more
after that copy (eight on the weekly schedule). See the [operator checks](../packages/account-http/test/backup-alarm.test.ts).

When the plan ends and Cloud clears the service settings, Cloud stops queuing warnings
about missing copies. If you restart backups on the same box with the same key, the last
copy keeps its age. You can get a warning before the box sends another copy.
Removing backups only on the box can still trigger a warning
if Cloud still has the service configured. Each email goes only to the address the operator's account had when Cloud
queued it. If that address changes first, the email is not sent and does not come again.

The account server (`packages/account-http/src/server-cli.ts`) starts both checks. The test Cloud's own account
worker starts only the daily one. It has the operator's account only with the action demo on, and then the email
goes to the local test inbox; without it, the worker only writes the log line.

When an update adds a new reason, update every email worker, and check that no old one still runs, before you update
the account server. An older email worker
cannot open an email that names a reason it does not know: it tries again for up to seven days, and every other venue
in that day's email waits with it.

**Nothing emails you when a box loses contact with Cloud**, because a closed restaurant looks the same.
Run [`pnpm operations:status`](operations-status.md) and read the `missing` and `stale` counts under
`storage`. They do not name the venue.

Before you switch on Cloud backups for a venue:

1. Set `CLOUD_OPERATOR_ACCOUNT_ID` to an account with a verified email address, and recreate the
   account server (`compose up -d account` on one host). If it is empty or that account cannot get
   email, the only sign is `Cloud backup problems` in the account server's log, at most once a day for each
   of the two emails.
2. Run the email service (the `email` profile in the
   [one-host stack](../deploy/one-host/README.md)). During the pilot, Amazon accepts one address only,
   so the operator's account must use [that address](production-email-implementation.md#what-the-live-step-needs).
   If that account loses its second sign-in step, email cannot restore access, so save its recovery codes
   first.
3. [Prepare a private disk](backup-verifier-containment.md#prepare-a-customer-worker)
   for each worker. In production the worker needs both `CLOUD_VERIFIER_SCRATCH_VOLUME`
   and an absolute `CLOUD_BACKUP_STAGE_ROOT` before it takes jobs.
4. [Switch to the checker](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release)
   from the release the venue's box runs. This makes snapshots available, so wait until the
   [release gates](test-cloud.md#release-driver-handoff) have passed.
5. On one host, first [leave disk space for the copies](../deploy/one-host/README.md#leave-disk-space-for-backup-copies).
   Then put the key in the settings file and pass the backup settings to the account server in the same
   change, as that section says.

Run the tests with:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/backup-alarm.test.ts
```

## Reserve, upload, publish

Use Waitron's `createCloudConnection(options).reserveCapture(captureId)` to obtain
`id`, `installationId`, `venueId`, `keyVersion`, `location`, `incomingKey`,
`recoveryKey`, `credentials` and `expiresAt`. Keep the capture UUID and use the returned
recovery key to create the encrypted Waitron archive. The grant includes no stream key.

Call `uploadCloudCapture(grant, bytes)` in Waitron, then
`connection.publishCapture(captureId, metadata)`. Metadata contains `digest`, `size`,
`capturedAt`, `retention` (`daily` or `monthly`), `sourceNodeId` and `modules`. The
published result starts with `verification: "pending"`; the background restore worker
supplies verification separately.

Keep the same UUID, bytes and metadata when retrying. Reserve renews temporary upload access
against the original key version, even after key rotation. A repeated
upload can receive an object-exists response; publication checks its actual digest
and size. Changed metadata conflicts. Exact publication retries return the saved point,
including after the capture's ordinary deadline. Waitron now runs scheduled delivery
for a configured test installation on its serving primary.

Captures expire after 24 hours. Upload grants last at most 15 minutes. Stopping
Cloud access or disabling the service prevents new grants and publication. Issued
grants remain usable until they expire. Abandoned upload cleanup waits beyond that
expiry. Cloud enforces the 512 MiB archive ceiling at publication for direct uploads.

## Wire contract

POST `/api/installations/backup-reserve` or `/api/installations/backup-publish` with the
existing canonical signed machine envelope. Use the capture UUID as `operationId`.
To check the last weekly file, sign exactly `{"check":"weekly"}` for
`backup-reserve` with that file's ID. This [check](waitron-integration-contract.md#weekly-backups-a2330-local-only)
returns only the ID and the result. It creates no reservation and issues no key
or upload link. See the [signed request tests](../packages/account-http/test/captures.test.ts).

To upload a file, the signed reserve body is exactly `{}` for a scoped storage session or
`{"upload":"presigned-put-v1"}` for a signed upload URL. Publish signs the metadata JSON string.

A box that can reach direct HTTPS storage can opt in to receive `uploadUrl` in
place of `credentials`. Cloud signs a PUT for the reserved bucket and exact
`incoming/<captureId>` key with `If-None-Match: *`. Send that header with the
archive and treat HTTP 412 as an existing upload to check through publication.
Keep the URL in memory and out of logs. Cloud rechecks the installation's
permission and storage destination before it returns the URL. The URL uses
Cloud's existing storage identity, so the reserve does not need to mint a
temporary storage session. When Cloud signs in to Amazon under a role, the URL can end before its
usual 15 minutes, with the role's key, but Cloud replaces a key with less than five minutes left before it signs.
`expiresAt` gives the true end. Cloud cannot know the end of a key set with `CLOUD_BACKUP_SESSION_TOKEN`.

On Amazon this is the only way to upload: a `{}` reserve returns HTTP 400 `invalid_metadata`.

Older Cloud releases and the HTTPS upload proxy return HTTP 400
`invalid_metadata` for this opt-in. A box can retry with `{}` on that response.
A signing failure returns HTTP 503 `temporarily_unavailable`. The disposable
test-cloud withdrawal proof explicitly signs a `{}` reserve so it can observe
the expiry of a legacy storage session after a downgrade.
Include the current bound control lease. Browser Origin headers are refused.
Both endpoints share existing installation/IP allowances and return no-store responses.
In test venue-level mode, publication has up to 45 seconds from the account
request. Only a currently verified proof can admit the copy, and its issued time
can shorten the work budget to 55 seconds after signing. Keep your box clock
in sync with Cloud. A clock 55 seconds behind leaves no time to publish. The
box receives HTTP 503 with `temporarily_unavailable` and `Retry-After: 1`.
When a publish fails for a reason Cloud did not expect, such as storage that stops answering, the account
server logs `Cloud backup publish failed` and the failure's code or class. A publish that runs out of time is
logged too, unless its proof had no time left when it arrived. The line names no venue.
Cloud rechecks live authority and proof age before committing the point.
If the point commits and upload cleanup takes the request past its time limit,
retry with the same capture ID and metadata to retrieve the saved point.

Invalid proof returns 401, revoked/disabled/non-test authority 403, changed capture or
object metadata 409, expired capture 410, shared rate limits 429 and temporary
storage/configuration errors 503. Envelope/body syntax follows the existing 400/413
limits. Capture operations do not write installation operation-history rows. The capture and
point records supply retry identity; neither stores upload grants or plaintext recovery keys.

Run the two-server proof in [local backups](local-backups.md) to exercise actual
Waitron signatures, scoped object upload retries, publication retries, rotation and
restore. PostgreSQL tests separately cover revocation during provider waits and lease
expiry while an installation lock or object write blocks.

## Scheduled delivery and restart

Waitron takes a first snapshot when the service is configured, then runs daily after
its venue business-day cutover using the existing stable scheduling offset. The first
successful capture in a venue-local calendar month gets monthly retention. Restart
keeps the saved next due time; a missed run creates one current snapshot.

The server stores one pending encrypted archive and its capture ID/metadata under
`cloud-snapshots` in its state directory. It does not save temporary upload credentials
or the Cloud recovery key. A retry first asks Cloud to confirm publication, then renews
credentials if delivery was not acknowledged. Confirmed uploads are recorded so a
publication outage does not resend the archive. If storage loses an acknowledged object,
publication is retried until the 24-hour limit, then a current copy replaces it. A lost successful publication reply can therefore
be recovered after the upload deadline. After 24 hours, an unpublished capture gets one
last publication attempt before Waitron discards it and makes a current copy.

The file uploader streams from disk and verifies the saved size and digest before
sending. Each attempt is bounded by 14 minutes or credential expiry minus five seconds,
whichever is earlier. Failed attempts back off from one minute to at most 15 minutes;
shutdown cancellation does not record an outage. Queued capture requests are cancellable;
shutdown waits for any current local database copy or encryption step before closing the
database. Local operator-key backups keep their
own schedule and destinations. Disabling the Cloud service pauses its pending delivery;
revocation or a changed installation binding discards the pending archive.

Archive assembly still uses the existing in-memory format and the 512 MiB bound.
Temporary plaintext database copies are kept in a private staging directory, removed
after capture and cleaned on the next eligible worker tick after a crash. Allow space
for staging as well as the encrypted archive. Production uplink sizing and archive
format streaming remain follow-ups. The local proof checks process restart and restore;
the HTTPS test checks an acknowledgement delayed beyond 30 seconds, not a production
throughput guarantee. Malformed local metadata fails visibly instead of resetting the
schedule silently.
