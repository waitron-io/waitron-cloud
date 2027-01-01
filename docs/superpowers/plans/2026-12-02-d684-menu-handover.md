# D684 · Keep the menu and staff links after a planned handover

> 1 January 2027: moves now take backups along, and cover live venues behind `CLOUD_BOX_MOVES`, off by default. See the [contract](../../waitron-integration-contract.md#planned-handover).

In D676, B took over but the original menu link returned 503. Cloud still routed to A's placement.
Moving it required owner registration after revocation (`packages/registration/src/index.ts:237–258`,
`packages/remote-access/src/placement.ts:101–116`). After a signed planned move between local boxes on Test Cloud,
the same guest and staff HTTPS links should reach B. B gets a fresh staff certificate. Reconnect backups and staff email separately.

**Owner decision.** “Yes, planned only (Recommended)” on 2 December (`desk/done/20261202-2133-g-d684.md`).
“Build on that proof (Recommended)” at 12:25 on 3 December 2026 (`desk/done/20261202-2348-g-d684-proof.md`).
The move must land within the time to wipe and rejoin A, and the test must show A cannot serve before then.
You still approve in Cloud after a definite refusal or an outage. This covers Test Cloud local boxes.
Two takeovers before Cloud sees the first fall back to the owner reconnecting. The current-source
check refuses a move from B to C while Cloud still points to A.

**Shared proof.** A1818 covers the box in Waitron’s `docs/superpowers/plans/2026-12-02-a1818-planned-cloud-handover.md`.
A signs the compact UTF-8 array `["waitron-cloud-planned-handover-v1", origin, venueId, sourceInstallationId,
operationId, successorNodeId, successorCloudPublicKey, successorTunnelPublicKey, challengeNonce]` with its
registered Ed25519 key. Use `{payload, signature}` and canonical unpadded base64url for both fields, the
32-byte nonce and B's Ed25519 SPKI DER public key. B's 32-byte WireGuard key uses padded base64.
B signs a fresh `planned-handover` machine request with no lease, carrying A's exact envelope on submit.

**Cloud timing.** B requests a challenge with its fresh key and signed source installation ID. Verify B's signature
and current test source, then reuse the existing IP and source rate limits. Keep one live nonce per source and B key,
with a bounded process-local store. Refuse issuance at capacity. The Test Cloud Compose render shows one fixed-address
account container (`deploy/test-cloud/compose.yaml:57–73`). The sole account proxy target is `account:3000`
(`deploy/test-cloud/proxy.cfg:16–29`, `proxy.amazon.cfg:20–40`). One worker starts one account app
(`deploy/test-cloud/runtime.mjs:116–129`, `account-worker.mjs:84`). A different or restarted process refuses a new move.

Use the issuing process's elapsed clock. Reserve the nonce once, admit only if the 3 s database budget fits within 15 s
of issue, and recheck under lock before sending `COMMIT`. Use the timeout settings in
`packages/registration/src/ses-feedback-transaction.ts:22–24` for the work before commit. A saves a 20 s monotonic
hold after issue and before signing. Sending `COMMIT` by issue + 15 s leaves at least 5 s before that hold can end.
PostgreSQL defers cancellation during durable commit. The isolated 18.7 receipt brackets a delayed commit between
35.472 and 50.433 ms despite 50 ms limits. Qualification uses the measured lockout window. [PostgreSQL commit source](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xact.c#L2197-L2222)

1. **Lane I contract first** (about 80 code and 65 test lines). Add the shared format and machine action in
   `packages/contract/src/signing/installation-proof.ts` and export them from `packages/contract/src/index.ts`.
   Pin the bytes and reject changed fields in `installation-proof.test.ts`. Cloud pins the published A1818 version
   once available, following `2026-12-02-d676-contract-0286.md` for the lockfile and disposable inputs.
2. **Lane G reader** (about 320 code and 235 test lines, including both routes and the switch test, plus dependency files).
   Reproduce the 503 with the real PostgreSQL setup in `packages/account-http/test/tunnel-provision.test.ts`. B is active, Cloud
   still points to A and the original menu URL refuses. In `packages/account-http/src/app.ts`, wire challenge issuance
   at `/api/installations/planned-handover/challenge` and submission at `/api/installations/planned-handover`.
   Place `CLOUD_TEST_PLANNED_HANDOVER` alongside `TEST_CLOUD_LIVE_GUEST_MENU` in `deploy/test-cloud/compose.amazon.yaml:30`,
   `runtime.mjs:74–77` and `account-worker.mjs:50`. Enable it only for `test-venue-levels` and cover refusal outside
   test service levels in `deploy/test-cloud/runtime.test.mjs`. Lock the organisation, venue and source. Derive scope
   from A and refuse stale authority, stopped or ineligible access and staged cell moves. Share registration's installation/service
   insert and supersession in `packages/registration/src/index.ts`. Revoke A, reset monitoring and move the retained
   placement to B's fresh peer through `packages/remote-access/src/placement.ts` in one transaction.
   The existing reconciler publishes the route. Confirm B's installation and placement in the success reply.
   B uses existing signed renewal to get a lease (`packages/registration/src/installations.ts:150–162`).
   A rolled-back move is refused. A missing reply after sending `COMMIT` is unresolved. The same signed operation
   may read back under the venue lock, then check the committed successor and peer in a fresh query. If the lock
   still cannot be obtained, return retry. If the successor is absent, return retry while the issuing process still
   has time left in the 15 s window, even if the original request has yet to take the venue lock. Keep the deadline
   visible to readback through that window. Return “not moved” only once the window has elapsed or the issuing
   process is gone. Readback only inspects the route and works after restart or expiry without a stored nonce.
   PostgreSQL tests cover expiry under lock, wrong binding, replay, stopped access, revocation and lost reply,
   including a readback that takes the lock ahead of the original request and a readback after account restart.
   If the reader passes about 350 code lines, put lost-reply readback and its tests in a second pull request.
   Keep the switch off until both land and the paired checks pass.
3. **Lane I box work** (about 370 code and 250 test lines). Pin B's keys in the signed acceptance. Save A's hold
   in `peer-status-api.ts` before signing. A same-nonce retry keeps the original deadline. A different nonce needs a
   new hold. Persist the hold across a process restart and start a fresh hold on reboot or unreadable uptime.
   Gate reset, terminal rejoin and terminal restore in `reset-order-duty.ts`, `rejoin-command.ts` and `restore-command.ts`.
   Run the restart and restore checks in `handover-controlled.e2e.test.ts` and `restore-command.test.ts`. After both
   readers land, submit from `cloud-worker.ts` and `cloud-client.ts`, recheck the chart on retry and adopt credentials
   only after a matching success. `cloud-worker.test.ts` and `cloud-tunnel-provision.test.ts` check stale and lost replies.

**Paired checks.** In automatic Test Cloud mode, first identify A by its menu and staff responses. Restart and try
an early reset, rejoin and restore. Probe A directly without cache and require it to refuse serving until wiped and
rejoined. Use A1818's fastest supported return for A. Wait out the hold, rejoin as a spare, then activate it through
the emergency path. Submit B's held expired proof and require no change to A's route or
credentials. In the successful move, identify B on the original HTTPS menu, dish, photo, bundle, font and staff URLs.
On one observer's elapsed clock, record issue, commit send, durable readback and earliest return. Submit near issue + 12 s
and hold a database lock briefly to exercise most of the budget before sending `COMMIT` near issue + 15 s. Require A to
remain restricted through issue + 20 s within probe uncertainty and require durable readback before earliest return by
more than that uncertainty. In a disposable run at the same timing, show a delayed durable commit fails the comparison.
Run the automated old-box serving check in CI on every change touching the move, hold or rejoin path.
Run the measured rehearsal once on Test Cloud before enabling the switch. Record the measured wipe-and-rejoin
time and the move deadline in the pull request. Keep the switch off for normal Test Cloud use until the checks pass.
