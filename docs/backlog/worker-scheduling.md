# Worker scheduling qualification

## Worker shutdown during polling and error reporting (D459)

Local checks cover shutdown of the worker loop, the email, monitoring and translation
commands (idle, blocked on a lock, during a held or lost SMTP reply, after query
cancellation, statement timeout and a lost connection), and the loop's timers, failures and
clock corrections. They are `packages/registration/test/worker-loop-*.test.ts`,
`packages/registration/test/{email,monitor}-worker-*shutdown.test.ts`,
`packages/registration/test/worker-command-natural-exit.test.ts` and
`packages/translation/test/worker-*.test.ts`.

The account worker stops polling on SIGINT or SIGTERM. A five-second drain
bounds claims, admission and the wait for an SMTP reply. PostgreSQL has until
eight seconds after the signal to record a send or delivery failure, leaving
time to close connections. A blocked write that misses this deadline leaves
the claim, payload and lease in place. The message becomes eligible for retry
after its 60-second lease. A committed claim uses one attempt even if admission
never starts. A retry may duplicate a message the relay already accepted when
Cloud could not record the result.

The Test Cloud venue relay uses the same five-second drain during a claim,
admission or SMTP reply and the same eight-second deadline for writing the
delivery result. A claimed message still waiting for admission keeps its
payload and becomes available after its lease. A silent reply after sending
leaves delivery uncertain, so the relay avoids sending that message again.

| Deployment | Stop allowance | Local check |
| --- | --- | --- |
| [Compose account worker](../../compose.yaml#L118-L128) | 10 seconds | Locked claim and silent local capture reply |
| [Kubernetes services pod](../../deploy/kubernetes/services.mjs#L32-L35) | 30 seconds | The account command with silent TLS SMTP, under a 10-second test limit |
| Test Cloud in Compose and the [local capture pod](../../deploy/kubernetes/local-checks.yaml#L15-L19) | 10 and 15 seconds respectively | A locked account claim with the other queues idle. With venue relay enabled and signing idle, the command also passed a locked relay claim, blocked admission and silent TLS reply under the 10-second limit. |

Run the account checks against disposable PostgreSQL with
`node scripts/test-postgres.mjs exec node --test --test-concurrency=1 packages/registration/test/email-worker-shutdown.test.ts packages/registration/test/email-worker-disconnect-shutdown.test.ts packages/registration/test/email-worker-reconnect.test.ts`.
`deploy/test-cloud/free-services-relay.test.mjs` exercises the Test Cloud account loop.
`deploy/test-cloud/relay-runtime.test.mjs` exercises the venue relay in the email command.

In a local Kubernetes pod running only the Test Cloud monitor, the pod exited
within 15 seconds while its startup database query was still held. The monitor
never started.

### Stockholm Test Cloud copies, 12 December 2026

All seven Stockholm cases finished within the 10-second allowance. The copies
used the deployed commands, Docker's `--init` and `--read-only` settings, a
read-only configuration mount and the deployed memory limits of 80 MiB for the
monitor and 96 MiB for email. They shared an isolated network with a fresh
PostgreSQL database and synthetic SMTP capture. Both SES pilots were off.
The image was built from `fc788d04c3da3682345f2f669df3b4bb0992397c`, the fixed
worker source in [#1655](https://github.com/waitron-io/waitron-cloud/pull/1655).

```text
Image ID sha256:40146996b06f36c19fa84cb068bd89594a43221354bf1431b5116984c38ca195
Monitor command node deploy/test-cloud/runtime.mjs monitor
Email command   node deploy/test-cloud/email-worker.mjs
```

The rehearsal sent `docker kill --signal TERM <copy>` at the recorded
breakpoint, held query or SMTP stage and measured through `docker wait <copy>`.
The database loss case used `docker stop -t 3 <disposable-postgres>` during the
SMTP wait after the signal. PostgreSQL showed that the named queries waited on
the intended locks. The locks stayed held through worker exit.

| Stop point | Exit | Time | Observed result |
| --- | ---: | ---: | --- |
| Monitor before its schema check | 143 | 370 ms | No ledger read or monitor query. |
| Monitor after the schema check, before removing its signal handlers | 0 | 286 ms | Ledger read completed. The monitor issued no startup query. |
| Email reading existing relay keys | 0 | 317 ms | Saved key digest matched. The queued message had zero claim writes and zero attempts. |
| Email with the signing candidate read blocked | 0 | 355 ms including 111 ms of query age | Signing rows were unchanged. The lock kept the candidate read from reaching provider work. |
| Silent account SMTP reply and held settlement row | 1 | 8,215 ms | `Test capture worker failed`. One capture and the original claim, payload, lease and attempt. |
| Silent venue SMTP reply and held settlement row | 0 | 8,258 ms | `Test relay worker failed`. One capture and the original claim, payload, lease and attempt. |

For complete database loss during a silent account SMTP reply, the email copy
exited 1 after **9,763 ms** with `Test capture worker failed`. After PostgreSQL
restarted, one capture and the original claim, payload, lease and attempt
remained. No copy was killed for exceeding its memory limit. Both settlement
sessions cleared after the locks were released. The 15 protected
containers and shared deployment journal matched before and after the rehearsal.
The account readiness check returned trusted HTTP 200 both times, and the
copied workers and database were removed before releasing the project lock.

The Linux test box separately stopped `node deploy/local-stack/runtime.mjs email`
in 175 ms with exit 143 while its schema query was held. It issued no outbox
claim query.

**Open.** Later per-venue signing reads, active provider calls, writes after a
provider admission refusal and separate provider receipt writes still have their
ordinary time limits. A new PostgreSQL connection that accepts TCP without
answering can outlast the settlement deadline while the pool closes.
PostgreSQL can still commit a claim or admission if it received the commit
before the worker disconnected. A row can become available again after its
lease. A disconnected database session can remain until its lock is released.

Signals in the final instructions before the monitor process replaces the
launcher remain open, as do stalled key file reads and first-time relay key
creation on a writable Kubernetes mount. Other SMTP stages, a real relay,
other command modes, longer waits, retention that changes stored jobs,
alert recipients, and real database scheduling and recovery remain open.
The cancellation and timeout controls compare against the first observation's
start. Stronger post-failure ordering still needs qualification.

[PR #1320's registration shard 1](https://github.com/waitron-io/waitron-cloud/actions/runs/44513881789/job/135525039524)
had a fixture query cancelled (`57014`) during the SMTP hold in the SIGINT case. The cause is
open; keep the statement deadline and capture the database wait if it recurs.

#### Migration setup timeout remains unexplained (D530)

[Registration shard 1's original failure](https://github.com/waitron-io/waitron-cloud/actions/runs/42051650100/job/127329749507)
is in the shared setup hook: migration ordinal 13 hit `57014` under its 3,000 ms cap, before
GitHub's published Actions incident that day. [PR #1042's merge](https://github.com/waitron-io/waitron-cloud/actions/runs/42315045019/job/128228431661)
later failed migrations 035 (5,000 ms) and 024 (10,000 ms) on shard 3 and killed a
blocked-transaction shutdown case with SIGKILL. Nothing joins these, and passing reruns and
Debian runs repair none of them.

The [27 November main run](https://github.com/waitron-io/waitron-cloud/actions/runs/45979089526/job/140438311840)
hit `57014` in migrations 035, 045 and 016 on shard 5. Two reports sampled repeated
`WALWrite` waits. A [disk-pressure run](https://github.com/waitron-io/waitron-cloud/actions/runs/45987713054/job/140467459086)
passed all 346 cases. The waiting process was observed, and the writer and its storage latency are still unknown.
Each registration shard starts its own PostgreSQL server. Three file workers shared
it in the disk-pressure run, with durability settings enabled and `wal_sync_method=fdatasync`.

The 28 November main job hit two migration timeouts through the shared mail fixture.
All 278 cases passed when the replay applied disk pressure during that file. The
Sent reports case reached its own 30-second deadline. Keep that failure separate
until there is evidence that it shared the same wait. [Failed job](https://github.com/waitron-io/waitron-cloud/actions/runs/46134889343/job/140947986646) · [Targeted replay](https://github.com/waitron-io/waitron-cloud/actions/runs/46136915887/job/140954154748)

The disposable launcher turns off `fsync`, `synchronous_commit` and `full_page_writes`
to reduce disk writes and waits. Crash recovery proofs start their own databases.
After a wrapped command fails, read `cloud-test-postgres-failure` for cumulative WAL
write timings and up to 24 remaining processes. Compare them with any
`cloud-test-setup-waits` samples from before a timeout. A process can exit before the
launcher takes its snapshot. The original cause remains open.
If the report is unavailable, its `timeout` reason identifies the launcher's two-second
limit. PostgreSQL refusals, including its one-second statement limit, appear as `failed`.
