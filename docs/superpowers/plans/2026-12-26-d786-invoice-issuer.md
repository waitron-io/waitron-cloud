# D786 · The company and logo on an emailed invoice

## Reuse search

`rg` in both repositories’ code, tests and docs for `invoice`, `privacy`, `logo`, `attachment`.
Use Waitron’s `letterhead.legalName` (`packages/orders-sales/src/receipt-facts.ts:716–739`).
Cloud’s current account name could differ on an old invoice. Extend the PDF transfer
(`cloud-email.ts:654–689`, `relay-payload.ts:345–351`). Keep registration’s queue (`relay-messages.ts:116–117`).

**Current design**

- Waitron `DESIGN.md:3999–4002`, A2357 `receipt-light`, `receipt-dark`, `copy-light`, `copy-dark`
  (owner, 24 Dec 2026 13:02). Patterns → Emails, lines 1683–1701 (box approved 16:34 that day).
  Keep Formats → Money and the mail app’s PDF display.

**Pieces used**

- Waitron `apps/server/src/invoice-mail.ts:93` and `mail-brand.ts:17–39` select and prepare the PDF’s logo.
- Cloud `relay-paid-templates.ts:62–85` keeps the wording and amount. Waitron’s
  `packages/ui-core/src/email.ts` draws the logo, sender, title, copy badge, total, order link and notice.

## 1. Cloud accepts both optional fields first

**Test first.** In `relay-staff-notices.test.ts`, check English and Spanish in HTML and plain text.
Keep “La Buena” as sender. Start the privacy sentence with “Charcutería La Buena SL” in both.
Check the inline image, old wording without the fields and no notice on simplified receipts.
In `relay-messages.test.ts` accept either field independently. Reject unmatched, altered,
oversized or non-PNG images before charging. Watch valid new requests fail first.

For version 2 invoices only, use nonblank `facts.privacy.issuerName` in the notice alone,
defaulting to `displayName`. Accept base64 `logo` beside `attachment` in either order.
Check the signed `logo` length and SHA-256 checksum like the PDF. Cap the PNG at 98,304 bytes
and 448 × 72 pixels. Show it at half size (maximum 224 × 36), inline as `logo@waitron` with
empty alternative text. Rerun both files. Inspect Mailpit in both languages and themes at
390 and 1280 px. With pictures blocked, expect no gap above the name and a fully readable notice.
After Lane P passes and checks go green, notify the watcher for Cloud.

Land-check:
product: 45-85
tests: 55-105
files:
- docs/superpowers/plans/2026-12-26-d786-invoice-issuer.md
- docs/transactional-email-relay-contract.md
- docs/backlog.md
- packages/account-http/src/relay-messages.ts
- packages/account-http/test/relay-messages.test.ts
- packages/registration/src/relay-payload.ts
- packages/registration/src/relay-paid-templates.ts
- packages/registration/src/relay-smtp.ts
- packages/registration/test/relay-staff-notices.test.ts

## 2. Waitron sends them once Cloud accepts them

**Test first.** In `invoice-email.test.ts` change the current company and trading name.
Expect a copy to carry the original issuer and local mail’s PNG. In `cloud-email.test.ts`
expect signed checksums, separate image bytes and an unchanged 1 MiB PDF. Watch both fail.

Send the name only with a notice. Send the prepared logo even without a notice.
Omit it if unreadable or too large for the image, signed body (4,096 bytes) or request
(1,572,864 bytes). Leave local mail and fiscal records alone. Update all five appearance
guides. Rerun both files. File the landing request for the owner through the gate.

Land-check:
product: 15-35
tests: 30-65
files:
- apps/server/src/invoice-email.ts
- apps/server/src/invoice-email.test.ts
- apps/server/src/cloud-email.ts
- apps/server/src/cloud-email.test.ts
- apps/server/src/guide/en/appearance.md
- apps/server/src/guide/es/appearance.md
- apps/server/src/guide/ca/appearance.md
- apps/server/src/guide/ca-ES-valencia/appearance.md
- apps/server/src/guide/gl/appearance.md
