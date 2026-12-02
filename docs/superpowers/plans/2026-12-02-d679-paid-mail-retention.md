# D679 PR 3 · Paid mail retention

A Cloud operator can preview and prune paid delivery details after 31 days and expire each paid
hard bounce, complaint or Cloud observation of provider suppression after 12 calendar months.
The “Couldn’t deliver” list keeps its current window. A pruned message cannot send or charge again.
[Design points 6–7](../specs/2026-11-23-venue-email-paid-design.md) · [Cloud §4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) · Watcher decisions at 02:14, 03:01 and 03:14 on 2 December.

- **Select individual records.** Add opt-in `paidRelayDeliveries` to `packages/registration/src/history-cleanup.ts`.
  Reuse preview and bounded oldest-first batches. Age delivery records from their own send time
  and feedback records from their own receipt time. Use the handoff deadline for terminal queue
  rows without provider history. Preserve active work and any failure still visible on the list.
  A newer event must not reset the clock for an older event. Keep the send attempt while a younger event or
  active block needs it and keep the queue row while a failure remains visible (watcher 03:33).
- **Expire paid causes.** Under the provider-scope lock, remove all recipient-key rows for a
  paid blocking event when its event time plus 12 calendar months in UTC has passed. A sealed
  provider attempt, paid reservation and matching spent debit prove the cause was paid. Advance
  the scope revision to invalidate old operator decisions. Other causes still apply, including
  Amazon’s own block. Keep retry lifts through their 30-day cooldown and while any earlier send
  can still produce or support an applicable paid hard bounce, including across key rotation.
- **Prune details.** Add `packages/registration/migrations/101_paid_mail_retention.sql` and list it in
  `packages/registration/src/migrate.ts`. Guard protected deletes by paid membership, the existing
  scope lock, age and live references. Delete an attempt’s recipient links only with the attempt.
  Keep each active cause’s event and attempt. Prune pins once their queue and attempts are gone.
  Preserve the update and truncation rules, unlinked SNS receipt deduplication, reservations and
  debits. Late feedback for a deleted attempt already returns ignored/unresolved.

**Tests first.** In `packages/registration/test/`, use `ses-feedback-migration.test.ts` for forbidden
mutation and upgrade. Use `history-cleanup.test.ts` for preview, batches, each record’s age, list
visibility, a shared address with independent paid and free causes, leap-day expiry, a complaint
without an address, lifts and revision. Use `packages/account-http/test/relay-paid-capture.test.ts`
for the signed status, cancel and replay replies and one send and charge across pruning.
Update schema count and tail pins to 101. Run named files serially with `scripts/test-postgres.mjs`
and run `pnpm typecheck`.

Update `docs/history-cleanup.md`, `docs/transactional-email-relay-contract.md` and the existing
live-SES gate in `docs/backlog.md`. Published reply codes are `grant_unavailable` for status or
cancel and `relay_unavailable` for replay. Lane D was told to leave the box’s outcome unknown.
The operator can run cleanup manually offline. Scheduling and verifying its daily run belong to
live deployment. Estimate 180–280 product and 100–160 test lines. Budget three hours to open the PR.
