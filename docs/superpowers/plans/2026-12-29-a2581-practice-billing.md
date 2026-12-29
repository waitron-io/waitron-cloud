# A2581 · The practice restaurant’s billing link at Go live

## Reuse search

- `rg -n 'CLOUD_PREPARATION_GO_LIVE|CLOUD_BILLING_ACCOUNT_TEST_IDS|liveMatch' packages/account-http/src packages/registration/src` showed that connected Go live requires `existing` mode (`server-cli.ts:50–56`). Trials require `test-venue-levels` and a listed owner (`config.ts:163–174`, `billing-account.ts:135–138,175–186`).
- `rg -ni 'insert into (billing_venues|billing_service_authority)|BillingStore|applyVenueCommand|applyPermissionTransition' packages apps scripts deploy -g '!**/test/**' -g '!*.test.*'` found only trial starts creating these rows through the portal. Setup, saved cards and payments take separate paths (`billing-store.ts:209–229`). Permission reads create neither row (`venue-service-permissions.ts:81–82`). Test fixtures call the store directly.

## What the driver measured locally

`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test --test-concurrency=1 --test-name-pattern='billing chooser|source-signed business change' test/billing-account.test.ts test/pairing.test.ts`

13 passed. Without a list the billing read returned 503. An unlisted owner got 403 and no trial. A listed owner got 200 and an unpaid trial (`billing-account.test.ts:135–171`). With each row inserted separately, a different company got 400 and a matching company got 200 at start (`pairing.test.ts:1443–1457`). Six more passed with `source-signed business switch|source-signed business rejects` on pairing and `a production venue sharing the business` on billing. Matching, creation and retry worked without those rows. The billing page refused a change to shared tax details.

## Last Cloud step, after 3a and 3b

Keep `pairing.ts:194–201,236–247,295`. Cloud can move the practice venue to the certificate’s company without touching the other restaurant. **No automatic billing transfer in this step.** The one-host account configuration omits the test billing list (`compose.yaml:54–95`). Earlier trial records could remain. Migration 046 protects service authority from transfer and deletion.

- [ ] In `deploy/one-host/README.md:536`, give the operator a query listing test preparation venue IDs present in either `billing_venues` or `billing_service_authority`, matched by venue ID. Require zero results before enabling. Keep it off and investigate any result. The target database remains unchecked.
- [ ] Replace `docs/backlog.md:398–401` with that condition. Correct `docs/waitron-integration-contract.md:693–698` so Cloud operators investigate the refusal. The restaurant cannot use the test billing page in this mode.
- [ ] In `docs/backlog/billing.md`, require automatic settlement of an uncharged practice link before opening trials, plans or promotions to real practice restaurants (`docs/backlog/spain-pilot.md:44`). Preserve the other company’s billing history.

```
Land-check:
product: 0-0
tests: 0-0
files:
- deploy/one-host/README.md
- docs/backlog.md
- docs/backlog/billing.md
- docs/waitron-integration-contract.md
- docs/superpowers/plans/2026-12-29-a2581-practice-billing.md
```
