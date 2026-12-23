# D758 — Keep a box in contact on shared Wi-Fi

## Reuse search

- In `packages/account-http/src/`, both `app.ts:210–220` and `installations.ts:17–23` check the address before the signature. Either can block renewal. Reuse `client-address.ts:9–16` and the shared PostgreSQL counters in `rate-limit.ts:14–43`.
- Reuse `packages/registration/src/installations.ts:115–130,163–206` for stored-key verification, checks under lock and recording contact. `packages/registration/src/pairing.ts:75–82` reads that time for the five-minute decision.
- Adapt `deploy/test-cloud/proxy-proof.test.mjs:12–25` with `deploy/one-host/haproxy.cfg`. Replace its echo server in a one-off local measurement with `startAccountServer`. Use synthetic boxes from `packages/translation/test/fixtures.ts:7–23`.
- Reuse the timing summary from `packages/account-http/test/abuse-boundaries.test.ts:76` for the measurement and the existing worker and socket checks in `installations.test.ts:243–253`.

## Scope cleared by the watcher on 23 December at 20:18

A box should renew and record fresh contact even when unsigned traffic has filled both address counters. Cover the four actions in `installationResponse` together (renew, configuration, report and revoke). Other signed routes still share the address limits. Name those routes in the backlog.

In `app.ts` and `installations.ts`, separate verified calls from rejected calls. Keep the existing 30 per verified installation per minute across workers and routes. Use 60 per minute per address for verified calls together, separate from the existing 60 machine and 120 overall address counters for invalid traffic. A second verified box can still exhaust a shared cap. Use one small helper the other signed routes can adopt.

After the address limit, allow one extra indexed lookup at most and immediately refuse unknown or revoked installations. Check signatures only for known installations, with a separate cap of 300 checks per address per minute. At 1,000 bad calls per minute the first renewal must succeed within two seconds. If guests can see an installation ID, cite where and measure the cost of exhausting the signature allowance. Stop and report any missed bound. Keep the body and time bounds, reject malformed input before lookup and check the contract verifier’s default clock before relying on freshness. Preserve execution checks under lock, replay and revocation. No new credentials, migration or deployment.

## Focused checks

1. Measure each address limit separately through local HAProxy with synthetic boxes and disposable PostgreSQL. Record calls before refusal, elapsed time until successful renewal, saved contact, renewal and refusal times and database work. Repeat under the same conditions. Require immediate first-attempt renewal with fresh contact, continued invalid-call refusals and no increase in the rate of key reads or signature checks beyond the agreed bound.
2. Run `installations.test.ts` and `pairing.test.ts` separately through `scripts/test-postgres.mjs`, failing first. Check all four actions at both limits. Invalid inputs including body errors retain 429 and the address wait when limited. Otherwise preserve existing errors. Bad proof spends no box allowance. A verified box hitting its own limit gets its own wait. Check a second box separately and the verified address cap. Pairing inspection must show fresh contact after renewal on busy Wi-Fi.
3. Check both repositories’ contract wording, update guides and backlog. One three-hour pull request with two run-it reviews, one challenging isolation. The watcher lands it.

The watcher clarified at 21:51 that the 300 checks cover admission only.
Keep execution checks. The two-second bound applies to the finished change.

The watcher extended the scope at 22:14. Use a five-second HAProxy wait
for the body on just the four contact POST paths (one-host). Check 14 renewals from
another address during an incomplete upload and report bursts separately.
Charge the box before the verified address. Preserve database failures.
Check guest responses for the box ID and record the privacy requirement.

At 22:30 the watcher cleared a 32 KiB proxy buffer. Check that the backend
receives a 16 KiB contact request only after the final byte arrives. Keep
the wait on those four paths and record the other paths' risk in the backlog.

Land-check:
product: 35-75
tests: 60-120
files:
- deploy/one-host/haproxy.cfg
- deploy/test-cloud/proxy-proof.test.mjs
- packages/remote-access/test/public-gate.test.ts
- packages/registration/src/installations.ts
- packages/account-http/src/app.ts
- packages/account-http/src/installations.ts
- packages/account-http/test/installations.test.ts
- packages/account-http/test/pairing.test.ts
- packages/account-http/README.md
- docs/account-http-design.md
- docs/waitron-integration-contract.md
- docs/transactional-email-relay-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d758-box-allowance.md
