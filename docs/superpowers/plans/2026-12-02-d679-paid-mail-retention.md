# D679 PR 3 · Paid mail retention

A Cloud operator can preview and prune paid delivery history after 31 days and expire each paid
hard bounce or complaint 12 calendar months from its event time. The “Couldn’t deliver” list keeps
its current window and the original reservation still prevents a second send or charge.
[Design points 6–7](../specs/2026-11-23-venue-email-paid-design.md) · [Cloud §4](2026-11-25-paid-venue-email-cloud.md#4-handle-delivery-failures) · Watcher decisions at 00:33, 00:59 and 02:14 on 2 December.

- **Select whole messages.** Add opt-in `paidRelayDeliveries` to `packages/registration/src/history-cleanup.ts`.
  Reuse preview and bounded oldest-first batches for messages and expired block causes. Match paid
  reservations by installation and message. Eligible queue states are accepted, uncertain, failed,
  expired and cancelled. Use the latest attempt admission and feedback event or recording time,
  falling back to the handoff deadline for mail without provider history. Require that time to be
  strictly older than both the failure list’s 31-day boundary and the policy cutoff. Keep the list
  query as written. Take the provider-scope lock before rechecking eligibility and locking rows.
- **Expire paid causes.** Under the same lock, remove all recipient-key rows for a hard bounce or
  complaint when its event time plus 12 UTC calendar months has passed. Use the bound paid
  reservation and matching spent debit to prove the cause was paid. Advance the scope revision
  when causes change so an in-flight operator decision cannot use an old snapshot. Younger causes,
  free relay, Cloud account, legacy and provider blocks still apply. Keep venue retry lifts through
  the cooldown and while any covered hard bounce or still-bindable earlier send remains.
- **Prune delivery details.** Add `packages/registration/migrations/101_paid_mail_retention.sql` and
  register it in `packages/registration/src/migrate.ts`. For migration 049’s protected tables, allow
  row deletes only for aged paid evidence whose queue is gone, under its scope lock and after
  checking dependencies. Existing updates and truncation rules still apply. In the queue-delete
  transaction, remove unreferenced feedback, then recipient links (active blocks hold their own
  digests), then attempts with no events and pins with no attempts. Later batches can finish aged
  detail whose last block has expired, including when a queue row was already absent. Keep
  active cause events and their attempts, unlinked SNS receipts for delivery deduplication, and
  paid reservations and spent debits for replay and billing. The same row checks govern direct
  deletes. Session settings grant no exception.
- **Handle late feedback.** In `packages/registration/src/ses-feedback-store.ts`, keep transport
  and event deduplication while a binding is live. A missing paid queue row retires attribution,
  even while a block retains the attempt. Fresh feedback on a retired binding is `ignored/unresolved`
  and creates no venue block. Amazon’s own suppression still applies. An already-expired paid
  bounce or complaint creates no new block.

**Tests first.** In `packages/registration/test/`, use `ses-feedback-migration.test.ts` for forbidden
mutation and upgrade, `history-cleanup.test.ts` for the two age boundaries, preview, batches, failure
visibility, surviving causes and revision, and `ses-smtp-settlement.test.ts` for late feedback after
pruning. In `packages/account-http/test/relay-paid-capture.test.ts`, check existing signed replies
and prove replay cannot queue or charge after pruning and key rotation. Advance the migration
count and tail pins to 101. Run named files serially with `scripts/test-postgres.mjs` and run `pnpm typecheck`.

**Before live mail.** Update `docs/history-cleanup.md`, `docs/transactional-email-relay-contract.md`
and `docs/backlog.md`. Schedule and prove a daily apply that drains the batches. Agree with Waitron
how the box stops polling a forgotten message with an unknown outcome and leaves it unsent. This
slice ends with the offline Cloud proof. Estimate 180–280 product and 100–160 test lines. Budget three hours to open the PR once cleared.
