# Worker scheduling qualification

## Worker shutdown during polling and error reporting (D459)

The account worker, the Test Cloud venue relay and the monitor stop within their containers' allowances in local checks and in
[seven Stockholm cases](https://github.com/waitron-io/waitron-cloud/pull/1656) on 12 December 2026 (slowest 9,763 ms
of 10 seconds). A five-second drain bounds claims, admission and the wait for an SMTP reply, and PostgreSQL has until
eight seconds after the signal to record a result. The email worker's stop allowance is 10 seconds in
the root and Test Cloud Compose files, 12 in the [one-host file](../../deploy/one-host/compose.yaml) and 15 in the
[local capture pod](../../deploy/kubernetes/local-checks.yaml). The
[country workloads](../../deploy/kubernetes/country.yaml) set none, so Kubernetes' own default applies.

Limits you should know: a write that misses the deadline keeps its claim, and the account message is retried after
its 60-second lease, which can duplicate one the relay already accepted. A committed claim uses one attempt even if
admission never starts. A venue relay message still waiting for admission keeps its payload and becomes available
again after its lease. A silent reply after the venue relay sends leaves delivery uncertain, and it does not send again.

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 packages/registration/test/email-worker-shutdown.test.ts packages/registration/test/email-worker-disconnect-shutdown.test.ts packages/registration/test/email-worker-reconnect.test.ts
```

**Open:**

- Later per-venue signing reads, active provider calls, writes after a provider admission refusal and separate
  provider receipt writes keep their ordinary time limits.
- A new PostgreSQL connection that accepts TCP without answering can outlast the settlement deadline. PostgreSQL can
  still commit a claim or admission it received before the worker disconnected, and a disconnected session can
  remain until its lock is released.
- Signals in the final instructions before the monitor process replaces its launcher, stalled key file reads, and first-time relay key
  creation on a writable Kubernetes mount.
- Other SMTP stages, a real relay, other command modes, longer waits, retention that changes stored jobs, alert
  recipients, and real database scheduling and recovery.
- The cancellation and timeout controls compare against the first observation's start; stronger ordering after a
  failure still needs qualification.
- [PR #1320's registration shard 1](https://github.com/waitron-io/waitron-cloud/actions/runs/44513881789/job/135525039524)
  had a fixture query cancelled (`57014`) during the SMTP hold in the SIGINT case. The cause is unknown; keep the
  statement deadline and capture the database wait if it recurs.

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
