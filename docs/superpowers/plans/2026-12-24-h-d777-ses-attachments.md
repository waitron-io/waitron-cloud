# D777 Keep invoice and receipt PDFs in Cloud email

## Reuse search

I traced both callers of `createSmtpDelivery` in `packages/registration/src` at `3754aac`.
`relay-payload.ts:300–306` checks the PDF bytes. `relay-smtp.ts:13–41,109–116` already
defines `RelayTemplate` and sends its optional attachments locally. The Amazon SES sender
passes the same template through (`relay-ses-smtp.ts:28–30`). The shared mailer omits
attachments at `smtp-mailer.ts:81–83` and also serves account mail at lines 97–109.

Lane H’s local probe on `3754aac` used `createSesRelaySender` with `tlsSmtp`. The server
accepted an F1 invoice without a link and an F2 receipt with an order link. Each template had
one PDF and each received message had none. As designed, `dailyReportTotals` delivered
the verified download link without an attachment.

## D777 finish line

The local server receives exactly one unchanged PDF per invoice or receipt through the
SES sender. Order links survive. Daily reports keep their totals and verified dated link
with no file. No new report format, dependency, AWS access, real email or rollout.

## Files and checks

- [ ] **Red.** In `test/relay-ses-smtp.test.ts` add “SES keeps invoice and receipt PDFs
  and the daily report link”. Reuse `invoice` and `dailyReportTotals` from
  `test/fixtures/paid-relay.ts`. Send through the same local setup as the probe.
  Check each accepted message in `smtp.captured`. Require exactly one attachment for plain F1, corrective R1 and linked F2.
  Use a 2 KiB synthetic PDF with every byte value. Join wrapped attachment lines before decoding.
  Assert the F2 link survives (https://cafe.example.test/_order/o/abcdefghijklmnop).
  The daily report contract specifies no file (docs/transactional-email-relay-contract.md:530).
  Run the command below and confirm the count fails with zero PDFs received.
- [ ] **Fix.** Export `RelayTemplate` from `src/relay-smtp.ts`. In `src/smtp-mailer.ts`
  use `RelayTemplate & {replyTo?: string}` for the renderer’s result. Pass only the
  validated attachment buffers, filenames and content types to Nodemailer. Keep reply
  addresses unchanged and file and URL access disabled.
- [ ] **Green.** Run the same command again. Decode each received PDF and compare its
  bytes, filename and `application/pdf` type with the fixture. Check the links and
  report totals above. Record the local result and outstanding live checks (Amazon acceptance up to the 1 MiB limit and display in mail apps) in `docs/backlog.md`.

`pnpm --dir packages/registration exec node --test test/relay-ses-smtp.test.ts`

**Size.** Five files, about 5 product lines and 45 test lines added.

Land-check:
product: 4-8
tests: 30-60
files:
- docs/backlog.md
- docs/superpowers/plans/2026-12-24-h-d777-ses-attachments.md
- packages/registration/src/relay-smtp.ts
- packages/registration/src/smtp-mailer.ts
- packages/registration/test/relay-ses-smtp.test.ts
