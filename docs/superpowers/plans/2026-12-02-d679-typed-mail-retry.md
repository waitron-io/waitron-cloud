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
   Pass the same gate via `packages/account-http/src/installations.ts` into the registration
   `InstallationStore` and `relay-grants.ts` reply type. Advertise `paidFailures.typedRetry: true`
   only with a paid grant and the exact existing `paidMailFailures` request. The box hides the field
   otherwise. Extend `RelayMessageError` and map it in `packages/account-http/src/relay-messages.ts`
   to `409 retry_blocked`, `409 provider_suppressed` or `429 retry_cooldown` with `Retry-After`
   seconds. The box distinguishes the cooldown from `rate_limited` by code. No source venue is shown.

2. **Lift only this venue's own block.** In `packages/registration/src/recipient-suppression.ts`,
   match retained recipient digests. Reuse the legacy check, including unmapped blocks. Prove a
   block's venue by joining bound feedback and attempts to the paid relay reservation and spent
   `transactional_email` debit with the same installation, message and binding. The immutable debit
   venue survives box replacement and deletion of the old delivery detail. Lift only the venue's
   own hard bounces. With no surviving block, typed retry sends normally and spends no retry.
   A surviving other block refuses the typed retry. Ordinary submit keeps its admission path.
   Register `100_paid_mail_typed_retry.sql` in `migrate.ts`. Save the new queue identity
   `(installation_id, message_id)`, venue, scope and acceptance time on each lifted event row.
   Reference `mail_feedback_events` so the operator can still remove `mail_suppressions` rows.
   Reuse sealed attempt digests to match the address across retained keys. After
   `bounds.reserve`, take legacy then provider locks, check the cooldown and insert the lift before
   the queue insert takes its byte lock. Take no new locks after the queue insert. Queue, debit and
   lift commit together. Refusal rolls them back. Later cancellation preserves the lift and cooldown.

3. **Reuse the same check at SMTP handoff.** In `relay-worker.ts` and `mail-attempts.ts`, check the
   current paid venue's blocks under the existing locks. A lift applies to that venue's paid queue,
   including queued messages. Fresh feedback produces a new block. A message with a saved lift
   requires the matching offline worker pin. A typed submit with no saved lift sends normally. Other venues, account and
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
day 31, a shared address, legacy and SES blocks, a new blocker before handoff and a fresh bounce.
Reuse `test/fixtures/relay-worker.ts`. Run the cases with disposable PostgreSQL, the existing
`mail-suppression-admin.test.ts` operator checks, the `billing-allowance-relay.test.ts` Mailpit default,
and `pnpm typecheck`. Update the migration tip/count pins and add the table to the existing empty
list in `packages/registration/test/fiscal-registry-schema.test.ts`. Keep its existing assertions.
Update `docs/transactional-email-relay-contract.md` and `docs/backlog.md` with what the slice proves.

**Watcher decisions, 2 December at 00:33 CET.** Allow one accepted retry per venue and normalized
address per rolling 30 days on the configured provider route. Complaints stay with the operator.
Recorded provider blocks suffice in the offline proof. The retention slice owns 12-month expiry
and its effect on shared blocks. Estimate 180–235
product lines including SQL and 125–175 test lines including migration pins. Three hours to open the PR.
