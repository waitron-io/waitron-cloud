# D684 — Keep the public menu link after a box takeover

After a controlled local takeover of a connected test venue, the same public HTTPS link serves the
promoted box without an owner step. In D676 the spare became the sole primary, but the link returned
503 until the owner revoked the source and approved reconnection. Cloud publishes `remote_placements`
(`remote-access/src/reconciler.ts`) and ordinary replacement requires owner approval
(`registration/src/index.ts`). See [customer-menu design §7](https://github.com/clintongormley/waitron/blob/ea8d5a06c30495a8fbe8205df05743b7e8974880/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan).

**Waitron.** `handover-activation.ts` already stores the source’s signed relinquishment and reads the
promoted box’s signed membership chart. The chart names the primary and its term. Cloud has no trusted
membership key for that venue, and the chart contains no Cloud venue or successor tunnel key. In
`handover-source-api.ts`, after durable relinquishment, attach a separate statement signed by the
source’s existing Cloud installation key. Bind Cloud origin, venue and installation, operation,
relinquishment digest, source node and the successor node ID and key from verified acceptance. Carry
it with the controlled handover evidence and keep the existing relinquishment format. After commit,
`cloud-worker.ts` checks the current chart still names this box as sole primary and fences the source.
It signs the statement digest, chart term and its own installation and tunnel public keys with its
bound node key. Persist the keys and retry after restart using the existing Cloud connection flow.
Send only the bounded claims, without chart contact addresses or raw relinquishment contents.

**Cloud.** Add a test-only signed action in `account-http/src/app.ts` and the shared signing contract.
Verify both signers, proof of possession of the new installation key, the bound origin and venue,
and current unrevoked predecessor under the existing venue and installation locks. Require the
existing remote-access eligibility and active placement. Reuse registration supersession and
`remote-access/src/placement.ts` in one transaction. Revoke the predecessor, retain both venue
hostnames and use the new peer. An authenticated retry returns the same still-current binding, with
no second replacement or reinstatement after withdrawal. The existing reconciler publishes the new
route. Bind the live `guest-menu.ts` authority read to the current placement in `public-gate.ts` so an
old signed route or warm cache cannot answer after the change. The box continues to enforce fencing.

Replacing the shared placement also moves staff remote access and revokes the old installation’s
Cloud credentials. The new connection uses the venue’s existing eligibility. It transfers no backup
keys or grants. Confirm that service scope before building. Emergency and hosted handover, production
enablement and changes to fiscal handover stay outside this plan.

**Checks and delivery.** Reproduce the 503 first. `tunnel-provision.test.ts` exercises acceptance,
wrong bindings, owner withdrawal and retry on real PostgreSQL. `public-gate.test.ts` checks stale
signed routes and warm cache. Waitron’s `handover-controlled.e2e.test.ts` and `cloud-worker.test.ts`
check commit, fencing and restart retry. Publish the shared contract, land the Cloud reader with
legacy behaviour intact, then enable the Waitron sender. Estimate Cloud 300 code and 200 test lines,
Waitron and contract 250 code and 160 test lines. In the paired synthetic Test Cloud replay, require
trusted HTTPS 200 on the unchanged menu, dish, photo, bundle and font from the successor, with the old
box still fenced and no owner reconnection. Record the result in the Cloud public-menu backlog.
