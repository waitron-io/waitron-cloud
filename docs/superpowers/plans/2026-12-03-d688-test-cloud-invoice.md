# D688 · Maximum-size invoice in Test Cloud

Lane J watcher, 3 December 2026 at 19:50 CET, in `questions.md`: “Whenever D685 waits on lane I, take D688 (Test Cloud carries a maximum-size invoice); plan first.” Budget one hour to an open pull request. Finish when one signed 1 MiB synthetic invoice PDF reaches private Mailpit on shared Test Cloud and the attachment matches.

## Limits and operator update

- Set `queuedPayloadBytes` to 2,000,000 in `deploy/test-cloud/relay-runtime.mjs` (one line). In
  `deploy/test-cloud/compose.amazon.yaml`, set Mailpit `MP_MAX_MESSAGE_SIZE` to `2` and pass the existing
  optional `CLOUD_TEST_ALLOWANCES` and `CLOUD_ALLOWANCE_CALENDAR` to account and email only (about 7 lines).
  Use the existing `deploy/test-cloud/deployment.test.mjs` renders to check the Amazon limit and scoped
  allowance settings, including both absent by default. LAN Mailpit remains at `1` (about 10 test lines).
- In `docs/transactional-email-relay-contract.md`, give the coordinated Test Cloud upgrade and restore step.
  Stop consumers and verify the private backup. In one transaction under `relayBoundsLock`, change only the
  cap on the singleton whose full JSON equals the exact old Test Cloud policy. A missing row is seeded by
  admission. An unexpected row stops the rollout. Reuse the step after a legacy restore. For rollback, drain
  the queue, stop consumers and reverse the exact new policy before restarting the old image and settings.
  Preserve counters, queued bytes and keys. No startup migration or new tool is needed.

## Evidence and rollout

- Add `deploy/test-cloud/relay-invoice.test.mjs` (about 70–105 lines). Reuse `connectedVenue` and its database
  fixture from `packages/translation/test/fixtures.ts`, using one HTTPS test origin and issuer for `createAccountApp`
  and `openTestRelayRuntime`. Reuse the paired relay approval in `free-services-relay.test.mjs`, the existing
  `BillingStore` and `AllowanceConfigStore` paid fixture setup, and registration's `paid-relay.ts` invoice fixture.
- Run `node scripts/test-postgres.mjs exec node --test --test-concurrency=1 deploy/test-cloud/relay-invoice.test.mjs deploy/test-cloud/deployment.test.mjs` before and after the change. Expect `429 rate_limited` and rendered `1` before the fix. Require signed `202`, terminal `accepted`, and one captured PDF with the original 1,048,576 bytes and SHA-256. The disposable Mailpit has a 16 MB limit. Check recorded message size is below 2,000,000 bytes. Separately run the documented SQL against a disposable legacy policy. Observe `503` with only the new configuration, then acceptance after the update with the existing queue and counters preserved.
- Book the shared window through the watcher. Recreating Mailpit clears the inbox and restarts the email and monitor
  workers. Confirm both SES pilots are off. Use the existing allowlisted Connected trial and paid consent controls.
  Read the effective monthly allowance first. If absent, the designated operator publishes the approved synthetic
  settings using `AllowanceConfigStore.publish`. Verify queue headroom and the grant's `paid: true` before sending.
- Run the proof from the approved synthetic lab box with its own paired state and at least 2.5 Mbit/s sustained upload.
  Use Waitron's `createCloudConnection` with `emailRelay()` and `sendEmail()` from `apps/server/src/cloud-client-services.ts`,
  as in Waitron’s `cloud-email.test.ts` maximum-PDF case. The real Waitron body reaches Cloud for the first time at this
  step. Require signed acceptance and one matching attachment in Mailpit. Check the email worker and Mailpit for
  out-of-memory events and unexpected restarts. Stop the check and record the failing service if either occurs.
- Update `docs/backlog.md` and the relay contract in the same PR. Keep the shared proof open until observed.
  Two maximum-size messages cannot wait in this queue together. Maximum-size reports, real mail, D687’s code and tests,
  fiscal changes, AWS APIs and spending stay outside this item.
