# Free services for open-source Waitron

Provide address lookup and transactional email delivery to open-source Waitron users
with a Cloud login, without requiring a paid subscription. Keep setup self-service.
These services should make ordinary account and address tasks easier even when a
venue does not subscribe to remote access or backups.

- **Address lookup.** Offer free geographic address lookup and completion to help
  fill out addresses correctly. The [2026-09-30 scope note](../address-lookup-scope.md)
  compares provider terms, cost scenarios, Waitron field mapping and account metering.
  Its Spain measurements select no provider: Google selects 22/28 supported cases, Geoapify
  autocomplete 17/28 and CartoCiudad 3/28, none reaching the proposed 95% gate; in the larger
  60-address comparison complete drafts occur in a five-result list for Google 48/60, Geoapify
  autocomplete 36/60, geocoding 40/60 (47/60 under the rural-municipality alternative) and
  CartoCiudad 0/60. The October comparisons used 363 Google, 320 Geoapify and 161 CartoCiudad requests, below
  1,499 each. The [terms check](../address-lookup-scope.md#google-can-propose-an-address-you-must-confirm-what-you-keep)
  identifies Address Validation's conditional confirmation route for merchant fields; Places
  selection alone does not establish durable storage permission. The owner chose
  Google. The [joint address plan](https://github.com/clintongormley/waitron/blob/main/docs/superpowers/plans/2026-11-24-address-lookup-finish.md)
  uses **Save** to confirm editable fields. The [Mac trial](../address-lookup-trial.md)
  measured first-choice drafts for 40 addresses. The signed test service allows parallel searches
  under per-owner, per-venue and shared limits. Each search counts even when you keep the
  manually entered address. In the LAN action demo, operators can [stop and resume suggestions
  on a venue's page](../address-lookup-trial.md#stop-or-resume-a-test-venue), and cap warnings
  link to that page. Other test deployments use the database fallback. Deployed operator mail
  needs a configured operator and qualified relay. Confirm Google's billing category and project
  quotas, set production limits, publish the reviewed privacy wording and check the four
  Waitron forms on a connected box. Qualify venue-name selection on a paired box after the
  Waitron integration and fresh trial clearance.
- **Transactional email.** Every connected box may send all its email through Cloud
  ([the rule](../transactional-email-relay-contract.md#a-connected-box-may-send)); what is
  left of that change is in [venue email](venue-email.md).
  Box alerts and certificate reminders still need a joint inbox check. Cloud also accepts
  and words `backup.overdue` and `backup.resumed`, checked by package tests and a
  local test inbox only, and `backup.downloaded`, checked by package tests only.
  Waitron's `main` already sends all three (A2365, A2323). Upgrade Cloud,
  [stopping both programs first if the release brings migration 135 or 138](../test-cloud.md#upgrade-the-shared-test-cloud-image),
  before a box runs that version and before Waitron adds its
  Download button, then check the three emails in the test inbox. Before that button,
  the box must also replace line breaks, tabs and text-direction characters in the names
  it sends: Cloud refuses a name with a line break or tab, so nobody would be warned, and
  a direction character can show the rest of the sentence backwards.
  Normal startup leaves the relay off.
  Open before enablement: retention policy,
  authenticated provider suppression events, provider spending controls, production limits and
  recipient-key custody, policy replacement (the immutable local policy refuses mismatched limits
  rather than resetting budgets), admission-lock contention, which status, cancellation and
  retries share, and what a person can do when a password reset meets a limit.
  The [test setup contract](../waitron-integration-contract.md#test-box-sign-in-before-the-venue-form)
  covers registration at sign-in. The source trace also found
  Waitron's profile-email catch logs raw exception text (`apps/server/src/me-api.ts`
  at `0fbcde001`); actual secret exposure is unverified. The Waitron caller must
  use bounded diagnostics and test secret-bearing exceptions.
- **SMS codes (candidate).** The [SMS gateway design](../superpowers/specs/2026-11-07-cloud-venue-sms-gateway-design.md)
  holds the owner-approved provider, venue-counted monthly figures and daily cap,
  and initial monthly enforcement exception (owner, 2026-11-09). Sender/privacy/delivery
  qualification and implementation remain open;
  booking messages are outside this revision. Push notifications need a separate decision.
- **Per-user allowances.** Meter services against the Cloud user account, except email, which has
  only [hourly limits](../transactional-email-relay-contract.md#limits-records-and-abuse), and SMS, which counts
  per venue; enforce limits and show usage and remaining allowance. Define the allowance sizes, reset
  periods and behaviour at the limit. Settle how
  venue-generated requests count against an account and prevent multiple installations
  from bypassing its allowance. No production allowance is approved. Keep provider credentials in Cloud.

Low operating cost is an assumption to validate against provider pricing and expected
usage. Estimate costs and abuse exposure before setting allowances, and apply the
existing Spain-first residency preference when selecting providers. Next: resolve the
[address lookup scope note's](../address-lookup-scope.md) storage, quality, cost and
account-allowance gates; evaluate mobile notifications separately.
