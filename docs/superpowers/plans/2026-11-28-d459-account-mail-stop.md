# D459 account mail shutdown implementation plan

When a database claim or a mail relay stalls, an operator can stop the continuous account mail command inside its allowance and let another process recover pending mail. The source is the Lane G queue entry from 28 November at 21:00. Qualify one pull request in CI and locally with disposable PostgreSQL and loopback SMTP.

The continuous `packages/registration/src/email-worker-cli.ts` stops polling on a signal, but `worker-loop.ts` still awaits all four passes. A pass can wait on the 10-second database statement deadline or the 15-second TLS mail deadline under `EmailWorker`’s 20-second send timer. The existing silent TLS case allows 22 seconds. On `775c8bb5b` it took 14.877 seconds after SIGTERM in the local baseline.

| Entry point | Stop allowance and coverage |
| --- | --- |
| `compose.yaml` → `deploy/local-stack/runtime.mjs email` → account mail CLI | 10 s. Test the CLI directly in local mail mode. |
| `deploy/kubernetes/services.mjs` → `deploy/local-stack/schema-consumer.mjs` → account mail CLI | Kubernetes default of 30 s. Test the CLI directly in production TLS SMTP mode, using the stricter 10 s gate. |
| `deploy/test-cloud/email-worker.mjs`, selected by the Test Cloud Compose overlay and `deploy/kubernetes/local-checks.yaml` | 10 s in Compose, 15 s in the capture pod. Source context only. Capture, the SES pilot, venue relay and signing are outside this proof. |

- [ ] **Red.** In `packages/registration/test/email-worker-disconnect-shutdown.test.ts`, require natural exit less than 10 s from SIGTERM in the existing silent TLS case. Keep its longer watchdog for measuring the overrun, the one-second hold, retry with the same payload and 30-second delay, and no later mail. In `packages/registration/test/email-worker-shutdown.test.ts`, keep the one-second lock-release cases. Add a seeded claim held past worker exit. Require natural exit 0 below 10 s while the lock is held, then release it and verify the row remains pending with zero attempts and the tagged sessions clear. Cancel a tagged blocked query externally with `pg_cancel_backend` during the grace and require exit 1 with the fixed diagnostic. Keep the backend termination control in `packages/registration/test/email-worker-reconnect.test.ts`.
- [ ] **Fix.** In `email-worker-cli.ts`, stop polling immediately on SIGINT or SIGTERM and start one three-second drain timer, leaving seven seconds against the tightest allowance for writes and pool close. Clear the timer in `finally` and await `pool.end()`. Pass the stop and drain signals only to continuous `EmailWorker.runOnce`. In `email-outbox.ts`, check stop before admitting a new claim or SMTP send and after the claim read before writing it. A claim already committed when stop arrives can recover through its existing lease. Pass the drain signal only to claim and pre-send admission transactions. In `transaction.ts`, opt in to cancellation for those calls only. On cutoff discard the owned client once, skip rollback on that discarded socket, and release a checkout arriving after cutoff without using it. Treat only that deliberate interruption as a clean stop. Preserve genuine query and connection errors, including external cancellation and rollback failures during stop.
- [ ] **Finish delivery.** In `email-outbox.ts`, combine the drain signal with the existing send signal so TLS SMTP closes its socket using its current abort handler. Keep local SMTP’s existing drain and normal transport deadlines. Let accepted sends finish their queue write and receipt binding. A silent TLS reply still records `delivery_timeout` with the existing retry rules. Keep polling, mail authority, one-shot modes and other transports unchanged.
- [ ] **Green and backlog.** Rerun red checks and the existing acceptance, refusal, disconnect and reconnect controls. Update `docs/backlog.md` and `docs/backlog/worker-scheduling.md` from the result. Keep container and wrapper timing, capture/pilot, other SMTP stages and real relay acknowledgement ambiguity, direct proof of pool cleanup, database-wide interruption or stalled settlement, and unrelated scheduling gaps open.

```sh
# Red first, then green. Expect the old silent SMTP and held claim to exceed 10 s.
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/email-worker-disconnect-shutdown.test.ts test/email-worker-shutdown.test.ts
# Green controls and workspace types.
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/email-worker-delivery-shutdown.test.ts test/email-worker-refusal-shutdown.test.ts test/email-worker-envelope-disconnect-shutdown.test.ts test/email-worker-reconnect.test.ts test/worker-command-natural-exit.test.ts
pnpm typecheck
```

Check case counts and timings locally, then the registration shards and summary on the PR head. Estimates excluding Markdown are code +45–65/−5–10 lines and tests +45–65/−0–5 lines.
