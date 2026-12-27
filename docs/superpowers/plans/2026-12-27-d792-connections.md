# D792 · Warn Waitron about refused connections and a nearly full gateway

## Reuse search

`rg` traced `be_conn`, `track-sc`, `readTrafficSocket` and `busyReports` on #1799 (`3c3d27306`).

**Current design** · One-host configures `GATEWAY_PRODUCTION_GUEST_MENU=1`
and `GATEWAY_PROXY_SOURCE`, without staff or metering (`compose.yaml:172–192`,
`gateway-cli.ts:27–31,116–119`, `waitron-integration-contract.md:1656`). Checked files only.
The 64/80 restaurant limits are staff-only. Only metering has a statistics
socket (`config.ts:73–92`). Keep all five warnings, including the first busy
reply when the front’s 400 places fill (`haproxy.cfg:22–34`).

**Pieces used** · Reuse private `/busy/`, independent retries and D791’s
`operator_notice` in the daily claim transaction (`public-unavailable.ts:79–102`,
`limit-notices.ts:10–25`). Pilot mail stays local (`email-outbox.ts:391–392`).

## Watcher decision · 27 December, 08:00

- [ ] `one-address-haproxy.ts` · First fail “each refusal counts once”.
  In this mode alone, count refusals above 200 open connections and 400
  starts in ten seconds per address separately (IPv6 /64, first rule wins).
  A combined count hides which limit fired. In a three-key table, track
  `conn_cnt` just before each rejection (`config.ts:99–104`). Keep admission
  unchanged. Exclude bad requests and the limit of 250 simultaneous requests.
- [ ] “319 quiet, 320 warns, full still warns” · Scale both proxies down.
  Use the third key’s `conn_cur` on `public_tls` for the [proposed 80%](2026-12-27-d792-office-limits.md)
  of 400 guests. Warn at 320 or more. Each guest uses two of 1,100 inner
  places. Exclude portal, busy replies and unknown names. Short peaks,
  reloads and other front traffic can leave a full gateway undetected.
- [ ] `traffic-socket.test.ts` · “Only fresh counts warn.” Reuse the bounded
  reader for fixed `show table guest_limits` on a private 0600 socket per
  proxy process. Keep metered `show stat`. Sample on gateway ticks without
  blocking or overlapping. Ignore failed reads and retired processes.
  Count increases from zero per process. Never read the address table.
- [ ] `limit-notices.test.ts` · “One mail per limit, gateway and UTC day.”
  Validate `open-N`, `burst-N`, `early-N` with positive integer counts.
  Check source and first active route for placement only. No restaurant
  is known at refusal. Check concurrent retries, midnight and verified
  operator only in Mailpit. English and Spanish give Madrid observation
  time, limit and first sample’s refusals or occupancy. No restaurant,
  guest address or order. Keep old queued mail readable.

Cap at 140 product and 150 test lines. Recheck the gateway command’s CI
hash. Outside staff stays off. Leave the metered socket wait, request
limits and memory trials separate. No deployment or real mail.

Land-check:
product: 75-140
tests: 65-150
files:
- packages/remote-access/src/config.ts
- packages/remote-access/src/gateway-cli.ts
- packages/remote-access/src/traffic-socket.ts
- packages/remote-access/src/public-unavailable.ts
- packages/remote-access/src/guest-menu.ts
- packages/remote-access/test/traffic-socket.test.ts
- packages/remote-access/test/one-address.test.ts
- packages/remote-access/test/fixtures/one-address-haproxy.ts
- packages/account-http/src/limit-notices.ts
- packages/account-http/test/limit-notices.test.ts
- packages/registration/src/account-input.ts
- packages/registration/src/account-mail.ts
- packages/registration/src/email-outbox.ts
- scripts/ci-package-readers.mjs
- deploy/one-host/README.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-d792-connections.md
