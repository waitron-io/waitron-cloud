# D678 · Paid venue email for the box

Lane J starts with [Cloud plan section 3](2026-11-25-paid-venue-email-cloud.md#3-give-the-box-its-contract),
queued at 21:49 on 1 December. Each PR stands on its own. Budget three hours to open PR 1.

**PR 1.** A Connected test owner can enable **Waitron sends** in the disposable setup and see a
synthetic box read its consent, sending availability and sender. The owner can open Mailpit and see
an invoice with the original PDF, a full report and a missing-clock-time reminder with the advertised
From and Reply-To. The test stops the relay and checks that the box sees sending become unavailable.
The shared Test Cloud and a paired Waitron box need the joint release and inbox check below.

- Reuse the version 2 configuration request and version 1 `emailRelay` reply. Add optional `consent`
  and `sender` beside `grant` in `packages/registration/src/installations.ts` and `relay-grants.ts`.
  Include them only with paid capture configured in test venue mode and current authenticated test
  installation and matching grant authority. `consent` is the saved choice. When `grant.enabled` and
  `grant.paid` are true, `sender` describes From address, display name and Reply-To. Otherwise it is null.
  Saved consent without an enabled paid grant means temporarily unavailable, including operator stop,
  downgrade, lapsed origin verification or missing allowance. Omitted consent means unknown.
  Admission and handoff still enforce consent, venue level, grant and allowance. Section 4 owns bounce pauses.
- Share the current local sender lookup in `packages/registration/src/venue-mail-sender.ts` and
  `relay-worker.ts`. Keep the signing match, the verified From or `relay@example.test`, the current
  venue name or `Waitron`, and Reply-To from the saved reply address or From. Retain the worker’s
  provider checks. Waitron’s `apps/server/src/paid-email-routing.ts:17` gives a saved mail server priority.
- Extend `packages/account-http/test/relay-paid-capture.test.ts` test first. Check the signed reply
  against Mailpit headers before and after signing verification, use a second box to check venue scope,
  and replay configuration after stop and withdrawal. Keep the existing PDF byte, report and queue
  cleanup checks. Reuse its signed submit fixture and the fake signing fixture from `packages/remote-access`.
  D664’s `billing-allowance-relay.test.ts` already tests bypass of the free cap and venue exhaustion.
  Update `docs/transactional-email-relay-contract.md` and `docs/backlog.md`. Estimate 45–80 added product
  lines and 60–100 added test lines. Run the changed file and workspace typecheck.

`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/relay-paid-capture.test.ts`

**Watcher, confirm with Waitron.** Keep the previously agreed 1 MiB decoded PDF and 1.5 MiB request
as the proposed limits. The shared 1,000,000-byte queue cannot accept a maximum PDF and the 1 MB
local-stack inboxes cannot capture it. Confirm the test queue and inbox capacity and release order.
Recommend the Cloud worker and API first, then the Waitron build for the paired inbox check.

`attendance_question` already covers missing clock-in/out reminders in Waitron’s `attendance-email.ts`.
`monthly_hours_reminder` covers the month close. Invoice, report and bank-account-change types have
shipped. `storage.disk_full` already has a Cloud template and uses the existing free cap. The box
still sends that alert through saved SMTP. Confirm its separate box change with A1679 slice 1b.
For a later Cloud slice, agree whether an unusable-clock alert sent after recovery is useful and
which facts it needs. An unusable clock cannot meet the existing signed request window.
