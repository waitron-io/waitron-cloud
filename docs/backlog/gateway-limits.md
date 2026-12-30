# Gateway limits, warnings and staff access

Return to the [backlog index](../backlog.md#current-state).

## Limits and warnings (D761, D792, D827)

Built and checked in local [gateway tests](../../packages/remote-access/test/public-gate.test.ts), with no
production trial: waiting up to three seconds for a place, the missing, busy and wrong-name pages (D827), the
collection order and price limits (D761, D770), and the daily operator warnings
([rates](../superpowers/plans/2026-12-27-d792-warnings.md),
[connections](../../packages/remote-access/test/traffic-socket.test.ts)).

Known limits:

- Guests who share an address on Wi-Fi or a mobile network share the collection limits (60 attempts in ten minutes
  without an ID, 60 price checks a minute) across venues on that gateway. One address can tie up available collection
  times with unpaid orders. Several can use up the box’s collection price checks.
- For five limits the operator sees only the first restaurant and refusal time each UTC day, without a total or
  separate messages for other restaurants. The connection warning names no restaurant.
- The connection warning, at 320 of 400, can miss a short peak or connections on a retiring proxy.
- During a replacement the unmetered gateway still reports a proxy killed by SIGKILL.

**Open:**

- The [two known limits](../waitron-integration-contract.md#limits) of waiting for a place, tried through the proxy,
  and the waiting and refusal pages on a real phone.
- The warnings must keep working when outside staff access is enabled. Today only the guest-only gateway sends them.
- [Protection for tills, memory under full load, staff connection limits, address tables and the 240 sends per minute](../superpowers/plans/2026-12-27-d792-office-limits.md).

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
