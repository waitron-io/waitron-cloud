# Exercise the management database recovery path

## Rebuild the one-host account service from a backup

Use the [one-host deployment](../deploy/one-host/README.md) to prepare a source
and a fresh replacement. Keep the Cloud image version, backup and application
keys available separately. Have the password-hash file ready for the
replacement's settings, and a folder holding its certificate and private key as
`proxy.pem` for `CLOUD_TLS_DIR`. Use the same image and
set a new database password. Keep the endpoint on loopback during verification.

Run from the Cloud checkout. Set `SOURCE_ENV` and `TARGET_ENV` to the absolute
paths of the two settings files, and `BACKUP_DIR` to a private directory outside
the checkout. Choose unused project names for the replacement and any rehearsal
source. Use the existing source project name when backing up a running service.

```bash
source_cloud() { docker compose -p "$SOURCE_PROJECT" --env-file "$SOURCE_ENV" -f deploy/one-host/compose.yaml "$@"; }
target_cloud() { docker compose -p "$TARGET_PROJECT" --env-file "$TARGET_ENV" -f deploy/one-host/compose.yaml "$@"; }
umask 077
dump="$BACKUP_DIR/spain-account-$(date -u +%Y%m%dT%H%M%SZ).dump"
source_cloud exec -T postgres pg_dump -U cloud -d cloud -Fc \
  --exclude-table-data='*.remote_forward_observations' > "$dump" &&
  (cd "$BACKUP_DIR" && sha256sum "$(basename "$dump")" > "$dump.sha256")
```

The [logical backup policy](../scripts/database-backup-policy.mjs) leaves out the
latest private gateway observations. The dump records one point in time. Keep
the dump and its checksum together and stop if either backup command fails.

On the recovery host, set `dump` to the absolute path of the backup and put its
checksum beside it.
Keep the retained email, rate, factor, pairing, issuer and mail recipient keys in `TARGET_ENV`.
PostgreSQL does not recreate those keys from the dump. If the feedback reader is
running, stop it on the source with `source_cloud --profile feedback stop feedback`
even when the replacement uses another host.

If both projects use the
same host and one-host network, take the source project down before starting the
replacement. Run `source_cloud down` to release the port and network and keep
the source volume for investigation. If the source runs the email worker, feedback
reader or guest menu, use `source_cloud --profile email --profile menu --profile feedback down`
so no reader keeps consuming notices against the old database. Delete `COMPOSE_PROFILES` from
`TARGET_ENV` and leave all optional profiles off the replacement until it takes live
traffic. The email worker would send any unexpired email still waiting in the
restored queue, including email the source sent after the backup. The menu worker
would write live DNS records.

If the source runs the guest menu, also keep its
[private folder](../deploy/one-host/README.md#create-the-private-folder), and turn
the menu on for the replacement only as [Open traffic](#open-traffic) describes. Use
`target_cloud`, not the one-host guide's `compose` command, which acts on the source
project.

```bash
(cd "$(dirname "$dump")" && sha256sum --check "$(basename "$dump").sha256") &&
  ! docker volume inspect "${TARGET_PROJECT}_postgres-data" >/dev/null 2>&1 &&
  target_cloud up -d --wait --wait-timeout 90 postgres &&
  target_cloud exec -T postgres pg_restore -U cloud -d cloud \
    --exit-on-error --single-transaction < "$dump" &&
  target_cloud up -d --wait --wait-timeout 90
```

Stop if any step fails. A volume already using the replacement name requires a
fresh project name. Use the one-host guide's trusted HTTPS readiness check for
the replacement. Keep any decision to route live traffic separate from this
procedure.

### Nightly backup to Madrid and Paris

Losing the machine would lose the only copy of the accounts and pairings, so a
[nightly job](../deploy/one-host/backup/backup.sh) stores a checked copy in Madrid and in Paris.
**It is not installed on the live machine, and nothing here has run against Amazon.**

At 03:30 UTC the job dumps the running database, reads the whole dump back and uploads it to each
region under that region's own key. It deletes the local copy even when a step fails, and reports
success only after both uploads and that deletion. To install it, run these commands from the Cloud checkout. The machine also needs the
`aws` command and a role whose backup permissions only add backups and report to the one monitoring
namespace. [Certificate renewal](../deploy/one-host/README.md#give-the-machine-permission) adds its DNS
permissions to the same role. The role must also be refused an upload that replaces an existing backup: allow `s3:PutObject` only with
the condition `"Null": {"s3:if-none-match": "false"}`. The job sends the matching
`--if-none-match '*'`, so Amazon refuses an upload whose name is already taken.

```bash
sudo install -d -m 755 /opt/waitron-cloud-backup
sudo install -m 755 deploy/one-host/backup/backup.sh /opt/waitron-cloud-backup/
sudo install -m 644 deploy/one-host/backup/waitron-cloud-backup.{service,timer} /etc/systemd/system/
sudo install -d -m 700 /etc/waitron-cloud-backup
sudo test -e /etc/waitron-cloud-backup/settings ||
  sudo install -m 600 /dev/null /etc/waitron-cloud-backup/settings
sudoedit /etc/waitron-cloud-backup/settings
sudo systemctl daemon-reload
sudo systemctl start waitron-cloud-backup.service; sudo journalctl -u waitron-cloud-backup.service -o cat -n 10
sudo systemctl enable --now waitron-cloud-backup.timer
```

The second-last command runs the job by hand and should print `Cloud backup: done`. The settings are
`BACKUP_COMPOSE_PROJECT`, `BACKUP_MADRID_BUCKET`, `BACKUP_MADRID_KEY`, `BACKUP_PARIS_BUCKET` and
`BACKUP_PARIS_KEY`. Give each key's full address (ARN), because the job compares it with Amazon's
reply and an alias would not match. **Run the job by hand after each pairing or go-live, and before
menu codes are printed.** First run `systemctl is-active waitron-cloud-backup.service`. If it prints
`activating`, a run is already under way and may have copied the database before your change. The start
command only waits for that run, so give it a second time afterwards. A box paired after the backup is unknown to the restored Cloud and needs
repair by hand, for which there is no tested procedure.

The planned alarm in Paris emails the operator when `BackupDone` in `Waitron/CloudBackup` has an
hourly sum below 1 for 26 of 26 hours, with missing data counted as failure. Create it with
`--evaluation-window 'WallClockWindow={Timezone=UTC}'` so it counts whole UTC clock hours. With the
default window Amazon [looks further back](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarms-and-missing-data.html)
when data is missing, finds the last good backup and warns late. Amazon checks an alarm spanning more
than a day [once an hour](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation.html),
so it should email 26 to 28 hours after the last good run. That is between about 06:00 and 07:00 UTC
if the last good run was the previous 03:30 one, and later if someone ran the job by hand since. It
sends one email, so treat it as open until the "resumed" email.

#### Restore the Paris copy

Cloud's owner does this with their own Amazon sign-in, because the machine cannot read its backups. The
database does not contain these items, so save them at switch-on and after every key change:

- the settings file, with its email, sign-in, pairing, box-licence and mail recipient keys,
  `CLOUD_FACTOR_POLICY` and mail login; the mail relay's CA file if `CLOUD_SMTP_CA_FILE` is set;
  and the Paris settings file if `CLOUD_SES_SETTINGS_FILE` is set. Put that file back at the path
  the setting names, mode 600, before you start the email worker;
- the password-hash file and the exact Cloud version;
- the certificate and its private key, only until [automatic renewal](../deploy/one-host/README.md#renew-the-certificate)
  is switched on, because each renewal then makes a new key;
- the guest menu's whole [private folder](../deploy/one-host/README.md#create-the-private-folder),
  copied as root after the cells were created. A copy made before a box was paired also works, because
  the menu worker gets a missing certificate again once the restore below raises the settings numbers;
- the backup's own `/etc/waitron-cloud-backup/settings`.

Keep an old key for as long as any backup that used it. On the owner's computer, set `BACKUP_DIR` to
a private folder and `BACKUP_PARIS_BUCKET` to the bucket, then fetch and check the newest copy:

```bash
umask 077
keys=$(aws s3api list-objects-v2 --region eu-west-3 --bucket "$BACKUP_PARIS_BUCKET" \
  --query 'Contents[-1].Key' --output text) &&
  key=$(echo "$keys" | sort | tail -1) &&
  dump="$BACKUP_DIR/$key" &&
  stored=$(aws s3api get-object --region eu-west-3 --bucket "$BACKUP_PARIS_BUCKET" --key "$key" \
    --checksum-mode ENABLED --query ChecksumSHA256 --output text "$dump.partial") &&
  [ "$(openssl dgst -sha256 -binary "$dump.partial" | base64)" = "$stored" ] &&
  mv -f "$dump.partial" "$dump" &&
  (cd "$BACKUP_DIR" && sha256sum "$key" > "$key.sha256")
```

If automatic renewal was switched on, give the empty machine its Amazon role and [get a fresh
certificate](../deploy/one-host/README.md#get-the-first-certificate) into its `CLOUD_TLS_DIR` folder
before the proxy starts. The check uses DNS, so this should work before the portal's address moves to the new
machine. After the restore, [set up the
hand-over](../deploy/one-host/README.md#hand-each-certificate-to-the-portal) with
`CERTIFICATE_COMPOSE_PROJECT` set to the new project name.

Copy both files to the empty machine with `scp` and follow the [restore commands
above](#rebuild-the-one-host-account-service-from-a-backup). A restore brings back sign-ins ended
since the backup, unexpired sign-up and reset links and emailed codes, and business transfers cancelled since. **Before
opening traffic**, end them all, along with remembered browsers and unfinished moves between cells, and
raise every box's settings number. First run `date -u` on the new machine and check it against another
clock. The settings number comes from this clock. If it is wrong, boxes can refuse this restore or a
later one.

```bash
target_cloud exec -T postgres psql -U cloud -d cloud -v ON_ERROR_STOP=1 --single-transaction <<'SQL'
UPDATE cloud_sessions SET ended_at = clock_timestamp() WHERE ended_at IS NULL;
DELETE FROM cloud_recognised_browsers;
UPDATE cloud_factor_login_challenges SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE cloud_factor_enrolments SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE cloud_sign_in_checks SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE cloud_email_codes SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE cloud_email_changes SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE password_reset_requests SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE cloud_webauthn_ceremonies SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE signup_requests SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL;
UPDATE owner_transfers SET state = 'cancelled' WHERE state = 'pending';
UPDATE remote_cell_moves SET state = 'cancelled', cancelled_at = clock_timestamp() WHERE state IN ('staged', 'ready');
UPDATE installations SET configuration_revision =
  GREATEST(configuration_revision + 1, floor(extract(epoch FROM clock_timestamp()) / 60)::integer);
SQL
```

If the command fails, nothing is changed: keep traffic closed until it succeeds.
A backup from before migration 129 has no `cloud_email_codes` table: leave that line out. The last statement
matters when a box's settings changed after the backup, for example because its owner changed an address
in the portal. The box refuses any reply with a lower settings number than it holds, so it would show
Cloud as unavailable and could not renew its access, which lasts an hour. The new number is the current
time in minutes, so each later restore gives a higher one. Run this before any box can reach the new
machine, because Cloud repeats a reply it has already given. After boxes have connected to the restored
Cloud, do not put the old machine back into service: they would refuse its lower numbers.

Also before opening traffic, ask each business owner which boxes they removed since the backup, because
the restored data does not say. Ask at the same time about the stored backups they deleted: step 3 of
[the check below](#check-the-venues-stored-backups) says which. The removed boxes can renew again until the business owner signs in and
chooses **Remove**, with the venue's name, under **More** for each one, so have them do that as soon as they can reach the portal. An
owner without an authenticator app or passkey needs an emailed code, so the email worker must be
running by then.

A menu block that Waitron placed since the backup is lost too, and one lifted since comes back. Also
before opening traffic, run the [menu block command's](menu-blocks.md) `list`, with `target_cloud` in
place of that guide's `compose`. Repeat each block placed since the backup and lift each one lifted
since. Repeating a block emails the owner again once the email worker is on.

Account, password and pairing changes since the backup are lost, so a replaced password, a used
recovery code or a removed passkey works again. A business transferred since then belongs to its
previous owner again. Sales, menus and invoices stay on the box. **Do not
open traffic on a restore if any customer's data was deleted since the backup:** the
[provisional privacy answers](superpowers/specs/2026-11-24-d101-privacy-answers.md#5-backups-key-waiting-and-the-deletion-promise)
say those deletions must be repeated first, and the list of deletions kept outside the database that
this needs is not built. The one exception is stored backups that a business owner deleted, once every step of the
check below is done.

#### Check the venues' stored backups

Do all of this **before opening traffic**, and before you start the
[backup worker](authenticated-captures.md#enable-the-local-adapter) on the restored database. That worker
[destroys copies for good](authenticated-captures.md#delete-expired-copies-for-good). The statements were run on a test
database with several venues, never beside real storage.

**First, once for all venues, have every copy checked again.** A copy may have failed its check after the backup was
made. The restored database still says that it passed, so the worker could keep that bad copy and destroy the good one.

```bash
target_cloud exec -T postgres psql -U cloud -d cloud -v ON_ERROR_STOP=1 --single-transaction <<'SQL'
UPDATE backup_jobs SET status = 'pending', attempts = 0, claim_id = NULL, lease_until = NULL,
  available_at = clock_timestamp() - interval '25 hours'
WHERE kind = 'verify' AND target_id IN (SELECT id FROM backup_points WHERE deleted_at IS NULL);
UPDATE backup_points SET verification = 'pending', current_evidence_id = NULL
WHERE verification = 'verified' AND deleted_at IS NULL AND keep_until IS NULL;
SQL
```

If it fails, nothing is changed: do not start the worker. Afterwards no earlier pass counts for the clean-up, even if
you [switch the checker](backup-verifier-containment.md#switch-to-the-checker-from-another-waitron-release) later. A
venue's expired copies stay until one of its copies passes a new check. Practice copies still go on their date,
and copies that the restored database holds as ordered (`ordered_at`) go as soon as the worker runs.

Until its newest copy passes, a venue with a copy over 24 hours old is in the daily email as needing a check. Expect
one email that names nearly every venue. A venue with an older refused copy is also named as refused until a newer copy
passes. A venue still named the next day needs a look.

Cloud offers no copy for a restore until it has passed its new check. Meanwhile the owner can still download a copy from
the venue's page, whatever its check result. The owner can also get the email that says there is no checked copy from the last 48 hours.

**Then do three things for each venue with a backup location.** Run the `target_cloud` commands on
the new machine, and the `aws` commands on a computer signed in to the Amazon account that holds the backups. List the venues and their buckets in Spain:

```bash
target_cloud exec -T postgres psql -U cloud -d cloud -c 'SELECT venue_id, bucket FROM backup_locations'
```

**Venues share these buckets, so a list also holds other venues' files.** Set the venue's bucket, and ask Amazon's copy
rule for the one in Paris. The name is what follows `arn:aws:s3:::`.

```sh
venue_spain='<bucket from the list>'
aws s3api get-bucket-replication --region eu-south-2 --bucket "$venue_spain" --query 'ReplicationConfiguration.Rules[].Destination.Bucket' --output text
venue_paris='<bucket from the rule>'
```

List what both hold:

```sh
aws s3api list-object-versions --region eu-south-2 --bucket "$venue_spain" --prefix snapshots/ --query 'Versions[].[Key]' --output text
aws s3api list-object-versions --region eu-west-3 --bucket "$venue_paris" --prefix snapshots/ --query 'Versions[].[Key]' --output text
aws s3api list-object-versions --region eu-south-2 --bucket "$venue_spain" --prefix incoming/ --query 'Versions[].[Key]' --output text
```

Compare the names with Cloud's list of every venue, where the last part of each name is the `id`:

```bash
target_cloud exec -T postgres psql -U cloud -d cloud <<'SQL'
SELECT c.venue_id, c.id, p.captured_at, p.id IS NOT NULL AS recorded, p.deleting, p.ordered_at, p.deleted_at
FROM backup_captures c LEFT JOIN backup_points p ON p.id = c.id
ORDER BY c.venue_id, c.created_at;
SQL
```

**If a command fails, or either `snapshots/` list says `None` or holds none of the venue's copies, stop and mark
nothing:** the bucket is probably wrong. If a command failed, there is no exception: go on only
once every command has worked. If a list is empty or holds none of the venue's copies, the one exception is an owner who
says they deleted every backup that Cloud's list shows for this venue; other venues' files can still stand in the lists.
Then check both bucket names again, against `backup_locations` and the copy rule, and go on only if they are right.
A copy marked by mistake disappears from the venue's page, and no email says so.
A venue with no copies in Cloud's list has nothing to mark.

Never touch a file whose `id` stands in the list beside another venue.

1. **Find the files that Cloud forgot:** the file is there, and either `recorded` is false beside this venue, or its `id`
   is nowhere in the list. **Leave a file of the second kind where it is**, also when every venue in the list has newer
   copies: it can be the only copy of a venue that is missing from the restored database, and nothing in the bucket says
   whose it is.
   A forgotten file may be a venue's newest good copy. Cloud never deletes these files and never offers them. Its daily email
   names only those whose `id` is in the list, so write down now the name and place of every forgotten file, of both kinds.

   Once this venue's box has saved a newer copy that passed its check, run Cloud's list again. Remove by hand only the
   files that you wrote down now and that still show `recorded` as false beside this venue: every version of
   `snapshots/<id>` in both places. Never remove a file only because its `id` is not in the list. If you have since learned
   for certain whose such a file is, and that venue has a newer copy that passed its check, remove every version of
   `snapshots/<id>` in both places and of `incoming/<id>` in Spain. An ordinary delete only hides a file. For each name and
   place, list the versions and deletion markers, then delete each one by its version, for good:

   ```sh
   aws s3api list-object-versions --region '<region>' --bucket '<bucket>' --prefix '<name>' --query '[Versions,DeleteMarkers][] | [?Key].[Key,VersionId]' --output text
   aws s3api delete-object --region '<region>' --bucket '<bucket>' --key '<name>' --version-id '<version>'
   ```

   Only the writing down comes before opening traffic. The removal comes later, and a file that you leave in place does
   not hold up the opening.

2. **Mark as deleted the copies whose file is gone.** `recorded` is true, `deleted_at` is empty and neither
   place holds the file. Otherwise Cloud can offer a destroyed copy as the venue's newest. If one place still holds the file,
   leave the record as it is. If neither `snapshots/` list has it but Spain still lists `incoming/<id>`, a deletion stopped before its last
   file: run the statement of step 3 instead of this one, and the backup worker removes that file too.

   ```bash
   target_cloud exec -T postgres psql -U cloud -d cloud -c "UPDATE backup_points SET deleting = true, deleted_at = clock_timestamp() WHERE id = '<id>' AND venue_id = '<venue id>' AND deleted_at IS NULL"
   ```

   It must answer `UPDATE 1`. With any other answer, stop: the `id` or the venue is wrong, or the record is already marked.
3. **Repeat every deletion that the business owner ordered** and that the restored database has forgotten. An order
   it still holds (`ordered_at` has a date, `deleted_at` is empty) needs nothing: the backup worker finishes it. A finished
   deletion that it has forgotten is one that step 2 marked, because its files are gone.

   What is left is a deletion that was not finished. Such a copy would show as an ordinary backup again. Ask the owner
   which backups they deleted since the database backup. The email about each deletion gives the number
   and the time, not which backups, so compare the number with the copies that you marked or ordered in step 2, some
   of which may have expired instead, and ask only about the rest. Match the answer by the backup's date, `captured_at`. For each one:

   ```bash
   target_cloud exec -T postgres psql -U cloud -d cloud -c "UPDATE backup_points SET deleting = true, ordered_at = clock_timestamp() WHERE id = '<id>' AND venue_id = '<venue id>' AND deleted_at IS NULL AND ordered_at IS NULL"
   ```

   It must answer `UPDATE 1`. With any other answer, stop: the `id` or the venue is wrong, or the copy is already
   ordered or gone. **Check the `id` twice: once the backup worker runs, it destroys every file of this copy, and nobody can
   bring them back.** This adds no line to the owner's history and sends no email. The mark of step 2 is not enough here: it
   hides the copy and leaves its files.

#### Open traffic

First finish every "before opening traffic" step above, whichever copy you restored. Raising the settings
numbers after a box has connected does not work by itself. If a box has already connected, take the new
project down and restore the backup again from the start under another unused project name.

If the new machine is in the same Amazon account and region, move the old machine's fixed public address
to it. The DNS records then stay as they are, and paired boxes reconnect by themselves. This was rehearsed by
reusing an address on a local network. Moving an Amazon address was not tried.

Only if you cannot use that address, because the region or the Amazon account is lost, change the DNS
records of the portal and of each cell's endpoint. Wait until the old records have expired and the names
give the new address. A box whose Waitron includes [#6884](https://github.com/clintongormley/waitron/pull/6884) needs no restart: after three
minutes without an answer from the gateway through the tunnel it looks up the gateway's name again, about every 20 seconds, until it connects.
This was tested in Waitron with staff traffic between local containers, not with the guest menu or on Amazon. For a box on an earlier
version, or if you cannot tell, ask the venue to restart it, or to turn remote access off and on under
**Cloud services** in its dashboard. Restarted too early, that box keeps the old address. Until its box
reconnects, guests who open its menu see "Try again shortly." Guests who open an ordering page see "We can't take online
orders right now.", without the venue's name or number, because the new gateway has not learned them yet.

Set `CLOUD_HTTPS_BIND` and any `CLOUD_GATEWAY_UDP_BIND` in `TARGET_ENV` to the address and port the new
machine listens on. Allow TCP 443 to the new machine and, for the guest menu, UDP 51820.

If the source did not run the guest menu, skip to setting `COMPOSE_PROFILES` below. If it did, put the
copy of its private folder where `CLOUD_REMOTE_DIR` points. Copy as root, and check that the account that runs Compose can still read
`worker.env` in it. Set `REMOTE_DIR` to that path and delete the lists of boxes made before the restore,
because a gateway that loads one refuses the new lists. Use the folder for
your configured gateway and repeat for any other worker routes you kept.

```bash
sudo test -d "${REMOTE_DIR:?}/out" &&
  sudo rm -f "${REMOTE_DIR:?}"/out/production/manifest.json
```

Stop if this fails.

If the source used email, use an image matching the Compose file and set
`CLOUD_SILENT_BOX_ALERTS=0` in `TARGET_ENV` before starting the restored services.
Complete the [quiet box checks](../deploy/one-host/README.md#check-quiet-box-warnings)
after the services start and the boxes reconnect, before enabling warnings. Until then, the last contacts date from the backup. Use `target_cloud` in place of `compose`.

Then set `COMPOSE_PROFILES` in `TARGET_ENV` to the source's value, such as `menu,email`, and run
`target_cloud up -d --wait --wait-timeout 90`. If the backup is less than five minutes old, this
command can fail, because the gateway waits for those five minutes to pass and the menu worker to write a
new list. Wait until `target_cloud ps` shows the gateway as `healthy`, which can take another half minute,
then run the same command again.

Sign in to the portal in a fresh browser. If the source ran the guest menu, open a printed menu address
on a phone that is not on the venue's network. On the box's dashboard, check that Cloud is connected and
Cloud access is active. Allow a few minutes. The expiry time shown there can be in the past until the box
next renews. Healthy
services and `--status` are not enough: in the rehearsal both looked fine while a menu was closed.

Then install the nightly backup on the new machine with `BACKUP_COMPOSE_PROJECT` set to the new project
name, and run it once by hand. Once the restore is accepted, delete the dump, its checksum and any
`.partial` file from both computers.

On 22 December 2026 a local rehearsal took 14 seconds from stopping the source to signing in with
password and app code, with the commands run as one script on a Mac, a 16 MB database and a local
folder in place of Amazon. It ran before the download commands were rewritten and before the passkey,
sign-up, emailed code and transfer statements were added. A script standing in for the paired box was accepted on the lease it held
before the backup. Allow far longer for a real restore. A later rehearsal that day, with a real Waitron
box and local stand-ins for Amazon, brought a guest menu back at its printed address within seconds of
starting the menu, but only after the steps in [Open traffic](#open-traffic). It added 1000 to the
settings number, then 2000 for a second restore, and had the certificates checked by a separate command.
Using the time as the number, cancelling moves, and relying on the new number alone to replace a missing
certificate were tried only against a test database, without a box. Still untested are Amazon's encryption and
permissions, the alarm, the download from Amazon, the copy to the machine and signing in with an
emailed code after a restore. A copy in Paris does not protect against losing the whole Amazon account.

### Rehearse with synthetic pairings and a local observer

On the authorised test box, take the shared lock as described in the private
campaign file `test-box.md`. Check that loopback port 8443 and `10.79.0.0/24`
are free and install packages with
`pnpm install --frozen-lockfile` in your own checkout. Build the image before
starting either project. Set both projects to `CLOUD_HTTPS_HOST=localhost:8443`
and `CLOUD_HTTPS_BIND=127.0.0.1:8443`. Use a certificate for `localhost` and export
`SSL_CERT_FILE` with the absolute path of its local CA in both terminals. The CA
must allow certificate signing, and the host certificate must identify its
issuer's key. If you generate the certificates, check them before starting.

```bash
openssl verify -x509_strict -verify_hostname localhost -CAfile "$SSL_CERT_FILE" localhost.crt
```

Use synthetic settings, two disposable project names and a private scratch
directory as `BACKUP_DIR`.

Save this as `observe-recovery.py` in the scratch directory. Run it from the
checkout with `python3 -u "$BACKUP_DIR/observe-recovery.py" "$BACKUP_DIR"` in a
separate terminal. Leave it active until it prints `Outage closed` or a pass
rule fails.

```python
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path('deploy/outside-monitor').resolve()))
from check import observe, ready

state = Path(sys.argv[1]) / 'outage.json'
url = 'https://localhost:8443/api/health/ready'

while True:
    now = time.time()
    outcome = observe(state, ready(url), now,
                      lambda: print(int(now), 'Synthetic alert accepted'))
    print(int(now), outcome)
    if outcome == 'Outage closed':
        break
    time.sleep(max(0, 60 - (time.time() - now)))
```

Save this as `pairing-proof.mjs` in the same private directory. Run it from the
checkout with `node "$BACKUP_DIR/pairing-proof.mjs" <stage>`. It writes the
synthetic pairing fixtures alongside the script for the restore check.

```js
import assert from 'node:assert/strict';
import {generateKeyPairSync, randomInt, randomUUID, sign} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {request} from 'node:https';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {pairingPayload} = await import(pathToFileURL(resolve('packages/registration/src/pairing-proof.ts')));
const origin = 'https://localhost:8443';
const stage = process.argv[2];
assert.ok(['before', 'after', 'retry', 'missing'].includes(stage));
const start = stage === 'before' || stage === 'after';
const fixture = new URL(stage === 'before' || stage === 'retry' ? 'before.json' : 'after.json', import.meta.url);
const keys = start ? generateKeyPairSync('ed25519') : null;
const saved = start ? {
  requestId: randomUUID(), code: String(randomInt(100_000_000)).padStart(8, '0'),
  publicKey: keys.publicKey.export({type: 'spki', format: 'der'}).toString('base64url'),
  privateKey: keys.privateKey.export({type: 'pkcs8', format: 'pem'}),
} : JSON.parse(readFileSync(fixture, 'utf8'));
const action = stage === 'missing' ? 'status' : 'start';
const payload = pairingPayload({origin, action, requestId: saved.requestId,
  publicKey: saved.publicKey, environment: 'test', issuedAt: Date.now(),
  code: action === 'start' ? saved.code : '', venueId: '', venueName: '',
  organisationId: '', legalBusinessId: ''});
const signature = sign(null, payload, saved.privateKey).toString('base64url');
const {status, body} = await new Promise((ok, fail) => {
  const req = request(`${origin}/api/pairing/${action}`, {method: 'POST',
    ca: readFileSync(process.env.SSL_CERT_FILE), headers: {'content-type': 'application/json'}}, async response => {
    try {
      const text = (await Array.fromAsync(response.setEncoding('utf8'))).join('');
      ok({status: response.statusCode, body: JSON.parse(text)});
    } catch (error) { fail(error); }
  });
  req.on('error', fail).setTimeout(15_000, () => req.destroy(new Error('Pairing timed out')));
  req.end(JSON.stringify({payload: payload.toString('base64url'), signature}));
});
if (stage === 'missing') {
  assert.equal(status, 400);
  assert.deepEqual(body, {error: 'pairing_unavailable'});
} else {
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.requestId, saved.requestId);
  assert.equal(body.state, 'awaiting_cloud');
  assert.ok(Date.parse(body.expiresAt) > Date.now());
  if (start) writeFileSync(fixture, JSON.stringify({...saved, expiresAt: body.expiresAt}), {mode: 0o600, flag: 'wx'});
  else assert.equal(body.expiresAt, saved.expiresAt);
}
console.log(new Date().toISOString(), stage, status, body.state ?? body.error);
```

1. Start the source with `source_cloud up -d --wait --wait-timeout 90`, then start
   the observer. Wait for `Portal ready`, run `before`, take the named backup,
   run `after` and run `source_cloud down`. Both requests must be `awaiting_cloud`.
2. Start only the replacement database and restore the dump. Wait for the
   observer's synthetic alert before starting the remaining services. Allow
   five minutes from source shutdown for the alert.
3. Check trusted HTTPS readiness. Run `retry` and `missing` within eight minutes
   of `before`. The first request must keep its ID, state and expiry. The later
   request must receive `400 pairing_unavailable`. The retry uses the retained
   pairing key to verify the original code against the restored row.
4. Require a failed probe, exactly one synthetic alert and `Outage closed`.
   Record the image, dump checksum and observed times. Bring down both disposable
   projects with `down --volumes`, discard their scratch secrets and release the
   box lock. The observer shares the test host, so this result covers local
   observation. The second-provider monitor, Paris rebuild and amended D101
   data rule remain open.

### Latest local one-host run

On 7 December 2026, the test box restored `spain-account-20261207T185539Z.dump`
with `pg_restore --exit-on-error --single-transaction`. Its SHA-256 was
`1b8787b139d86e48f570e7dc5c803344de9616a60dd1421fa6c9e4223e50d7cc`.
The image ID was `sha256:e034e83791e58e7b9a5f398b8e0bb0fa17fb43d3107d2bba51dd3831637d3f92`.
The `before` and `after` pairing steps both returned `200 awaiting_cloud`.
After restore, `retry` returned `200 awaiting_cloud` with the original ID and
expiry, and `missing` returned `400 pairing_unavailable`. The pairing checks
finished in 243 seconds from the first request. After `source_cloud down` began,
the observer recorded a failed probe at 57 seconds, one synthetic alert at 237
seconds and `Outage closed` at 357 seconds. Cleanup found zero containers,
volumes and networks for the two projects and released the test box lock.

## Exercise a physical standby

A PostgreSQL container restart proves that its data volume remains attached. It does not prove that you can recover the Cloud management database after the primary process and every client connection disappear. Use this drill when you need to test that boundary locally.

The drill takes a physical base backup, starts it as a streaming standby, writes more application state, then stops the primary and promotes the standby. The account server and email worker use the same code as the packaged local stack. Every container, volume, network and credential is disposable.

## Run the drill

Start from a clean Cloud checkout with Docker running:

```bash
pnpm proof:database-recovery
```

The command writes `/tmp/waitron-cloud-database-recovery-receipt.json` and verifies it before returning. You can verify a retained receipt again without starting Docker:

```bash
pnpm verify:database-recovery /tmp/waitron-cloud-database-recovery-receipt.json
```

Before taking the backup, the drill checks that both the migration login and the
runtime login can read the number of migrations listed by this release in
`packages/registration/src/migrate.ts`. A missing or extra migration refuses the
drill. The expected count follows the release manifest, so adding a migration does
not require changing the drill's count. This count check does not compare migration
names or SQL digests; the migration runner performs those checks when it applies
the release.

The verifier rejects a receipt from a dirty checkout. This matters because the commit in the receipt must name the code that performed the recovery. The runner still removes its exact Docker resources if an assertion fails.

## Read the evidence

The runner creates three database logins:

| Login | Purpose | Deliberate limit |
| --- | --- | --- |
| `cloud_migrate` | Own the application schema and run the existing migrations | It cannot create databases or roles, replicate, or act as a superuser. |
| `cloud_app` | Run the account server and workers | It cannot create schemas, promote a standby, replicate, or administer roles. |
| `cloud_backup` | Take the physical base backup and stream write-ahead log records | It cannot read application tables or run migrations. |

`recovery.primaryLsn` is the primary's named write-ahead-log position after the lost-reply operation and worker claim. `recovery.replayLsn` is the standby position that the runner observed before stopping the primary. `confirmedLagBytes` must be zero for that named point. This proves the local standby contained the selected recovery point. It does not set a production recovery-point objective.

`promotionMs` measures the local `pg_ctl promote` call. `outageMs` runs from stopping the primary until the restarted account server uses the promoted database. These numbers help catch regressions in this fixture. They are not customer promises because the drill does not include provider detection, network routing, operator response or production data volume.

The operation section proves more than row survival. A TCP proxy discards a successful renewal response after the server commits it. After promotion, the caller retries the same operation ID and receives the exact stored lease result. A different action cannot reuse that ID. Both installations can read their own configuration, while a request signed by one installation for the other remains unauthorized.

The worker section starts a real email worker, waits for it to claim an encrypted notification and interrupts it with the primary. The promoted database retains that claim. Once its deliberately shortened test lease expires, the packaged worker reclaims it and Mailpit receives exactly one message.

## Latest local run

On 29 September 2026, a clean checkout at
`d930291e266a43e546d72d08a960da97f32e2e4c` passed the physical drill with the
release's 27 migrations. It recorded zero lag at the named recovery point, a
152 ms promotion and a 723 ms outage. The lost-reply retry returned the stored
operation result, the interrupted worker delivered its message once, and both tenant
isolation checks passed. Cleanup reported zero containers, volumes and networks.

These measurements describe that local PostgreSQL 18 run. Keep the original
27 September promotion receipt as historical evidence; neither run establishes a
production recovery target. Use the commands above to generate and verify a fresh
receipt for your selected release.

## Keep secrets outside the database recovery

PostgreSQL contains encrypted mail payloads and signed operation results, but it does not supply their application keys. The runner generates the email encryption key, installation issuer key and HTTP rate key separately, then supplies them again when it restarts the services against the promoted database.

Do the same in production: recover the database and the secret store as separate systems, then prove that their retained versions work together. A successful database promotion with missing or wrong application keys is not a recovered Cloud service.

## What remains before deployment

The obsolete fiscal allocation service is retired. Preserve migration 038 and
its dormant tables and rows when you recover a database. Its
[historical continuity contract](fiscal-allocation-registry.md#reconcile-the-outside-history-before-writing)
is retained as a reference; it is no longer a production service to provision.
The [removal design](superpowers/specs/2026-10-29-remove-fiscal-registry-design.md)
does not change ordinary restore or backup-verification authority.

Repeat this drill with the selected managed PostgreSQL service and its real backup, replication, routing and credential model. Define who or what detects failure and authorizes promotion. Measure realistic data volumes and failure modes before setting recovery-point or recovery-time objectives.

You also need provider-native monitoring, tested secret custody and rotation, and a rollback procedure for releases whose schema cannot run on the previous application version. This local drill deliberately does not choose those policies or automate failover.

## Recover an old release after a schema upgrade

An upgraded database may contain values the old application cannot read. Recover the
old version into a separate database from its pre-upgrade backup, with that version's
external keys. Preserve the upgraded database for investigation and a later forward
recovery. Do not try to repair compatibility by deleting migration ledger rows.

Run the [schema upgrade rehearsal](local-deployment.md#rehearse-a-schema-changing-upgrade):

```sh
pnpm proof:schema-upgrade /tmp/cloud-schema-upgrade-receipt.json
pnpm verify:schema-upgrade /tmp/cloud-schema-upgrade-receipt.json
```

For the pinned 26-to-27 migration pair, it stops consumers, takes `pg_dump -Fc`
with the [logical backup exclusions](local-monitoring.md#private-gateway-forwarding-collection), upgrades
the original database, then restores the dump with `pg_restore --exit-on-error` into a
fresh PostgreSQL container. It starts the old account server and email worker with the
retained email and installation keys, proves retries and tenant isolation, and checks
that the original upgraded fixture did not change. The backup does not contain these
external keys. The proof explicitly refuses decryption with a wrong email key.

This recovers the named pre-upgrade point. Writes accepted after that backup are absent
from the restored old version. The local proof does not switch production traffic or
choose whether losing those writes is acceptable. Define that decision, your provider's
backup procedure and secret recovery before using an old-release recovery in production.

## Rehearse the authenticator upgrade

Use explicit, full commit IDs to test the populated 34-to-35 release pair. The old
revision is the approved-design release; the new revision must contain the complete
factor implementation. Start from a clean checkout:

```sh
node scripts/schema-upgrade-receipt.mjs /tmp/cloud-factor-upgrade.json --old 65c13f1402041931bdb244007f3cbc267ae61483 --new <full-implementation-commit>
node scripts/verify-schema-upgrade-receipt.mjs /tmp/cloud-factor-upgrade.json
```

This creates a separately versioned receipt. Omitting the revision options retains
the historical 26-to-27 defaults and checks above. The new receipt checks existing
passwords, sessions, permissions and synthetic passkey rows before and after upgrade;
real passkey sign-in remains covered by the portal's Chromium suite.

The rehearsal stops consumers, proves refusal in both incompatible directions,
interrupts migration 035 while it waits for the session table, checks complete rollback,
and retries. It enrols an authenticator after upgrade, takes a second logical backup
and restores the encrypted factor and proof state into another database. Matching
external keys permit recovery-code sign-in exactly once; missing or wrong keys refuse
both completion methods. Swapped account binding refuses decryption. The upgraded
source database stays unchanged, and the receipt requires zero owned leftover resources.

These are local PostgreSQL 18 and Mailpit checks with synthetic data. Retain the
factor key ring separately from each backup and follow the [rotation procedure](authenticator-app.md#rotate-and-recover-encryption-keys).
They do not test provider backups, production traffic switching or customer data.

## Rehearse the relay stop upgrade

To prove that a stop survives recovery, test release 35 and your complete release-36
candidate from a clean checkout. Use full commit IDs:

```sh
node scripts/schema-upgrade-receipt.mjs /tmp/cloud-relay-stop-upgrade.json --relay-stop --old 3215320c4869177e518e53cedb19da1858862ff6 --new <full-implementation-commit>
node scripts/verify-schema-upgrade-receipt.mjs /tmp/cloud-relay-stop-upgrade.json
```

This explicit mode produces receipt version 3 for exactly 35-to-36. The default
26-to-27 proof and explicit 34-to-35 authenticator proof retain their own receipt
versions and checks.

The rehearsal seeds account and authenticator state alongside encrypted queued,
delayed, claimed, sending and terminal relay messages. It stops consumers, saves a
pre-upgrade backup, and interrupts migration 036 at an observed migration-ledger
lock. Rollback preserves every old row and ledger entry. Repeated upgrade preserves
the populated data and all 35 earlier migration digests, then initializes the flag
not-stopped. The trusted CLI stops the source, and restart and repeat migration
preserve that stop.

A second backup captures the stopped source. A separate restored database retains
the stop through migration and restart: new admissions and worker claims refuse,
while current-authority status, exact retries and cancellation remain usable.
Matching external keys decrypt retained content; wrong or missing payload and replay
keys refuse it. Missing historical suppression keys also refuse handoff after resume.
With matching keys, resume permits admission and delivery to local Mailpit.

The pre-upgrade backup is restored separately under the old consumer gate, then
upgraded to release 36 with an initial not-stopped flag. The source database stays
unchanged throughout both recoveries. The receipt requires zero remaining owned
containers, volumes and checkouts. This proves local logical backups with synthetic
data, not provider recovery or permission to enable delivery. An earlier backup
cannot contain a later stop; [stop a restored relay](transactional-email-relay-contract.md#stop-and-resume-the-local-relay)
before starting configured consumers if you need it paused.
