# Production account email

The owner selected **Amazon SES in an EU region** on 2026-10-21. D102 owns the
feedback plan, account setup and live qualification. On 2026-11-03 the owner
accepted Stockholm (`eu-north-1`) or Paris (`eu-west-3`); the local validator
defaults to Stockholm and requires explicit regional qualification. The
[SES endpoint table](https://docs.aws.amazon.com/general/latest/gr/ses.html) lists
those regions but no Spain endpoint. This is an approved email-processing exception,
not a claim about recipient mail providers, transit or every subprocessor. The
[D101 proposal](superpowers/specs/2026-10-22-cloud-data-protection-design.md) records
the supplier/location/legal evidence still needed. Keep the queue independent of
the provider; SES selection does not establish configured delivery.

## Scope and contract

- Add an explicitly configured SMTP adapter with TLS from connection start, certificate
  verification, SMTP authentication, a fixed sender and a trusted HTTPS portal origin.
  Share account templates with Mailpit. No connection URL, plaintext fallback or
  certificate-verification bypass is accepted.
- Own each send's TLS socket so a total deadline or worker cancellation destroys the
  connection, including during handshake, authentication or waiting for a response.
  Default adapter deadline: 15 seconds; worker deadline: 20 seconds; queue lease: 60.
  Destroying a socket cannot retract mail a provider has already accepted.
- Keep retries in PostgreSQL. Retry connection failures and temporary SMTP responses;
  stop retrying an unchanged message after a permanent rejection. Authentication and
  TLS configuration failures retain a fixed diagnostic and use the bounded retry policy.
  Never persist or log raw SMTP responses, credentials, recipients or token contents.
- Pass the queue ID and cancellation signal to delivery adapters. Use a stable Message-ID
  for retries and retain it on accepted sends. It supports investigation; it does not
  guarantee provider deduplication or prove delivery to an inbox.
- Select local or production delivery explicitly. Production mode requires the SMTP
  option. Status inspection needs the database, not working delivery credentials.
- Validate the adapter against a local authenticated TLS SMTP server and keep the
  existing Mailpit, queue, account and session behavior tests. No live messages are
  sent during automated tests.

## Sequence

1. Write failing transport tests for TLS/authentication, messages, response classes,
   deadlines and cancellation, plus queue tests for permanent failure and receipts.
2. Add shared delivery types/templates, SMTP adapter, migration 006 and worker wiring.
   Update CLI configuration and setup documentation.
3. Verify locally, run the required branch review and CI, then finish and land.

## Configure the worker

Use the same persistent encryption key ring as the account backend and apply all
migrations, including 006. Supply these settings through your deployment environment:

```sh
NODE_ENV=production
CLOUD_MAIL_TRANSPORT=smtp
CLOUD_SMTP_HOST=<approved relay hostname>
CLOUD_SMTP_PORT=465
CLOUD_SMTP_USER=<application user>
CLOUD_SMTP_PASSWORD=<application credential>
CLOUD_MAIL_FROM=accounts@your-verified-domain.example
CLOUD_PORTAL_ORIGIN=https://your-cloud-portal.example
```

The sender must be a normalised email address. The portal origin must be HTTPS with
no path, credentials, query or fragment. It supplies the signup and reset links;
configure it only after the corresponding public routes exist. Port 465 uses TLS
from the start of the connection. A STARTTLS-only port such as 587 is unsupported.
Certificate trust uses Node's certificate store; custom deployments can add a trusted
CA through `NODE_EXTRA_CA_CERTS`. The adapter always verifies the relay certificate and completes authentication
before sending message data; a trusted certificate alone is not enough.

On one host, the [email worker profile](../deploy/one-host/README.md#invite-one-owner)
runs this worker, and its `CLOUD_SMTP_CA_FILE` setting supplies a private CA. Set
`CLOUD_SIGNUP_EMAIL` on the account service to send signup links to one address only.
Any other address gets the same reply and no email. Without the setting, the account
service accepts any address; an empty or invalid value stops it at start.
Of the deployment stacks, only one-host passes that setting on.

Run `pnpm mail:worker` continuously or `pnpm mail:worker --once` for one due message.
`pnpm mail:status` reads queue counts using only `DATABASE_URL`. Provider failures
are saved with fixed diagnostic codes; `--once` exits successfully after recording
such a failure, so inspect the returned counts and row status. The continuous
worker retries failed database operations and logs `check database, key and mail
configuration`. An incompatible migration ledger stops the worker when a new
connection first tries to claim mail. The worker also exits nonzero if it cannot
load its startup configuration. Database failures still exit nonzero in
the one-shot commands. No automatic fallback to another relay occurs.

The worker supplies the queue ID and an abort signal to the adapter. It saves the
SMTP Message-ID on acceptance, then removes the encrypted recipient and token.
A successful adapter response with malformed optional receipt metadata still
finishes the message as sent, discarding the receipt to avoid a duplicate send.
A permanent SMTP rejection stops retries. Temporary responses, connection failures
and authentication/certificate errors retry within the queue's existing limits.
Correct configuration before the attempts or token lifetime run out. Terminal
messages cannot be replayed after their encrypted payload has been erased.

## What the live step needs

Each item needs the owner's approval first. The commands shown only read, except
`create-email-identity` in item 4. Run the Amazon ones signed in to the Production account.

1. **Sign-in policy.** Check and set `CLOUD_FACTOR_POLICY` on the live account service before
   the first signup. Without it, a correct password in a new browser gets a 503. This prints
   whether it is set; if it is not, copy the line from the
   [sample settings](../deploy/one-host/.env.example) and run the one-host `up` command again.

   ```sh
   docker compose --env-file "$HOME/.config/waitron-one-host/.env" -f deploy/one-host/compose.yaml \
     exec account node -p 'process.env.CLOUD_FACTOR_POLICY ? "set" : "not set"'
   ```

2. **Paris sending.** The email worker accepts one Paris settings file, approved by the
   [fingerprint in the code](../packages/registration/src/ses-feedback-pinned-policy.ts).
   The owner confirms the account number before that fingerprint lands.
3. **Sender.** On 7 December 2026 the owner verified the `es.waitron.io` domain and one
   mailbox in Paris, and an alert arrived with SPF, DKIM and DMARC passing. A sender at
   that domain should need no new DNS record. Check that the domain still reads as verified:

   ```sh
   aws sesv2 get-email-identity --region eu-west-3 --email-identity es.waitron.io \
     --query '{verified: VerifiedForSendingStatus, dkim: DkimAttributes.Status, mailFrom: MailFromAttributes}'
   ```

4. **Sending limit.** Amazon's restricted mode sends only to verified addresses. The invited
   owner must first click a link in an email from Amazon. Leaving restricted mode is a
   separate request, needed before a second customer. The first command shows the current mode
   and limits; the second sends the owner Amazon's email.

   ```sh
   aws sesv2 get-account --region eu-west-3 --query '{production: ProductionAccessEnabled, quota: SendQuota}'
   aws sesv2 create-email-identity --region eu-west-3 --email-identity owner@example.test
   ```

5. **Amazon resources.** A notification topic with the owner's mailbox subscribed, a
   configuration set, and a sending user limited to one sender and one recipient. The pilot
   has no queues; their names in the settings file are reserved.

### What the owner allowed

On 22 December 2026 the owner was asked whether real email for the pilot may start before the
key replacement design exists, and answered: "Yes, for this owner (Recommended)". The limits:

- one owner, and no recipient key is cancelled;
- returned mail is read by hand. Amazon's notices go to the owner's mailbox, and Cloud does not
  block an address because of them;
- nothing is sent before the owner switches it on;
- before a second customer: the key replacement design, and a way to delete account email records
  when their time is up, at the latest December 2029. Today the database refuses to delete them
  ([migration 101](../packages/registration/migrations/101_paid_mail_retention.sql)).

Keep `CLOUD_MAIL_RECIPIENT_KEYS` with the saved settings. If a key that Cloud has used is missing
or revoked, Cloud refuses to send (`packages/registration/src/mail-attempts.ts:33`).

### The Paris settings file

It holds the account number, the Amazon names and a revision with 32 random characters. This
repository is public, and the random part stops anyone working the account number out from the
fingerprint. Never commit or print the file. It was made once, on the owner's Mac, at
`~/.config/waitron-cloud-spain/ses-paris.json` (mode 600). Copy it to the machine
unchanged, and save it with the other settings.

If it is lost, make a new one from the repository root, put the fingerprint it prints in
`ses-feedback-pinned-policy.ts` and update the machine. The command refuses to replace a file.

```sh
(
  umask 077; mkdir -p ~/.config/waitron-cloud-spain; chmod 700 ~/.config/waitron-cloud-spain
  printf 'Production account number: '; read -rs AWS_ACCOUNT; echo
  AWS_ACCOUNT="$AWS_ACCOUNT" node --input-type=module <<'JS'
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {spainCountryPolicy} from './packages/registration/src/country-policy.ts';
import {validateSesFeedbackConfig} from './packages/registration/src/ses-feedback-config.ts';
import {pinnedSesFeedbackPolicy, sesSettingsFingerprint} from './packages/registration/src/ses-feedback-pinned-policy.ts';

const account = process.env.AWS_ACCOUNT, region = 'eu-west-3', name = 'waitron-es-account-email';
const {country, revision: policyRevision} = spainCountryPolicy;
const arn = (service, resource) => `arn:aws:${service}:${region}:${account}:${resource}`;
const queueUrl = `https://sqs.${region}.amazonaws.com/${account}/${name}-notices`;
const flows = [
  ['amazon-ses', 'account-email', `https://email.${region}.amazonaws.com/`],
  ['amazon-ses', 'email-metadata', `https://email.${region}.amazonaws.com/`],
  ['amazon-sns', 'email-metadata', `https://sns.${region}.amazonaws.com/`],
  ['amazon-sqs', 'email-metadata', queueUrl], ['amazon-sqs', 'email-metadata', `${queueUrl}-dead`],
].map(([supplierId, dataClass, endpoint]) => ({country, policyRevision, serviceId: 'cloud-account-email',
  supplierId, accountId: account, dataClass, endpoint, region}));
const settings = {scope: {country, providerAccountId: account, region}, policyRevision,
  revision: `paris-${randomBytes(16).toString('hex')}`, purposes: ['cloud-account-email'], flows,
  identityArn: arn('ses', 'identity/es.waitron.io'), configurationSet: name,
  configurationSetArn: arn('ses', `configuration-set/${name}`), topicArn: arn('sns', name),
  queueArn: arn('sqs', `${name}-notices`), queueUrl, dlqArn: arn('sqs', `${name}-notices-dead`),
  smtpHost: `email-smtp.${region}.amazonaws.com`, smtpPort: 465};
const fingerprint = sesSettingsFingerprint(settings);
validateSesFeedbackConfig(pinnedSesFeedbackPolicy(settings, fingerprint, 'new-file'), settings);
writeFileSync(`${homedir()}/.config/waitron-cloud-spain/ses-paris.json`, JSON.stringify(settings, null, 2) + '\n', {mode: 0o600, flag: 'wx'});
console.log(fingerprint);
JS
)
```

## Before enabling live delivery

The owner approved the [feedback and suppression design](superpowers/specs/2026-11-01-ses-feedback-design.md)
on 2026-11-01, including private queue intake for authenticated bounce and
complaint events. It binds feedback before sending, keeps provider IDs separate from
the original Message-ID and blocks future handoffs without replaying accepted mail.
The [implementation plan](superpowers/plans/2026-11-02-ses-feedback-implementation.md)
covers the local build and separate provider qualification. D565 authorises code
and synthetic tests only. Task 1 validates configuration and event envelopes.
Tasks 2 and 3 retain recipient bindings and apply parsed feedback atomically.
Tasks 4–7 add scoped handoff checks, bounded private queue intake and internal
manual reconciliation. Task 8 adds offline document validation and its deployment
handoff. Production wiring, provider permissions and live qualification remain
separate gates in the selected region.

D102 must qualify and configure the selected SES account/region and verified sender
domain. Confirm the processing/storage locations, retention, subcontractors and suppression rules for the
chosen service. Disable open/click tracking and link rewriting for account emails;
confirm with a real delivered message. Configure SPF, DKIM and DMARC as instructed by
the provider. Use an application credential, configure a monitored bounce address and
prove delivery, permanent bounce and complaint handling.

The plan separates local intake tests from live setup. Build authority permits
no AWS resources, credentials, production-access request or live mail. Production authentication,
suppression reconciliation, alerts, secret provisioning and live delivery proof need
the qualified account/provider. Obtain separate owner authority for each hands-on
account, sender/domain or live-testing action; a date grants no authority.
The transport implementation does not pretend those operational pieces are deployed.
There is no automatic cross-country or provider fallback. D102 must qualify the
selected EU SES path before enabling it.

SES selection reconciled 2026-10-22; transport source retained from the 2026-09-22 implementation:

- [AWS SES endpoints](https://docs.aws.amazon.com/general/latest/gr/ses.html)
- [Nodemailer SMTP options](https://nodemailer.com/smtp)

## Check feedback configuration locally

Before any future SES handoff, you need separately qualified evidence for each
mail purpose. Run the synthetic validator and parser checks without a provider
connection:

```sh
pnpm --dir packages/registration exec node --test test/ses-feedback-config.test.ts test/ses-feedback-event.test.ts test/country-policy.test.ts
```

The internal `SesFeedbackPolicy` extends the unchanged country policy with
`smtpBindings`. Each binding names its purpose, SES content evidence ID, SMTP
host and port, configuration revision, identity ARN, configuration-set ARN, topic
ARN and primary/dead-letter queue ARNs. ARN means the exact AWS resource name.
Content and email-metadata flows must independently match trusted evidence for
the selected SES, SNS and queue endpoints. This prevents account-mail evidence
from enabling venue mail or an unrelated resource on the same AWS account.
Missing or stale evidence refuses configuration; input flags cannot qualify it.

The parser accepts only the expected notification wrapper and one-recipient
attempt tag. It bounds the envelope, nested message and identifiers, refuses
ambiguous recipients and duplicate JSON members, and never retrieves embedded
URLs. A redacted complaint leaves recipient resolution to the durable
attempt lookup. Provider suppression, hard bounces and temporary outcomes stay
separate; parsing writes no suppression or sending state. These checks validate
structure against trusted settings. Only a separately qualified SQS connection
and effective publisher policies can authenticate the actual sender.


Task 2 adds the [durable attempt ledger](../packages/registration/README.md#keep-mail-attempts-bound-before-a-future-provider-handoff)
and shared suppression lookup. It retains original keyed recipient references
after payload erasure and refuses conflicting provider IDs. The account and relay
workers keep ordinary startup unchanged. Task 4 joins both workers to admission
through optional trusted SES settings for synthetic scoped handoffs. Each worker
holds its current authority through the suppression decision and commits the
attempt before transport starts. Explicitly scoped trusted local blocks also
receive an immutable legacy-to-scope mapping; older unmapped blocks keep their
local gate without a guessed country. Task 5 passes that committed admission to
the TLS adapter. It adds only `X-SES-CONFIGURATION-SET` and an opaque
`waitron-attempt` message tag. Recipient addresses, message bodies and tokens are
never tags. The original RFC Message-ID stays stable across account retries;
each retry has a fresh admitted tag. The bounded `250 Ok` acceptance ID is stored
separately on its original attempt. Optional malformed metadata is discarded.
Early feedback and receipts share first-observation binding; conflicts emit the
fixed `Email provider receipt conflict` diagnostic without resending accepted mail.
Queue settlement precedes optional provider binding, so a binding database failure
cannot make an accepted account message eligible again. A stale receipt may enrich
its original attempt but cannot finish a replacement claim.

For SES, select `CLOUD_MAIL_PROVIDER=ses` with `CLOUD_MAIL_TRANSPORT=smtp` and supply
`CLOUD_SES_FEEDBACK_CONFIG_FILE`, `CLOUD_MAIL_RECIPIENT_KEYS` and
`CLOUD_MAIL_RECIPIENT_ACTIVE_KEY_ID`. The file holds the validator's resource
bindings, not policy or credentials, and must be a regular file of at most 64 KiB.
Named pipes refuse without waiting for a writer.
The trusted policy independently qualifies every purpose and SMTP/resource
binding. The sender must match its qualified SES identity; production uses its
exact regional host and port 465. Only local TLS fixtures may inject a loopback
port and test CA. Recognised public and VPC SES endpoints refuse generic SMTP
selection. Use the qualified SES setting for any private alias you maintain.
Generic SMTP fixtures and local Mailpit keep their existing modes.
By default the email worker accepts only the [approved Paris file](#the-paris-settings-file).
Status remains credential-free. Production enablement still requires separate qualification.
The legacy relay gate still applies across countries. Account mail uses explicit
mapping scopes. Internal audited removal now identifies each block lifetime;
an unscoped decision cannot acquire removal authority from a later country mapping.
Pre-051 local rows keep unknown origin because an old mapping cannot prove how
the block began. You cannot clear these rows through this interface. Provider
work requires a pending operation and reconcilable local evidence before it starts.
Immutable intent and result rows preserve each attempt, including repeated queries.
There is no production route or provider-removal adapter. Retained-key failures
and the full stop on revoked keys still need
operational and recovery qualification before production wiring.

Task 3 adds `applySesFeedback`, which owns the database transaction for a parsed
event. Only a trusted queue consumer may call it. It binds the original
recipient, detects repeat or conflicting observations and preserves every blocking
reason independently of the sending state. Repeated SNS IDs retain their first
receipt unchanged; a changed payload returns `conflict` without a new stored record.
A missing retained key leaves work
retryable. Local PostgreSQL process-death checks cover interruption before and
after commit; they do not authenticate an AWS publisher or exercise a live queue.
Task 6's standalone consumer uses qualified configuration, commits before queue
deletion and retains exact replays of stored binding conflicts for redrive.
Its opt-in command and bounded shutdown are described in the
[registration guide](../packages/registration/README.md#apply-parsed-feedback-without-changing-sending-state).
Normal services do not start it, and default policy still refuses production flows.

Late feedback keeps its original recipient across later policy and configuration
revisions when country, provider account, region, purpose and configuration set
still match. The owner approved that exception on 5 November. All other binding
and key refusals remain. An irreversibly revoked retained key still closes the
whole feedback/admission scope, including attempts using unrelated keys. This
exceeds the design's required-key refusal. Before a second customer, you need a separately
approved key-retirement and recovery design that settles that difference
([what the owner allowed](#what-the-owner-allowed)).


## Prepare offline policies before provider qualification

Use the [offline qualification guide](ses-feedback-qualification.md) to validate
exact resource bindings, private encrypted queues and separate SMTP, consumer,
health, operator and queue-key administration identities. The internal
`validateSesFeedbackPolicies` check accepts a closed normalized document profile;
it grants no runtime capability and cannot prove effective AWS access or drift.
Stockholm remains the configured default and Paris requires its own explicit
qualification. The guide supersedes historical Paris-only wording and dated
enablement assumptions. Account and venue purposes still need separate evidence,
and all provider, retention, key-recovery and independent-alert gates stay open.
