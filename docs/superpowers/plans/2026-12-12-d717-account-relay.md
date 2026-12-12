# D717 account email relay implementation plan

Waitron can submit an invitation code, password reset code, PIN recovery code and a
notice naming the manager who changed a staff member’s PIN. Cloud sends all four through
its existing free staff relay. Waitron owns issuing and redeeming codes and the cutover.

The contract comes from Lane D’s 12 December 09:18 CET handoff and the Mail cutover
section of the [Waitron plan](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/plans/2026-12-11-d-a2010-account-section.md#mail-cutover).
For the email copy, use the handoff’s wording and the existing bilingual templates.
Reuse the relay’s localized date and time formatting and its escaped staff notice HTML.

1. In `packages/registration/test/relay-staff-notices.test.ts`, add cases for the four
   exact payloads, the free path, and English and Spanish templates. Check a leading zero,
   the local expiry, distinct PIN recovery copy, no action links, and the manager’s name
   and local notice time. Check malformed codes and facts, mixed tokens and codes, an
   unknown purpose, caller-supplied content, attachments and paid retry. Run
   `pnpm --dir packages/registration exec node --test test/relay-staff-notices.test.ts`
   and observe the expected failures before editing the relay. Add the signed PIN recovery
   delivery case in `packages/registration/test/relay-worker.test.ts` and see admission
   fail on the test box. Reuse its PostgreSQL and loopback SMTP fixture.
2. In `packages/registration/src/relay-payload.ts`, reuse the exact-field and envelope
   checks. Version 1 accepts `invitation` and `password_reset` with six ASCII digits in
   `code`. Only `password_reset` also accepts `purpose: "pin_recovery"` with `code`.
   Version 2 accepts `security_change` with exactly `change: "pin_changed_by_manager"`,
   `editorName` and `at` in `facts`, using the existing name and timestamp checks.
   Keep the existing token and email-change forms.
3. In `packages/registration/src/relay-smtp.ts`, render the code forms without URLs
   and format `expiresAt` in the supplied language and zone. Keep the manager notice
   copy in the existing renderer in `packages/registration/src/relay-staff-notices.ts`
   so that it uses the same notice date and escaped HTML path as other notices.
4. Re-run the template file and `pnpm typecheck`. On the test box run the new signed
   delivery case and the existing legacy-template and expired-work cases from
   `test/relay-worker.test.ts` via `scripts/test-postgres.mjs`. Check that the signed
   code queues with its deadline and reaches the capture inbox. Update
   `docs/transactional-email-relay-contract.md` and the venue email entry in
   `docs/backlog.md`, then check the diff and documentation.

Reuse the existing grant, encrypted queue and deadline code and stored classes. The PR
covers Cloud delivery only. Expected additions are around 65 product lines and 100 test
lines. Use local synthetic recipients for delivery checks.
