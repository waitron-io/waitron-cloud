# D758 — Keep a box in contact on shared Wi-Fi

## Reuse search

- In `packages/account-http/src/`, both `app.ts:210–220` and `installations.ts:17–23` check the address before the signature. Either can block renewal. Reuse `client-address.ts:9–16` and the shared PostgreSQL counters in `rate-limit.ts:14–43`.
- Reuse `packages/registration/src/installations.ts:115–130,163–206` for stored-key verification, checks under lock and recording contact. `packages/registration/src/pairing.ts:75–82` reads that time for the five-minute decision.
- Adapt `deploy/test-cloud/proxy-proof.test.mjs:12–25` with `deploy/one-host/haproxy.cfg`. Replace its echo server in the new test with `startAccountServer`. Use synthetic boxes from `packages/translation/test/fixtures.ts:7–23`.

## Outcome and smallest change

The box must renew its lease and update last contact even when another device on its Wi-Fi has used up either address allowance.

In `app.ts` and `installations.ts`, keep counting attempts in order, 120 per address per minute overall and 60 for machines. Only for `renew`, `configuration`, `report` and `revoke`, defer an address refusal until `InstallationStore.authenticate` checks the stored key, action, origin and time. Only verified calls may continue. Charge each once against the same `installation-key` allowance of 30 per minute across workers, addresses and routes before calling `execute`.

Keep the 16 KiB, five-second read and server concurrency limits. Reject malformed input before lookup. Invalid calls retain the address refusal and retry delay when limited, otherwise the usual input or signature error. Never charge a claimed ID or run the operation on invalid proof. Database failure stays 503. Leave lease, replay, revocation and pairing rules, other routes, proxy settings and message formats alone. No migration or deployment.

## Focused tests, failing first

After Claude reviews this plan, run one file at a time through `scripts/test-postgres.mjs` with `--test-concurrency=1`. Watch each new regression fail before the fix, then rerun it.

1. **Proxy first.** In new `deploy/test-cloud/box-allowance.test.mjs`, measure each limit separately through local HAProxy with one shared address and disposable PostgreSQL. Record calls before renewal fails, elapsed time until it succeeds and saved contact times. Repeat unchanged after the fix. Require first-try renewal, zero blocked time and continued refusals for invalid callers. Compare refusal time and database work. Reject a design that reduces capacity for ordinary callers.
2. **HTTP and counters.** In `packages/account-http/test/installations.test.ts`, cover all four actions at both limits. Check unsigned, unknown, stale and wrongly signed calls. Require at most one indexed key read and one preliminary signature check, with no contact change on refusal or replay. Race two workers for the last box slot. One wins, one gets 429 with `Retry-After`, and another box still renews.
3. **Pairing.** In `packages/account-http/test/pairing.test.ts`, start with stale contact. After renewal on the busy address, inspection must show the new time and `recentContact: true`.

Update the API guides and backlog with local results. One three-hour pull request, two reviews that run the change, one tasked with breaking isolation. The watcher lands it.

Land-check:
product: 35-75
tests: 120-210
files:
- packages/account-http/src/app.ts
- packages/account-http/src/installations.ts
- packages/account-http/test/installations.test.ts
- packages/account-http/test/pairing.test.ts
- deploy/test-cloud/box-allowance.test.mjs
- packages/account-http/README.md
- docs/account-http-design.md
- docs/transactional-email-relay-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d758-box-allowance.md
