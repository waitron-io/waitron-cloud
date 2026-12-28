# Inspect Cloud operations

Use the operations status command to answer two questions without opening tenant data:

- Is the Cloud control plane ready to receive work?
- Which shared subsystem needs attention when it is not fully ready?

The command reads current PostgreSQL projections and probes the account API. It does not
change service state, run workers or repair a failure.

If you use the complete local Compose deployment, start with
`pnpm local-stack:status`. That command reports container and health state without printing
the generated database password. The aggregate command on this page is a separate inspection
surface for a deployment whose database URL is available to the operator. See the
[local deployment guide](local-deployment.md) for startup, restart, upgrade and reset.

## Configure the check

Set the management database and the origin of the account API:

```sh
export DATABASE_URL=postgresql://cloud:replace-password@localhost:5432/cloud
export CLOUD_CONTROL_API_URL=http://127.0.0.1:3000
```

`CLOUD_CONTROL_API_URL` must be an `http` or `https` origin without credentials, a path,
a query string or a fragment. The command probes `/api/health/live` and
`/api/health/ready` at that origin. Each response is bounded to 256 bytes and redirects
are not followed.

You can tune the bounded checks with these environment variables:

| Setting | Default | Accepted range | Meaning |
| --- | ---: | ---: | --- |
| `CLOUD_OPERATIONS_PROBE_TIMEOUT_MS` | 2,000 ms | 1 to 30,000 | Deadline for each account API probe |
| `CLOUD_OPERATIONS_QUEUE_WARNING_SECONDS` | 300 s | 1 to 86,400 | Age at which pending email is backlogged |
| `CLOUD_OPERATIONS_EVIDENCE_STALE_SECONDS` | 300 s | 1 to 86,400 | Age at which monitor or gateway evidence is stale |
| `CLOUD_OPERATIONS_SNAPSHOT_STALE_SECONDS` | 172,800 s daily or 691,200 s weekly | 1 to 31,536,000 | Set this to override both schedules for the storage count |
| `CLOUD_OPERATIONS_RECONCILIATION_STALE_SECONDS` | 300 s | 1 to 86,400 | Age at which usage reconciliation is stale |

An invalid setting, inaccessible database or incompatible schema stops the command with
exit status 1 and this fixed message on standard error:

```text
Cloud operations status failed; check database, migrations and health URL
```

No partial status is printed on that failure path.

## Read JSON status

Run the default mode for a diagnostic snapshot:

```sh
pnpm operations:status
```

The command prints versioned JSON and exits 0 when it could complete the inspection,
including when the reported state is `degraded` or `unready`. The top-level state means:

| State | Meaning |
| --- | --- |
| `ready` | Every component is ready. |
| `degraded` | Work can be accepted, but evidence is stale, missing or delayed. |
| `unready` | A required control-plane dependency or parked job needs intervention. |

The overall state is `unready` when any component is unready, then `degraded` when any
component is degraded or unknown, and otherwise `ready`. The `ready` boolean is true only
for the final state.

Each component includes a stable `code` and bounded counts or timestamps:

| Component | What it checks |
| --- | --- |
| `controlApi` | The live and ready account API probes and the slower probe duration |
| `monitoring` | Configured venues, due checks, stale evidence and open incidents |
| `email` | Current queue counts and messages beyond the delivery bound. An operator email, or a [menu block email, report, contact message or receipt](menu-blocks.md), that cannot be delivered can stay here for seven days |
| `backups` | Due work and checks that have been parked. Clean-up is never parked: [the daily email](authenticated-captures.md#get-told-about-backup-problems) says when it is stuck |
| `remoteConfiguration` | Enabled targets and due, running or failed reconciliation jobs |
| `gateways` | Expected public and staff probes, including missing, stale and failed evidence |
| `storage` | Latest snapshot evidence per installation using retained snapshots. A replacement counts as missing until its first upload, even if the venue has a verified backup from the previous box. See the [storage checks](../packages/operations/test/status.test.ts). A copy that [its owner deleted](authenticated-captures.md#delete-the-copies-an-owner-orders) still counts while its passed check would under the current checker. If it does not count and it was the only one, the code is `snapshot_missing` |
| `usage` | Whether every durable usage source has a current reconciliation receipt |

An empty configured service is ready and uses `no_targets`, `no_jobs` or `empty` as
appropriate. Historical terminal email failures remain visible in the counts but do not
keep the service degraded. Investigate the component's code before changing a threshold.

For a readiness gate, use:

```sh
pnpm operations:status --ready
```

This prints the same JSON. It exits 0 only for `ready`, exits 2 for `degraded` or
`unready`, and exits 1 when the inspection itself failed. That distinction lets a
scheduler retry infrastructure failures separately from a valid negative readiness
result.

## Export Prometheus metrics

Run:

```sh
pnpm operations:status --metrics
```

The command emits Prometheus text and exits 0 after a successful inspection, regardless
of the reported readiness. Scrape or redirect the output using your deployment's normal
collector. Important families include:

- `waitron_cloud_operations_ready`, which is 1 only when every component is ready;
- `waitron_cloud_operations_component_info`, with bounded `component`, `state` and
  `code` labels;
- `waitron_cloud_operations_control_api_elapsed_milliseconds`;
- `waitron_cloud_operations_monitoring_targets` and
  `waitron_cloud_operations_email_messages`;
- `waitron_cloud_operations_backup_jobs` and
  `waitron_cloud_operations_remote_configuration_jobs`; and
- `waitron_cloud_operations_gateway_checks`,
  `waitron_cloud_operations_storage_checks` and
  `waitron_cloud_operations_usage_sources`.

The export deliberately omits timestamps, tenant identifiers, hostnames, provider
details, configuration and raw failure text. The labels come from fixed component,
state, code and status sets, so a growing customer population does not create an
unbounded series count.

## Collect status in the local deployment

To watch the local stack without running a command each time, enable its optional
collector after starting the stack:

```sh
docker compose --env-file deploy/local-stack/local.env --profile operations up -d operations-collector
curl --fail http://127.0.0.1:9091/status
curl --fail http://127.0.0.1:9091/metrics
```

The collector runs the status command's existing inspection implementation and defaults
immediately, then waits 60 seconds between completed inspections. It runs separately from the workers and does not schedule
or repair their work. Each inspection checks the release's complete migration ledger,
uses PostgreSQL's read-only transaction default, and has a 30-second process deadline.
The local runtime login still has write privileges; this setting prevents accidental
writes by the collector, rather than providing a separate database security boundary.

`/status` wraps the command's unchanged JSON in a version 1 document. Its `collection`
object gives you `state`, `attemptedAt`, `succeededAt` and `expiresAt`; `snapshot` holds
the successful inspection. `current` means collection succeeded, even when that
snapshot reports `degraded` or `unready`. Collection failures return HTTP 503 with
`state: "failed"` and `snapshot: null`. Before the first result, the state is `pending`.
If the last successful result ages beyond the interval plus the command deadline, the
state becomes `stale` and its snapshot is suppressed. `pending` and `stale` also return
HTTP 503; a completed degraded or unready inspection returns HTTP 200. This bound describes the collection
schedule; it does not set an alert threshold or a service availability promise.

`/metrics` remains available on a collection failure. It exports
`waitron_cloud_collection_success` as zero and omits all previous operations metrics,
so a broken database cannot leave a healthy sample in the current export. The
`waitron_cloud_collection_last_attempt_timestamp_seconds` and
`waitron_cloud_collection_last_success_timestamp_seconds` gauges identify the attempts
and last success without adding labels. When collection succeeds, the endpoint also
exports the status command's existing bounded-label metrics. An unreachable collector
must be treated as a scrape failure by the client; it cannot report its own disappearance.

After each operations inspection attempt, the collector reads account-request counts,
even if the inspection failed.
`waitron_cloud_account_requests_available` is 1 for a valid current reading and 0
otherwise. A failed read omits the request series while preserving operations diagnostics.
Failed or stale operations collection suppresses the status and raw request measurements. `/status`
and the standalone operations command keep their existing JSON and metrics.

`waitron_cloud_account_requests_total` groups completed responses by `health`, `account`,
`installations`, `relay`, `portal`, `other` or `parser`. Outcomes are `success` (2xx/3xx),
`refused` (4xx except 408), `server_error` (5xx, including admission 503), and `timed_out`
(408 or an observed receive timeout). Labels never include request paths, query strings,
account details or exception messages. Parser-only failures count without invented timings;
disconnected unfinished responses are excluded.
Connections dropped before parsing at the account server's 200-connection limit are
also excluded; they have no completed HTTP response to classify.

For two readings from the same process, calculate the failure share as the increase in
`server_error` plus `timed_out`, divided by the increase across all outcomes. Read the
refused share separately. An empty interval has no measured share. The process start
gauge, `waitron_cloud_account_requests_started_timestamp_seconds`, changes on restart;
discard intervals spanning a restart instead of subtracting unrelated counts.

`waitron_cloud_account_request_duration_seconds` is a cumulative histogram with bands
at 0.05, 0.1, 0.5, 1 and 5 seconds and `+Inf`, plus `_sum` and `_count`. Timing starts
when Node admits a parsed request and ends when its response finishes or a receive timeout
is observed. These bands are measurements, not service targets. Receive timeouts bound
incoming headers or bodies; they do not impose a server-response deadline. Parser-only
counts have no duration, so histogram counts can be lower than request counts. Translation
submission belongs to `installations`; its existing maximum 60-second receive budget can
place a result in the `+Inf` band.

Set `CLOUD_OPERATIONS_INTERVAL_MS` to an integer from 1,000 to 3,600,000 before creating
the service to change the interval. The default is 60,000. A very short interval competes
with other health probes for the existing account API rate allowance. Set
`LOCAL_STACK_OPERATIONS_PORT` to change the loopback port. The collector has its own
network endpoint, so restarting the account API does not hide collection failures. Its
local health requests connect to the account service with that service's required
`localhost:3000` Host header. The collector opens no listener or reserved host port
when its optional service is absent.

The local account runtime enables `CLOUD_LOCAL_REQUEST_METRICS=1` to serve bounded JSON
on container port 9092, which Compose does not publish to the host. The collector reads
only `http://account:9092/metrics`, with a two-second deadline and a 16 KiB body limit.
This flag defaults to 0 in the account CLI, accepts only 0 or 1, and refuses production.
The read listener has no public account route; account shutdown closes both listeners.

To evaluate abnormal account failures locally, set `CLOUD_ACCOUNT_FAILURE_RULES` before
creating the collector. Leave it unset or empty to disable the rules. Supply JSON with
`failureTargets`, `fast` and `slow`; there are no target, multiplier or window defaults.
For example, this uses synthetic values to illustrate the required shape; replace them
with your trial settings:

```json
{"failureTargets":{"account":0.001},"fast":{"windowMs":300000,"multiplier":10},"slow":{"windowMs":10800000,"multiplier":2}}
```

Name any nonempty subset of the seven request groups in `failureTargets`. Each value is
a failure allowance greater than 0 and at most 1. Each rule needs a positive finite
`multiplier` and an integer `windowMs` at least as long as the collection interval.
Unknown keys, missing values and invalid settings refuse startup with a setting-name
diagnostic. The collector validates the interval first.

For each configured group and window, the collector divides the increase in server errors
and timeouts by the increase in all responses, including refused responses. The rule
breaches when that share reaches `failureTargets[group] × multiplier`, allowing a relative
rounding tolerance of `1e-9` at equality. This is a request-weighted rolling share against
your configured normal allowance, rather than a learned baseline or a requirement that
every poll in the window breached. These failure rules ignore timing bands.

Scrape `waitron_cloud_account_failure_rule_ready{group,rule}` (`rule` is `fast` or `slow`).
It is 0 during startup, an empty window, missing/old counts or incomplete coverage.
`waitron_cloud_account_failure_rule_breached{group,rule}` appears only when ready: 1 for a
breach and 0 otherwise. Unnamed groups emit neither metric. Rule freshness is independent
of operations inspection, so current account readings still report breaches during a
database outage. Failed reads suppress breach values; a later successful read can recover
from cumulative counts across missed polls.

Coverage uses the latest baseline at least one window old and no more than
`collection interval + 30 seconds + 2 seconds` older than that window. Rule readings expire after
`collection interval + 30 seconds + 2 seconds` without a successful read, allowing
the next inspection and account read to finish. The collector retains only
the samples needed for the longest configured window and that allowance, in memory.
Collector restart loses this history; account restart, decreasing counters or backward
time starts new coverage. Frequent restarts or low traffic can leave rules unknown; one
failure in one request can breach. Health counts include the collector's own probes.
To detect requests taking too long, add `slownessTargets` to the same JSON. It shares
those explicit `fast` and `slow` windows and multipliers. For example, this synthetic
setting counts account responses taking more than 0.1 seconds against a 1% allowance:

```json
{"failureTargets":{"account":0.001},"slownessTargets":{"account":{"limitSeconds":0.1,"allowance":0.01}},"fast":{"windowMs":300000,"multiplier":10},"slow":{"windowMs":10800000,"multiplier":2}}
```

Choose a `limitSeconds` of 0.05, 0.1, 0.5, 1 or 5, matching an existing timing band,
and an `allowance` greater than 0 and at most 1. There are no limit or allowance defaults.
Use any nonempty subset of the groups except `parser`, whose failures have no timing.
Leave `slownessTargets` out to keep failure rules alone. For each window, slow share
is the increase in measured counts minus the increase in the chosen bucket, divided
by the increase in measured counts. A response exactly at the limit is allowed;
untimed responses do not dilute the share. The same threshold comparison applies.

Scrape `waitron_cloud_account_slowness_rule_ready{group,rule}` and
`waitron_cloud_account_slowness_rule_breached{group,rule}` for the same readiness and
breach values as failure rules. A timeout can count in both. Installation timings
include translation uploads, and health probes include the collector's own requests.
For both metric families, `rule="slow"` names the design's long-window rule, rather
than requests taking too long. The design intends about twice normal for some hours;
the actual window and multiplier are your explicit `slow` settings.

These local rules page nobody and open no work items. Trial targets and hosted-server
measurements remain open. Verification: `node --test
deploy/local-stack/account-failure-rules.test.mjs deploy/local-stack/operations-collector.test.mjs`
(the Compose check needs Docker).

To warn before local resources reach a limit, set `CLOUD_MACHINE_TREND_RULES` before
creating the collector. Leave it unset or empty to disable these warnings. This
synthetic example gives disk growth more notice than queue ageing; replace the
values with your trial settings:

```json
{"machine":"local-a","limits":{"disk":{"limit":0.9,"windowMs":3600000,"horizonMs":86400000},"memory":{"limit":0.9,"windowMs":900000,"horizonMs":3600000},"load":{"limit":1,"windowMs":900000,"horizonMs":900000},"email":{"limit":300,"windowMs":60000,"horizonMs":60000},"backup_due":{"limit":900,"windowMs":60000,"horizonMs":300000}}}
```

All five signals require a positive finite `limit`, a whole `windowMs` at least as
long as the collection interval, and a positive whole `horizonMs`. There are no
defaults. Disk and memory limits are fractions at most 1; load is the 15-minute
load average divided by logical CPUs; queue limits are seconds. The machine alias
uses 1–32 lowercase letters, digits, underscores or hyphens. Invalid or unknown
settings refuse startup with the setting name.

Disk measures the fraction of space unavailable to ordinary processes on the filesystem
holding the existing `/run/local-stack` volume, including reserved space. Memory uses Linux's available-memory estimate.
These are readings of the collector's Linux kernel machine. Docker Desktop reports
its Linux VM, rather than the Mac, and this does not inspect every disk or discover
other machines. Email age covers pending and processing messages. `backup_due` is
time since overdue availability or an expired lease, excluding future work and
healthy running jobs. Both queues cover the local stack; their machine alias
identifies the observed stack, rather than a worker that owns the queue.

The rule compares two readings over its window and warns if growth would reach the
limit within its horizon. A current reading at the limit warns immediately; a
falling reading below it clears once coverage exists. Comparisons allow the same
`1e-9` relative rounding tolerance as request rules. A stuck queue item ages one
second per second, so its warning acts as an earlier age threshold. This is no
forecast of arrivals or a learned normal baseline.

Scrape `waitron_cloud_machine_trend_rule_ready{machine,signal}` and
`waitron_cloud_machine_trend_rule_breached{machine,signal}`. Ready is 0 without
coverage or a fresh valid reading; breach appears only when ready. Missing resources
and failed operations inspection suppress only the affected signals. Empty queues
have age zero; missing/future timestamps with outstanding work are unknown. Queue
ages use the inspection time. Readings expire after the collection interval plus
30 seconds and 2 seconds; baseline coverage has that same allowance. Restart loses
in-memory history, and backward observation time resets it. No warning pages anyone
or opens a work item. The focused Linux check is `node --test
deploy/local-stack/operations-machine.test.mjs deploy/local-stack/account-failure-rules.test.mjs deploy/local-stack/operations-collector.test.mjs`.

The collector starts with no sample after a restart. You can stop it without stopping the workers:

```sh
docker compose --env-file deploy/local-stack/local.env --profile operations stop operations-collector
```

Run the disposable local rehearsal with `pnpm proof:operations-collection`. It requires
the same package-read token as the stack build and removes only its generated project.
It exercises changing readiness, incompatible migration contents, database loss,
recovery and collector restart. See the [deployment guide](local-deployment.md) for
its measured receipt and limits.

## Use the account API health routes

`GET /api/health/live` returns `200 {"status":"live"}` when the account process can
accept HTTP work. It does not query PostgreSQL, so it remains live when the database is
unavailable.

`GET /api/health/ready` checks PostgreSQL and every migration known to the running
server. It returns `200 {"status":"ready"}` or
`503 {"status":"unavailable"}`. It shares the API's 120-request-per-minute client-IP
allowance, and each process admits at most one readiness query at a time. Excess probes
receive the normal 429 or 503 response. Neither route returns migration names, database
errors or tenant data. Use liveness for process replacement and readiness for traffic
admission, and keep both behind the deployment ingress rather than exposing the Node
listener directly.

## Download a customer diagnostic

If you own the organisation, open the restaurant in the account portal. Under **More**,
choose **Download diagnostic report**, then press the button with the same name.
The portal downloads a versioned JSON document for that installation. It includes
the installation and venue IDs, environment, configuration revision, access dates,
redacted service health, monitoring incidents, public and staff check status, and latest
and verified snapshot times.

The document excludes account and organisation details, email addresses, hostnames,
provider locations, credentials, configuration payloads, certificate fingerprints and
raw errors. Evidence older than five minutes is reported as `unknown`. The read is passive,
does not extend the session and allows 30 requests per account per minute. Membership and
ownership are checked again inside the read transaction, so losing access while a request
waits does not release the document.

Ask the customer to review the downloaded file before sharing it. The redaction boundary
makes the artifact suitable for troubleshooting, but the installation and venue IDs still
identify their Cloud resources.

## Production limits

Use the [incident runbook](incident-response.md) for the initial sole-owner response,
private investigation, bilingual public updates and verified closure. It recommends
Cloudflare Pages Direct Upload outside Waitron's AWS, with an independent public
fallback address. Start with the [owner setup checklist](incident-setup.md), which
includes sourced phone prices and the manual publishing fallback. The approved
[monitoring design](superpowers/specs/2026-10-24-cloud-monitoring-alerting-status-design.md)
adds automatic status updates, a text then call, and press-1 acknowledgement.
Phone routing, account/page setup and outage drills remain open; these documents
supply no deployed incident service.

The [D103 monitoring proposal](superpowers/specs/2026-10-22-cloud-monitoring-thresholds-design.md)
recommends initial thresholds, phone-alert conditions and worked timelines for owner
approval. It does not configure a collector, paging service or production policy.

This status surface is local operational tooling, not a deployed monitor. The repository
offers opt-in local collection and a loopback metrics endpoint. It does not configure
production collection, alerts or a public status page. The checks reflect current database projections; they do not prove provider
capacity, restore success, regional availability or an end-to-end customer journey.

Before relying on it for production traffic or an availability promise, run it in the
selected deployment, set alert thresholds from measured behavior, add representative
external checks and connect collection to the deployment's incident process.
