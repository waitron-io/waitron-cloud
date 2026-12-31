# D849 · Pay the first month at Start · feat/g-d849-start-payment

## Reuse search

- Searched `apps packages docs` for “first month”, “trial ends” and `next_step`. Replace the trial’s zero quote and saved choice (`billing-account.ts:257–264,340–349`). Extend first bill, Stop/Keep and Refresh (98–183,363–385). Keep duplicate protection (`billing-store.ts:288–300`).
- Extend `billing-method-providers.ts:196–201,265–277` and `billing-sandbox-payment.ts:70–96,122–163` to pass the bank step to the portal. The earlier test had no customer present (`docs/billing-provider-test.md:63–66`).

## Current design · 31 December 2026

- [D825-2](2026-12-30-d825-billing.md) 05–08c, 09–10d, corrected 13h (lines 10,174,201–209, owner approved the payments-off design 30 December). [Billing §§4,6](../specs/2026-10-29-cloud-billing-design.md) (lines 3–9,144–147,276–305, approved 29 October).
- Owner, D849 brief, 31 December 11:40 — “we'd charge the actual amount”. **Words and layout proposed.** Keep the last-week offer (`billing-controller.ts:41–46`).

## Pieces used

- `screens.ts:161` title, `app.ts:958` verification, `billing-card.ts:17–31` card form, `billing-controller.ts:68–86` debit return, `dates.ts:15` UTC dates.
- `billing-screen.ts:16–26,38–69,101–128,156–198` euros, Refresh, cards, rows, Stop question, status dot, fields, buttons and focused error.

## Start · exact words at 390 and 1280

Same order, wrap on phones. Keep fields and card consent (`locale.ts:128–133,727–732`). Example total includes VAT. Show it once.

| | English | Español |
|---|---|---|
| Heading | Move to the paid plan · Casa Sol · Connected | Pasar al plan de pago · Casa Sol · Connected |
| Both | Tax details · Step 2 of 2 | Datos fiscales · Paso 2 de 2 |
| Both | Your first paid month starts on 8 Jan 2027. | El primer mes de pago empieza el 8 ene 2027. |
| Card | Your bank may ask you to confirm the payment. **Back** · **Pay €12.10 now** | Tu banco puede pedirte que confirmes el pago. **Volver** · **Pagar 12,10 € ahora** |
| Direct debit | We’ll send the debit to your bank today. **Back** · **Pay €12.10 by direct debit** | Hoy enviaremos el recibo a tu banco. **Volver** · **Domiciliar 12,10 €** |

## One press, one month

Move the card form above the final buttons. One press saves tax details, saves and verifies a new SumUp card at zero, then immediately charges the total. Mark the charge as initiated by the customer. Skip setup for saved cards. Submit a verified debit once. Show “Payment sent” / “Pago enviado” while processing.

Recheck owner, venue, method, dates and total under the business lock. Bill from `trial.endsOn` through the day before renewal (`billing-calendar.ts:28`, `billing-payments.ts:45–49,85–89`). Preserve free days and shared part-months. Show “Paid until 7 Feb 2027” / “Pagado hasta el 7 feb 2027” only after confirmation.

**Bank page closed** — reread that attempt. Show “Payment pending.” / “Pago pendiente.” with Refresh until resolved. Never retry automatically. **Charge refused** — keep the saved method, tax details and trial. Show “The payment did not go through.” / “El pago no se ha realizado.” Allow retry on the same bill. Unknown errors use `locale.ts:571,1170`.

**Stop during trial** — proposed to the watcher, pending an answer. Apply §6’s advance payment rule (301–305) to month one. No refund because service runs through the paid month. Show its last day. Keep undoes Stop without charging. A sent debit stays pending. Refusal preserves the trial. Clear only unbilled choices immediately (D825:203).

## Checks and limits

After watcher clearance, fail first with local substitutes. Payments off. No SumUp or Stripe calls, renewals, invoices or deployment.

- **Store** · `billing-payments.test.ts` month ends, no repeat at trial end.
- **HTTP** · `billing-method-client.test.ts` zero then customer charge, bank confirmation. `billing-start.test.ts:54–94` replace choice-only expectations, retain owner checks. Cover races, stale totals, lost replies, debit outcomes, Stop/Keep and shared months. Retain `billing-payments-off.test.ts`.
- **Portal** · `billing-start.test.ts` reply validation. `billing-steps-browser.test.ts:391–436` both methods, close, refusal, retry and reload.

Whoever lands second joins D849, D846 and Cloud #1909. Lane P reads English and Spanish pictures in light and dark at both widths before push. Owner sees Start words before landing. After green CI write `READY TO LAND (Cloud)` in questions.md. Watcher lands.

Land-check:
product: 220-390
tests: 260-460
files:
- apps/portal/src/billing-*.ts
- apps/portal/src/locale.ts
- apps/portal/test/billing-*.test.ts
- packages/account-http/src/billing-*.ts
- packages/account-http/test/billing-*.ts
- packages/account-http/README.md
- packages/registration/src/billing-*.ts
- packages/registration/test/billing-payments.test.ts
- docs/backlog.md
- docs/backlog/billing.md
- docs/superpowers/specs/2026-10-29-cloud-billing-design.md
- docs/superpowers/plans/2026-12-31-d849-start-payment.md
