# D679 PR 3 · Paid relay delivery retention

A Cloud operator can preview and delete expired paid delivery rows in bounded batches. The
existing reservation still prevents a second send or debit. [Design points 6–7](../specs/2026-11-23-venue-email-paid-design.md) · [D679 slices](2026-12-01-d679-paid-mail-failures.md)

- Add opt-in `paidRelayDeliveries` to `packages/registration/src/history-cleanup.ts`. Use the
  earlier of the supplied cutoff and PostgreSQL time minus 744 hours. Select terminal
  `relay_messages` whose stored handoff deadline, `expires_at`, is strictly older. Join to a
  paid `relay_reservations` row on installation and message ID. Reuse dry-run, `chunkSize`,
  oldest-first ordering and `FOR UPDATE SKIP LOCKED`.
- Keep paid reservations and spent debits for replay and venue attribution. Keep retry lifts
  and immutable provider attempts, recipient digests, events and receipts. These still carry
  attempt times, outcome kinds and linked recipient evidence. Cleanup deletes the queue row's
  class, status and timestamps. Worker status totals then count the rows that remain.
- In `packages/registration/src/relay-grants.ts`, apply the same 31-day deadline boundary to
  the paid failure list along with its feedback-time filter. An older delivery can still receive
  authenticated feedback and create a block. Its failure stops appearing in signed configuration.
  On deletion, signed status and cancel use the existing missing-message reply. The existing
  reservation check refuses a second submit even after key rotation. [Submit guard](../../../packages/registration/src/relay-messages.ts#L82) · [Reservation check](../../../packages/registration/src/relay-grants.ts#L351)
- Ask the watcher to confirm the age boundary and its effects on signed replies, and whether
  the retained provider evidence needs its own cleanup before live mail. There is no new
  storage, scheduled job, live provider work, Waitron screen, pause or notification in PR 3.
- Keep shared blocks active in PR 3. Recommend a separate 12-month expiry of each confirmed
  paid hard-bounce cause from `blocked_at`, with its other key digests removed together under
  the provider-scope lock. Increase the suppression revision in that transaction and retain the
  event for deduplication. Younger causes and free mail, Cloud account, legacy and Amazon
  blocks stay protected. Ask whether removing the last paid cause should reopen the shared
  address to every sender, whether paid complaints expire, and whether first late feedback
  starts a term. [Block schema](../../../packages/registration/migrations/049_ses_feedback.sql#L83)

Start with failing PostgreSQL cases. `packages/registration/test/history-cleanup.test.ts`
checks the age boundary, dry run and bounded deletion, keeping active and free rows.
`packages/registration/test/installations.test.ts` checks fresh feedback on aged-out mail.
`packages/account-http/test/relay-paid-capture.test.ts` checks signed replies and one debit after
cleanup and key rotation. Use cleanup in place of the fixture delete in
`packages/registration/test/ses-smtp-settlement.test.ts` and keep its retry and shared-block
assertions. Check that late feedback still binds after deletion. Run the named files through
`scripts/test-postgres.mjs`, then `pnpm typecheck`. Update `docs/history-cleanup.md`,
`docs/transactional-email-relay-contract.md` and `docs/backlog.md`. Estimate 45–75 product lines
and 80–130 test lines. Budget three hours to open the PR once cleared.
