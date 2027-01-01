# D849 · Pay the first month at Start

## Reuse search

`rg 'trial ends|first month|next_step' apps packages docs` found the zero quote and choice in `billing-account.ts:257–264,340–349`. Extend its first bill, Stop and Refresh (98–183,363–385), `billing-method-providers.ts:265–277` and `billing-sandbox-payment.ts:156–178`.

## Current design

[D825](2026-12-30-d825-billing.md) 05–08c, 09–10d, 13h (30 Dec 2026), [Billing §§4,6](../specs/2026-10-29-cloud-billing-design.md) (29 Oct 2026). Owner 31 Dec 11:40 “we'd charge the actual amount”. Keep 05b, 06 and 08 per watcher 31 Dec 20:24.

## Pieces used

`screens.ts:161` title, `app.ts:958` verification, `billing-card.ts:17` frame, `billing-controller.ts:68` debit return, `dates.ts:15` dates, `billing-screen.ts:16–198` money, cards, rows, status, fields, actions, errors and Stop.

## Start at 390 and 1280 · same words, wrap on phones

| English | Español |
|---|---|
| Move to the paid plan · Casa Sol · Connected | Pasar al plan de pago · Casa Sol · Connected |
| Payment method · Step 1 of 2 · How do you want to pay each month? · Card / Direct debit | Método de pago · Paso 1 de 2 · ¿Cómo quieres pagar cada mes? · Tarjeta / Domiciliación |
| For direct debit, you give your IBAN to Stripe, which takes the payments for us, and come back here. | Para la domiciliación, introduces tu IBAN en la página de Stripe, que cobra por nosotros, y vuelves aquí. |
| Tax details · Step 2 of 2 · For our invoices to your business. | Datos fiscales · Paso 2 de 2 · Para nuestras facturas a tu negocio. |
| Legal business name · Billing address · Tax number · Without ES at the start | Nombre legal del negocio · Dirección de facturación · Número fiscal · Sin ES delante |
| Back · Pay €12.10 and start | Volver · Pagar 12,10 € y empezar |

## Two steps, one month

Keep identity checks, zero card setup with its bank check, or debit approval in step 1. Step 2 saves tax details and charges the verified method once. Use billingPay for both. Card success uses billingTook and billingDone even during trial.

Quote and lock the same owner, venue, method, price, coverage and bill for `trial.endsOn` through renewal eve (`billing-payments.ts:45–49,88`). Keep free days. Keep billingChoose for a covered sibling. Future extensions must respect paid dates.

**Bank.** Set checkout redirect_url to Billing and send credentials_on_file with initiator customer on processing. Start/Refresh may return the pending venue’s bank step. Check mechanism, method, URL and payload at both ends. Allow form submission only to the named test hosts under the test portal header. Record missing real bank addresses in the backlog. Intercept locally (`billing-steps-browser.test.ts:13`). Real customer flag and challenge format unverified. Close rechecks same venue and attempt. “Payment pending. · Confirm payment · Refresh” / “Pago pendiente. · Confirmar pago · Actualizar”. Reopen same challenge when available. No Stop or retry while card pending.

**Failure or expiry.** Use billingNotPaid. Keep details and method. Retry same bill. During trial restore Registered without lapse, choice or provisional debit service before `billing-store.ts:222` can defer cancellation. After trial keep existing refusal handling.

**Stop** (watcher 31 Dec 20:14 applying 29 Oct §6). Include future cover. Use billingStopPaid before Stop and billingStopping after it. Keep free days and paid month, no refund. Keep reverses Stop free. “Payment sent” / “Pago enviado” continues service past trial pending debit. Use `billingStopDebit` (D825:201), preserving free days on refusal.

## Checks

Fail first, local substitutes only. Payments off. No SumUp or Stripe calls, renewals, invoices or deployment. Update README:1196 and date §4. Join D846 and #1909. Lane P reads both languages, themes and widths before push. Show owner Start and Stop together before landing.

- Store · `billing-payments.test.ts` month boundaries, no repeat.
- HTTP · `billing-method-client.test.ts` zero then customer charge body and challenge. Test the form under the real header in portal.test.ts and the browser. `billing-start.test.ts` replace choice-only checks, retain ownership, races, repricing, lost reply, siblings, both refusals before/after expiry, retry and Stop/Keep. Retain payments-off checks.
- Portal · `billing-start.test.ts` validation. `billing-steps-browser.test.ts` both methods, close, reopen and retry. `billing-paid-browser.test.ts` paid and pending words.

Land-check:
product: 190-290
tests: 250-420
files:
- apps/portal/src/billing-*.ts
- apps/portal/src/locale.ts
- apps/portal/test/billing-*.test.ts
- packages/account-http/src/billing-*.ts
- packages/account-http/test/billing-*.ts
- packages/account-http/src/portal.ts
- packages/account-http/test/portal.test.ts
- packages/account-http/README.md
- packages/registration/src/billing-*.ts
- packages/registration/test/billing-payments.test.ts
- docs/backlog.md
- docs/backlog/billing.md
- docs/superpowers/specs/2026-10-29-cloud-billing-design.md
- docs/superpowers/plans/2026-12-31-d849-start-payment.md
