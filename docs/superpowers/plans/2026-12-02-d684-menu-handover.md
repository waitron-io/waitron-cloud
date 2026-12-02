# D684 — Keep the public menu link after a box takeover

After a controlled local takeover of a connected test venue, the same HTTPS link serves the
promoted box without an owner step. In D676 the spare became the sole primary and the link returned
503. Cloud kept the old placement because ordinary replacement needs revocation and owner approval
(`registration/src/index.ts`). The retained placement already keeps both hostnames on replacement.
[Customer-menu design §7](https://github.com/clintongormley/waitron/blob/ea8d5a06c30495a8fbe8205df05743b7e8974880/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan)

**Decision for the owner.** The current Cloud installation key would be able to authorize its
replacement during a verified controlled handover. The shared placement also moves staff access and
revokes the source’s Cloud credentials. The successor gets the venue’s normal service eligibility.
Backup locations stay on the retired installation and no backup keys or grants move. Clear that
scope before build. Emergency and hosted handover, production enablement and fiscal changes are out.

**Waitron.** `handover-activation.ts` already stores the source’s signed relinquishment and reads the
promoted box’s signed membership chart. The chart names the primary, but Cloud has no trusted
membership key for that venue or binding to the new tunnel key. After durable relinquishment,
`handover-source-api.ts` uses the source’s existing Cloud key to sign the Cloud origin, venue,
source installation, operation, relinquishment digest and the selected node ID and trusted key
from verified acceptance. Carry this with the existing evidence outside the fiscal envelope. After
commit, `cloud-worker.ts` checks that the current chart still names this box as sole primary and
fences the source before each send, including after a restart. Sign the statement digest and the
successor’s own persistent installation and peer keys with its node key. Send only the bounded claims.

**Cloud.** Use a test-only action in `account-http/src/app.ts` and the shared signing contract. Reuse
machine request freshness and IP and installation rate limits. Verify the source and selected node
signatures and the new installation key’s proof of possession. Check origin, venue, eligibility and
active placement under the enrolment lock order: organisation, venue, current installation. Reuse
registration supersession, its service rows and monitor reset. In one transaction revoke the source
and move the retained placement in its own cell via `placement.ts` with fresh keys. A fresh request
signed with the successor key returns the existing result only while it matches the named predecessor
and peer and is still current and unrevoked. The reconciler publishes the new signed route. The
existing listener fences the source; the existing gateway drops old cached replies on route change.

**Checks and delivery.** Reproduce the 503 first. Use real PostgreSQL in `tunnel-provision.test.ts`
for the signed move, wrong bindings, concurrent requests and lost reply after commit or withdrawal.
Reuse `public-gate.test.ts` coverage for expired routes and cache. Waitron’s
`handover-controlled.e2e.test.ts` and `cloud-worker.test.ts` check the committed proof, stale operation
refusal and restart retry. Publish the shared contract, land the Cloud reader, then enable the
Waitron sender. Estimate Cloud 250 code and 180 test lines, Waitron and contract 250 code and 160 test
lines. In automated-mode paired Test Cloud, require trusted HTTPS 200 on the same menu, dish, photo,
bundle and font from the successor, the old peer withdrawn and no owner reconnection. Record the
result in the Cloud public-menu backlog.
