# D679 · Paid venue email delivery failures

[Cloud plan section 4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) follows the
[23 November design](../specs/2026-11-23-venue-email-paid-design.md), published in [#1378](https://github.com/waitron-io/waitron-cloud/pull/1378).
The watcher's 1 December queue notes at 22:52 and 22:55 record the owner's decisions below.
Each pull request can land on its own. Budget three hours to open each one.

## PR 1 · Read a real paid failure in the offline test

A signed test box can read a paid invoice's original message ID, class, time and failure reason.
The paired Waitron reader displays the list and looks up the original destination. The box UI and
live paid provider routing need their own releases. [Offline SES venue route](2026-11-28-paid-venue-email-ses-delivery.md).

- Write the failing paid handoff in `packages/registration/test/ses-smtp-settlement.test.ts`.
  Reuse its pinned venue, box and synthetic recipient, and its offline TLS SMTP server. In
  `relay-worker.ts`, let an explicitly selected loopback-only paid rehearsal use existing
  `admitMailAttempt` and settlement. Keep the current paid Mailpit default and exclude the
  live trial. Prove a signed paid invoice reaches the offline server and its feedback binds
  after payload erasure. Adding live paid SES routing is a separate deployment prerequisite.
- Write the failing read in `packages/registration/test/installations.test.ts` using bound
  test feedback. In `installations.ts` and `relay-grants.ts`, add an opt-in paid test read to
  the existing signed v2 configuration call. Join `mail_feedback_events` to the scoped
  `mail_attempts`, exact `relay_messages` and paid reservation. Read the current box and
  venue only, after any replay lookup. Return one entry per failed message in the last 31 days,
  with a bounded continuation for larger lists. Test a complaint without an address, duplicate
  feedback, same recipient at two venues, a superseded box and the 31-day boundary. Run the
  named files against disposable PostgreSQL and run `pnpm typecheck`.
- Record both 1 December decisions at design point 6 and update point 7, Resume, Cloud plan
  section 4, the relay contract and backlog. The owner said “No Remove for venues” at 22:52,
  then asked for a retry by typing the whole blocked address at 22:55. A corrected address
  remains eligible. A typed retry lifts the eligible block for that venue only. A further
  bounce blocks it again and counts toward its pause. The proposed limit is one accepted
  retry request per venue and normalized address in a rolling 30 days. Estimate 120–170
  product lines and 105–155 test lines.

## Remaining pull requests

- **Try again and expiry.** The box owns the blank address field, typed entry and recipient
  lookup. Cloud checks the full address in the signed request, requires a failure from the
  same venue, and starts the 30 days when it queues the retry. Check queue and worker admission.
  Keep a 12-month venue block or end it on a checked operator lift or authorized typed retry.
  Keep other venue, legacy and SES blocks effective. Return a distinct blocked-address reason
  and next retry time where applicable without revealing the source venue. A known SES block
  needs checked operator reconciliation. If SES reports a suppression, show that reason and
  exclude it from the bounce rate. Test shared recipients, refusal, replay and expiry in
  `recipient-suppression.test.ts` and `mail-suppression-admin.test.ts`. Update the contract and
  backlog. Estimate 110–155 product lines and 55–85 test lines.
- **Retention.** Remove paid delivery details from storage after 31 days. Use bounded batches
  in `history-cleanup.ts` and prove cutoff and preserved block and replay evidence in
  `history-cleanup.test.ts`. The immutable SES binding tables and foreign keys in migration 049
  need a reviewed data split before deletion. Keep existing account and legacy evidence checks
  in force. Update the retention guide and backlog. Estimate 65–100 product lines and 35–55 tests.
- **Pause and resume.** Use seven days of distinct provider-accepted sends per venue. Propose
  2% hard bounces with two bounces minimum, or 0.05% complaints, meaning one at low volume.
  Two bounces including a failed retry can pause a venue sending fewer than 100 per week.
  [Amazon SES reviews at 5% or 0.1% and may pause at 10% or 0.5%](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html).
  Refuse new mail before queueing. Expose pause and Resume in the signed box contract. Notify
  the owner through the account outbox and show a Waitron operator alert. A second pause within
  30 days needs the operator. Resume preserves blocks. Test in `billing-allowance-relay.test.ts`.
  Update the contract and backlog. Estimate 125–175 product lines and 55–85 test lines.
