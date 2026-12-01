# D679 PR 2 · Typed retry for paid venue email

Give a signed test box a way to retry an address after it starts working. Prove the Cloud path
with the offline SMTP fixture. Waitron owns typing the whole address without paste or one-click
retry, and rebuilds the message and attachment. The list is A1782. Live provider wiring, delivery
retention, pause and notifications follow separately. [Design points 6–7](../specs/2026-11-23-venue-email-paid-design.md) · [D679 slices](2026-12-01-d679-paid-mail-failures.md)

1. **Reuse signed submit.** In `packages/registration/src/relay-payload.ts` and `relay-messages.ts`,
   accept optional `typedRetry: true` inside paid v2 `email-submit`. Use a fresh message ID and
   keep the normal grant, allowance, payload checks and fingerprints. An exact replay returns its
   stored status with the usual authority checks and spends nothing further. A changed body for
   that ID conflicts. Pass typed retry settings through `packages/account-http/src/app.ts` by test
   constructor injection only, including the provider scope and retained recipient and legacy keys.
   In `installations.ts` and `relay-grants.ts`, advertise `paidFailures.typedRetry: true` in the
   signed configuration only under that gate and a paid grant. The box hides the field otherwise.
   In `packages/account-http/src/relay-messages.ts`, map surviving local blocks to `409 retry_blocked`
   or `409 provider_suppressed`. For a cooldown use `429 retry_cooldown` and the existing
   `Retry-After` header. The reply never identifies a source venue.

2. **Lift only this venue's own block.** In `packages/registration/src/recipient-suppression.ts`,
   match retained recipient digests. Reuse the legacy check, including unmapped blocks. Prove a
   block's venue by joining bound feedback and attempts to the paid relay reservation and spent
   `transactional_email` debit with the same installation, message and binding. The immutable debit
   venue survives box replacement and deletion of the old delivery detail. Only an eligible own
   hard bounce can be lifted, subject to watcher confirmation. A typed or corrected address with no
   surviving block follows ordinary submit and spends no retry. If another block survives, refuse.
   Add one `100_paid_mail_typed_retry.sql` migration and register it in `migrate.ts`. One row per
   accepted retry holds the venue, scope, recipient digests, lifted event IDs and time. After
   `bounds.reserve`, take legacy then provider locks, check the cooldown and insert the lift before
   the queue insert takes its byte lock. Take no new locks after the queue insert. Queue, debit and
   lift commit together. Refusal rolls them back. Later cancellation preserves the lift and cooldown.

3. **Reuse the same check at SMTP handoff.** In `relay-worker.ts` and `mail-attempts.ts`, check the
   current paid venue's blocks under the existing locks. A lift applies to that venue's paid queue,
   including queued messages. Fresh feedback produces a new block. A marked retry requires the
   existing matching offline worker pin and cannot fall back to Mailpit. Other venues, account and
   free mail, complaints and legacy blocks keep their existing protections. A recorded Amazon block
   stays blocked and goes to Waitron's operator. The offline test proves the local check. Live wiring
   must settle how to detect an Amazon block before acceptance and confirm whether Amazon's account
   settings leave an eligible route. Record a provider suppression response as `provider_suppressed`,
   with no venue bounce.
   [Amazon account suppression](https://docs.aws.amazon.com/ses/latest/dg/sending-email-suppression-list.html)

**Tests first.** In `packages/account-http/test/relay-paid-capture.test.ts`, cover capability,
paid-only signing, attachment integrity, exact replay, cancellation and no extra debit. In
`packages/registration/test/recipient-suppression.test.ts`, cover the cooldown boundary, concurrent
acceptance, ordinary submit at an unblocked address and refusal with no reservation. In
`ses-smtp-settlement.test.ts`, cover replacement after
day 31, a shared address, legacy and SES blocks, a new blocker before handoff and a fresh bounce. Reuse
`test/fixtures/relay-worker.ts`. Run the cases with disposable PostgreSQL, the existing
`mail-suppression-admin.test.ts` operator checks, the `billing-allowance-relay.test.ts` Mailpit default,
and `pnpm typecheck`. Update the migration tip/count pins without removing earlier assertions.
Update `docs/transactional-email-relay-contract.md` and `docs/backlog.md` with what the slice proves.

**Watcher decisions.** Propose one accepted lift per venue and normalized address in a rolling 30
days, scoped to the configured provider route. Confirm complaints stay operator-only and recorded
provider blocks suffice for the offline slice. Put 12-month expiry in the following retention slice
so it covers all paid block readers once the watcher settles the shared lifetime. Estimate 180–235
product lines including SQL and 125–175 test lines including migration pins. Three hours to open the PR.
