# A2581 · The practice restaurant’s billing link at Go live

## Reuse search

- `rg -n 'CLOUD_PREPARATION_GO_LIVE|CLOUD_BILLING_ACCOUNT_TEST_IDS|liveMatch' packages/account-http/src packages/registration/src` showed that connected Go live requires `existing` mode (`server-cli.ts:50–56`). Trials require `test-venue-levels` and a listed owner (`config.ts:163–174`, `billing-account.ts:135–138,175–186`).
- `rg -ni 'insert into (billing_venues|billing_service_authority)|BillingStore|applyVenueCommand|applyPermissionTransition' packages apps scripts deploy -g '!**/test/**' -g '!*.test.*'` found only trial starts creating these rows through the portal. Setup, saved cards and payments take separate paths (`billing-store.ts:209–229`). Permission reads create neither row (`venue-service-permissions.ts:81–82`). Test fixtures call the store directly.

## What the driver measured locally

`node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test --test-concurrency=1 --test-name-pattern='billing chooser|source-signed business change' test/billing-account.test.ts test/pairing.test.ts`

Without a list, the billing read returned 503 (POST in `billing-account.test.ts:36–38`). An unlisted owner got 403 and no trial. A listed owner got 200 and an unpaid trial. Pairing tests inserted each blocking row separately (`pairing.test.ts:1443–1457`).

## Last Cloud step, after 3a and 3b

- [ ] Before enabling, have an authorised operator count practice venues with either row by venue ID on the target database. This remains unmeasured. Earlier trials can outlast ownership changes (`owner-transfer.ts:96–99`). If customers could be blocked, keep rollout off and tell the watcher. Migration 046 forbids moving or deleting service authority.
- [ ] If only synthetic venues are affected, **change no code**. Keep `packages/registration/src/pairing.ts:194–201,236–247,295`. Match or create the certificate’s company within the organisation. Move only the practice venue. Preserve ownership, the other Live venue, tax details and all billing history. No new page or owner action.
- [ ] Record the results in `docs/backlog.md:398–401`. The command above passed 13 tests. With `source-signed business switch|source-signed business rejects` on pairing and `a production venue sharing the business` on billing, six more passed. Matching, creation and retry worked without those rows. The billing page refused a change to shared tax details.

```
Land-check:
product: 0-0
tests: 0-0
files:
- docs/backlog.md
- docs/superpowers/plans/2026-12-29-a2581-practice-billing.md
```
