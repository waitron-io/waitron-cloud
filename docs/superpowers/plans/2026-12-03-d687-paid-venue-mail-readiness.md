# D687 · Paid venue mail readiness

Prove offline that the scoped Amazon feedback reader pauses paid mail and that the Test Cloud email worker cleans up paid mail history daily.
The watcher narrowed D687 in Lane G’s `questions.md` at 19:50 CET on 3 December. “D687 is the feedback consumer driving the pause policy, and scheduled daily cleanup.” Maximum-size invoices are D688.
Use the existing tables with synthetic records, fake queue feedback, disposable PostgreSQL and Mailpit. Live SES, provider settings, deployments, live retry and notice delivery, and processor terms stay open.

## Pause from feedback

- Add failing cases to `packages/registration/test/ses-feedback-cli.test.ts` and `ses-feedback-worker.test.ts` in the same folder.
  Assert that scoped settings supply the policy and default settings omit it. Move the sealed, spent paid-attempt setup from `history-cleanup.test.ts` into `packages/registration/test/fixtures/paid-history.ts` with explicit fixture inputs. Keep its existing assertions.
  Use the worker’s fake queue for two distinct complaints against recent sends at one test venue. Read the committed pause from a separate connection when the second complaint is acknowledged. The store tests already cover threshold boundaries.
- In `packages/registration/src/ses-feedback-cli.ts`, return an existing `PaidMailPausePolicy` with `paidMailComplaintMinimum` set to 2 only from the approved `--test-venue` path.
  `ses-feedback-service.ts` already forwards worker options. In `ses-feedback-worker.ts`, pass the optional policy as the last argument to `applySesFeedback` so the pause commits with the feedback before queue acknowledgement.
  Keep the test-venue check and D679/D681 rate rules in `paid-mail-pause.ts`. Keep the provider binding and credentials checks in place. Leave notice settings unset.

## Daily cleanup

- In `deploy/test-cloud/email-worker.test.mjs`, add a clock-driven case for one startup pass, no early repeat and a second pass after 24 hours. Check that a cleanup failure leaves delivery running.
  In `deploy/test-cloud/relay-runtime.test.mjs`, reuse the paid history fixture and the continuous `startEmailEntrypoint` child on disposable PostgreSQL and Mailpit. Stop it after an old paid row is removed. The store tests own which other rows stay.
- In `deploy/test-cloud/email-worker.mjs`, add a separate `runWorkerLoop` for continuous `test-venue-levels` mode, with or without the account SES pilot. Follow the signing loop. Perform cleanup in `runOnce`, return `false`, and let the loop wait 24 hours before the next pass. Use the same native timer and test pattern as signing, so the test need only advance the timer.
  Catch and log a failed pass so mail keeps running and cleanup tries again the next day. Share the shutdown signal and raise the pool maximum from five to six for the added task. Keep one-shot work, trial reminders and signing as they are.
  Use PostgreSQL `clock_timestamp()` for the cutoff because `HistoryCleanup.run` rejects future timestamps. Apply only `paidRelayDeliveries` using the existing 100-row chunks. Stop between chunks on shutdown, when no work remains or when a chunk deletes nothing. Report failure and remaining work without private data.

## Checks and pull request

- Run the named cases to see the expected failures first. After the changes rerun the named files serially with `scripts/test-postgres.mjs`, from their respective package or repository root, and run `pnpm typecheck`.
  Keep the existing behavioural assertions. Run the focused database files with the lane’s `disposable-test-run.sh` and `scripts/test-postgres.mjs`.
- Check the changed paths against `scripts/ci-proof-inputs.mjs` and the reader fingerprints in `scripts/ci-package-readers.mjs`. Test Cloud paths already select the venue proof. Check the selected jobs on the PR head.
- Update `docs/backlog.md`, `docs/history-cleanup.md` and `docs/transactional-email-relay-contract.md` with what the local runs show. The Stockholm `--test-venue` reader will enforce the pause when separately enabled. Keep production cleanup scheduling, live qualification and the D688 invoice line open.
- Estimate 40–65 implementation lines and 85–135 new test and fixture lines plus about 45 fixture lines moved.
  Aim for one pull request within the lane’s three-hour item budget.
