# Release relay worker capacity when retained recipient keys fail

**Finish line.** Qualify the 5 December Lane J request with synthetic PostgreSQL and loopback SMTP. When the relay cannot verify a retained recipient key, it frees its worker slot and reports `mail_keys_unavailable`. The queued message keeps its encrypted contents and original expiry. It can retry when its old claim would have ended, and it can expire sooner. Production wiring still requires separate approval of the [D102 key-retirement and recovery design](../../backlog.md).

**Behaviour before the fix.** The worker sets a 60-second claim, which counts toward its four slots. Admission moves the row to `sending` in a later transaction. When [the shared key check](../../../packages/registration/src/mail-attempts.ts#L29) fails, [rollback](../../../packages/registration/src/transaction.ts#L23) restores `queued` but leaves the earlier claim in place. The existing PostgreSQL test confirms refusal and a retained payload. The new tests check for the surviving claim and its effects.

1. **Write the failing check first.** Extend `missing retained relay keys leave the queue retryable without fabricating a recipient block` in `packages/registration/test/mail-handoff-suppression.test.ts`. Keep the rejection, queued state, reason, attempt count, no sends, no recorded attempt and no recipient block. Compare ciphertext and expiry with the pre-run row and require both claim fields to clear. Check that the retry date is 60 seconds after the database's claim inside the before/after time window. With three other slots held, use a second `RelayWorker` without `ses` on the same database to prove an unrelated message can send while the failed row is deferred. In a separate test with the same missing-key setup, move the expiry into the past and prove the payload is cleared before the retry date. Keep both cases in the `retained relay key` filter. The watcher cleared these changes at 07:52 CET on 5 December in Lane J’s questions.md. Run these cases before changing the worker and confirm they catch the retained claim. Existing admission tests own the changed-key check. [Current retained-key test](../../../packages/registration/test/mail-handoff-suppression.test.ts#L377)

2. **Release the claim in `relay-worker.ts`.** In the existing `admitMailAttempt` catch, handle `mail_keys_unavailable` by rolling back to `relay_mail_admission`. Use the queue lock already held to update the same queued row and claim token. Set `available_at = GREATEST(available_at, lease_until)` and clear the token and lease in the same update. Return the error through the transaction and rethrow it after commit, before SMTP. Keeping cleanup in the same transaction avoids a second database round and keeps the existing lock order. Leave authority, expiry eligibility and drain handling in place. A drain deadline during commit can still leave the claim to expire. This change covers retained recipient-key refusal. Database failures and the legacy suppression-key error keep their existing handling. [Handoff](../../../packages/registration/src/relay-worker.ts#L185)

3. **Run the named checks and record the result.** The test Cloud relay logs each failed handoff and waits one second. It may now report more queued failures per minute because they no longer occupy slots. The original claim window still limits each message's retry rate. Update `packages/registration/README.md` and close the qualified part of the D102 bullet in `docs/backlog.md`. Keep the account-mail retry wording and the production gate. Estimate 12–20 production lines and 35–55 test lines.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  --test-name-pattern='retained relay key' test/mail-handoff-suppression.test.ts

node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test \
  --test-concurrency=1 test/mail-handoff-suppression.test.ts test/relay-worker.test.ts test/relay-operator-stop.test.ts

node scripts/test-postgres.mjs exec node --test deploy/test-cloud/relay-runtime.test.mjs
pnpm typecheck
git diff --check
```
