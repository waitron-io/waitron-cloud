# D677 shared venue mail implementation plan

## PR 1 · Shared delivery

One relay worker sends staff mail for two test venues using each venue’s verified domain. A definite SMTP refusal of a venue sender still queues a retry from Waitron. Amazon Simple Email Service (SES) signs mail at the provider. The local proof uses a fake SES server and Mailpit. [Approved design](../specs/2026-11-23-venue-email-paid-design.md) · [Cloud build plan §2b](2026-11-25-paid-venue-email-cloud.md#2b-show-verified-domain-records) · [§2c](2026-11-25-paid-venue-email-cloud.md#2c-send-from-the-verified-domain)

- [ ] **Qualify the sender list.** In `packages/registration/src/ses-feedback-config.ts`, add optional `venueIdentityArns: readonly string[]` to the input, validated config and trusted SMTP binding, exclusive with `venueIdentityArn`. Accept 1–126 distinct, canonical domain identity ARNs (Amazon resource names) in the configured account and region, for `venue-email` only. Require the exact set on one matching trusted binding and store a frozen copy. Reject sparse or accessor arrays and the fixed sender ARN in the list. Expose `allowedVenueIdentityArns(config: SesFeedbackConfig): readonly string[]` for the list, singleton or empty case.
- [ ] **Keep permissions exact.** In `packages/registration/src/ses-feedback-policy.ts`, require the fixed sender, configuration set and all qualified venue ARNs as the exact SMTP resources. The comparison already caps resource arrays at 128 entries, leaving 126 for venue identities.
- [ ] **Choose the sender at handoff.** In `packages/registration/src/relay-worker.ts`, reuse the current venue, organisation and selector join, level check, one-hour freshness limit and Waitron retry flag. In the handoff transaction, require the stored ARN to be on the qualified list and to equal the ARN for the configured SES scope and the exact saved From domain. Pass that row’s ARN to admission when the venue sender is selected. Preserve local capture. Refuse shared list settings paired with a pinned trial scope.
- [ ] **Send the admitted identity.** In `packages/registration/src/mail-attempts.ts`, allow a qualified venue ARN only on a venue claim and save it in the existing attempt column. In `packages/registration/src/smtp-mailer.ts`, require that admitted ARN to be qualified and to match the exact normalized From domain. Keep the existing attempt tag, configuration set, TLS and fallback behavior. Feedback in `ses-feedback-event.ts` and `ses-feedback-store.ts` follows the identity saved for the original attempt, including after a later configuration change.

### Focused checks

- [ ] In `packages/registration/test/ses-feedback-config.test.ts`, add `shared venue identities require an exact trusted list`. Accept the same set in a different order and check that later input edits leave the frozen copy intact. Refuse missing or extra trusted entries, duplicates, malformed or oversized lists, out-of-scope ARNs and lists paired with the singleton or an account-only binding.
- [ ] In `packages/registration/test/ses-feedback-policy.test.ts`, add `shared SMTP policy requires exactly the qualified resources`. Accept both venue identities plus the fixed sender and configuration set, and refuse a missing, extra or wildcard resource.
- [ ] In `packages/registration/test/ses-smtp-settlement.test.ts`, add `one relay worker delivers two verified venue senders to Mailpit`. Reuse `test/fixtures/relay-worker.ts` for two box-signed staff messages with separate venues, recipients and fresh verification rows. Use `test/fixtures/ses-smtp.ts` for fake SES over loopback TLS. Have the fake forward accepted raw messages to the disposable Mailpit SMTP port using Nodemailer’s DKIM option and ephemeral test keys. Check each inbox message’s From, Reply-To and signing domain, and each committed attempt’s venue identity and provider ID.
- [ ] In the same file, exercise a 554 refusal for venue A, advance its existing backoff and check one accepted Waitron retry with a new attempt tag while venue B still sends as itself. Give A a fresh signing row bearing B’s allowlisted ARN and check that A uses Waitron. Replay late feedback for A’s original accepted send and reject B’s source ARN for A’s attempt, using distinct event IDs.
- [ ] Keep the Stockholm loader, digest and CLI pinned to the singleton. In `deploy/test-cloud/ses-runtime.test.mjs` and the `the test venue reader` case in `packages/registration/test/ses-feedback-cli.test.ts`, check that adding a list to the pinned settings is refused. Rerun `the standalone test venue command refuses`, `only the pinned venue, box and recipient use the relay SES admission` and `venue SMTP sends directly with fresh signing and retries as Waitron after refusal or expiry` to cover the CLI and venue/box/inbox/From gate.

Use the existing Test Cloud Mailpit and fake-signing cases in `deploy/test-cloud/free-services-relay.test.mjs` as the setup reference. The package settlement test is the shared delivery proof. Run each new case red before implementation and green after it.

```sh
pnpm --dir packages/registration exec node --test test/ses-feedback-config.test.ts test/ses-feedback-policy.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/ses-smtp-settlement.test.ts
pnpm --dir packages/registration exec node --test --test-name-pattern='the test venue reader|the standalone test venue command refuses' test/ses-feedback-cli.test.ts
node --test deploy/test-cloud/ses-runtime.test.mjs
pnpm typecheck
git diff --check
```

**Three-hour finish line.** After Claude reviews the plan and the watcher clears the build, allow three hours to get the local proof green, update `docs/backlog.md` and `docs/backlog/venue-email.md`, and open the standalone PR through `finish-branch`. If a check blocks the PR at three hours, give the watcher the failing command and result. Estimate 55–85 added product lines and 90–140 added test lines, including proof setup. Live providers, production keys, a Stockholm run, shared deployment wiring, and wider paid mail classes are outside this slice.

## PR 2 · Signing-key rotation

Write a separate executable plan, get Claude review and watcher clearance, then prove a rotation mid-stream with the same two venues, fake providers and Mailpit. Require the published CNAME to stay valid, retain the venue claim, and reuse the domain ARN if supported. The earlier plan envisages a Waitron fallback interval while the key is replaced. Settle the rotation design in that second plan. [Earlier signing plan PR 2](2026-11-27-paid-venue-email-signing.md#pr-2-list-stale-claims-and-rotate)
