# D761 — Limit unpaid collection orders from one address

## Reuse search

Source review only. Searched with `rg` for `admissionWait`, `gatewayPublicGateOptions`, `/_order/api/orders` and `240 a minute`.

- In `packages/remote-access/src/`, reuse the address set by the proxy (`config.ts:108`), `sourceBucket` and the existing refusal (`public-gate.ts:27–34,387–408`). Extend `admissionWait` (180–189) to take a duration, keeping one minute as its default and the 4,096-address cap. Skip `packages/account-http/src/rate-limit.ts:6–18`, which needs a database.
- Reuse the path without its query from `order-paths.ts:22–26`. Use the body already buffered at `public-gate.ts:410`. The contract separates collection and table by body (:3613 in `docs/waitron-integration-contract.md`). Cloud forwards a header without validating it (`public-gate.ts:269`).
- Extend `gatewayPublicGateOptions` (`public-gate.ts:117–120`). `gateway-cli.ts:27,102–104` already passes its settings through. Follow its fixed log messages (line 101).

## Finish line

Before A2280 PR 7, allow 20 collection attempts per address per gateway in ten minutes by default. Keep the 240 sends per minute check first. After reading the bounded body of `POST /_order/api/orders`, at dispatch exempt a top-level `table` without `collection`. Watcher 20:48 (23 December) cleared counting only at dispatch, once per address, venue and valid submission ID in each window. Keep the first 20 distinct IDs per address. Missing or invalid IDs and malformed JSON count every time, regardless of headers. Leave the bytes unchanged. Checks, payments and reads spend none of this allowance.

Use a separate in-memory count. At 4,096 live addresses, let untracked addresses through this extra check until space frees up. Keep enforcing existing counts and all other limits. Start ten minutes with the first dispatch. Until it expires, refuse excess attempts before the box with `429 limit.reached` and `Retry-After` rounded up to whole seconds. Log only `gateway.collection_limit_reached` on the first refusal per address per window.

## Failing-first tests and changes

For each test, confirm the expected failure below, make the smallest change and rerun. Reuse `fixture`, `advance`, `post` and `assertOrderRefusal` in `public-gate.test.ts` (77–93,1249–1254,1716–1722).

- [ ] **Collection attempts share ten minutes per address.** Expect 200 instead of 429 on attempt 21. Require only 20 collection arrivals, then allow a retry with a known ID. Verify a refused route spends nothing. Adding a query, an empty header or a bogus bearer token must not bypass the limit. Check one log across two refusals, 1 second left at 599,999 ms, reset at 600,000, a shared IPv6 /64 and an independent address. Table sends and other paths still pass. Test a full counter with existing and new addresses.
- [ ] **The gateway honours the collection setting.** Expect a third success with a limit of two. Pass the parsed option through the fixture and require 429. Reject zero, fractions and invalid text at startup. Set 241 only in the existing 240 test (1905–1918) to preserve every assertion.
- [ ] **One-host passes the collection limit only to the gateway.** In `compose.test.mjs`, extend the exact environment check (227–230) and verify an override. Expect the setting to be missing. Map `CLOUD_GATEWAY_COLLECTION_LIMIT` to `GATEWAY_COLLECTION_LIMIT` in Compose. Document the default and override.

Run `pnpm --dir packages/remote-access exec node --test test/public-gate.test.ts test/one-address.test.ts` and `node --test deploy/one-host/compose.test.mjs`. Add the local result to the online ordering paragraph in the backlog. Update the contract’s check order and stop automatic retries for waits over 60 seconds, keeping the basket.

## Exclusions

No guest details in logs or permanent storage, order storage, box or payment changes, or deployment. Offices share the count. Several addresses or bursts across a reset can still fill slots.

Land-check:
product: 20-45
tests: 50-95
files:
- packages/remote-access/src/public-gate.ts
- packages/remote-access/test/public-gate.test.ts
- deploy/one-host/compose.yaml
- deploy/one-host/compose.test.mjs
- deploy/one-host/.env.example
- deploy/one-host/README.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d761-collection-limit.md
