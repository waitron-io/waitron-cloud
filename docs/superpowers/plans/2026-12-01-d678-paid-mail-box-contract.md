# D678 · Paid venue email for the box

**Plan for approval.** Lane J D678, dispatched at 21:49 on 1 December, implements [Cloud plan section 3](2026-11-25-paid-venue-email-cloud.md#3-give-the-box-its-contract).
Claude reviews before watcher clearance. Budget three hours to open a PR that leaves main green. Release soon after go-live.

**PR 1.** With **Waitron sends** on, a synthetic Connected box reads consent, pause and sender via signed configuration.
In disposable PostgreSQL and Mailpit with fake signing, invoices, daily reports, hours questions, monthly reminders,
bank-account change, unusable-clock and disk-full fixtures each reach Mailpit once with the advertised sender.
Pass means matching From and Reply-To, accepted status, intact PDF and report, and zero queued bytes.

- #1512 (`44a95f9f7`) and #1513 (`088404731`) supply opt-in, `grant.paid`, typed mail and signed attachments.
  Reuse submit and handoff checks, free-cap bypass and venue allowance in `packages/registration/test/billing-allowance-relay.test.ts`.
- #1547/#1548 cover staff sender selection and rotation in `deploy/test-cloud/relay-runtime.test.mjs`.
  `packages/registration/src/relay-worker.ts:56` and `:202` already pass the paid sender to `packages/registration/src/relay-smtp.ts:72`.
- Add optional `paidMail: {consent, paused, sender}` in `packages/registration/src/installations.ts` to `servicesVersion: 2` replies.
  Keep the existing account HTTP route. After the test gate, signature and lease checks, read only the current,
  unsuperseded box’s venue through the existing grant authority match.
  Keep grant and legacy shapes. `consent` is saved `waitron_mail_paid`. `paused` is consent without an enabled paid grant hint,
  including downgrade and operator stop. Admission still enforces quota.
  `sender` is null unless the paid hint is enabled, then gives the effective From, name and nullable Reply-To.
  From uses the current verified signing match or `relay@example.test` (`packages/registration/src/venue-mail-sender.ts`).
- `storage.disk_full` already has a v2 free `{code}` template. Waitron's `apps/server/src/box-alert-email.ts:403`
  sends it over SMTP. Keep its Cloud shape. `clock.unusable` also uses SMTP on the box and has no Cloud template.
  Recommend a paid v2 `box_alert` with exact `{code}` in `packages/registration/src/relay-payload.ts` and
  bilingual copy in `packages/registration/src/relay-staff-notices.ts`. Keep the 60-second proof window.
- Extend `packages/account-http/test/relay-paid-capture.test.ts`. See checks fail before implementing and rerun them after.
  Check wrong lease, other venue, legacy, and fresh state on replay after stop, downgrade and withdrawal.
  Extend `packages/registration/test/relay-staff-notices.test.ts` for exact facts, paid gating and both languages.
  Use `packages/remote-access/test/fixtures/venue-mail-signing.ts` to compare headers before verification, after it and on loss.
  Extend the existing allowance case to admit a fourth paid send in the same hour with the free cap full.
  Keep the PDF/report checks and reuse proof freshness on the new alert.
- Update `docs/transactional-email-relay-contract.md` and `docs/backlog.md`. Add about 70–110 product and 90–140 test lines.

`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/relay-paid-capture.test.ts`

**Watcher, confirm with Waitron before build.** A1679 (#4711) historically paired 1 MiB PDFs and 1.5 MiB requests.
Confirm limits and which releases to pair. Recommend Cloud worker, API, then the Waitron build that reads `paidMail`.
Confirm test queue/inbox capacity (disposable 10,000,000 bytes/16 MB, shared queue 1,000,000 bytes, Compose/Kubernetes inbox 1 MB).

- `apps/server/src/attendance-email.ts:21` reminds staff of missing in/out times. `apps/server/src/monthly-hours-reminder.ts:98`
  is a month-close review. Confirm attendance covers the queue wording. For distinct prompts, agree trigger, recipients and facts for a later PR.
- Confirm slice 1b can send disk-full without a local write and that a clock alert signed after recovery is useful.
  Waitron's `apps/server/src/paid-email-routing.ts:17` gives saved SMTP priority even with unusable settings.
- Cloud only. Section 4 and bounce pauses need the owner question. No production, provider, live SES, DNS or fiscal changes.
