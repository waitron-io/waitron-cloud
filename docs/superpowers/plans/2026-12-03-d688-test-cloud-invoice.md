# D688 · Maximum-size invoice in Test Cloud

Lane J watcher, 3 December 2026 at 19:50 CET, in `questions.md`: “Whenever D685 waits on lane I, take D688 (Test Cloud carries a maximum-size invoice); plan first.” Budget one hour to an open pull request. Finish when one signed 1 MiB synthetic invoice PDF reaches private Mailpit on shared Test Cloud and the attachment matches.

## Limits and operator update

- Set the Test Cloud queue budget to 2,000,000 bytes in `deploy/test-cloud/relay-runtime.mjs`.
  In `deploy/test-cloud/compose.amazon.yaml`, set Mailpit `MP_MAX_MESSAGE_SIZE` to `2` and pass
  optional `CLOUD_TEST_ALLOWANCES` and `CLOUD_ALLOWANCE_CALENDAR` to account and email only.
  Use the existing `deploy/test-cloud/deployment.test.mjs` renders to check the queue and inbox limits,
  scope and defaults. LAN Mailpit stays at `1`. About a dozen settings and runtime lines.
- In `docs/transactional-email-relay-contract.md`, give the coordinated Test Cloud upgrade and restore step.
  Stop consumers and verify the private backup. In one transaction under `relayBoundsLock`, change only the
  cap on the singleton whose full JSON equals the exact old Test Cloud policy. A missing row is seeded by
  admission. An unexpected row stops the rollout. Reuse the step after a legacy restore. For rollback, drain
  the queue, stop consumers and reverse the exact new policy before restarting the old image and settings.
  Preserve counters, queued bytes and keys. No startup migration or new tool is needed.

## Evidence and rollout

- Extend the signed maximum-invoice case in `packages/account-http/test/relay-paid-capture.test.ts`.
  Check that the queued invoice fits between 1,000,000 and 2,000,000 bytes and its captured message
  is under 2,000,000 bytes. Keep the existing 202, delivery and attachment-hash checks. Together
  with the deployment assertions, roughly two dozen test lines.
- Run both changed test files on the test box. In a disposable PostgreSQL check, use the old queue
  budget and expect `429 rate_limited` for the invoice. Start with the new setting but the old saved
  policy and expect `503 relay_unavailable`. Apply the documented SQL, check that it preserves
  queue bytes and counters, and require `202` for the signed invoice.
- The watcher cleared this plan with these test changes on 3 December at 20:42 CET in Lane J
  `questions.md`. Lane J runs the shared check in the firing after landing. Tell Lanes G and I
  before and after the window. Recreating Mailpit clears the inbox and restarts the email and
  monitor workers. Confirm both SES pilots are off and restore their earlier settings afterward.
  Use the existing allowlisted Connected trial and paid consent controls. Read the effective
  allowance first. If absent, Lane J publishes the authorised synthetic settings with
  `AllowanceConfigStore.publish`. Verify queue headroom and the grant's `paid: true` before sending.
- Run the proof from the approved synthetic lab box with its own paired state and at least 2.5 Mbit/s sustained upload.
  Use Waitron's `createCloudConnection` with `emailRelay()` and `sendEmail()` from `apps/server/src/cloud-client-services.ts`,
  as in Waitron’s `cloud-email.test.ts` maximum-PDF case. The real Waitron body reaches Cloud for the first time at this
  step. Require signed acceptance and one matching attachment in Mailpit. Check the email worker and Mailpit for
  out-of-memory events and unexpected restarts. Record both memory peaks. If either hits its limit,
  stop, record the failed service, and arrange the cleared 96 MB correction and second window.
- Update `docs/backlog.md` and the relay contract in the same PR. Keep the shared proof open until observed.
  Two maximum-size messages cannot wait in this queue together. Maximum-size reports, real mail, D687’s code and tests,
  fiscal changes, AWS APIs and spending stay outside this item.
