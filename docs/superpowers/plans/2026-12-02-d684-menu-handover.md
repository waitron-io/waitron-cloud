# D684 — Keep the public menu link after a box takeover

After a controlled local takeover of a connected test venue, the same HTTPS link serves the
promoted box without an owner step. In D676 the spare became primary and the link returned 503.
Cloud kept the old placement because ordinary replacement needs revocation and owner approval
(`registration/src/index.ts`). The retained placement already keeps both hostnames on replacement.
[Customer-menu design §7](https://github.com/clintongormley/waitron/blob/ea8d5a06c30495a8fbe8205df05743b7e8974880/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan)

**Owner decision.** Allow the source’s Cloud key to authorize its replacement on Test Cloud during
controlled handover. This moves the shared staff and guest routes and revokes the source’s Cloud
credentials. The new box exchanges its own certificate request for a fresh staff certificate.
Backups and staff email relay stop until you reconnect them. A takeover that misses its deadline
uses the existing owner reconnection. Emergency, hosted and production use and fiscal changes stay
outside this work. The Cloud replacement still needs the owner’s decision and watcher clearance.

**Waitron.** `handover-activation.ts` already stores the source’s signed relinquishment and reads the
promoted box’s signed membership chart. The chart names the primary but lacks Cloud’s trusted venue
and tunnel binding. In `handover-acceptance.ts`, make and persist fresh installation and peer keys
for each takeover and include their public halves in the destination’s signed acceptance. After
verified acceptance and durable relinquishment, `handover-source-api.ts` signs a separate statement
with the registered source key, binding Cloud origin, venue, source installation, operation,
successor node, keys and a deadline. Carry it with the existing evidence. After commit and on each
retry, `cloud-worker.ts` checks that the current chart still names the successor as sole primary and
fences the source. It signs a fresh request with the successor’s key and imports the verified reply.

**Cloud.** Add a test-only action in `account-http/src/app.ts` and the shared signing contract. Reuse
request freshness and IP and source-installation rate limits. Check both signatures and the deadline.
Under organisation, venue and current-installation locks, read scope from the source row. Require
active eligible remote access and no staged cell move. Portal revocation or replacement wins first.
Reuse registration supersession, service rows and monitor reset. In one transaction revoke the source
and move the retained placement in its own cell via `placement.ts` with the new peer. An authenticated
retry matches the named predecessor and peer and returns only a current, unrevoked successor. The
reconciler publishes the new signed route. The existing listener fences the source and the gateway
invalidates old cache entries on route change.

**Waitron acceptance for emergency return.** In the paired test, box A hands over to B. B has
yet to reach Cloud when A takes the venue back in an emergency within the signed deadline. B
then sends its original statement. Cloud must refuse it and keep A's placement and credentials.
`handover-emergency-api.ts:284–309,727–732` allows emergency activation when the peer is unreachable.
Start by checking whether Cloud can get a fresh, authenticated answer about the current handover
from A over its existing placement. If Cloud cannot establish that the handover is still current,
keep owner reconnection. Test expired proof separately. Enable the automatic move only after the
within-deadline case passes end to end.

**Checks and delivery.** Reproduce the 503 first. Use real PostgreSQL in `tunnel-provision.test.ts`
for the signed move, wrong bindings, stopped access, concurrent portal revocation, lost reply and
successive moves back to a previously serving box with fresh keys. Reuse `public-gate.test.ts` coverage.
Waitron’s `handover-controlled.e2e.test.ts` and `cloud-worker.test.ts` check committed proof, stale
operation refusal and restart retry. Three PRs, each within three hours to open: Waitron contract,
keys and source statement (150 code and 85 test lines), Cloud reader (250 and 180), Waitron sender
(100 and 75). In paired Test Cloud with automatic placement, require trusted HTTPS 200 on the same
menu, dish, photo, bundle and font from the successor and refusal by the fenced box, without owner
reconnection. Record the result in the Cloud public-menu backlog.
