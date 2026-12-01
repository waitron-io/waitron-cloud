# D677 · Rotate a venue’s signing key in place

One local relay delivers both venues’ staff mail through a key rotation. The rotating venue keeps its DNS alias (CNAME) and its target name. This completes the local rotation in Cloud §2b and extends §2c’s shared relay proof. Live provider qualification and the other paid email classes stay open. [Paid email design](../specs/2026-11-23-venue-email-paid-design.md) · [Cloud build plan](2026-11-25-paid-venue-email-cloud.md#2b-show-verified-domain-records) · [PR #1547](https://github.com/waitron-io/waitron-cloud/pull/1547)

On 1 December at 20:16 CET, the watcher recorded the owner’s choice of “Waitron's address (Recommended)” while the new key verifies. Keep the venue’s name and Reply-To. The watcher’s 19:54 CET decision allows the DNS target to be temporarily empty while venue signing is off. The venue changes no DNS. The target is empty from removal of the old TXT until the new TXT is visible. If an operation is interrupted, the gap can last until the operator resolves it. The next successful verification restores the venue’s From. Keep the existing loss notice for unexpected verification loss.

## Build

Add `venue-mail:signing <venue-id> --rotate` in `packages/remote-access/src/venue-mail-signing{,-cli}.ts`. Require a current Connected or Hosted test choice, matching configured scope, unchanged alias, and the exact old identity and TXT. Pause automated signing and other signing commands in that scope. Keep the relay delivering.

Clear verification before retiring the exact provider records. Reuse the setup path with the same selector and a fresh tag and key. Replace the claim in place so another venue cannot reserve the domain during the gap. A refused or inconclusive replacement keeps the claim. Use the ordinary verification and retirement paths for a replacement whose identity exists. Leave uncertain provider records held for investigation.

At 20:41 CET on 1 December, the watcher cleared a recovery change. Add one flag to the signing row so `--rotate` can resume an interrupted retirement or a definitively refused replacement. Clear the flag when saving the next candidate so an uncertain create keeps its tag until the provider result is known.

## Checks and size

- In `packages/remote-access/test/venue-mail-signing.test.ts`, check eligibility, unchanged alias, refused or lost replies, and reset during rotation. Check that another account cannot take the domain during the gap.
- Reuse the two-venue Mailpit setup in `deploy/test-cloud/relay-runtime.test.mjs`. Send for both venues before, during and after rotation using one relay with signing controlled separately. Check single delivery, From, Reply-To and attempt identity. Fakes prove key replacement and DNS behavior. Run named cases red then green, using `node scripts/test-postgres.mjs exec` for PostgreSQL and Mailpit.
- Update `docs/backlog.md`, `docs/backlog/venue-email.md` and `docs/test-cloud-service-controls.md`.

Estimate 30–50 product and 70–110 test lines. Budget three hours to open the PR after clearance, including the two run-it reviews and the reread of any fixes.
