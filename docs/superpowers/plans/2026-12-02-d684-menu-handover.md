# D684 — Keep the public menu link after a box takeover

After a controlled local takeover of a connected test venue, the same HTTPS link serves the
promoted box without an owner step. In D676 the spare became primary and the link returned 503.
Cloud kept the old placement because ordinary replacement needs revocation and owner approval
(`registration/src/index.ts`). The retained placement already keeps both hostnames on replacement.
[Customer-menu design §7](https://github.com/clintongormley/waitron/blob/ea8d5a06c30495a8fbe8205df05743b7e8974880/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan)

**Fresh source confirmation.** For each new move request, B asks A over Waitron’s signed
local peer-status path (`peer-status-api.ts`, mounted on a fenced box in `boot.ts`). A confirms
only while its current chart names B as sole primary, the exact controlled handover still fences A,
and A has no emergency activation in progress. A uses its registered Cloud key to sign the Cloud
origin, a digest of B’s exact signed request and a short expiry. Cloud verifies the proof under the
current-installation lock and commits before expiry. A saves a brief hold on the existing handover
operation before signing, using the same gate as emergency activation. The hold survives restart
and may delay emergency activation until expiry plus the clock margin. Keep it within the original
signed deadline. Use owner reconnection if A is unreachable, confirmation fails or Test Cloud cannot
establish a clock margin and commit deadline that fit inside the hold.
Two takeovers before Cloud sees the first fall back to the owner reconnecting.

**Paired acceptance.** Let A hand over to B. Keep B off Cloud until A takes the venue back in an
emergency within the original deadline. Submit B’s old statement and require Cloud to refuse it,
keep A’s placement and accept A’s existing credentials. Repeat without the emergency return and
require B to serve the original link. Keep automatic moves off until both cases pass.

**Owner decision.** Allow the source’s Cloud key to authorize its replacement on Test Cloud during
controlled handover. This moves the shared staff and guest routes and revokes the source’s Cloud
credentials. The new box exchanges its own certificate request for a fresh staff certificate.
Backups and staff email relay stop until you reconnect them. A takeover that misses its deadline
uses the existing owner reconnection. Automatic emergency, hosted and production moves and fiscal
changes stay outside this work. The owner’s decision and the watcher’s clearance are pending.

**Waitron.** `handover-activation.ts` already stores the source’s signed relinquishment and reads the
promoted box’s signed membership chart. The chart names the primary but lacks Cloud’s trusted venue
and tunnel binding. In `handover-acceptance.ts`, make and persist fresh installation and peer keys
for each takeover and include their public halves in the destination’s signed acceptance. After
verified acceptance and durable relinquishment, `handover-source-api.ts` signs a separate statement
with the registered source key, binding Cloud origin, venue, source installation, operation,
successor node, keys and a deadline. Carry it with the existing evidence. After commit and on each
retry, `cloud-worker.ts` checks that the current chart still names the successor as sole primary and
fences the source. It signs with the successor’s key and verifies Cloud’s reply.

**Cloud.** Add a test-only action in `account-http/src/app.ts` and the shared signing contract. Reuse
request freshness and IP and source-installation rate limits. Check both box keys and deadlines.
Under organisation, venue and current-installation locks, read scope from the source row. Require
active eligible remote access and no staged cell move. Portal revocation or replacement wins first.
Reuse registration supersession, service rows and monitor reset. In one transaction revoke the source
and move the retained placement in its own cell via `placement.ts` with the new peer. An authenticated
retry matches the named predecessor and peer and can read the committed move for a current,
unrevoked successor. Applying a move still requires fresh source confirmation. The reconciler
publishes the new signed route. The existing listener fences the source and the gateway invalidates
old cache entries on route change.

**Checks and delivery.** Reproduce the 503 first. Use real PostgreSQL in `tunnel-provision.test.ts`
for the signed move, expired or mismatched proof, stopped access, concurrent portal revocation, lost
reply and return to a previously serving box with fresh keys. Reuse `public-gate.test.ts` coverage.
Waitron’s `handover-controlled.e2e.test.ts` checks committed proof and the hold across restart and
emergency activation. `cloud-worker.test.ts` checks stale operation refusal and restart retry.
Open each PR within three hours. PR 1 covers the Waitron contract, keys and source proof (200 code
and 110 test lines). PR 2 adds the Cloud
reader (250 and 180). PR 3 wires the Waitron sender (110 and 80). In the successful paired Test Cloud
run, require trusted HTTPS 200 on the same menu, dish, photo, bundle and font from B, plus refusal
by the fenced box. Record the result in the Cloud public-menu backlog.
