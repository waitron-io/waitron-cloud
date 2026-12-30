# Gateway limits, warnings and staff access

Return to the [backlog index](../backlog.md#current-state).

## Limits and warnings (D761, D792, D827)

**Metered gateway (D792).** With up to one second for the proxy to open its socket, the [local metering check](../../packages/remote-access/test/gateway-traffic-finish.test.ts) kept the first reading and signed end with a 350 ms socket delay and recorded a gap when the socket never opened.

**Waiting for a place (D827).** A page or read waits up to three seconds for a place. In the local [gateway tests](../../packages/remote-access/test/public-gate.test.ts), 40 guests opened a table page at once against a stand-in box that took 90 ms, and all 40 got it. With 240 of one kind waiting at one venue (menu pages, photos, ordering reads or sends), the next was refused at once.
With 240 pages and 60 photos waiting, so was the next photo. In a local [test through the gateway's own proxy](../../packages/remote-access/test/fixtures/left-guest-haproxy.ts), over HTTP/1.1 and without the one-host front proxy, a guest who left while their send waited sent nothing to the box.
Not tried: the [two known limits](../waitron-integration-contract.md#limits) through the proxy, and a real phone.

**Refusal pages (D827).** The same gateway tests check the missing and busy cards in English and Spanish, and the [guidance tests](../../packages/remote-access/test/public-gate-guidance.test.ts) check the wrong-name card. Not tried in production or on a real phone.

**Online orders (D761, D792).** In the local [gateway tests](../../packages/remote-access/test/public-gate.test.ts),
the gateway refused the 61st collection attempt in ten minutes without an ID from one address and still passed table orders and valid retries.
It also refused the 61st collection price check in a minute from one address and still passed table checks and orders (D770).
Guests who share an address on Wi-Fi or a mobile network share both limits across venues on that gateway. One address can tie up available collection times with unpaid orders. Several can use up the box’s collection price checks. No production trial yet.
The [two-proxy check](../../packages/remote-access/test/fixtures/one-address-haproxy.ts) fills two places locally and checks the guest retry card and order retries.
The [operator check](../../packages/account-http/test/limit-notices.test.ts) checks the first refusal per gateway and UTC day for each of five limits, including [four request rates](../superpowers/plans/2026-12-27-d792-warnings.md).
The unmetered gateway logs exit codes and signals outside planned stops and replacements. During replacement it still reports a proxy killed by SIGKILL.
For those five limits the operator sees only the first restaurant and refusal time each UTC day, without a total or separate messages for other restaurants.
The [socket check](../../packages/remote-access/test/traffic-socket.test.ts) warns at 320 of 400 guest connections. The two-proxy check uses smaller limits. The operator check covers separate daily messages for open connections, connection starts and occupancy, without a restaurant name. A sample can miss a short peak or connections on a retiring proxy.
Keep the warnings working when outside staff access is enabled. Today only the guest-only gateway sends them.
[Protection for tills, memory under full load, staff connection limits, address tables and the 240 sends per minute](../superpowers/plans/2026-12-27-d792-office-limits.md) remain open.

## Outside Dashboard access (A2407)

Keep the production pilot guest-only. The [gateway](../../packages/remote-access/src/gateway-cli.ts)
forwards assigned staff addresses in production only with `GATEWAY_PRODUCTION_STAFF=1`.
Before enabling it, check the box’s access switch, outside sign-in and interrupted backup
downloads through the paired gateway. Finish the [D792 till and memory checks](../superpowers/plans/2026-12-27-d792-office-limits.md)
before switching staff access on. In a local proxy trial with four restaurants holding 80 staff
connections each, 20 of 400 guests waited over a second. A reload briefly let one restaurant
reach 158 connections across two proxy processes. If an office loses Wi-Fi, silent connections
can count against its allowance for a minute.

The [proxy test](../../packages/remote-access/test/fixtures/one-address-haproxy.ts)
checks that one address can open 64 staff connections to one venue and the gateway refuses
the 65th. An IPv6 network shares that allowance across its /64. Each venue has 80 places per proxy process,
so two addresses can fill them. In the unmetered test, a caller within its own allowance
waits for a free place. The proxy closes the connection after about three seconds if none opens.
