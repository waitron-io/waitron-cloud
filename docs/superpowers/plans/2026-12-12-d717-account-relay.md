# D717 account email relay implementation plan

Waitron can submit an invitation code, password reset code, PIN recovery code and a
notice naming the manager who changed a staff member’s PIN. Cloud sends all four through
its existing free staff relay. Waitron owns issuing and redeeming codes and the cutover.

The contract comes from Lane D’s 12 December 09:18 CET handoff and the Mail cutover
section of the [Waitron plan](https://github.com/clintongormley/waitron/blob/b5096be6a9002cf994439ecf08f76a3b0fcb4c10/docs/superpowers/plans/2026-12-11-d-a2010-account-section.md#mail-cutover).
For the copy below, reuse the existing bilingual email layouts, localized date and time
formatters, and escaped staff notice HTML.

1. In `packages/registration/test/relay-staff-notices.test.ts`, test the four payloads,
   the free path, and both languages. Check a leading zero, local dates, distinct PIN
   recovery copy and no action links. Reject missing or malformed codes and facts,
   `purpose` on invitations and legacy reset tokens, unknown purposes, mixed tokens
   and codes, `codeExpiresAt` on the new forms, and supplied links, subject, body,
   attachments and paid retry. Reject a manager notice without a name or carrying a
   code or PIN, and a regular security change carrying an editor name. Run
   `pnpm --dir packages/registration exec node --test test/relay-staff-notices.test.ts`
   and observe the expected failures. Before editing the relay, add and run the
   signed PIN recovery case in `packages/registration/test/relay-worker.test.ts`.
   Reuse its PostgreSQL and loopback SMTP fixture with `token: undefined` on submit.
2. In `packages/registration/src/relay-payload.ts`, reuse the exact-field and envelope
   checks. Version 1 accepts `invitation` and `password_reset` with six ASCII digits in
   `code`. Only `password_reset` also accepts `purpose: "pin_recovery"` with `code`.
   Keep the token and email-change forms. Add a separate fact type and validation branch
   for `security_change` with exactly `change: "pin_changed_by_manager"`, `editorName`
   and `at`, using the existing name and timestamp checks. Keep the two-field list of
   security changes for the existing cases.
3. In `packages/registration/src/relay-smtp.ts`, skip link construction for the code
   forms and reuse the expiry formatter with `expiresAt`. Keep the invitation and reset
   subjects and use `Code: {code}` / `Código: {code}`. For PIN recovery use “Reset your
   Waitron PIN” / “Restablece tu PIN de Waitron” and `PIN recovery code: {code}` /
   `Código de recuperación del PIN: {code}`. Add the named PIN notice branch in
   `packages/registration/src/relay-staff-notices.ts`. Use “Your Waitron PIN was changed” /
   “Se cambió tu PIN de Waitron”, with “{editorName} has changed your PIN at {venue} on {at}.” /
   “{editorName} ha cambiado tu PIN en {venue} el {at}.” The watcher cleared this wording on 12 December at 09:37 CET.
4. Re-run the template file and `pnpm typecheck`. On the test box use
   `scripts/test-postgres.mjs` for the worker cases covering signed PIN recovery delivery,
   legacy templates and expired work. Check that the signed code queues with its deadline,
   reaches the capture inbox, and is refused when submitted past its deadline. Update
   `docs/transactional-email-relay-contract.md` and the venue email entry in
   `docs/backlog.md`, then check the diff and documentation.

Reuse the existing grant, encrypted queue and deadline code and stored classes. The PR
covers Cloud delivery only. Expected additions are around 65 product lines and 100 test
lines. Use local synthetic recipients for delivery checks.
