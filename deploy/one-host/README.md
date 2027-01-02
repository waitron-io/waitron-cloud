# Run the Spain account portal on one host

Use this stack to rehearse account startup and signed box pairing over HTTPS. The box continues to run the venue. PostgreSQL keeps pairing requests across container restarts. Public signup stays closed by default. You can [invite one owner](#invite-one-owner), who then receives account email through the optional email worker. The [guest menu](#add-the-guest-menu) is optional. It was rehearsed locally on 22 December 2026 with Waitron's published box image and stand-ins for AWS and Let's Encrypt, and [live email has its own list](../../docs/production-email-implementation.md#what-the-live-step-needs).

## Start a local rehearsal

Use Docker Engine 25.0 or later and Docker Compose 2.24.0 or later. Older versions refuse or ignore the faster health checks during startup.

From the repository root, build the image from the same revision as this Compose file. The build command passes your package-read token to BuildKit as a secret for that command.

```sh
export LOCAL_STACK_IMAGE_TAG=one-host
NODE_AUTH_TOKEN="$(gh auth token --hostname github.com)" docker compose build bootstrap
install -d -m 700 "$HOME/.config/waitron-one-host"
install -m 600 deploy/one-host/.env.example "$HOME/.config/waitron-one-host/.env"
```

Keep the `.env` file and your TLS private key outside the repository so the image build cannot copy them. Use a URL-safe database password such as the output of `openssl rand -hex 32`. Generate independent 32-byte hexadecimal values for `CLOUD_HTTP_RATE_KEY` and for each of the email, factor and pairing key sets. Enter each key set as a JSON object such as `{"local":"<generated-hex-key>"}`. The object key must match the corresponding active key ID. For `CLOUD_INSTALLATION_ISSUER_KEY`, generate an Ed25519 private key and encode its PKCS#8 DER bytes as base64url: `openssl genpkey -algorithm ed25519 -outform DER | base64 | tr '+/' '-_' | tr -d '=\n'`.

Run Compose from a shell without exported `CLOUD_*` variables, since Compose gives shell values precedence over the settings file. Set `CLOUD_HTTPS_HOST` to the hostname and, for a port other than 443, the port that clients use. Use an explicit listening IP and port in `CLOUD_HTTPS_BIND`. The sample binds to loopback. Set `CLOUD_TLS_DIR` to the absolute path of a folder that holds `proxy.pem`, the certificate chain followed by its private key. Keep only that file there, because the proxy container can read the whole folder. Compose refuses to start the proxy if the folder is missing. If `proxy.pem` is missing or damaged, the proxy keeps restarting, and `logs proxy` shows why. Set `CLOUD_PASSWORD_CORPUS` to the absolute path of a file of SHA-256 password hashes, one hexadecimal digest per line. The private network uses `10.79.0.0/24`, so run it on a Docker host where that subnet is free.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml up -d --wait --wait-timeout 90
curl --fail --cacert "$HOME/.config/waitron-one-host/local-ca.pem" \
  --resolve account.example.test:8443:127.0.0.1 \
  https://account.example.test:8443/api/health/ready
```

Use the certificate authority that signed your local certificate in `--cacert`. Open the same origin in a browser to reach the portal. The account waits for the migration job to finish and checks the recorded migrations before listening. The HTTPS proxy is the only service with a host port unless you [add the guest menu](#add-the-guest-menu). It replaces incoming forwarding headers with the peer address it sees. When Docker forwards loopback connections from its bridge gateway, those connections share the gateway’s rate limit.

## Invite one owner

Add the owner's address and your mail relay to the settings file:

```dotenv
CLOUD_SIGNUP_EMAIL=owner@example.test
CLOUD_SMTP_HOST=relay.example.test
CLOUD_SMTP_PORT=465
CLOUD_SMTP_USER=<application user>
CLOUD_SMTP_PASSWORD=<application credential>
CLOUD_MAIL_FROM=accounts@example.test
```

If a private authority signed the relay's certificate, set `CLOUD_SMTP_CA_FILE` to the absolute path of that authority's PEM file.

To send through Amazon in Paris, use `CLOUD_SMTP_HOST=email-smtp.eu-west-3.amazonaws.com`, a sender at the verified domain, and add:

```dotenv
CLOUD_MAIL_PROVIDER=ses
CLOUD_SES_SETTINGS_FILE=<absolute path of the Paris settings file>
CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID=pilot
CLOUD_MAIL_RECIPIENT_KEYS={"pilot":"<generated-hex-key>"}
```

The code approves the settings in [one Paris file](../../docs/production-email-implementation.md#the-paris-settings-file). With any others, the worker exits and restarts, the portal stays up and mail waits. Links expire after 30 minutes. Generate the recipient key once with `openssl rand -hex 32`, save it with your other settings and never replace it: without it, Cloud stops sending. The optional feedback reader shares the Paris file and recipient keys. Only the email worker gets the sending password. `docker compose config` prints the key and the mail password, so do not share that output; `config --quiet` checks the file without printing it. If the file named in `CLOUD_SES_SETTINGS_FILE` is missing, `up` with the email profile fails, even with `CLOUD_MAIL_PROVIDER=generic`, and on a fresh start the portal does not start either. Clear that setting when you go back to an ordinary relay.

The address opens the signup pages. Set `COMPOSE_PROFILES=email` in the settings file.
Keep any other active profiles in the comma-separated list, for example `menu,email`.
Use the same file for every command, including `down`. An explicit `--profile` replaces that list.

### Check quiet box warnings

**Use a matching image.** Set `CLOUD_IMAGE` to an image built from the same revision
as this Compose file. Earlier images can send weekly and Preparation warnings even
when the readiness check succeeds. Before any general `up` with the email profile,
set `CLOUD_SILENT_BOX_ALERTS=0` until you have completed these checks.

Define this function for the commands below. On an existing machine, run the query privately against the current database.
Keep the results on the machine. A blank contact time means Cloud has no recorded contact.

```sh
compose() { docker compose --env-file "$HOME/.config/waitron-one-host/.env" -f deploy/one-host/compose.yaml "$@"; }
compose exec -T postgres psql -U cloud -d cloud <<'SQL'
SELECT v.id, v.display_name, i.last_contact_at, c.email,
       copies.last_failed, copies.last_verified,
       c.email_verified_at IS NOT NULL AS verified,
       a.disabled_at IS NULL AS enabled, p.enabled IS NOT FALSE AS alerts
FROM venues v
JOIN installations i ON i.venue_id=v.id AND i.superseded_by IS NULL AND i.revoked_at IS NULL
LEFT JOIN LATERAL (
  SELECT max(b.captured_at) FILTER (WHERE q.current_verification='failed') AS last_failed,
         max(b.captured_at) FILTER (WHERE q.current_verification='verified') AS last_verified
  FROM backup_points b JOIN backup_point_qualification q ON q.point_id=b.id
  WHERE b.installation_id=i.id AND b.kind='snapshot'
) copies ON true
LEFT JOIN organisation_memberships m ON m.organisation_id=v.organisation_id AND m.is_owner
LEFT JOIN cloud_accounts a ON a.id=m.account_id
LEFT JOIN cloud_credentials c ON c.account_id=a.id
LEFT JOIN account_alert_preferences p ON p.account_id=a.id
WHERE v.environment='production'
ORDER BY i.last_contact_at, v.id;
SQL
```

The email profile also starts the monitor. **Before enabling warnings on an existing machine**,
check who owns every Live venue against the [pilot permission](../../docs/production-email-implementation.md#what-the-owner-allowed).
The signup address does not restrict service alerts. Verified owners without a saved preference
qualify too. Stop if anyone outside the permission could receive mail. Check the last contact
of each current box and review any failed restore checks. The same switch enables
[backup warnings and recovery emails](../../docs/local-monitoring.md#when-a-live-backup-fails-its-restore-check).
Wait for any rechecks to finish. If `last_failed` has a date, look for a later
date in `last_verified` on the same row. If a box is already silent or a failure
has no newer pass, stop and ask the owner before switching on.
Even a box silent for months can trigger a warning. Keep at least 14 days of
`registrationOperations` plus the longest break you want Cloud to recognise.

Start the account and proxy with the sender first. Check public readiness from the monitor's
network before starting its loop. Expect `ready`. Keep weekly backups off.

```sh
compose up -d --wait --wait-timeout 90 account proxy email-worker
compose run --rm --no-deps -T monitor-worker node --input-type=module -e '
  import {CountryReadiness} from "./packages/registration/src/countries.ts";
  const [check] = await new CountryReadiness({ES:process.env.CLOUD_PORTAL_ORIGIN}).read();
  console.log(check.status);
  if (check.status !== "ready") process.exitCode = 1;'
```

Once those checks pass and you have permission to send, remove `CLOUD_SILENT_BOX_ALERTS=0`
from the settings file. Recreate the sender first, then start the monitor and check it twice a minute apart.
Expect `checked_at` to advance. The counts include old Preparation rows even though the monitor skips them. The status command reads counts. Avoid `--once` here because it can queue mail.

```sh
compose up -d --wait --wait-timeout 90 email-worker
compose up -d --wait --wait-timeout 90 monitor-worker
compose exec -T monitor-worker node packages/registration/src/monitor-cli.ts --status
compose exec -T postgres psql -U cloud -d cloud -c 'SELECT checked_at FROM cloud_listening'
```

To stop warnings, set `CLOUD_SILENT_BOX_ALERTS=0` and recreate both workers with
`compose up -d email-worker monitor-worker`. Preparation alerts stay off.
See [how Cloud decides when to write](../../docs/local-monitoring.md#when-a-box-stops-calling-cloud).

`up` succeeds even when a mail setting is wrong or the relay is unreachable. Check delivery yourself: request the owner's link on the signup page, then read the queue counts. `sent` rises when the relay accepts the message; confirm that it arrived in the owner's inbox. `pending` with a rising `failures` count means Cloud is still retrying, and `failed` means it has stopped. If the counts do not move, read the worker's log with `logs email-worker`.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml \
  run --rm --no-deps -T email-worker node packages/registration/src/email-worker-cli.ts --status
```

Cloud sends a signup link, or an emailed code for connecting a box, to that address only. Anyone else who asks gets the same reply and no email, and a link sent earlier to another address stops working. The proxy learns that signup is open but not the address. Leave `CLOUD_SIGNUP_EMAIL` out of the file to keep signup and emailed codes closed: an empty or invalid value stops the account service at start. The worker exits if a mail setting is missing or malformed, and Compose keeps restarting it. The relay must follow the [worker's TLS and sign-in rules](../../docs/production-email-implementation.md#configure-the-worker).

While the address is set, a person invited to take over a business cannot create an account. You can name one address only.

Keep `CLOUD_FACTOR_POLICY` from the sample file, which holds the [Spain sign-in policy](../../docs/superpowers/plans/2026-11-30-d667-spain-layout-build.md#spain-sign-in-policy). Without it, a correct password in a new browser gets a 503 because Cloud cannot send the sign-in code. An account service older than the sample gives the same 503, so [update it before you change this line](../../docs/authenticator-app.md#configure-a-local-account-worker).

## Read returned mail in Paris

**Owner only, after separate approval.** Leave the pilot mailbox subscribed and the
reader off. Starting it can block addresses. The current Paris file covers account
mail only. Restaurant mail needs a separately released fingerprint for both purposes,
the venue sender and [live qualification](../../docs/ses-feedback-qualification.md).
D779 changed who can send. It did not qualify that file.

Budget about **US$1 extra per month** for [one queue encryption key](https://aws.amazon.com/kms/pricing/).
Assume an existing machine and [topic](https://aws.amazon.com/sns/pricing/), no retries,
1,000 small notices, unused monthly allowances of 20,000 key operations and
[one million queue requests](https://aws.amazon.com/sqs/pricing/). Two idle readers
waiting ten seconds each make at most 518,400 such waits in 30 days
(`ses-feedback-service.ts:34`, `ses-feedback-queue.ts:42`). Check account-wide use first.

### Prepare private files

Work outside the checkout with `umask 077`. Use the Paris file's exact topic and
reserved queue names. Use [the document template](../../packages/registration/test/fixtures/ses-feedback-policy.ts)
for `documents.json`, the normalized bundle in the [offline check](../../docs/ses-feedback-qualification.md).
With Node 26 in the checkout, set `PRIVATE` to an absolute private folder outside it, then run

```sh
umask 077
node --input-type=module -e '
  import {feedbackPolicyFixture} from "./packages/registration/test/fixtures/ses-feedback-policy.ts";
  const {documents} = feedbackPolicyFixture("eu-west-3");
  documents.queue.RedrivePolicy.maxReceiveCount = 120;
  console.log(JSON.stringify(documents, null, 2));
' > "$PRIVATE/documents.json"
cd "$PRIVATE"
```

Replace all sample values with your private bindings, including revision, identities,
resource names and account numbers throughout. For a future venue release include
the venue identity in the sender resources too. Keep the pilot sending restrictions.
The template describes future permissions. Do not apply its sending policy to the pilot.

Choose a new reader role without a path. Set `HOST_ROLE` to the machine role's full
Amazon resource name and `READER` to the new role's short name. Use that role's full
name in `identities.consumer`. The machine role needs permission to assume only that
reader role for this job. Check which workloads can use the machine role before proceeding.
Use an existing, separate key administrator for `identities.keyAdministrator` and
create the key as that administrator. The key policy gives the topic service access
for this topic and account only, and the reader only decryption.

```sh
export AWS_REGION=eu-west-3
jq -n --arg host "$HOST_ROLE" '{Version:"2012-10-17",Statement:[{Effect:"Allow",
  Principal:{AWS:$host},Action:"sts:AssumeRole"}]}' > trust.json
jq '.key.Policy' documents.json > key.json
aws iam create-role --role-name "$READER" --assume-role-policy-document file://trust.json
```

Switch to the key administrator in the same account and region for this command.

```sh
aws kms create-key --policy file://key.json --query KeyMetadata.Arn --output text
```

Switch back to the provisioning role. Put the returned key name in `key.Arn`, both `KmsMasterKeyId` fields and the reader's
decrypt statement. Our proposal is 120 receives before moving a message aside
(`queue.RedrivePolicy.maxReceiveCount`). From the repository root check your private
files offline with Node 26. Set `SETTINGS` and `BUNDLE` to their absolute paths.

```sh
node --input-type=module - "$SETTINGS" "$BUNDLE" <<'JS'
import {readFileSync} from 'node:fs';
import {spainAccountMailPolicy} from './packages/registration/src/ses-feedback-pinned-policy.ts';
import {validateSesFeedbackConfig} from './packages/registration/src/ses-feedback-config.ts';
import {validateSesFeedbackPolicies} from './packages/registration/src/ses-feedback-policy.ts';
const [input, documents] = process.argv.slice(2).map(file => JSON.parse(readFileSync(file, 'utf8')));
validateSesFeedbackPolicies(validateSesFeedbackConfig(spainAccountMailPolicy(input), input), documents);
JS
```

Stop on any error. This checks the proposed documents only. Back in the private folder,
create the queue for failed messages first. Leave its direct publisher policy unset.

```sh
jq '.consumerPolicy' documents.json > reader.json
jq '.dlq | {MessageRetentionPeriod:"1209600",KmsMasterKeyId,RedriveAllowPolicy:(.RedriveAllowPolicy|tojson)}' documents.json > dead.json
jq '.queue | {MessageRetentionPeriod:"604800",KmsMasterKeyId,Policy:(.Policy|tojson),RedrivePolicy:(.RedrivePolicy|tojson),
  RedriveAllowPolicy:(.RedriveAllowPolicy|tojson)}' documents.json > main.json
DLQ_URL=$(aws sqs create-queue --queue-name "$(jq -r '.dlq.QueueArn|split(":")[-1]' documents.json)" \
  --attributes file://dead.json --query QueueUrl --output text)
MAIN_URL=$(aws sqs create-queue --queue-name "$(jq -r '.queue.QueueArn|split(":")[-1]' documents.json)" \
  --attributes file://main.json --query QueueUrl --output text)
aws iam put-role-policy --role-name "$READER" --policy-name ReadFeedback --policy-document file://reader.json
aws sns subscribe --topic-arn "$(jq -r .subscription.TopicArn documents.json)" --protocol sqs \
  --notification-endpoint "$(jq -r .subscription.Endpoint documents.json)" --attributes RawMessageDelivery=false
```

With [60 seconds between normal attempts](../../packages/registration/src/ses-feedback-queue.ts),
120 failed receives allow roughly two hours of retries for a new notice. That covers
an hour of database trouble under normal polling. A notice already near the limit
can move sooner. A malformed notice can take about two hours to reach the failure
queue, including after a retry. Monitor both queues even when the database is down.

Amazon [gives the default](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/APIReference/API_CreateQueue.html)
as “345,600 (4 days)”. The commands set seven days on the main queue and fourteen
on the failure queue. For standard queues [both clocks start at the original enqueue time](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html).
The offline policy check excludes retention. Check for 604800 seconds and 120 receives
on the main queue and 1209600 seconds on the failure queue.

```sh
aws sqs get-queue-attributes --queue-url "$MAIN_URL" --attribute-names MessageRetentionPeriod RedrivePolicy
aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names MessageRetentionPeriod
```

### Recover notices before they expire

Fix the failure first. Check that the reader is polling again. A move returns the
whole batch, including any malformed notices. Keep the mailbox and investigate
repeat failures. Never purge the queue or resend the original email.

The reader cannot move messages. Only after separate approval and qualification,
use a temporary recovery role with [Amazon’s move and list permissions](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-configure-dead-letter-queue-redrive.html)
on these queues and the required key access. The setup above does not grant them.

The key administrator must temporarily add the following statement to the queue
key policy, replacing the placeholder with the recovery role’s full Amazon resource
name. An identity policy alone cannot grant access under this key policy. Save the
current policy first and stop if it differs from the checked policy. This temporary
change falls outside the offline profile.

```json
{"Effect":"Allow","Principal":{"AWS":"<recovery role ARN>"},"Resource":"*",
 "Action":["kms:Decrypt","kms:GenerateDataKey"]}
```

As the recovery role, from the private folder in Paris, move back to the original queue at one message
per second. Check the task until it completes, then check both queues and the
recorded results. Remove temporary access afterwards.

```sh
FAILURES=$(jq -r .dlq.QueueArn documents.json)
MAIN=$(jq -r .queue.QueueArn documents.json)
aws sqs start-message-move-task --source-arn "$FAILURES" --destination-arn "$MAIN" --max-number-of-messages-per-second 1
aws sqs list-message-move-tasks --source-arn "$FAILURES" --max-results 1
```

Have the key administrator remove just the temporary statement even if the move
fails. Read the policy back, compare it with the saved copy, put the returned policy
in `documents.json` under `key.Policy` and repeat the offline check before closing recovery.

### Start and check the reader

Mount this private [role profile](https://docs.aws.amazon.com/sdkref/latest/guide/feature-assume-role-credentials.html)
read-only. An empty file can leave the reader using the machine role directly.
Keep direct queue and decryption permissions off the machine role. A metadata
[hop limit of one](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html)
can prevent a container reaching credentials. Before changing it, assess which other
containers could then use the machine role and assume the reader role. Keep the sending password out of the file.

```ini
[profile feedback]
role_arn = <full reader role name>
credential_source = Ec2InstanceMetadata
region = eu-west-3
```

Set `CLOUD_SES_READER_PROFILE_FILE` to its absolute host path. Keep the sender's
`CLOUD_SES_SETTINGS_FILE` and recipient keys. When the file includes restaurant mail, the reader requires these settings for the pause. Set
`CLOUD_OPERATOR_ACCOUNT_ID` to the verified operator account and
`CLOUD_PAID_MAIL_COMPLAINT_MINIMUM=2` (we propose the minimum of two complaints).
The [pause and both notices](../../docs/transactional-email-relay-contract.md#handle-a-paid-venue-pause)
apply to live and practice restaurants, with a floor of two complaints even if you set one.
Each pause stops one restaurant's invoices, receipts, reports and notices. Its password resets and
invitations still leave. To end one, [run a command](#end-a-restaurants-pause).
Keep **all** active profiles in `COMPOSE_PROFILES=email,feedback` (add `,menu` if used).
Omit explicit profile flags on later commands, including updates and shutdown.
Stop the reader alongside the worker before a database upgrade. The role check
uses the identity client installed for backups with the queue client’s credentials.

```sh
compose() { docker compose --env-file "$HOME/.config/waitron-one-host/.env" -f deploy/one-host/compose.yaml "$@"; }
compose config --quiet
compose run --rm --no-deps -T -w /app/packages/registration feedback node --input-type=module -e '
  import {createRequire} from "node:module";
  import {SQSClient} from "@aws-sdk/client-sqs";
  const {STSClient, GetCallerIdentityCommand} = createRequire("/app/packages/backups/package.json")("@aws-sdk/client-sts");
  const queue = new SQSClient({region:"eu-west-3"});
  const client = new STSClient({region:"eu-west-3", credentials:queue.config.credentials});
  console.log((await client.send(new GetCallerIdentityCommand({}))).Arn);'
```

Check the assumed role privately. Stop if it differs from the reader role. Then run

```sh
compose up -d email-worker feedback
compose logs --tail 5 feedback
aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names All
```

Check continued polling beyond the first role session. Check repeated polls (`lastPollAgeMs` below 35000 and no failure), a new commit
after an authorised account delivery and an empty failure queue. Without a trusted
health sample the reader reports `stale` even while polling. Keep the mailbox until
you have independently qualified delivery, blocking, replay and alerts and the owner
releases the pilot restriction. Then remove only the pilot email subscription with
`aws sns unsubscribe --subscription-arn "$PILOT_MAILBOX_SUBSCRIPTION"`.
To stop reading, run `compose stop feedback` before removing its profile. Keep the
queues and key. Stopping does not undo a block.

### End a restaurant's pause

A paused practice restaurant's box can end the pause itself, unless it began within 30 days of the
start of the pause before it. Nobody can end that second pause from the box, however long it lasts.
Waitron does not yet let a live restaurant's box end any pause. The operator page of the test Cloud is
closed in production, so you end these pauses with this command.

First check why the emails were reported or came back. The notice sent to the operator account ends with a link like
`https://<your address>/operator/venues#venue=11111111-1111-4111-8111-111111111111&lang=en`.
The link does not open that page in production, but the value after `venue=` is the restaurant's number.

Run the command in the `account` container, which holds the database address and
`CLOUD_OPERATOR_ACCOUNT_ID`. It uses the `compose` function defined above.

```sh
compose exec -T account node packages/registration/src/relay-control-cli.ts \
  --resume-paused 11111111-1111-4111-8111-111111111111
# {"venueId":"11111111-1111-4111-8111-111111111111","paused":false}
```

The restaurant can send again at once, unless its email is also stopped another way (`--stop` or
`--stop-venue`). The security audit records your operator number. Blocked addresses stay blocked, and
emails cancelled by the pause are not sent. Other restaurants' pauses stay.

The command ends the pause open when it runs, a first one too. Each pause sends its own notice, so read
the restaurant's latest one first.

`Relay control failed; check configuration, database and migrations` with exit status 1 means that no
pause ended or the reply was lost. You also get it when the restaurant is not paused, its number is wrong
or not in lowercase, or `CLOUD_OPERATOR_ACCOUNT_ID` is missing or not an active account. If you change
that setting, run `compose up -d account email-worker feedback` before you repeat the command.

If the reply was lost, the owner can check **Activity history**. A "Paid email service resumed" entry
from a Waitron staff account, dated when you ran the command, means the pause ended. An older entry is
about an earlier pause. If the pause ended, the command fails when you repeat it.

## Rehearse demo and preparation venues

For a local demo signup rehearsal, set `CLOUD_DEMO_PAIRING=true` in the Compose settings file and keep the HTTPS listener on loopback. This opens the signup pages and the emailed codes with which a new owner connects the box, and accepts the signed demo setup request. The box's return address must use a `.local` name or a private IPv4 address. Cloud refuses `localhost` and `127.0.0.1`. The demo case in `apps/portal/test/pairing-browser.test.ts` walks this way with a stand-in box. The account service checks for expired demos every minute, including when signup is closed. Keep the setting unset on the real Cloud until the matching Waitron release is ready.

Enable `CLOUD_PREPARATION_PAIRING=true` for a local Prepare rehearsal and sign in with a verified account. The same return address rule applies. When you save setup, Cloud creates a preparation venue. The registered box can then renew its lease in the `test` environment. To rehearse preparation snapshots and recovery, run the [local capture adapter and worker](../../docs/authenticated-captures.md#enable-the-local-adapter) with their storage, verifier and recovery code settings.

## Add the guest menu

The [customer menu settings](../../docs/waitron-integration-contract.md#box-tunnel-key-submission) describe what the account, gateway and box check.

Two optional services let a guest scan a table's QR code and read the menu. The `gateway` holds the encrypted tunnel to each box. The `menu-worker` gets the menu certificates, writes the DNS names and tells the gateway which boxes to serve. Port 443 serves both: the proxy sends the portal's name to the portal and any other name to the gateway, refuses a connection that names no host, and forwards up to 400 menu connections at once. With the guest-only gateway full, the proxy reserves up to 16 connections for busy replies, four per address. Further connections can close without a message. The guest-only gateway reports its first busy reply each UTC day. It also reports the first refusal that day for each of four limits shared by guests at one internet address across all restaurants on that gateway. These cover collection orders, collection price checks, menu requests and ordering reads. Invalid requests can use up an allowance. For orders and checks, the gateway reports only requests with a collection object and no table. It does not check the order contents. A menu or ordering read can reach its limit before the gateway checks whether the restaurant shares its menu. Even a restaurant with sharing off can therefore be named in the day’s warning. Readiness probes using HEAD count towards the limit but do not trigger this mail. Set `CLOUD_OPERATOR_ACCOUNT_ID` to an account with a verified email address and run the `email` profile for that operator to receive the warning. Without a verified recipient the account service logs the warning. A restart or the next day's first refusal for that limit can displace an undelivered report. The email shows Madrid time. The three-second timeout for a connection closed on one side applies to all traffic on port 443, including the portal.

The guest-only gateway also sends up to three connection warnings per UTC day. You get separate counts for refusals above 200 open connections and above 400 starts in ten seconds per internet address. Each count covers the first sample with refusals across the gateway. The third warning gives the number of guest connections in use when a sample first reaches 320 of 400. These emails identify the gateway. A connection can be refused before the restaurant is known.

The gateway samples its current proxy about once a second. A brief peak, a proxy replacement or other traffic at the front proxy can fill the gateway without an early warning. See the [connection checks](../../docs/superpowers/plans/2026-12-27-d792-connections.md).

The gateway refuses more than 1,200 menu requests a minute from one address, and guests on the venue's Wi-Fi share one. Reading a menu with 19 photos took 24 requests, so the limit leaves room for about fifty guests a minute.

**Keep connected Go live off on the live machine** until the [paired checks](../../docs/waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks) pass on a separate test Cloud with the switch enabled and an unmodified Waitron release. Leave `CLOUD_DEMO_PAIRING` off outside the rehearsal.

The gateway allows 60 collection attempts per internet address in ten minutes. To change that number, set
`CLOUD_GATEWAY_COLLECTION_LIMIT` to a positive integer in your settings file. An invalid value prevents the gateway from starting.
Guests who share an address on Wi-Fi or a mobile network share the allowance across all venues on that gateway. Table orders and refusals before forwarding do not count.
The gateway remembers the first 60 valid order IDs per address with their venues for those ten minutes. Retries of those orders count only towards the separate 240 sends per minute. If you raise the limit above 60, retries beyond the first 60 also count towards the collection limit.
Separately, one address gets 60 price checks a minute for collection orders, also shared across all venues on that gateway. This number has no setting. See the [ordering limits](../../docs/waitron-integration-contract.md#limits).

A *cell* is one gateway with its own range of box addresses. Demo, preparation and live venues share 64 addresses. Going live keeps the address the box already has, even when the gateway is full.

The commands below use this shorthand. Define it in each new shell, from the repository root:

```sh
compose() { docker compose --env-file "$HOME/.config/waitron-one-host/.env" -f deploy/one-host/compose.yaml "$@"; }
```

### Create the private folder

Run these commands once, from the repository root, as the account that runs Compose. **Running them again replaces the keys and cuts off every paired box.** They make folders with mode 0700 and files with mode 0600, all owned by you.

```sh
umask 077
remote="$HOME/.config/waitron-one-host/remote"
image=waitron-cloud-local-stack:one-host
mkdir -p "$remote"/gateway/production "$remote"/worker/public-keys \
  "$remote"/out/production/public-certs
openssl genpkey -algorithm ed25519 -out "$remote/worker/signing.key"
openssl pkey -in "$remote/worker/signing.key" -pubout -out "$remote/gateway/issuer.pem"
openssl rand -out "$remote/gateway/bot.key" 32
openssl genrsa -out "$remote/worker/acme-account.key" 2048
docker run --rm "$image" wg genkey > "$remote/gateway/production/wireguard.key"
docker run --rm -i "$image" wg pubkey < "$remote/gateway/production/wireguard.key"
cp deploy/one-host/worker.example.json "$remote/worker/worker.json"
touch "$remote/worker.env"
```

Run `uuidgen | tr A-Z a-z` once for the cell id. In `worker/worker.json`, replace the sample `cellId` and the sample email address. The certificate authority sends its notices to that address. Use Let's Encrypt's staging directory (`acme.directoryUrl`), which issues practice certificates, only with a throwaway venue: phones and Cloud's own check refuse its certificates, so the box shows no link, and the worker keeps a practice certificate until it is due for renewal. The worker tries to publish every cell in the database, so the [status check](#check-that-it-works) counts a cell missing from this file under `retrying`, then under `failed`.

Fill in `worker.env`. Only the menu worker receives it. `docker compose config` prints it, so do not share that output.

```dotenv
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
CLOUD_DNS_ZONE_ID=
CLOUD_DNS_SUFFIX=es.waitron.io
```

**Back up the whole folder.** Losing a cell's `wireguard.key` cuts off every box paired to it. `worker/public-keys` holds the menu names' private keys. On Linux the worker writes its files as root, so copy the folder as root. Make the copy after you create the cell.

**Upgrading from two gateway IDs?** The account service now expects one ID.
Keep the gateway that already serves your boxes, its key, range, endpoint,
output folder and worker route. Keep a worker route for each remaining gateway
row, even an empty one, so the worker can still publish its list. Use the serving ID in both `CLOUD_CUSTOMER_MENU_CELLS`
and `CLOUD_GATEWAY_CELL_ID`. New names use that gateway’s zone. Keep DNS
permissions for existing names too. If both gateways have placements,
stop here. Rehearse [moving the boxes](../../docs/local-remote-access.md#move-a-venue-between-existing-cells)
onto one gateway with the updated operator command and customer menu settings
before changing the account settings. Check the printed
names again. Changing an ID alone leaves the old routes behind.

[Save a database backup](../../docs/database-recovery.md#rebuild-the-one-host-account-service-from-a-backup)
before upgrading. The previous release refuses a database with migration 144.
To go back, restore that backup with the previous release. Changes made after
the backup will be lost.

**Allow for guest menu downtime during this upgrade.** Stop the menu worker and gateways.
Upgrade Cloud, then the gateways, then the boxes. Keep the cell identities and WireGuard keys.
Start with fresh gateway state volumes and empty menu route and public certificate stores,
including the worker's saved menu keys. On Kubernetes and Test Cloud also start with an empty
saved route list. The old list fails the startup check in `gateway-cli.ts` at `authority.restore`,
and the generated address now uses the certificate file that held the custom domain.

Start the gateways and worker. Wait for fresh certificates before reopening menus.
Check that one box with a custom domain receives both addresses in
`publicHostnames` when it refreshes. Open both addresses over HTTPS before printing codes.
If you roll back the worker, keep the upgraded gateways. Older gateways reject the new route
list (`packages/remote-access/src/manifest.ts`, `validate`).

### Set the names, port and AWS permission

Menu and staff names share the zone `es.waitron.io`. Add an address record for the gateway endpoint pointing to this machine and open UDP 51820 and TCP 443.

Give the worker its own AWS key with only this permission. Keep the three `Null` conditions: without them, a request that leaves a field out is allowed. The [Cloud DNS policy](../aws/modules/dns/main.tf) uses the same shape. This example has not been tried on AWS.

Before rollout, check the [weekly certificate allowance](../../docs/superpowers/plans/2026-12-28-d800-venue-name.md#pr-2--cloud-lets-an-owner-check-and-claim-a-name)
by hand. Budget one certificate per extra name. Subtract other counted issues
under the same registered domain from the default 50 per week.

The account API accepts a name like `casa-sol.es.waitron.io`. The second statement
allows the worker to create or replace a CNAME (an alias) under `es.waitron.io`.
That permission covers other subdomains too. Keep this key with the worker.
Before writing a chosen name, the worker checks the installation and active claim
in [the name job](../../packages/remote-access/src/reconciler.ts).

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<zone id>",
      "Condition": {
        "ForAllValues:StringLike": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": [
            "_acme-challenge.*.es.waitron.io"
          ]
        },
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsRecordTypes": ["TXT"],
          "route53:ChangeResourceRecordSetsActions": ["UPSERT", "DELETE"]
        },
        "Null": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": "false",
          "route53:ChangeResourceRecordSetsRecordTypes": "false",
          "route53:ChangeResourceRecordSetsActions": "false"
        }
      }
    },
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<zone id>",
      "Condition": {
        "ForAllValues:StringLike": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": ["*.es.waitron.io"]
        },
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsRecordTypes": ["CNAME"],
          "route53:ChangeResourceRecordSetsActions": ["UPSERT"]
        },
        "Null": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": "false",
          "route53:ChangeResourceRecordSetsRecordTypes": "false",
          "route53:ChangeResourceRecordSetsActions": "false"
        }
      }
    },
    {"Effect": "Allow", "Action": "route53:GetChange", "Resource": "arn:aws:route53:::change/*"}
  ]
}
```

### Create the cell and start

Add these settings to the `.env` file. The gateway settings choose which cell it serves, and its range number must match the cell's `subnet` below. Add `CLOUD_PREPARATION_PAIRING=true` to let a preparation box pair. The box connects while you set it up through Prepare, or later from Cloud services on its dashboard, with `WAITRON_CLOUD_ORIGIN=https://<portal name>` in its own settings. Without that setting, setup says "Cloud sign-in is unavailable on this box." The box's return address must use a `.local` name or a private IPv4 address, or Cloud refuses the sign-in.

```dotenv
COMPOSE_PROFILES=menu
CLOUD_CUSTOMER_MENU_CELLS=<production cell id>
CLOUD_STAFF_CERTIFICATES=1
CLOUD_REMOTE_DIR=<absolute path of the private folder>
CLOUD_GATEWAY_CELL=production
CLOUD_GATEWAY_CELL_ID=<production cell id>
CLOUD_GATEWAY_SUBNET=1
CLOUD_GATEWAY_UDP_BIND=<listening IP>:51820
```

Save `worker/production.json` in the private folder.

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "country": "ES",
  "provider": "aws",
  "environment": "production",
  "suffix": "es.waitron.io",
  "zone": "es.waitron.io",
  "subnet": 1,
  "publicKey": "<production public key>",
  "endpoint": "production.example.test:51820"
}
```

If you also run the email worker, set `COMPOSE_PROFILES=menu,email` and keep any other active profiles. Before the first `up`, [check quiet box warnings](#check-quiet-box-warnings) or keep `CLOUD_SILENT_BOX_ALERTS=0` with the matching image.

Then create the cell and start. The gateway cannot become healthy until its cell exists.

```sh
compose run --rm menu-worker node packages/remote-access/src/operator-cli.ts cell /worker/production.json
compose up -d --wait --wait-timeout 90
```

Create each cell once. For a cell that already exists, the command prints only `remote.command_failed` and changes nothing. The portal does not depend on the gateway, so `up` can fail while the portal works. Run `compose ps`: `postgres`, `account` and `gateway` should show `healthy`. The other services have no health check and show only `Up`. A service whose check keeps failing shows `starting` for about two and a half minutes, then `unhealthy`. One that keeps crashing shows `Restarting`.

### Check that it works

The gateway turns unhealthy within about twelve minutes of the worker stopping, and its menus close. It stays healthy when the worker cannot write DNS or get a certificate. The menu worker has no health check of its own, so `up --wait` only shows that it started. Check its jobs with:

```sh
compose exec menu-worker node packages/remote-access/src/reconciler-cli.ts /worker/worker.json --status
```

`retrying` counts jobs that failed and will run again. Faults with DNS names and menu certificates stay here, because those jobs never stop trying. `failed` counts gateway list and staff certificate jobs that stopped after eight tries. Both should be 0. Do not replace the menu worker while it is getting a certificate: in the rehearsal, the next try came ten minutes later.

Cloud opens each venue's menu in turn through its public name, then waits a minute before the next round. The box shows the menu link and QR code only after that works, so this machine must be able to reach its own public address.

### Take a preparation venue live

`CLOUD_PREPARATION_GO_LIVE=true` lets a preparation venue go live and keep its printed menu address. Without it, Cloud refuses the request. The setting is off by default and needs one gateway ID in `CLOUD_CUSTOMER_MENU_CELLS`. The local rehearsal uses test certificates and local storage.

Keep the switch off on the live machine until the [paired checks](../../docs/waitron-integration-contract.md#take-a-preparation-venue-live-in-local-checks) pass on a separate test Cloud with the switch enabled. Get the owner’s permission before running that trial. Install Cloud and Waitron versions that support `wentLive` before you enable it for a real venue. An older box that has already saved a refusal never asks again, so it cannot learn that the venue went live. To turn it on, add it to the `.env` file and run `compose up -d account`.

Before you enable the setting, check the Cloud database for practice venues
with a billing link. An earlier trial can block a change of company at Go live
(`packages/registration/src/pairing.ts:194–201`).

```sql
SELECT id FROM venues
WHERE environment = 'test' AND venue_kind = 'preparation'
  AND id IN (
    SELECT venue_id FROM billing_venues
    UNION
    SELECT venue_id FROM billing_service_authority
  );
```

Require zero rows. If you get any venue IDs, leave the setting off and
investigate their billing links before you repeat the check.

If Cloud already holds the venue’s backup location, [configure backup storage](#leave-disk-space-for-backup-copies) before the switch. Cloud checks the settings when the connected practice box signs the request and again at completion. If the settings are missing, the practice box stays current.

Do not edit an imported menu on the real box until it is connected: Waitron refuses with "<menu> has changed since import." until the menu is put back exactly as it was.

Check [the worker’s jobs](#check-that-it-works) before starting. The menu can
close between the switch and the gateway loading the new installation. If the
worker is stopped, that wait can last until it runs again.

When the practice box signs the request, you can skip portal approval and keep the tunnel key. For an import or Start again, the venue owner approves the request in the portal and the new box can use a fresh tunnel key. The same gateway keeps the address, staff and menu names and any menu block. Leave the gateway running. Check the printed address and [the worker’s jobs](#check-that-it-works), then [run the backup by hand](../../docs/database-recovery.md#nightly-backup-to-madrid-and-paris).

### Move Cloud to a restaurant's new box

`CLOUD_BOX_MOVES=true` lets a restaurant's Cloud connection move to its new box after a planned change of box, or when its spare takes over from a dead main box, without an owner's approval. In an emergency, Cloud accepts only the spare the main box named in the last 24 hours. It does not check that the main box is dead. Backups move with it. If they cannot, the box still moves. Cloud logs `Cloud backup transfer failed` and emails you if it can: [repair the location](../../docs/authenticated-captures.md#assign-storage-to-a-real-venue). The menu address moves too if access from outside is on. A restaurant that turned access on and later off does not ask for a planned move, and its box stops naming a spare at its next renewal: an owner connects the new box. Without the setting, Cloud moves nothing and an owner connects the new box.

The setting is off by default and needs one gateway ID in `CLOUD_CUSTOMER_MENU_CELLS`. Keep it off on the live machine until both moves pass on Test Cloud with a Waitron version that supports them for live restaurants. Practice boxes never run the code that is only for live restaurants, so switching it on is that code's first real run. Get the owner's permission before you turn it on. Run one account server: it keeps each planned move's 15-second code in memory. To turn it on, add it to the `.env` file and run `compose up -d account`.

### Change cell, turn the menu off or restore the database

Changing the configured gateway closes the previous gateway’s menus. Keep the same ID when a venue goes live.

To turn the menu off, remove both containers. Deleting `COMPOSE_PROFILES` alone leaves them running.

```sh
compose rm --stop --force gateway menu-worker
```

Leave the account's menu settings in place until each box stops showing its menu link. Cloud's next round marks the menu unavailable, and the box sees that on its next refresh. To keep the menu off, then delete `menu` from `COMPOSE_PROFILES`, delete `CLOUD_CUSTOMER_MENU_CELLS`, `CLOUD_PREPARATION_GO_LIVE`, `CLOUD_BOX_MOVES` and `CLOUD_STAFF_CERTIFICATES`, and run `compose up -d account`.

Update every email worker, and check that no old one still runs, before you set `CLOUD_CONTACT_EMAIL` or
update the account service. `docker ps --filter label=com.docker.compose.service=email-worker` lists the
ones on this machine, including those of another Compose project.
A worker from before 24 December 2026 can give up on a report or an email to the operator after about 45 minutes, with no alert.

Keep all enabled profiles in the settings file. When changing the operator account
with feedback enabled, recreate all three services with
`compose up -d account email-worker feedback`.

Before a release that brings migration 135 (`135_connection_sends_email.sql`), 138 (`138_venue_mail_choice_gone.sql`), 144 (`144_release_removed_address.sql`) or 148 (`148_booking_mail.sql`), stop the monitor, account server and sender with `compose stop monitor-worker account email-worker` (include `feedback` when enabled), then [save a database backup](../../docs/database-recovery.md#rebuild-the-one-host-account-service-from-a-backup). The preceding release cannot run after each of these migrations, and going back needs that backup. After the command below, start the account server too: `compose up -d account`. If the guest menu is on, also run `compose up -d gateway menu-worker`.

Set `CLOUD_IMAGE` to the new image. With the reader on, run

```sh
compose up -d --wait --wait-timeout 90 email-worker feedback
```

This waits for the reader to start. [Check its polls](#start-and-check-the-reader) afterwards.
Without the reader, run

```sh
compose up -d --wait --wait-timeout 90 email-worker
```

In either case, [check and start the monitor](#check-quiet-box-warnings) after updating the account and proxy.

Before going back to an older release, run `compose stop monitor-worker email-worker`
using the current Compose file. Restore the matching Compose file and settings for the
older image before starting any program. Older monitors can send weekly and Preparation warnings.

To [block a venue's guest menu](../../docs/menu-blocks.md), set `CLOUD_CONTACT_EMAIL` and, for an alert when the guest gateway fills or the owner's email, a report or a contact message cannot be delivered, `CLOUD_OPERATOR_ACCOUNT_ID`, then run `compose up -d account`.

`CLOUD_CONTACT_EMAIL` also turns on the public `/report` page. The `/contact` page needs the four
`CLOUD_COMPANY_` settings too. Set all four or none: a partial set stops the account service, and its
log names the setting. Reports and messages are emailed, so the `email` profile must be running.

Do not set `CLOUD_CONTACT_EMAIL` on the live machine until the owner allows email to people other than the
[pilot's owner](../../docs/production-email-implementation.md#what-the-owner-allowed): `/report` sends a
receipt to any address a visitor types. Before any menu goes public, open `/report` and `/contact` on the
portal's address and check that both answer.

After a database restore, [Open traffic](../../docs/database-recovery.md#open-traffic) starts the menu. That guide uses a new Compose project name, which gives the gateway an empty volume. If you kept the old name instead, stop the menu and delete the lists of boxes that the gateway saved before you follow it. Otherwise the gateway refuses the new lists and closes every menu within ten minutes. Deleting the volume also deletes the venue names and phone numbers it saved for [the page guests see when a box cannot be reached](../../docs/waitron-integration-contract.md#when-the-box-cannot-be-reached). Each comes back with that box's next `live` reply. Each volume name starts with the project name and ends with the cell name. Leave out a volume that does not exist.

```sh
compose rm --stop --force gateway menu-worker
docker volume rm one-host_gateway-state-production
```

## Leave disk space for backup copies

Backups are off by default. Put the backup settings in your private `.env` file. Only the account service receives them. Set `CLOUD_BACKUP_MASTER_KEY` (64 lowercase hexadecimal digits), `CLOUD_BACKUP_ENDPOINT`, `CLOUD_BACKUP_REGION` and `CLOUD_BACKUP_AUTHORITY` together. Use the storage role on Amazon or supply the access and secret keys for a test store. Leave unused settings unset. See [storage configuration](../../packages/backups/src/capture-config.ts).

A box sends its copy straight to storage. The account server then fetches the whole file, checks it and saves it under its final name. Meanwhile that file is on the `backup-stage` volume, not in memory, and is deleted when the copy is done or fails. A fresh volume needs no preparation.

Setting the master key also gives the account server its working directory on the disk volume. A key alone fails startup.
Enabling backup downloads also gives the owner the **Download** button. The
account server handles one download at a time.

The database is on the same disk, and the volume has no size limit. Each copy can be up to 512 MiB:

| At the same time | Disk needed |
| --- | --- |
| One copy being sent | 512 MiB |
| Two copies being sent | 1 GiB |
| Ten copies being sent, the most the server's ten database connections allow | 5 GiB |
| One download, on top of these | just over 1 GiB |

A copy sent again after storage already saved it can take twice its size, so ten of those at once would need 10 GiB. Before you switch backups on, have at least 7 GiB free on top of what the [nightly database backup](../../docs/database-recovery.md) asks for, which is twice the database's size plus 1 GiB. That covers ten first sends and one download; to cover ten repeats as well, have 12 GiB. If the disk fills, copies fail, and the database refuses changes or can stop until there is space again.

If the server is killed, or is still working on a copy 11 seconds after you stop or recreate it, part or all of that file can stay on the disk. The server deletes it at its next start with backups on. It stays there if you switch backups off before that start.

## Renew the certificate

[certbot](https://certbot.eff.org/) can renew the portal's certificate on an Amazon Linux 2023 machine. It proves that you own the name with a temporary DNS record in Route 53, so port 80 stays closed. After each successful run of certbot's own service, whether or not it renewed, [`install.sh`](certificate/install.sh) checks the newest certificate and hands it to the proxy without dropping requests. If a check fails, the portal keeps serving the old one, the run is marked failed, and the next run tries again.

**This is not switched on for the live machine.** certbot has not run there, and nothing here has run against Amazon or Let's Encrypt.

### Give the machine permission

certbot uses the machine's own Amazon role, so there is no key to store. Add this to the role, with the id of the public hosted zone that answers for `es.waitron.io`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/<zone id>",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": ["_acme-challenge.es.waitron.io"],
          "route53:ChangeResourceRecordSetsRecordTypes": ["TXT"],
          "route53:ChangeResourceRecordSetsActions": ["UPSERT", "DELETE"]
        },
        "Null": {
          "route53:ChangeResourceRecordSetsNormalizedRecordNames": "false",
          "route53:ChangeResourceRecordSetsRecordTypes": "false",
          "route53:ChangeResourceRecordSetsActions": "false"
        }
      }
    },
    {"Effect": "Allow", "Action": "route53:ListHostedZones", "Resource": "*"},
    {"Effect": "Allow", "Action": "route53:GetChange", "Resource": "arn:aws:route53:::change/*"}
  ]
}
```

### Get the first certificate

Install certbot, then do a practice run. **Stop if the practice run fails.** It uses Let's Encrypt's test service and changes nothing on the portal.

```sh
sudo dnf install -y certbot python3-certbot-dns-route53
request() {
  sudo certbot certonly --non-interactive --agree-tos --register-unsafely-without-email \
    --dns-route53 --cert-name es.waitron.io --domain es.waitron.io "$@"
}
request --dry-run
```

Then get the real certificate and tell certbot to renew it when 30 days are left. The last command must print the setting.

```sh
request
renewal=/etc/letsencrypt/renewal/es.waitron.io.conf
sudo sed -i 's/^# *renew_before_expiry = .*/renew_before_expiry = 30 days/' "$renewal"
sudo grep '^renew_before_expiry = 30 days$' "$renewal"
```

On a machine where the portal has never run, put this certificate in the `CLOUD_TLS_DIR` folder by hand before you start the proxy. Later runs replace it.

```sh
folder=/absolute/path/of/CLOUD_TLS_DIR
sudo install -d -m 700 "$folder"
sudo sh -c 'umask 077; cd /etc/letsencrypt/live/es.waitron.io && cat fullchain.pem privkey.pem > "$1/proxy.pem"' sh "$folder"
```

### Hand each certificate to the portal

With the portal running, copy the current `proxy.pem` somewhere private, then run these commands from the repository root:

```sh
sudo install -d -m 755 /opt/waitron-cloud-certificate /etc/systemd/system/certbot-renew.service.d
sudo install -m 755 deploy/one-host/certificate/install.sh /opt/waitron-cloud-certificate/
sudo install -m 644 deploy/one-host/certificate/portal.conf /etc/systemd/system/certbot-renew.service.d/
sudo install -d -m 700 /etc/waitron-cloud-certificate
sudoedit /etc/waitron-cloud-certificate/settings
```

The settings file needs these four lines. The project is `one-host` unless you start Compose with `-p`.

```dotenv
CERTIFICATE_NAME=es.waitron.io
CERTIFICATE_ISSUED_DIR=/etc/letsencrypt/live/es.waitron.io
CERTIFICATE_SERVED_DIR=<absolute path of the CLOUD_TLS_DIR folder>
CERTIFICATE_COMPOSE_PROJECT=one-host
```

Run it once by hand before you turn on certbot's timer, which runs twice a day:

```sh
sudo systemctl daemon-reload
sudo systemctl start certbot-renew.service && echo worked || echo FAILED
sudo journalctl -u certbot-renew.service -o cat -n 20
```

If it failed, fix the cause and run it again. Once it has worked, turn on the timer:

```sh
sudo systemctl enable --now certbot-renew.timer
```

The first run should print `Portal certificate: the portal serves the new certificate`. The script prints nothing when the portal already serves this certificate, such as one you put in the folder by hand. Check the end date the portal serves and the next run:

```sh
openssl s_client -connect es.waitron.io:443 -servername es.waitron.io </dev/null 2>/dev/null | openssl x509 -noout -enddate
systemctl list-timers certbot-renew.timer
```

Nothing on this machine reports a failed run. `systemctl status certbot-renew.service` shows the last result. The [outside monitor](../outside-monitor/README.md) emails the operator once when 21 days or fewer are left, after its installer has been run again.

A certbot command typed by hand does not hand the certificate over. Start `certbot-renew.service` afterwards.

### Undo it

Stop the timer and remove the addition to certbot's service. The portal keeps the certificate it has.

```sh
sudo systemctl disable --now certbot-renew.timer
sudo rm /etc/systemd/system/certbot-renew.service.d/portal.conf
sudo systemctl daemon-reload
```

To go back to an earlier certificate, copy it into the folder as `new.pem`, rename it to `proxy.pem`, then reload the proxy. Do not use `docker kill` or `docker compose kill` for this: Docker would then leave the proxy stopped after a crash or restart.

```sh
docker compose --env-file "$HOME/.config/waitron-one-host/.env" \
  -f deploy/one-host/compose.yaml exec -T proxy kill -USR2 1
```

### What was tried

On 22 December 2026 this ran on a Mac, in an Amazon Linux 2023 container with certbot 2.6.0, certbot's own service, the proxy from the Cloud image, a local test certificate authority, and local stand-ins for the account service, Route 53 and the machine role. A certificate that was due was replaced while requests were running, and none failed. The old one stayed when the authority was unreachable, when the DNS change was refused, and when the new certificate was untrusted, for another name, cut in half or paired with the wrong key. The proxy came back with the new certificate after a crash, a Docker restart and a restart of the container.

Still untried are Amazon's side of the permission, Let's Encrypt itself and the live machine.

## Stop the stack

To stop the stack while keeping pairing data, run the same Compose command with `down` instead of `up -d --wait --wait-timeout 90`. Keep the PostgreSQL volume and the same runtime keys when bringing it back up.
