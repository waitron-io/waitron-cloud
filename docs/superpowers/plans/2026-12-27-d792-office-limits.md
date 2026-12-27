# D792 · Lunch orders and Dashboard access from one office

## Reuse search

`rg` for `GATEWAY_COLLECTION_LIMIT`, `maxconn`, `startCloudTlsListener` and `operator_notice` found Cloud’s counters (`public-gate.ts:129–208`, `config.ts:64–86`) and Waitron’s outside listener (`cloud-remote.ts:265–300`). Extend both. Reuse D791 (#1789) delivery. Hourly batches would repeat warnings.

- **Current design** · Waitron `DESIGN.md:4471–4492`, collection frames b1, b2, c1, c2 and online ordering §5, approved 22 December. Keep today’s layouts. Get approval for a new busy page before building.
- **Pieces used** · Keep `formMessage` and buttons (`main.ts:775–781`, `login-screen.ts:1179`) and Cloud page refusals (`public-gate.ts:74`). Lane P checks changed words.

## 1. Cloud · Let 60 colleagues order

Local `lunch-run.sh` saved 20/60, `lunch-diagnostic.sh` 60/60. For waits over 60 seconds guests keep their basket and see “Request unsuccessful, please try again.” (`collection-checkout.ts:74–85`, `guest-menu.ts:204`).

- [ ] Use public-gate.test.ts and compose.test.mjs to show the failure first. Set gateway and Compose defaults to **60 collection attempts in ten minutes per address across all restaurants on that gateway**, without pacing. Test 60 accepted, 61st refused (429), reset, overrides and table orders. Keep 240 sends per minute. Only the first 20 distinct venue and submission ID pairs retry free. Later retries count again. At 4,096 tracked addresses new ones bypass this order count (public-gate.ts:202). One stranger can fill available unpaid slots despite slot limits and payment expiry (ordering §§5,7).

Land-check:
product: 2-8
tests: 5-35
files:
- packages/remote-access/src/public-gate.ts
- packages/remote-access/test/public-gate.test.ts
- deploy/one-host/compose.*
- deploy/one-host/.env.example
- deploy/one-host/README.md
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d792-office-limits.md

## 2. Waitron · Protect the tills

`listener-run.sh` saw eight forwarded connections (four menus, two reads, two sends). With 60 orders and six local browsers (`mixed-any.sh`), 95% of floor reads started within 45.90 ms, worst 60.48 ms.

- [ ] **Before choosing either total**, measure whole-box memory from idle to eight guest and 80 staff connections. Flood both listeners during lunch, six Dashboard sessions, abandoned password checks, passkeys and a backup. Require correct floor reads, 95% starting within 50 ms and all within 100 ms.
- [ ] Test a shared outside cap from connection setup to close in `cloud-remote.test.ts` and `customer-menu-public.test.ts`. Keep tills outside the cap but include them in memory readings. Try 88 active outside connections. Lower the cap and retest if needed. Count refusals in signed box reports. For excess staff, try a separate, bounded port on the existing tunnel serving only a busy reply with the box’s staff certificate. Verify reachability and isolation before building.

Land-check:
product: 55-160
tests: 80-190
files:
- apps/server/src/cloud-remote*.ts
- apps/server/src/customer-menu-public*.ts
- apps/server/src/cloud-error-reports*.ts
- apps/server/src/boot.ts
- apps/customer-menu/src/collection-*.ts
- apps/customer-menu/src/main.ts
- apps/customer-menu/src/customer-menu-app.test.ts
- packages/shared/src/i18n/guest-menu.ts
- apps/dashboard/src/screens/login-screen*.ts
- apps/dashboard/src/i18n/strings/sign-in-shell*.ts
- docs/backlog.md

## 3. Cloud · Size the gateway before enabling A2407 §2

At 12/32, three browsers hit 14 refusals (`dashboard.sh`). At **64 per address per restaurant, 80 per restaurant** (trial), all 13 streams reconnected without refusals (`dashboard-confirm.sh 3,4,6 room`, passwords three seconds apart). Six peaked at 44 incoming, 38 forwarded, proxy 54.3 MiB, box process sample 613 MiB. Earlier peak 52 leaves 12 spare.

With 128 MiB, cold startup exceeded 96 MiB and full load peaked at 115 MiB (`startup.sh`, `run.sh`). At 320 MiB `larger.sh` peaked at 207.3 MiB. Guests added 54.8 KiB each, staff connections 41.7 KiB on average. One reload dropped guests and broke the download.

- [ ] Repeat cold through ten certificate changes with 400 guests and 300 staff (1,100 shared places, guests count twice). Include a 1 GiB download. Check browser resume after interruption as in A2407. Keep reloads separate from capacity refusals. Also fill with staff alone. Check the outer 400 cap separately (`haproxy.cfg:25`). Fill the 32 MiB menu cache and 4,096 address entries. Measure each group and the refusal reserve. Require peaks below 75% of whole box RAM and of a proposed 320 MiB gateway container including cached files, without kills. Changing the allowance needs a cost decision.
- [ ] Test one extra visitor per limit separately from reload (`one-address.test.ts`, both proxy modes). Preserve sessions and downloads. Set admission below both proxies’ hard stops. Route excess guests to the gateway’s encrypted page and staff to §2. Bound that reserve per address and in total. Report what happens when it fills. Check both first visits in a browser. A disconnect fails. Adopt 64/80 and the measured totals only after both machines pass.

Land-check:
product: 60-180
tests: 90-220
files:
- packages/remote-access/src/config.ts
- packages/remote-access/src/gateway-cli.ts
- packages/remote-access/src/public-gate.ts
- packages/remote-access/test/*.test.ts
- packages/remote-access/test/fixtures/one-address-haproxy.ts
- deploy/one-host/haproxy.cfg
- deploy/test-cloud/compose.yaml
- deploy/one-host/compose.*
- deploy/one-host/README.md
- docs/waitron-integration-contract.md
- docs/backlog.md

## 4. Cloud · Tell Waitron’s operator

- [ ] Count proxy refusals via HAProxy statistics in both modes. Extend signed forward reports and their collector for gate and proxy counts alongside signed box reports. Check coverage outside Spain and for unknown restaurants before building. Local status alone reaches no operator. Cover orders, price checks, pages and connections per address, restaurant and total. Propose a separate warning at 80% of gateway capacity.
- [ ] Agree a new limit warning with D791 using the same operator recipient. Reuse `signup-limits.ts:20–38,57` and `EmailOutbox.enqueue` for one summary per restaurant and limit per UTC day. Include restaurant when known, limit, refusal count and times. Never include guest addresses or orders. Test warning, concurrent retries, next day, privacy and operator-only delivery in `limit-notices.test.ts` with PostgreSQL and Mailpit. No deployment or real mail.

Land-check:
product: 150-320
tests: 130-260
files:
- packages/remote-access/src/*gate*.ts
- packages/remote-access/src/forward-report*.ts
- packages/remote-access/test/forward-report*.ts
- packages/remote-access/src/config.ts
- packages/remote-access/test/*gate*.test.ts
- packages/account-http/src/*limit*.ts
- packages/account-http/src/app.ts
- packages/account-http/src/server-cli.ts
- packages/account-http/test/limit-notices.test.ts
- packages/registration/src/account-*.ts
- packages/registration/src/email-outbox.ts
- packages/registration/src/box-error-reports.ts
- deploy/one-host/compose.*
- docs/local-monitoring.md
- docs/backlog.md
