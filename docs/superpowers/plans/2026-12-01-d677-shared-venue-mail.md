# D677 shared venue mail implementation plan

## PR 1 · Shared delivery in the local test Cloud

One test Cloud relay worker delivers staff mail from two venues to Mailpit using each venue’s verified domain. A definite SMTP refusal still queues a retry from Waitron. The local run exercises the relay and a fake Amazon Simple Email Service (SES) endpoint. SES signs at the provider, so signatures still need provider qualification. This advances sender selection in [Cloud build plan §2c](2026-11-25-paid-venue-email-cloud.md#2c-send-from-the-verified-domain). [Approved design](../specs/2026-11-23-venue-email-paid-design.md)

- [ ] **Select the identity at handoff.** In `packages/registration/src/relay-worker.ts`, reuse the current venue, organisation, domain and selector join, the Connected or Hosted check, the one-hour freshness limit and the Waitron retry flag. For the unpinned test relay, allow a venue From only over the existing loopback TLS route with a supplied certificate authority. Require the row’s SES resource name (ARN) to exactly equal the identity for the saved From domain in the configured account and region. Pass that row’s ARN to admission. A pinned relay still requires both its configured identity and its saved From pin. Missing or invalid signing evidence uses Waitron.
- [ ] **Carry the identity through delivery.** In `packages/registration/src/mail-attempts.ts`, accept a venue claim’s existing scoped identity format and keep the singleton comparison when configured. Store the selected ARN in the existing attempt column. In `packages/registration/src/smtp-mailer.ts`, use the same loopback TLS condition for an unpinned venue attempt and require the admitted ARN to match both the SES scope and the exact From domain. Preserve fixed account mail and the existing refusal and feedback handling. `ses-feedback-event.ts` and `ses-feedback-store.ts` already match feedback to the saved attempt. Keep the identity policy, Stockholm digest, trial venue/box/inbox/From pin and feedback CLI unchanged. Shared live SMTP permissions remain for D102 qualification.

### Focused checks

- [ ] In `deploy/test-cloud/relay-runtime.test.mjs`, add `one test Cloud relay delivers both verified venue senders to Mailpit`. Use `openTestRelayRuntime`, the existing two-venue setup primitives, `fakeVenueMailProviders` and `runVenueMailSigning` to verify separate test domains. Submit box-signed staff mail through composed admission. Configure one worker with an offline validated SES binding with no singleton and reuse `tlsSmtp` to forward accepted raw mail to the disposable Mailpit SMTP port. Check each inbox message’s From and Reply-To and each committed attempt’s exact ARN. Give one venue the other venue’s otherwise valid ARN and check that it uses Waitron. No test fake signs the mail.
- [ ] In `packages/registration/test/ses-smtp-settlement.test.ts`, cover a definite 554 on the unpinned route. Advance the existing backoff and check one accepted Waitron retry with a fresh attempt tag. Keep the current pinned-route checks. The existing feedback store checks own-source and mismatched-source attribution, so this slice leaves that test owner in place. Add a check at `relay-ses-smtp.test.ts` that an unpinned venue attempt without loopback TLS trust is refused before a connection is opened.
- [ ] Watch each new check fail for the intended missing behavior, then pass. Run the changed files with PostgreSQL where needed, along with these pinned runtime and CLI checks. Run `pnpm typecheck` and `git diff --check`.

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 deploy/test-cloud/relay-runtime.test.mjs
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/ses-smtp-settlement.test.ts test/relay-ses-smtp.test.ts test/ses-feedback-store.test.ts
pnpm --dir packages/registration exec node --test --test-name-pattern='the test venue reader|the standalone test venue command refuses' test/ses-feedback-cli.test.ts
node --test deploy/test-cloud/ses-runtime.test.mjs
```

**Size and finish.** About 25–45 added product lines and 80–130 added test lines, plus the update to `docs/backlog.md` and `docs/backlog/venue-email.md`. Allow three hours of active work to an open PR after plan clearance, with two Claude run-it reviews. This qualifies the shared test Cloud runtime with synthetic mail. The live entry point stays on the separately approved single-venue trial. Paid customer mail classes and provider activation remain open.

## PR 2 · Keep the alias through rotation

D677 stays open until a second local slice rotates one venue’s key mid-stream, shows its Waitron fallback while the replacement verifies, and shows the other venue still using its own sender. The venue keeps the same published DNS alias. Write and review the rotation plan against the [existing retire-and-recreate proposal](2026-11-27-paid-venue-email-signing.md#pr-2-list-stale-claims-and-rotate) before that build. This is the remaining key rotation work in [Cloud build plan §2b](2026-11-25-paid-venue-email-cloud.md#2b-show-verified-domain-records). Both slices need watcher clearance and stay within the local scope of D677.
