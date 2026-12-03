# D688 · Maximum-size invoice in Test Cloud

Take this when D685 waits. Budget one hour to an open pull request. Finish when one signed
invoice with a 1 MiB PDF reaches private Mailpit on shared Test Cloud and the downloaded PDF matches.
Send the Claude-reviewed plan to the watcher as `PLAN FOR APPROVAL` in `questions.md` before building.

## Queue and inbox limits

- Change `deploy/test-cloud/relay-runtime.mjs` (about 20 lines). In `openTestRelayRuntime`’s existing
  `test-venue-levels` path, load the keys, then set the total encrypted queue budget to 2,000,000 bytes.
  Use registration’s `transaction` and `relayBoundsLock` on the same connection before returning admission settings.
  Update the policy row only if its full JSON equals the old Test Cloud policy with `queuedPayloadBytes` at 1,000,000.
  Change only that field. Leave missing, already-upgraded and custom rows alone, and preserve the windows, keys,
  counters and byte tally. `RelayBounds.check` seeds a missing row and refuses a mismatched definition.
- A coordinated SQL one-off saves startup code but needs repeating after restoring a legacy backup.
  The guarded startup update handles those restores and repeat starts. Reuse migration 034’s tally trigger.
- In `deploy/test-cloud/compose.yaml` (2 lines), override `MP_MAX_MESSAGE_SIZE` to `2` for Mailpit.
  In `deploy/test-cloud/deployment.test.mjs` (about 4 lines), check the rendered override and base value of `1`.

## Evidence and rollout

- Add `deploy/test-cloud/relay-invoice.test.mjs` (about 90–120 lines). Reuse `connectedVenue` from `packages/translation/test/fixtures.ts`,
  `invoice` from `packages/registration/test/fixtures/paid-relay.ts`, and the paid setup and capture checks from `packages/account-http/test/relay-paid-capture.test.ts`.
  Start with a saved legacy policy and a small queued message with live counters. Exercise real startup, PostgreSQL and SMTP to Mailpit.
- Run `node scripts/test-postgres.mjs exec node --test --test-concurrency=1 deploy/test-cloud/relay-invoice.test.mjs deploy/test-cloud/deployment.test.mjs` before the fix and again after. Expect `429 rate_limited` and rendered `1` first.
  Confirm a settings-only change gives `503 relay_unavailable`. After the fix, check the exact policy change,
  preserved state, repeat startup, missing and custom rows, then signed submit `202` and status `accepted`.
  Match one Mailpit message by ID and compare the PDF’s 1,048,576 bytes and SHA-256 hash. Check the full captured message is under 2 MB including MIME wrapping.
- Ask the watcher to name the coordinated window and who may operate the shared host. Confirm Mailpit-only routing
  with both SES pilots off. Follow `docs/test-cloud.md` for the upgrade and `docs/database-recovery.md` for rollback,
  stopping old consumers and keeping the matching pre-upgrade image, settings, database and keys. Repeat the
  signed submit, status, and inbox length/hash check with a synthetic paid test box and a private inbox.
- Update the maximum-invoice line in `docs/backlog.md` in the same PR. Record the failed and passing local checks
  and the actual-host result, or keep that check open with its blocker. Leave Lane G’s D687 feedback and cleanup
  files alone, including `relay-runtime.test.mjs` and `email-worker.mjs` and its tests.
  Keep real mail, AWS APIs, resource changes and spend, production work, and changes to invoice or fiscal data or logic out of scope.
