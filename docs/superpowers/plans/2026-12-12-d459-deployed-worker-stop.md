# D459 worker stop timing — PLAN FOR APPROVAL

Book one 60-minute Test Cloud window with Lane I, reserving 10 minutes for cleanup. Hold the [project lock](../../../scripts/test-cloud-project-lock.mjs) through cleanup. Check [host headroom and inventory](../../test-cloud.md#upgrade-the-shared-test-cloud-image), account HTTPS readiness and shared container IDs, health and restarts before and after. Abort on regression or insufficient headroom. Verify removal of recorded probe resources before unlocking.

On the Test Cloud host, run one worker at a time from the installed image ID with its Compose settings. In both settings, use synthetic config, disposable migrated PostgreSQL and [loopback SMTP capture](../../../packages/registration/test/email-worker-disconnect-shutdown.test.ts). Use an internal Docker network with no published ports. Disable both SES delivery pilots and omit provider credentials.

**Pass rules.** Use the 10-second Compose stop allowance in both settings. Record signal-to-exit time, exit status, stage evidence and durable state. Print `UNMEASURED <case>` for a missing marker and `FAIL <case>` with the observed value for overruns, forced kills, wrong exit status, unexpected errors or state mismatches. After releasing locks, require zero worker database sessions.

For startup, run SIGTERM and SIGINT separately. Accept exit 0 or the requested signal’s status (143 or 130). Require no worker start or changed fixture rows. Use private Node debugger breakpoints for the Test Cloud launcher. Record the reached line, signal and resume immediately. Check startup queries in disposable PostgreSQL logs.

- **Local Compose launcher before worker start, local only.** Run `deploy/local-stack/runtime.mjs email`. Hold `schema_migrations` through exit. Confirm the ledger query is blocked in `pg_stat_activity`. Require zero claims and captures.
- **Test Cloud launcher before database check.** Run `deploy/test-cloud/runtime.mjs monitor`. Pause after config load, before the ledger check. Require zero ledger queries.
- **Test Cloud launcher after database check, before worker start.** Pause after the check succeeds, before the launcher replaces itself with the monitor. Require zero monitor startup queries.

Run the remaining cases with `deploy/test-cloud/email-worker.mjs` and SIGTERM. Match blocked queries to their blockers in `pg_stat_activity` and keep locks through exit.

- **Relay-key load.** Enable test venue levels with no key file. Block the history query on `relay_reservations`. Require exit 0, no published keys and unchanged relay rows.
- **Signing queue.** Enable synthetic signing settings. Lock `venue_mail_signing` and observe the candidate query before provider work. Require exit 0, unchanged signing rows and zero provider calls.
- **Blocked delivery settlement.** For account and relay separately, capture the complete message, hold the SMTP reply, lock the row and signal. Observe the timeout settlement query waiting. Require one capture and the original claim, payload, lease and single attempt (`processing` or `sending`). Expect `Test capture worker failed` and exit 1 for account, `Test relay worker failed` and exit 0 for relay.
- **Database-wide loss.** With one account message captured and its reply held, signal, stop disposable PostgreSQL and confirm it is unavailable before releasing the reply. Require `Test capture worker failed` and exit 1. Restart PostgreSQL and verify the original `processing` claim, payload, lease and single attempt survived, with one capture.

Record redacted commands and output in [worker scheduling](../../backlog/worker-scheduling.md). Keep unresolved checks under D459 in [the backlog](../../backlog.md), or remove the entry if all are resolved. Estimate zero code and test lines if the cases pass. For a product failure, name the component and use one diagnostic and one fix, starting with a focused failing regression. Take substantial design work to the watcher before building it.
