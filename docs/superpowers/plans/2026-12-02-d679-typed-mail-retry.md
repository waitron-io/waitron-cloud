# D679 PR 2 · Typed retry for paid venue email

A current signed test box can retry its venue’s blocked address through the offline provider. A
corrected address uses ordinary paid submit. Waitron owns hand entry without paste or one-click
retry, and rebuilds the message and any attachment. A1782 owns the list. Live provider qualification
and wiring, retention cleanup, pause and notifications follow separately. [Design points
6–7](../specs/2026-11-23-venue-email-paid-design.md) · [D679
slices](2026-12-01-d679-paid-mail-failures.md)

1. **Submit and commit.** In `packages/registration/src/relay-payload.ts` and `relay-messages.ts`,
   accept optional `typedRetry: true` only inside a signed paid v2 `email-submit` with a fresh
   message ID. Keep the existing size limits, detached PDF/report hash checks, grant, allowance and
   queue identity. Reuse the body fingerprint and return the stored status for an exact replay under
   the usual authority checks, before retry checks. A changed body for that ID conflicts. Gate new
   retries on the existing paid test gate in `packages/account-http/src/app.ts` and explicit offline
   configuration. The route stays the same. In `packages/account-http/src/relay-messages.ts`, return
   `409 retry_blocked` for ineligibility or other local blocks, `409 provider_suppressed` for a
   confirmed provider block, and existing `503 relay_unavailable` for an unconfirmed check. Reveal
   no source venue. Waitron’s operator uses existing reconciliation.

2. **Prove ownership and remember acceptance.** In
   `packages/registration/src/recipient-suppression.ts`, reuse retained keyed digests and the
   worker’s legacy check, including unmapped blocks. Take relay control, message identity, grant and
   allowance, legacy suppression and provider scope locks in that order, then write the queue.
   Derive event IDs server-side from matching `mail_suppressions` and bound
   `mail_feedback_events`/`mail_attempts`. Require at least one active, unlifted eligible event and
   reject any remaining blocker. Join the original installation and message to
   `relay_reservations.paid` and the spent `transactional_email` debit with the same binding. Its
   immutable venue ID survives replacement. Preserve these bindings through delivery-detail cleanup.
   Append `packages/registration/migrations/100_paid_mail_typed_retry.sql` in
   `packages/registration/src/migrate.ts`. One `paid_mail_typed_retries` row per accepted queue
   identity stores venue, provider scope, retained digest pairs, exact lifted event IDs and database
   acceptance time. Under the scope lock, check the proposed cooldown of one acceptance per venue
   and normalized address in a rolling 30 days, across replacements and retained keys. Queue, lift
   and debit commit together. A queue refusal rolls back all three, and later cancellation keeps the
   lift and cooldown.

3. **Apply the lift and expiry.** Only a proven hard bounce from the same paid venue qualifies. Its
   local effect ends on lift or 12 calendar months from `mail_feedback_events.recorded_at` in UTC,
   whichever comes first. At expiry use ordinary paid submit. Shared rows stay in place for everyone
   else. Other venues’ rows, complaints, account mail, legacy blocks and `provider_suppressed`
   evidence keep their shared effect after the venue’s own expiry. A fresh bounce produces a new
   event and blocks again. In `packages/registration/src/relay-worker.ts` and `mail-attempts.ts`,
   repeat the scoped check for the current claim before transport. For a marked retry require its
   saved venue, scope, digest match and exact lifted event IDs. Use a fresh, bounded
   `ProviderSuppressionPort.query` from `packages/registration/src/ses-suppression-reconcile.ts`
   under the scope lock at acceptance and handoff, including ordinary handoff when relying on a lift
   or expiry. Only an explicit empty result for that address and scope passes. Recheck authority and
   queue deadlines after waiting. Missing, invalid or timed-out answers fail closed. A marked retry
   needs the matching offline worker pin to send. Keep `failed/refused` at handoff. Provider
   refusals create no bounce event. Account and free mail keep using the existing shared check.

**Tests first.** Use `packages/account-http/test/relay-paid-capture.test.ts` for paid-only signing,
detached tampering, exact replay, one debit, cancellation and corrected-address submit. Use
`packages/registration/test/ses-smtp-settlement.test.ts` for missing, blocked and unconfirmed
provider checks, a replacement box after day 31 with the old queue row deleted, a second venue
still blocked at the same address, a blocker arriving before handoff, and a fresh bounce. Let
`packages/registration/test/fixtures/relay-worker.ts` sign for a new installation at the same venue.
Use `packages/registration/test/recipient-suppression.test.ts` for foreign, legacy and SES evidence,
a complaint without an address, expiry and cooldown boundaries, concurrent acceptance and rollback.
Run with disposable PostgreSQL, including the operator checks in
`packages/registration/test/mail-suppression-admin.test.ts` and the Mailpit default in
`packages/registration/test/billing-allowance-relay.test.ts`. Run `pnpm typecheck`.

Update `docs/transactional-email-relay-contract.md` and `docs/backlog.md`. Keep the old migration
assertions and extend the tip/count pins in `packages/registration/test/` (`migration-history`,
`registration`, `relay-worker`, `schema-compatibility`, `owner-transfer`, `staff-problem-reports`,
`remote-name-records-migration`, `stable-remote-names-migration`, `venue-service-migration`,
`billing-allowance-migration`, `mail-handoff-migration`, `mail-suppression-migration`,
`ses-feedback-migration`, all `.test.ts`, and `fixtures/allowance-schema.ts`), plus
`packages/translation/test/result-storage-upgrade.test.ts`.

**Review before clearance.** Claude checks whether the existing shared guard plus a venue exception
is the smallest workable design, then checks the retained proof and lock order. The watcher settles
the 30-day proposal and confirms that complaints stay operator-only and expiry affects only the
originating paid venue’s local view. Estimate 175–225 product lines including SQL and 130–180 test
lines including migration pins. Three hours from clearance to PR opening.
