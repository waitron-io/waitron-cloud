# D678 · Paid venue email for the box

Lane J starts with [Cloud plan section 3](2026-11-25-paid-venue-email-cloud.md#3-give-the-box-its-contract),
queued at 21:49 on 1 December. Each PR stands on its own. Budget three hours to open PR 1.

**PR 1.** The disposable automated test sends the box's signed configuration
request and checks the reply's sender against the From and Reply-To in Mailpit
before and after signing verification. It keeps the invoice PDF and full report
checks and sends the existing missing-clock-time reminder. The box can act on
these fields in Test Cloud once the paired Waitron build reads them.

- Reuse the version 2 configuration request and version 1 `emailRelay` reply. Add
  optional `consent` and `sender` beside `grant` in
  `packages/registration/src/installations.ts` and `relay-grants.ts`.
  Include them only with paid capture configured in test venue mode and a current
  authenticated test installation with matching grant authority. `consent` is the
  saved choice. An enabled paid grant gives the From address, display name and
  Reply-To. Otherwise `sender` is null. Saved consent can survive operator stop,
  downgrade, lapsed origin verification or missing allowance. Omitted consent is
  unknown. Submission and handoff keep their checks. Section 4 owns bounce pauses.
- Share the local sender lookup in `venue-mail-sender.ts` and `relay-worker.ts`.
  Keep the matching signing record, verified From or `relay@example.test`, venue name
  or `Waitron`, and Reply-To from the saved reply address or From. SES checks
  and per-message fallback stay in the worker. Waitron's
  `apps/server/src/paid-email-routing.ts:17` gives a saved mail server priority.
- Verify consent, withdrawal and venue scope in `packages/registration/test/billing-allowance-relay.test.ts`
  and relay stop in `installations.test.ts`. Check the captured headers and attendance
  reminder in `packages/account-http/test/relay-paid-capture.test.ts`.
  Run those files, `relay-grants.test.ts`, `ses-smtp-settlement.test.ts`,
  `packages/remote-access/test/venue-mail-signing.test.ts` and workspace typecheck.
  Update the relay contract and backlog. Estimate 45–80 added product lines
  and 60–100 added test lines.

**Release order.** The watcher cleared this plan with changes on 1 December
2026 at 22:09 CET after a Claude review. Cloud lands first with optional fields.
Waitron reads them in a later item. Keep the existing 1 MiB decoded PDF and
1.5 MiB request limits. The shared Test Cloud queue and inbox capacity check is
still open. Unusable-clock and disk-full routes stay with Waitron A1679 slice 1b.
