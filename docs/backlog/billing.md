# Subscriptions and billing

**Billing — DESIGNED AND APPROVED (2026-10-29).** The
[design](../superpowers/specs/2026-10-29-cloud-billing-design.md) sets three levels
(registered, connected, hosted), trials, SumUp cards and Stripe direct debit, failed
payments, emergency hosting by a venue manager, and Cloud's own Veri\*Factu invoices; the
[build plan](../superpowers/plans/2026-10-29-cloud-billing.md) orders ten slices. Slices B
(rules), C (country-local store), D (per-venue levels), E (allowances and signed traffic,
test/UTC use only) and J (the box's billing view) are built, and slice A's
[sandbox receipt](../billing-provider-test.md) exists. Enforcement, production allowance sizes
and provider credentials stay off. The two Connected trial reminders reached the private
Test Cloud inbox in a local rehearsal. Open:

- Before offering real practice venues a trial, plan or [promotion](spain-pilot.md),
  make Go live settle any uncharged practice billing link automatically when the
  company changes. Keep the original company’s billing history with it (A2581).
- Keep live Cloud backups off until Billing applies Connected downgrades at renewal and Hosted lapses after retries (A2330).
- **Automatic renewals.** Add automatic joining, the one-time trial extension and collection at trial end.
  Before live charging, test collection at the next renewal for every venue that joined
  during a paid month, including one whose first bill was refused.
  Include scheduled retries, hosted-day totals, automatic endings, Pay and Keep when payment is due.
  Refuse Pay on a shared bill containing a stopped venue until the bill is corrected.
  [Local renewal tests](../superpowers/plans/2026-12-29-g-d810-renewal.md) call Billing directly.
  Before rollout, automate the changes, settle pending debits and restore access after exit.
  On a shared bill, a Hosted retry must exclude the stopped Connected month. The restaurant
  owes nothing for that month (§6 of the design).
  Before switching on automatic processing, show the operator which restaurant and renewal need attention.
  Confirm pending payments, record missing results, settle refunds without a replacement payment,
  reconcile changed levels against the bill and retry a blocked lapse when the trial ends.
  Distinguish an empty bill from a duplicate before retrying.
  - Give a returning restaurant its download time even when an earlier exit has expired.
  - Recalculate the end of service if a trial starts or changes after exit.
  - Keep unpaid Hosted days off a neighbour’s bill until the stopped restaurant returns.
  - Agree how the box distinguishes a cancellation from a lapse while a trial survives.
- Prices and allowance sizes wait for measurement (the design's §11), except the separately
  decided [SMS figures](../superpowers/specs/2026-11-07-cloud-venue-sms-gateway-design.md). The
  owner approved its per-venue design on 9 November 2026; sender/privacy/delivery
  qualification and implementation remain open, and booking messages are outside it.
- Billing cannot go live before the Waitron company exists to issue invoices, and that
  billing software needs its own declaración responsable.
- Remote-access traffic limits per level ([D733](../backlog.md#remote-access-traffic-limits-per-level-d733)).
- Joint Waitron qualification of the billing view; pre-connection public prices and the
  production billing calendar keep the owner questions raised by lane B.
- Live-account enablement, production settlement timing and the live saved-card rate. The
  reported SumUp sandbox fee was €0.25 on €10.
- Provider accounts, clock-drift and calendar qualification, live recovery, trial extension
  and conversion, lapse and resubscription, and production collection, invoices and deployment.
  An unconfirmed spent call keeps later
  trial evidence incomplete; it is never replayed to manufacture confirmation. A production
  gateway's traffic is unqualified, and stored hosted paid-period dates are bounding
  summaries: later billing views must use the exact hosted-day allocations.
- A1188's agreed values ([part 1](../waitron-integration-contract.md#emergency-hosting-display-and-code-proposed-d568),
  [part 3](../waitron-integration-contract.md#agreed-part-3-values-15-november-2026),
  [part 4](../waitron-integration-contract.md#agreed-part-4-confirmation-18-november-2026) and
  the [TOTP purpose keys](../waitron-integration-contract.md#totp-purpose-key-input-amendment-17-november-2026))
  are contracts for a future build, not owner design approval or permission to build hosted
  runtime. The endpoints wait for P6's locked placement, stored copy operation, restricted
  copy authority, capped lease, D568 eligibility and shared signing actions. Hosted
  enrolment must name the node-record writer; environment-backed settings with null file
  digests need a compatibility design.
- The venue service proof still reaches its 330-second limit at 1.5 CPUs, and a bound
  verifier cleanup refusal and registry failures
  [remain unexplained](../backlog.md#ci-and-test-failures-without-a-known-cause).

## Portal pages and test payments

Service catalogue, checkout, invoicing, permitted
services, usage accounting, trials, failed payment and cancellation. Item 3 of
[launch platform work](../backlog.md#launch-platform-work-in-priority-order); designed in
[the billing design](../superpowers/specs/2026-10-29-cloud-billing-design.md).
Listed test accounts can start a Connected trial and see its price when published.
The [test routes](../../packages/account-http/README.md#test-tax-details) still accept
tax details and payment setup under their respective settings. The local
[portal tests](../../apps/portal/test/billing-steps-browser.test.ts) use simulated providers.
They cover starting a plan during the last free week and after the trial, returning from
direct debit setup and changing the payment method on a chosen plan. The [tax tests](../../apps/portal/test/billing-tax-details-browser.test.ts)
cover editing the business’s details. When opening the paid page, update both reminder emails and check that
signing in from either link opens the right venue for an owner with two venues.
The [sandbox receipt](../billing-provider-test.md#local-sumup-save-card-switch-20-november-2026)
describes the earlier page.
The [supplier inventory](../cloud-data-processing-register.md#trace-the-current-payment-test-paths)
records SumUp card and Stripe SEPA test paths; both suppliers and their live country
flows remain unqualified. The test tax-details save checks Spanish tax numbers.
The [zero-value setup check](../billing-provider-test.md) in the SumUp sandbox awaits owner clearance.
The local [Start tests](../../packages/account-http/test/billing-start.test.ts) use a provider substitute.
The [portal tests](../../apps/portal/test/billing-steps-browser.test.ts) cover clearing a trial choice
and cancelling and keeping a plan during the first debit or a paid month, including a shared month.
Opening the paid page to customers, automatic collection after the trial, Keep with a payment due,
account closure, hosting enrolment,
supplier qualification and production billing remain open. Before automatic charging
starts, update the **Remove** confirmation to explain that you stop charges by
cancelling the plan in Billing before removing the venue.

The **Remove** confirmation tells the owner about charges by a rule in
`packages/account-http/src/venue-overview.ts`: a paid plan that is neither cancelled nor lapsed,
or an active trial at a business with a payment method when the owner chose the plan for that venue
or the business pays for another venue. It never counts a venue in Preparation.
In the local [Start tests](../../packages/account-http/test/billing-start.test.ts), you can pay
during a trial. Automatic collection at trial end remains open. Keep the removal warning
in step with automatic collection so you know about charges before removing a venue. Two cases to settle then: a second venue on trial when the first one starts to pay,
and a choice left over from an earlier trial.

## Before live charging

Keep live card payments off. The portal’s [form policy](../../packages/account-http/src/portal.ts)
does not list real banks’ confirmation addresses. The test form follows the
[documented 202 response](https://developer.sumup.com/api/checkouts/process)
as reported by the watcher on 31 December at 21:08. A real response and bank
return still need checking. Check whether SumUp repeats the bank step when
you close the window. Without it you can only refresh until the payment ends.

Before live charging, implement [scheduled deletion](data-protection.md)
and check that a returning venue can start again after deletion.
When plans take effect, the customer gateway must use one shared check to require an active trial or paid plan for guest menus, online ordering and booking.

## Remote-access traffic limits (D733)

The [decision](../backlog.md#remote-access-traffic-limits-per-level-d733) is in the index.

Amazon bills every byte that leaves its network: replies to guests and staff, and requests
forwarded down the WireGuard link to the box ($0.09 per GB in Spain for the first 10 TB a
month; incoming bytes are free). A bot the public challenge stops costs only the challenge
page, but staff passthrough traffic is not inspected.

What stops at the limit may be public pages, staff access, or both.
