# D679 PR 3 · Paid mail retention

A Cloud operator can preview and prune paid delivery details after 31 days and expire each paid
hard bounce or complaint 12 calendar months from its event time. The “Couldn’t deliver” list keeps
its current window and the original reservation still prevents a second send or charge.
[Design points 6–7](../specs/2026-11-23-venue-email-paid-design.md) · [Cloud §4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) · Watcher decisions at 00:33, 00:59 and 02:14 on 2 December.

- **Select whole messages.** Add opt-in `paidRelayDeliveries` to `packages/registration/src/history-cleanup.ts`.
  Reuse preview and bounded oldest-first batches for messages and expired causes. Match paid
  reservations by installation and message. Use accepted, uncertain, failed, expired and cancelled
  rows. Require the latest attempt admission and feedback event or recording time to be older than
  both the list’s 31-day boundary and the policy cutoff. Fall back to the handoff deadline for mail
  without provider history. Take the provider-scope lock before rechecking and locking rows.
- **Expire paid causes.** Under that lock, remove all recipient-key rows for a hard bounce or
  complaint when its event time plus 12 calendar months in UTC has passed. A bound paid reservation
  and matching spent debit prove the cause was paid. Advance the scope revision to invalidate old
  operator decisions. Younger causes, free relay, Cloud account, legacy and Amazon blocks still
  apply. The watcher will settle expiry of the local `provider_suppressed` observation. Prune
  `paid_mail_retry_lifts` after 30 days once no earlier paid send for that venue can still receive
  feedback or backs a surviving hard bounce in that scope. This preserves lifts across key rotation.
- **Prune details.** Add `packages/registration/migrations/101_paid_mail_retention.sql` and list it in
  `packages/registration/src/migrate.ts`. Guard protected deletes with paid membership and the scope
  lock. For attempts and their children require an absent queue row and independently recheck age.
  Retire all of an attempt’s recipient links together, with a deferred check rejecting partial sets.
  Delete unreferenced events only after retirement, then attempts with no events or links. Delete a
  paid pin when its queue and every attempt are gone. Keep each active cause’s event and attempt,
  unlinked SNS receipts for deduplication, and reservations and debits for replay and billing.
  These checks also govern direct deletes. Keep the existing update and truncation rules.
- **Handle late feedback.** In `packages/registration/src/ses-feedback-store.ts`, keep the
  existing deduplication while the sealed recipient set exists. A paid attempt kept for an active
  block can have zero links after cleanup. The feedback store returns `ignored/unresolved` for
  missing links or a missing attempt. An isolated queue deletion leaves an intact binding usable.
  Already-expired paid bounces and complaints create no new block.

**Tests first.** In `packages/registration/test/`, use `ses-feedback-migration.test.ts` for forbidden
mutation and upgrade. Use `history-cleanup.test.ts` for preview, batches, list visibility, a shared
address with independent paid and free causes, leap-day expiry, lifts and revision. Use
`ses-smtp-settlement.test.ts` for late feedback, including a complaint without an address, and
`packages/account-http/test/relay-paid-capture.test.ts` for signed replies and replay after pruning
and key rotation. Update schema count and tail pins to 101. Run named files serially with
`scripts/test-postgres.mjs` and run `pnpm typecheck`.

Update `docs/history-cleanup.md`, `docs/transactional-email-relay-contract.md` and `docs/backlog.md`.
This slice gives the Cloud operator a manual command tested offline. Before live paid mail the
Cloud operator schedules a fresh daily cutoff, drains batches and verifies the run. Agree separately
with Waitron how the box keeps a forgotten message’s outcome unknown without sending again.
Estimate 180–280 product and 100–160 test lines. Budget three hours to open the PR once cleared.
