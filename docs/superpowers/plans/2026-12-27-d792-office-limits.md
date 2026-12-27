# D792 · Lunch orders and Dashboard access from one office

## Reuse search

`rg` for `GATEWAY_COLLECTION_LIMIT`, `maxconn`, `startCloudTlsListener` and `operator_notice` found Cloud’s counters (`public-gate.ts:129–208`, `config.ts:64–86`) and Waitron’s outside listener (`cloud-remote.ts:265–300`). Extend both. Reuse D791 (#1789) delivery. Hourly batches would repeat warnings.

- **Current design** · Waitron `DESIGN.md:4471–4492`, collection frames b1, b2, c1, c2 and online ordering §5, approved 22 December. Keep today’s layouts. Reuse the guest retry card. Lane P checks the words and pictures in both languages before switch-on (watcher, 27 December 06:15).
- **Pieces used** · Keep `formMessage` and buttons (`main.ts:775–781`, `login-screen.ts:1179`) and Cloud page refusals (`public-gate.ts:74`). Lane P checks changed words.

## 1. Cloud · Let 60 colleagues order

Local `lunch-run.sh` saved 20/60, `lunch-diagnostic.sh` 60/60. For waits over 60 seconds guests keep their basket and see “Request unsuccessful, please try again.” (`collection-checkout.ts:74–85`, `guest-menu.ts:204`).

- [ ] Use public-gate.test.ts and compose.test.mjs to show the failure first. Set gateway and Compose defaults to **60 collection attempts in ten minutes per address across all restaurants on that gateway**, without pacing. Test 60 accepted, 61st refused (429), reset, overrides and table orders. Keep 240 sends per minute. Remember the first 60 distinct venue and submission ID pairs for free retries against this limit. At 4,096 full addresses the review measured about 28.5 MiB for remembered IDs, up from 11 MiB (+17.5 MiB, same map and keys after garbage collection, 27 December). At 4,096 tracked addresses new ones bypass this order count (public-gate.ts:202). One stranger can fill available unpaid slots despite slot limits and payment expiry (ordering §§5,7).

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

## Next Cloud change · Dashboard limits alone

- [x] Hold 80 staff connections at one box while 60 orders arrive. Then raise the staff limits to 64 per address per restaurant and 80 per restaurant. Keep the 1,100 total.

27 December 2026 · All 80 connections answered before and after the box saved 60 orders. The 80 separate HTTPS connections shared one staff sign-in on the test listener. The gateway still needs the checks in section 3.

Land-check:
product: 1-8
tests: 2-35
files:
- packages/remote-access/src/config.ts
- packages/remote-access/test/*.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md

## 2. Waitron · Protect the tills

`listener-run.sh` saw eight forwarded connections (four menus, two reads, two sends). With 60 orders and six local browsers (`mixed-any.sh`), 95% of floor reads started within 45.90 ms, worst 60.48 ms. Two runs on the shared Mac without browsers missed the target at 60 orders (95th percentile and worst in ms, 62/275 and 71.7/95.9, lunch-start and lunch-timing at 129caec1). Both saved all 60 orders in pairs.

- [ ] **Before choosing either total**, measure whole-box memory from idle to eight guest and 80 staff connections. Flood both listeners during lunch, six Dashboard sessions, abandoned password checks, passkeys and a backup. Require correct floor reads, 95% starting within 50 ms and all within 100 ms.
- [ ] Test a shared outside cap from connection setup to close in `cloud-remote.test.ts` and `customer-menu-public.test.ts`. Keep tills outside the cap but include them in memory readings. Try 88 active outside connections. Lower the cap and retest if needed. Count refusals in signed box reports. For excess staff, try a separate, bounded port on the existing tunnel serving only a busy reply with the box’s staff certificate. Verify reachability and isolation before building.

## 3. Cloud · Size the gateway before enabling A2407 §2

At 12/32, three browsers hit 14 refusals (`dashboard.sh`). At **64 per address per restaurant, 80 per restaurant** (trial), all 13 streams reconnected without refusals (`dashboard-confirm.sh 3,4,6 room`, passwords three seconds apart). Six peaked at 44 incoming, 38 forwarded, proxy 54.3 MiB, box process sample 613 MiB. Earlier peak 52 leaves 12 spare.

With 128 MiB, cold startup exceeded 96 MiB and full load peaked at 115 MiB (`startup.sh`, `run.sh`). At 320 MiB `larger.sh` peaked at 207.3 MiB. Guests added 54.8 KiB each, staff connections 41.7 KiB on average. One reload dropped guests and broke the download.

- [ ] Repeat cold through ten certificate changes with 400 guests and 300 staff (1,100 shared places, guests count twice). Include a 1 GiB download. Use certificate changes only to measure memory. A2407 covers browser resume. Keep reloads separate from capacity refusals. Also fill with staff alone. Check the outer 400 cap separately (`haproxy.cfg:25`). Fill the 32 MiB menu cache and 4,096 address entries. Measure each group and the refusal reserve. Require peaks below 75% of whole box RAM and of a proposed 320 MiB gateway container including cached files, without kills. Changing the allowance needs a cost decision.
- [ ] Test one extra visitor per limit separately from reload (`one-address.test.ts`, both proxy modes). Preserve sessions and downloads. Set admission below both proxies’ hard stops. Route excess guests to the gateway’s encrypted page and staff to §2. Bound that reserve per address and in total. Report what happens when it fills. Check both first visits in a browser. A disconnect fails. Propose a monthly cost for 320 MiB before changing the allowance.

## 4. Cloud · Tell Waitron’s operator

- [ ] Count proxy refusals via HAProxy statistics in both modes. Extend signed forward reports and their collector for gate and proxy counts alongside signed box reports. Check coverage outside Spain and for unknown restaurants before building. Local status alone reaches no operator. Cover orders, price checks, pages and connections per address, restaurant and total. Propose a separate warning at 80% of gateway capacity.
- [ ] Agree a new limit warning with D791 using the same operator recipient. Reuse `signup-limits.ts:20–38,57` and `EmailOutbox.enqueue` for one summary per restaurant and limit per UTC day. Include restaurant when known, limit, refusal count and times. Never include guest addresses or orders. Test warning, concurrent retries, next day, privacy and operator-only delivery in `limit-notices.test.ts` with PostgreSQL and Mailpit. No deployment or real mail.
