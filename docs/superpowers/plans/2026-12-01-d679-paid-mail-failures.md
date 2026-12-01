# D679 · Paid venue email delivery failures

[Cloud plan section 4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) and
[paid email design points 6 and 7](../specs/2026-11-23-venue-email-paid-design.md).
Each pull request can land on its own. Budget three hours to open each one.

## PR 1 · Give the signed box its failed deliveries

A signed test box with a current paid grant can read the original message ID, class, time
and reason for its failures in the last 31 days. Prove this with staff mail through the
existing offline SES venue route. Waitron owns the list on the box, the recipient it displays
and the resend. The paired reader is pending.

- Write the failing cases in `packages/registration/test/ses-feedback-store.test.ts` and
  `packages/account-http/test/relay-paid-capture.test.ts`. Use the real feedback store and a
  signed box read. Cover an addressless complaint after queue payload erasure, duplicate
  feedback, the same recipient at two venues, a superseded or revoked box, paging and expiry.
- Reuse the data bound by `ses-feedback-store.ts`. Join `mail_feedback_events` to its scoped
  `mail_attempts` row, then to `relay_messages` by installation and queue ID. Verify its grant
  belongs to the authenticated venue and installation. Include hard bounces and complaints
  only. Return each failed message once and bound the read to 31 days from the original
  attempt. Return an explicit continuation for longer lists. The event binding handles a
  complaint with no address. Keep ciphertext, keyed recipient digests and raw provider
  identifiers out of the reply. Derive this list directly from the existing rows.
- Use the existing signed v2 configuration call in `packages/registration/src/installations.ts`
  and `relay-grants.ts`. Add an opt-in field for the paged read. Use the existing current test
  installation and paid authority checks. Read fresh after any replay lookup so a cached
  operation cannot store or serve stale failures. Keep reads available during a future send pause.
- In the offline test, submit via the current SES venue route with synthetic feedback and
  assert the result through the real HTTP entry point. The paid-class worker path currently
  delivers to loopback and skips SES admission (`relay-worker.ts`). Keep that routing in place.
  Run the named files through disposable PostgreSQL with explicit paths, and run `pnpm typecheck`.
- Amend design points 6 and 7 and its resume instruction to record the owner’s 1 December
  decisions at 22:52 and 22:55 together at point 6. Venues get **Try again** to a corrected
  address, or to the same address only if typed in full by hand. Otherwise the venue block
  lasts 12 months or until a Waitron operator checks and lifts it. One venue can put everyone’s
  sending at risk. Update Cloud plan section 4, the relay contract and `docs/backlog.md`.
  Estimate 80–130 product lines and 90–140 test lines.

## Remaining pull requests

- **Try again and retention.** Confirm the paired box can look up the recipient and resend
  from the original message ID. When retrying a blocked address, the box requires the whole
  address typed in a blank field, without paste from the list or a one-click retry. Cloud
  proposes one signed retry per venue and normalized address per rolling 30 days. It lifts
  the block only for that venue. A further bounce blocks it again and counts toward a pause.
  Keep other venue, legacy and SES blocks effective, with existing operator reconciliation.
  Keep delivery detail 31 days with bounded cleanup. Existing immutable binding and shared
  suppression evidence needs its own retention treatment before live use. Test retry scope,
  shared recipients and expiry in `recipient-suppression.test.ts` and
  `mail-suppression-admin.test.ts`. Estimate 130–190 product lines and 70–105 test lines.
- **Pause and resume.** Use a rolling seven days of distinct provider-accepted sends and
  deduplicated failures per venue. Propose a pause at 2% hard bounces with two bounces minimum,
  or any complaint at low volume and 0.05% at 2,000 or more sends. A lone low-volume bounce
  still blocks its address. [Amazon SES reviews at 5% or 0.1% and may pause at 10% or 0.5%](https://docs.aws.amazon.com/ses/latest/dg/faqs-enforcement.html).
  Refuse new mail before queueing, notify the venue and Waitron, and let the venue resume once.
  The operator lifts a second pause within 30 days. Resume leaves address blocks in force.
  Test in `billing-allowance-relay.test.ts`. Estimate 125–175 product lines and 55–85 test lines.
