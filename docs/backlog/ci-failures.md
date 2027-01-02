# CI and test failures without a known cause

Read the matching entry before you change a test. A new matching failure joins its entry, with
the original assertions, limits and cleanup checks preserved. A passing rerun explains nothing.
Return to the [backlog](../backlog.md#ci-and-test-failures-without-a-known-cause).

## Where to start when a failure recurs

| Area | What is unexplained |
| --- | --- |
| Tests on PostgreSQL | [Migration setup timeouts](worker-scheduling.md#migration-setup-timeout-remains-unexplained-d530) on registration shards 1, 2, 3 and 5 (D530), the [operations scale test](#operations-scale-test-timeout), and [local handles, capacity and fixture timing](package-ci-runtime.md#other-fixture-causes-still-unknown). |
| Email in tests | Missing [portal and account reset emails, and two five-second Mailpit sends](mail-capture.md), and the [portal journey failure](mail-capture.md#portal-journey-failure-at-journeytestts68). |
| Authenticator browser test | The Spanish dark desktop case in `authenticator-browser.test.ts` exceeded 120 seconds on #1835. The cause remains open. If it recurs, check the last stage logged, including which cleanup step finished. |
| Portal browser tests | [First signed-in screen](portal-session-startup.md), [recovery, remote-name, passkey and sign-out waits](portal-panel-waits.md) (D530), [lost replies and consent waits](portal-lost-reply-ordering.md), and [email-proof confirmation and sign-in](identity-and-organisations.md#shared-action-proof-email-confirmation-in-ci). A new sign-out timeout needs priority root-cause work. For a password change, distinguish a missing session read from a repeated password request that gets 401. See the lost-reply cases in `apps/portal/test/account-security-browser.test.ts`. |
| Remote browser journeys | [Reconnect and socket resets](browser-reconnect.md) (D201, D373) and [remote fixture startup](#remote-fixture-startup). |
| Translation | [Launcher startup, which keeps recurring](translation-startup.md) (D574) and the [worker disconnect case](translation.md#unexplained-test-failures). |
| Backup verifier | [Fixture builds and image inspection](verifier-build.md) (D312, D636), [child cleanup](verifier-build.md#bound-verifier-test-failure-cleanup-d530) (D462), the memory-refusal flag (D335) and [older timing failures](data-lifecycle.md). |
| Test storage server | [Ports, sockets, admin startup and archive downloads](storage-cache-fixture.md) (D441, D499, D530-4, D575) and [startup readiness](storage-authority-timeout.md) (D212). On a new archive download failure in healthy CI, check whether longer pauses between attempts would help (D585). |
| Service proofs | [Restart readiness and the 330-second limit](#service-proof-failure-diagnostics-d530). |
| Cost rehearsal: replay | [Ownership](isolated-replay-ownership.md) (D294) and [altered results](isolated-replay-result-boundary.md) (D297), [listener shutdown](cost-conformance-fixtures.md#admin-listener-shutdown-and-paced-replay-d581) (D581), and [refusals by stage](operating-cost.md#unexplained-rehearsal-refusals), including deletion (D344, D351). |
| Cost rehearsal: Litestream | [Interruptions, late uploads and late lists at stop](cost-stack-replication.md) (D152, D352, D391, D393) and [transport close and result assembly](cost-conformance-fixtures.md#litestream-conformance-transport-close-refusal-d141) (D141, D513, G474). |
| Cost rehearsal: setup | [Image pulls](cost-image-acquisition.md) (D135, D137), [source installs](cost-setup-timeout.md) (D131), [archive downloads](cost-conformance-fixtures.md#fixture-archive-download-retries-d311) (D311) and [Mailpit startup](#cloud-cost-mailpit-fixture-startup). |
| CI machinery | [pnpm setup and nested installs](ci-pnpm-setup.md) (D154, D530), [cache uploads](ci-cache-saving.md#historical-upload-transport-cause-d507) (D507), [GitHub's job records](ci-job-record-publication.md) (D573, D586), [browser download sources](linux-download-supervision.md) (D126) and [the registration slowdown](package-ci-runtime.md#what-remains-unexplained). |

## No recurrence found, 31 October to 6 November

The 31 October to 6 November retained failure-history review found no matching
recurrence of these three; that explains no cause.

| Entry | What was seen | Start from |
| --- | --- | --- |
| D152 | Isolation canary exit 1 in category `container-state`, and the gateway later exited 1. A name-lookup ordering defect is fixed; linking it to these is an inference. | [run 40041135283](https://github.com/waitron-io/waitron-cloud/actions/runs/40041135283/job/120712388129), [run 40054514898](https://github.com/waitron-io/waitron-cloud/actions/runs/40054514898/job/120754852118), [run 40062864377](https://github.com/waitron-io/waitron-cloud/actions/runs/40062864377/job/120780089952) |
| D198 | Diagnostic revocation slower than 100 ms. Record connection, update, commit and read-release times; keep the lock-wait limit and the final 403. | [run 40089088819](https://github.com/waitron-io/waitron-cloud/actions/runs/40089088819/job/120857966430) |
| D457 | Storage extraction across processes; prompt refusal is unproved. | `scripts/ci-backup-storage-process-extraction.test.mjs` |

## From the closed failure sweep (D530)

| Boundary | Retained cause or uncertainty | Disposition |
| --- | --- | --- |
| Accepted email during reconnect (D740) | [Job 157003397949](https://github.com/waitron-io/waitron-cloud/actions/runs/50866863722/job/157003397949) disconnected before mail acceptance. The worker can pick up a broken connection when it records acceptance. | The local reconnect test interrupts up to two writes and checks one delivery. If recording still fails, a later send can duplicate the email. |
| Missing logs, fiscal before-hooks and SIGINT | Natural causes unknown. | Preserve existing checks; no fiscal change is authorised. |
| Concurrent documentation suites | Shared commit-hash output path; exact deleting process untraced. | Use separate temporary directories; passing isolation is not a test-source repair. |

- Investigate root-fixture `ENOTEMPTY` with remaining directory entries and child activity; its exact deleting process is unknown.
- Preserve the [35-second bootstrap and 60-second dependency-worker limits](ci-pnpm-setup.md#root-fixture-stress-boundaries) on recurrence; avoid overlapping full qualification.
- Retain complete TAP, test name, child error/signal and output if the unnamed null child-status assertion recurs; its cause is unknown.
- Keep the schema-upgrade lifecycle checkout cause unattributed; retain its fixed release/operation labels and bounded exit facts.
- Extend the existing backup-image acquisition helper only if another fixture fails acquisition.
- The source of the historical between-run backup slowdown (D563) is unexplained: [partition 2](https://github.com/waitron-io/waitron-cloud/actions/runs/41492546716/job/125439174573) passed all 569 tests, then exceeded the eight-minute job limit. Seven partitions do not identify its cause.
- The isolated replay early wake (D583) is open; preserve the existing completion checks.
- The natural cause of the usage-worker termination failure is unknown; keep the existing termination diagnostics.
- The cause of the provider startup failure in AWS nightly 43495535547 (no initial plugin response) is unknown.

## Operations scale-test timeout

**Open.** Find and fix what the scale case waited on in
[run 43811109636, attempt 1](https://github.com/waitron-io/waitron-cloud/actions/runs/43811109636/attempts/1).
Its 30-second cancellation and three subsequent status setup failures remain
unexplained. Read the next natural failure's `cloud-test-setup-waits` report
before choosing a repair; passing probes have not reproduced the cause.
The [diagnostic scope and limits](../superpowers/plans/2026-11-16-operations-timeout-diagnostics.md)
identify the observed stages and gaps. Preserve all assertions and deadlines.

## Service-proof failure diagnostics (D530)

**Open.** A 16 November Linux run of `deploy/test-cloud/https-proof.test.mjs` returned 503 at
its final restart-readiness assertion, and the
[first venue-proof attempt for PR381](https://github.com/waitron-io/waitron-cloud/actions/runs/41805521835/attempts/1)
failed with only `Free-service proof failed`; neither has a known cause. Proof runs now emit
bounded `SERVICE_PROOF_FAILURE` records; match a file number against its group's list in
`scripts/test-cloud-free-services.mjs`. Earlier output can hide a later error, and the cap can
omit a parent hook failure. The translation disconnect case is in
[translation work](translation.md). At 1.5 CPUs the venue proof still reaches its
330-second child limit (326 cases); that constraint, the hosted slowdown and signal delivery
through that cutoff are unqualified. Keep every assertion and time limit.

## Cloud cost Mailpit fixture startup

**Open; the historical cause is unknown.** [Merge CI run 40000552513](https://github.com/waitron-io/waitron-cloud/actions/runs/40000552513)
failed `generatedServiceKeepsItsMutableFilesOffTheScannedHostTree_mailpit` at fixture startup.
Startup now emits `stack_startup=` with a fixed stage before cleanup. Reproduce the stage a
recurrence names and fix it test-first, preserving every isolation, storage, accounting and
cleanup assertion and deadline.

## Remote fixture startup

**Remote fixture startup failure still needs attribution.** Merge conformance run
`39906100584` failed only `false-availability` in `remote-waitron-conformance.test.mjs`
after the 30-second readiness deadline, and [PR594's cost run](https://github.com/waitron-io/waitron-cloud/actions/runs/40536958436/job/122305238271)
was refused during the gateway's `docker start`. Probes and commands now report a fixed
phase or category. Capture that on a recurrence before choosing a fix; keep every timeout
and journey check.

## Overlapping local package suites

**Local package validation must avoid concurrent full-package groups.** Overlapping groups
once pushed the registration control CLI past its five-second bound; the cause of the
earlier nine-minute stall is unproved. Run local full package suites sequentially with two
file workers, keep the five-second assertion, and capture process timings if it still fails.

## Password-login recovery-row expiry

**Password-login recovery-row expiry.** [Run 39112504573](https://github.com/waitron-io/waitron-cloud/actions/runs/39112504573)'s
ordering is unproved. If the assertion fails again, capture expiry and setup stages; do not
extend its authority window or test deadline.

## CI PostgreSQL image pull

The launcher acquires both images first, with bounded retries for connection failures and
registry HTTP 5xx (`node --test scripts/ci-test-postgres.test.mjs`). Those retries include
HTTP 500 and 504 from Docker Hub's token service.
The upstream cause of the token errors is open. Whether stopping the pull client stops
Docker's own registry transfer still needs a check with a real daemon and a controlled
registry.
