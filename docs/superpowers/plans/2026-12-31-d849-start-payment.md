# D849 · Pay the first month at Start

## Reuse search

`rg 'trial ends|first month|next_step' apps packages docs` found the zero quote and choice in `billing-account.ts:257–264,340–349`. Extend its first bill, Stop and Refresh (98–183,363–385), `billing-method-providers.ts:265–277` and `billing-sandbox-payment.ts:156–178`.

## Current design

[D825](2026-12-30-d825-billing.md) 05–08c, 09–10d, 13h (30 Dec 2026), [Billing §§4,6](../specs/2026-10-29-cloud-billing-design.md) (29 Oct 2026). Owner 31 Dec 11:40 “we'd charge the actual amount”. Proposed last-week offer below.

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
| Your first month runs from 8 Jan to 7 Feb 2027. You pay monthly. | Tu primer mes va del 8 ene al 7 feb 2027. Pagas cada mes. |
| Turn on “Save for future payments”, so that we can take the payment each month. | Activa «Guardar para pagos futuros» para que podamos cobrar el pago de cada mes. |
| Your bank may ask you to confirm the card and the payment separately. **Back · Pay €12.10 now** | Tu banco puede pedirte que confirmes la tarjeta y el pago por separado. **Volver · Pagar 12,10 € ahora** |
| We’ll send the debit to your bank today. **Back · Pay €12.10 by direct debit** | Hoy enviaremos el recibo a tu banco. **Volver · Domiciliar 12,10 €** |

## One press, one month

Keep identity checks and debit approval in step 1. Show only the chosen ending. Step 2 saves tax details, verifies a new card at zero (form and consent here only), then charges as customer-initiated. Skip setup for saved cards. Submit verified debits once.

Quote and lock the same owner, venue, method, price, coverage and bill for `trial.endsOn` through renewal eve (`billing-payments.ts:45–49,88`). Keep free days. Covered sibling gets “Nothing to pay today. Start paid plan” / “Hoy no pagas nada. Iniciar plan de pago”. Future extensions must respect paid dates.

**Bank.** Start/Refresh may return pending venue’s `bankStep: {mechanism:'iframe',url}`. Validate both ends against `portal.ts:10` HTTPS hosts. Intercept locally (`billing-steps-browser.test.ts:13`). Real customer flag and challenge format unverified. Close rechecks same venue and attempt. “Payment pending. · Confirm payment · Refresh” / “Pago pendiente. · Confirmar pago · Actualizar”. Reopen same challenge when available. No Stop or retry while card pending.

**Failure or expiry.** “The payment did not go through.” / “El pago no se ha realizado.” Keep details and method. Retry same bill. During trial restore Registered without lapse, choice or provisional debit service before `billing-store.ts:222` can defer cancellation. After trial keep existing refusal handling.

**Stop** (watcher 31 Dec 20:14 applying 29 Oct §6). Include future cover. “Paid until 7 Feb 2027” / “Pagado hasta el 7 feb 2027”. Before confirmation and after Stop show “Your plan ends on 7 Feb 2027.” / “Tu plan termina el 7 feb 2027.” Keep free days and paid month, no refund. Keep reverses Stop free. “Payment sent” / “Pago enviado” continues service past trial pending debit. Use `billingStopDebit` (D825:201), preserving free days on refusal.

## Checks

Fail first, local substitutes only. Payments off. No SumUp or Stripe calls, renewals, invoices or deployment. Update README:1196 and date §4. Join D846 and #1909. Lane P reads both languages, themes and widths before push. Show owner Start and Stop together before landing.

- Store · `billing-payments.test.ts` month boundaries, no repeat.
- HTTP · `billing-method-client.test.ts` zero then customer charge and challenge. `billing-start.test.ts` replace choice-only checks, retain ownership, races, repricing, lost reply, siblings, both refusals before/after expiry, retry and Stop/Keep. Retain payments-off checks.
- Portal · `billing-start.test.ts` validation. `billing-steps-browser.test.ts` both methods, close, reopen and retry. `billing-paid-browser.test.ts` paid and pending words.

Land-check:
product: 300-500
tests: 350-600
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
