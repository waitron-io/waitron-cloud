# D677 shared venue mail implementation plan

## PR 1 · Shared delivery in the local test Cloud

In the local rehearsal, one worker composed by the Test Cloud relay runtime delivers staff mail from two venues to Mailpit using each venue’s verified domain. A definite SMTP refusal still queues a retry from Waitron. The local run exercises the relay and a fake Amazon Simple Email Service (SES) endpoint. SES signs at the provider, so signatures still need provider qualification. This advances local sender selection in [Cloud build plan §2c](2026-11-25-paid-venue-email-cloud.md#2c-send-from-the-verified-domain). Sections 2b and 2c remain open after PR 1. [Approved design](../specs/2026-11-23-venue-email-paid-design.md)

The watcher cleared this slice on 1 December 2026 at 18:05 CET with the changes below. The deployed Stockholm loader always pins one identity and checks its configuration digest. The local rehearsal supplies a binding without a pinned venue identity.

- [ ] **Select the identity at handoff.** In `packages/registration/src/relay-worker.ts`, use the existing join tying verified signing to this venue, organisation, domain and selector. Keep the Connected or Hosted check, freshness limit and Waitron retry flag. Require the stored SES resource name (ARN) to match the saved From domain in the configured account and region and any configured pin. Pass the selected ARN and From address to admission. Missing or invalid evidence uses Waitron.
- [ ] **Carry the identity through delivery.** In `packages/registration/src/mail-attempts.ts`, admit a venue ARN only on a venue claim and check the SES scope, exact From domain and any configured pin. Store it in the existing column. In `smtp-mailer.ts`, check those same properties before sending with the admitted ARN. The Stockholm pilot keeps its existing scope and sending permissions. D102 still owns live delivery qualification.

### Focused checks

- [ ] In `deploy/test-cloud/relay-runtime.test.mjs`, use `openTestRelayRuntime`, `fakeVenueMailProviders` and `runVenueMailSigning` to verify separate test domains in sequence. Configure the fake with the offline SES binding’s account and region so verification saves an ARN and time. Submit box-signed staff mail through composed admission. Give one worker that unpinned binding and reuse `tlsSmtp` to forward accepted raw mail to the disposable Mailpit SMTP port. Check each inbox message’s From and Reply-To and each committed attempt’s exact ARN. Give one venue the other venue’s ARN and check that the handoff chooses Waitron.
- [ ] Add a shared-mode 554 row to `ses-smtp-settlement.test.ts` to exercise the existing Waitron retry. In `mail-attempts.test.ts` and `relay-ses-smtp.test.ts`, check that the admission and SMTP boundaries accept only a matching unpinned venue ARN. The existing feedback store cases cover matching and mismatched feedback identities.
- [ ] Observe each new behavior fail before the change, then pass. Temporarily remove each new identity guard in a disposable copy to verify its check fails. Run the changed files with PostgreSQL where needed, along with these pinned runtime and CLI checks. Run `pnpm typecheck` and `git diff --check`.

```sh
node scripts/test-postgres.mjs exec node --test --test-concurrency=1 deploy/test-cloud/relay-runtime.test.mjs
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test --test-concurrency=1 test/mail-attempts.test.ts test/ses-smtp-settlement.test.ts test/relay-ses-smtp.test.ts test/ses-feedback-store.test.ts
pnpm --dir packages/registration exec node --test --test-name-pattern='the test venue reader|the standalone test venue command refuses' test/ses-feedback-cli.test.ts
node --test deploy/test-cloud/ses-runtime.test.mjs
```

**Size and finish.** About 20–35 added product lines and 100–150 added test and setup lines, plus the update to `docs/backlog.md` and `docs/backlog/venue-email.md`. Allow three hours of active work to an open PR after plan clearance, with two Claude run-it reviews. This qualifies the shared runtime with synthetic mail in the test. The deployed entry point stays pinned to its separately approved single-venue trial. Paid customer mail classes and provider activation remain open.

## PR 2 · Keep the alias through rotation

D677 stays open until a second local slice rotates one venue’s key mid-stream and shows that venue’s published DNS alias and the other venue’s sender keep working. The [existing retire-and-recreate proposal](2026-11-27-paid-venue-email-signing.md#pr-2-list-stale-claims-and-rotate) uses Waitron while the replacement verifies. Bring the temporary change of From address to the owner through the watcher when planning that slice. This covers the remaining key rotation work in [Cloud build plan §2b](2026-11-25-paid-venue-email-cloud.md#2b-show-verified-domain-records).
