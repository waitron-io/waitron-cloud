# Release relay worker capacity when retained recipient keys fail

**Finish line.** Qualify the Lane J queue request from 2026-12-05 07:39. A relay handoff that hits `mail_keys_unavailable` releases its worker slot when the failure is handled. The message keeps its original ciphertext and expiry, cannot retry delivery before the old lease ends, and reports the same error to the caller. Prove this with disposable PostgreSQL and loopback SMTP. Production wiring stays blocked on the separate key-retirement and recovery design. [D102 backlog](../../backlog.md)

**Source finding.** `#handoff` locks the queue row before its savepoint, then marks it `sending`. Shared admission rejects missing, changed or revoked persisted recipient keys. The error currently rolls back the handoff transaction, so the earlier committed claim survives and counts toward the four-slot limit until its lease ends. [Relay worker](../../../packages/registration/src/relay-worker.ts#L107) · [Shared admission](../../../packages/registration/src/mail-attempts.ts#L29) · [Transaction](../../../packages/registration/src/transaction.ts#L23)

1. **Extend the existing retained-relay-key test first.** In `packages/registration/test/mail-handoff-suppression.test.ts`, extend `missing retained relay keys leave the queue retryable without fabricating a recipient block` with shared missing, changed and revoked cases. Keep the existing rejection, queued state, reason, attempt count, zero SMTP and no attempt or suppression checks. Compare ciphertext and expiry with the submitted row and require both `claim_id` and `lease_until` to be null. In one case, reuse the retained-key lock and `waitBlocked` to capture the committed lease before admission fails, then check that `available_at` equals that deadline and an immediate poll leaves the row alone. Use the revoked case to prove a message with an earlier original expiry reaches `expired` and sheds its ciphertext while retry is still deferred. First run the focused case and confirm it fails on the surviving claim. [Existing test](../../../packages/registration/test/mail-handoff-suppression.test.ts#L377)

2. **Release the claim at the existing savepoint.** In `packages/registration/src/relay-worker.ts`, handle only `mail_keys_unavailable` from `admitMailAttempt`. Roll back to `relay_mail_admission`, then update the locked row by installation, message, queued state and matching claim token. Set `available_at = GREATEST(available_at, lease_until)` and clear the token and lease in the same update. Return the error through the transaction and rethrow it after commit, before SMTP. Keep the existing lock order, authority checks, expiry eligibility and drain handling. A separate cleanup after full rollback would need another bounded lock acquisition and a stale-claim guard because another worker could take the row in between. The savepoint keeps the row locked through cleanup. [Handoff](../../../packages/registration/src/relay-worker.ts#L185)

3. **Verify and record the local result.** Rerun the focused test, then run the complete changed test file and the existing relay expiry, capacity and stale-claim cases. Update the stale lease-capacity paragraph in `packages/registration/README.md` and the D102 qualification bullet in `docs/backlog.md` with what passed. Scope stays within relay claim handling and those two documentation edits. Estimated change is 12–20 production lines and 35–55 test lines.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  --test-name-pattern='retained relay key' test/mail-handoff-suppression.test.ts

node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  --test-concurrency=1 \
  test/mail-handoff-suppression.test.ts

node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  --test-name-pattern='expired queued work|global claim capacity|handoff refuses a' test/relay-worker.test.ts

pnpm typecheck
git diff --check
```
