# D786 · The company and logo on an emailed invoice

## Reuse search

`rg` in both repositories’ code, tests and docs for `invoice`, `privacy`, `logo`, `attachment`.
Use Waitron’s `letterhead.legalName` (`packages/orders-sales/src/receipt-facts.ts:716–739`).
That is the saved issuer’s venueName, falling back to the document issuer, as in invoice-email.ts:58. Extend the PDF transfer
(`cloud-email.ts:654–689`, `relay-payload.ts:345–351`). Keep registration’s queue (`relay-messages.ts:116–117`).

**Current design**

- Waitron `DESIGN.md:3999–4002`, A2357 `receipt-light`, `receipt-dark`, `copy-light`, `copy-dark`
  (owner, 24 Dec 2026 13:02, “Yes, build it (Recommended)”). Patterns → Emails, lines 1683–1701 (box approved 16:34 that day).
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
oversized or wrong-signature images before charging. Watch valid new requests fail first.

Extend the paid grant like collectionMail with invoiceBranding: true. Pin both grant replies
in installations and billing-allowance-relay. Only invoice notices use facts.privacy.issuerName.
Reject blank names and those failing validRelayDisplayName. Use displayName when absent.
Accept only PDF attachment plus optional base64 logo in either order. Extend the HTTP size check
and RelayDetached. Check signed logo length and SHA-256 like the PDF on submit, replay and handoff.
Check PNG signature and IHDR dimensions (2–448 × 2–72), without decoding. Cap at 98,304 bytes.
Document the queue cost and test both maxima (1,529,176 base64 bytes before envelope).
Check relay-ses-smtp and relay-worker, including inline cid logo@waitron at half size rounded down,
empty alternative text and intact PDF. Rerun changed suites. Inspect Mailpit HTML in Chromium
in both languages and themes at 390 and 1280 px. Block image requests and compare with local
mail for no gap, visible sender and readable notice. After Lane P and CI pass, notify the watcher.

Land-check:
product: 55-105
tests: 65-130
files:
- docs/superpowers/plans/2026-12-26-d786-invoice-issuer.md
- docs/transactional-email-relay-contract.md
- packages/registration/src/relay-grants.ts
- packages/registration/test/installations.test.ts
- packages/registration/test/billing-allowance-relay.test.ts
- packages/registration/test/relay-ses-smtp.test.ts
- packages/registration/test/relay-worker.test.ts
- packages/registration/test/fixtures/paid-relay.ts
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

Test that cloud-email omits both fields unless the grant advertises invoiceBranding.
Send the original name only with a notice. Send the prepared logo independently. Drop the logo
first for size (image, 4,096 signed bytes or 1,572,864 request bytes) or unreadable image.
For an invalid or still oversized name keep the old request so the PDF goes through. Test these limits.
Leave local mail and fiscal records alone. Extend the own-server logo sentence in all five
appearance guides to cover supporting Cloud servers. Rerun both suites and file with the gate.

Land-check:
product: 25-50
tests: 40-85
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
