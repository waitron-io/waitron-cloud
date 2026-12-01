# D679 · Paid venue email delivery failures

[Cloud plan section 4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) follows the
[23 November design](../specs/2026-11-23-venue-email-paid-design.md), published in [#1378](https://github.com/waitron-io/waitron-cloud/pull/1378).
The watcher's 1 December queue notes at 22:52 and 22:55 record the owner's decisions below.
Each pull request can land on its own. Budget three hours to open each one.

## PR 1 · Read a real paid failure in the offline test

A signed test box can read a paid invoice's original message ID, class, time and failure reason.
The paired Waitron reader owns the list and keeps the message-to-recipient map for 31 days.
The disposable test proves PR 1. The box UI and live paid provider routing need separate releases. [Offline SES venue route](2026-11-28-paid-venue-email-ses-delivery.md).

- Write the failing paid handoff in `packages/registration/test/ses-smtp-settlement.test.ts`.
  Reuse its pinned venue, box and synthetic recipient, and its offline TLS SMTP server. In
  `relay-worker.ts`, add an explicit paid opt-in on the existing scoped SES route. Only the
  offline TLS fixture supplies it here. Reuse `admitMailAttempt` and settlement and preserve
  the paid Mailpit default and current live trial. Prove a signed invoice reaches the fixture
  and feedback binds after payload erasure. A later qualified release uses the same opt-in.
- Write the failing read in `packages/registration/test/installations.test.ts` using bound
  test feedback. In `installations.ts` and `relay-grants.ts`, add an opt-in paid test read to
  the existing signed v2 configuration call. Join `mail_feedback_events` to the scoped
  `mail_attempts`, exact `relay_messages` and paid reservation. Read the current box and
  venue only, after any replay lookup. Return one entry per failed message in the last 31 days,
  with a bounded continuation for larger lists. Test a complaint without an address, duplicate
  feedback, same recipient at two venues, a superseded box and the 31-day boundary. A
  replacement starts with its own submissions. Run both files and `relay-worker.test.ts`
  and `packages/account-http/test/relay-paid-capture.test.ts` against disposable PostgreSQL.
  Run `pnpm typecheck`.
- Record both 1 December decisions at design point 6 and update point 7, Resume, Cloud plan
  section 4, the relay contract and backlog. The owner said “No Remove for venues” at 22:52,
  then asked for a retry by typing the whole blocked address at 22:55. A corrected address
  remains eligible. A typed retry lifts the eligible block for that venue only. A further
  bounce blocks it again and counts toward its pause. The proposed limit is one accepted
  retry request per venue and normalized address in a rolling 30 days. Estimate 120–170
  product lines and 105–155 test lines.

## Remaining pull requests

- **Try again and expiry.** The box owns an empty address field with hand entry and no paste
  from the list. A signed retry accepts the full address, using the venue's own block as proof
  even after day 31. The cooldown starts at queue acceptance, including later cancellation.
  A refusal before queuing spends none. Add a venue-scoped lift keyed by the original block
  and existing retained recipient digests. Check it at queue and handoff without lifting
  other venue, legacy, Cloud account or SES blocks. Retain the block's venue, date and
  binding for its 12 months. A fresh bounce creates a fresh block and counts toward pause.
  The watcher confirmed at 23:08 that a still-active shared or Amazon block stops the retry.
  Show the provider-block reason without exposing its source venue. Waitron's operator checks
  it through the existing reconciliation. A provider suppression response stays out of the
  bounce count. Test shared recipients, refusal, replay and expiry in `recipient-suppression.test.ts`
  and `mail-suppression-admin.test.ts`. Update the contract and backlog. Estimate 135–190
  product lines and 65–100 test lines.
- **Retention before live paid SES.** Delete paid delivery detail at 31 days in bounded
  `history-cleanup.ts` batches. Review `relay_messages`, billing reservations, and the
  immutable `mail_*` binding, receipt and event rows in migration 049 before moving detail
  away from block and replay evidence. Keep billing evidence under its existing policy.
  Use `history-cleanup.test.ts` to prove cutoff and intact blocks and replay protection.
  Update the retention guide and backlog. Estimate 80–130 product lines and 40–65 test lines.
- **Pause and resume.** Use seven days of distinct provider-accepted sends per venue. Propose
  2% hard bounces with two bounces minimum, or 0.05% complaints, meaning one at low volume.
  Two bounces including a failed retry can pause a venue sending fewer than 100 per week.
  [Amazon SES reviews at 5% or 0.1% and may pause at 10% or 0.5%](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html).
  Refuse new mail before queueing. Expose pause and Resume in the signed box contract. Notify
  the owner through the account outbox and show a Waitron operator alert. A second pause within
  30 days needs the operator. Resume preserves blocks. Test in `billing-allowance-relay.test.ts`.
  Update the contract and backlog. Estimate 125–175 product lines and 55–85 test lines.
