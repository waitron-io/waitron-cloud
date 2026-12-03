# D688 · Maximum-size invoice in Test Cloud

Lane J watcher, 3 December 2026 at 19:50 CET, in `questions.md`: “Whenever D685 waits on lane I, take D688 (Test Cloud carries a maximum-size invoice); plan first.” Budget one hour to an open pull request. First land the configuration and local proof. Finish when one signed synthetic invoice with a 1 MiB PDF reaches private Mailpit on shared Test Cloud and the attachment matches.

## Queue and inbox limits

- In `deploy/test-cloud/relay-runtime.mjs`, set `queuedPayloadBytes` to 2,000,000 (about 20 lines).
  In `openTestRelayRuntime`, after loading keys, use registration's `transaction` and `relayBoundsLock`
  to change only that field on the singleton whose full JSON equals the 1,000,000-byte legacy Test Cloud
  policy. Preserve counters, queued bytes and keys. `RelayBounds.check` still seeds a missing policy and
  refuses a custom one. Both account and email workers can repeat the same guarded update. It also handles
  a restored legacy backup. The smaller rollout-only SQL option needs repeating after that restore.
- Override `MP_MAX_MESSAGE_SIZE` to `2` in `deploy/test-cloud/compose.amazon.yaml` (2 lines).
  In the existing `deploy/test-cloud/deployment.test.mjs` renders (about 4 lines), check Amazon has 2 and LAN has 1.

## Evidence and rollout

- Add `deploy/test-cloud/relay-invoice.test.mjs` (about 95–135 lines). Reuse `connectedVenue` and its database
  fixture from `packages/translation/test/fixtures.ts`, using one HTTPS test origin and issuer for `createAccountApp`
  and `openTestRelayRuntime`. Approve the paired box with Test Cloud's three-unit grant policy as in
  `free-services-relay.test.mjs`. Set up the Connected test trial and allowance with `BillingStore` and
  `AllowanceConfigStore`, and reuse registration's `paid-relay.ts` invoice fixture.
- Run `node scripts/test-postgres.mjs exec node --test --test-concurrency=1 deploy/test-cloud/relay-invoice.test.mjs deploy/test-cloud/deployment.test.mjs` before and after the change. Start with a saved legacy policy and one small queued mail with counters. Expect `429 rate_limited` and rendered `1` before the fix. With only the new cap, expect `503 relay_unavailable`.
  After the fix, check the exact policy change, preserved queue and counters, and repeat startup. Require signed
  `202` and terminal `accepted`. Find one captured invoice by message ID with the same 1,048,576 bytes and SHA-256
  after download. The disposable Mailpit has a 16 MB limit. Check its recorded message size is below 2,000,000 bytes.
- Book the shared window through the watcher. Recreating Mailpit clears the inbox and restarts the email and monitor
  workers. Use the existing coordinated upgrade with both SES pilots off, old consumers stopped and the private
  pre-upgrade backup verified. For a configuration-only rollback, stop consumers and reverse only the exact upgraded
  policy under the same lock before starting the old image and settings. Preserve queued data and counters.
- On the approved synthetic box, use Waitron's `createCloudConnection` with its paired state. Fetch a paid grant with
  `emailRelay()` and use `sendEmail()` from `apps/server/src/cloud-client-services.ts` with the synthetic PDF, as in
  Waitron's `cloud-email.test.ts` maximum-PDF case. Use a private probe with the existing signer. Require queue headroom
  before sending, signed acceptance and one matching attachment in Mailpit. Check the email worker and Mailpit have
  no out-of-memory events or unexpected restarts during the send. Keep credentials and mail contents on the test hosts.
- Update `docs/backlog.md` and `docs/transactional-email-relay-contract.md` in the same PR. Record local proof and keep
  the shared proof open until observed. This budget covers one maximum-size invoice with headroom. Full reports and
  production sending stay open. D687's code and tests, fiscal logic, AWS APIs, spending and real mail stay out of scope.
