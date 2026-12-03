# D684 · Keep the menu and staff links after a planned handover

In D676, box B took over but the original menu link returned 503 until the owner reconnected it
(`docs/backlog.md`, Public customer menus).
After a signed planned move between local boxes on Test Cloud, Cloud should send the same menu
and staff HTTPS links to B and retire A's credentials. B gets a fresh staff certificate. Reconnect
backups and staff email separately, as agreed on 2 December in `desk/done/20261202-2133-g-d684.md`.

**Owner decision.** At 12:25 on 3 December 2026 the owner chose “Build on that proof (Recommended)”.
The watcher recorded the choice and its scope in `~/waitron-campaign-g/questions.md` at 12:25 and in
`~/waitron-campaign-shared/desk/done/20261202-2348-g-d684-proof.md`. The move must land within the
measured time to wipe and rejoin A, and the test must show A cannot serve before then. You still
approve in Cloud after any refusal or outage. Production, hosted venues and emergency moves are outside scope.

**Shared proof.** Follow Lane I's `docs/superpowers/plans/2026-12-02-a1818-planned-cloud-handover.md`
and the watcher's 23:36 and 23:41 notes on 2 December. Cloud issues a one-use challenge. A signs the compact UTF-8 JSON array
`["waitron-cloud-planned-handover-v1", origin, venueId, sourceInstallationId, operationId, successorNodeId, successorCloudPublicKey, successorTunnelPublicKey, challengeNonce]`
with its registered Ed25519 key. Use `{payload, signature}` and canonical unpadded base64url for both
fields, the 32 random nonce bytes and B's Ed25519 SPKI DER public key. B's 32-byte WireGuard key uses
padded base64. B signs the Cloud request carrying A's exact envelope.

**Cloud timing.** Keep the challenge in the issuing account process. Use its monotonic clock, which
measures elapsed time independently of wall time, to check the 15 s age on submission and under lock
before sending `COMMIT`. Admit a move only with room for the 3 s transaction budget inside those 15 s.
Refuse new moves with unknown, expired or spent challenges. Keep this state local and bounded.
A restart or another instance cannot start a move with the old challenge. Test Cloud runs one account replica at a
fixed address (`deploy/test-cloud/compose.yaml:57–73`, confirmed by the static Compose render).
The public account HTTPS listener defaults to the `account` backend (`deploy/test-cloud/proxy.amazon.cfg:20–40`),
whose sole target is `account:3000` (`deploy/test-cloud/proxy.cfg:16–29`). `deploy/test-cloud/runtime.mjs:10,116–129`
launches one worker, which starts one app (`deploy/test-cloud/account-worker.mjs:84`, `packages/account-http/src/server.ts:28–36`).

Use the remaining budget for PostgreSQL lock waits, individual statements and the open transaction,
following `packages/registration/src/ses-feedback-transaction.ts:22–31`. PostgreSQL disables its
transaction timer and defers cancellation before the durable commit, so even a client timeout cannot
recall it. In the 18.7 readback, a pre-commit sleep rolled back. With all three limits at 50 ms, a
fresh connection saw the delayed write after the 50 ms mark. The commit was bracketed at 35.472 and
50.433 ms. Use the measured return margin. [PostgreSQL commit source](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/transam/xact.c#L2197-L2222), `~/waitron-campaign-g/receipts/d684-menu-handover/postgres-commit-budget-readback.log`.

1. **Lane I contract first** (about 80 code and 65 test lines). Add the format in `packages/contract/src/signing/installation-proof.ts`
   and export it from `packages/contract/src/index.ts`. Pin the bytes and reject changed fields in `installation-proof.test.ts`.
2. **Lane G reader and Lane I source changes after the contract.** Lane G wires the test-only reader in
   `packages/account-http/src/app.ts` and `deploy/test-cloud/account-worker.mjs`. Reuse the IP and installation rate limits
   in `tunnel-provision.ts`. Derive scope from A's row and lock organisation, venue and current installation.
   Refuse stale authority, stopped or ineligible access and staged cell moves. In one transaction reuse
   `packages/registration/src/index.ts` supersession and monitor reset and `packages/remote-access/src/placement.ts`
   to revoke A and transfer its retained route to B's fresh peer. The existing `reconciler.ts` publishes it.
   If the reply is lost, read back the same committed move only after authenticating the matching current successor
   and peer. A timeout after sending `COMMIT` leaves an unknown result until that readback. Use real PostgreSQL in
   `packages/account-http/test/tunnel-provision.test.ts` for expiry under lock, wrong bindings, stopped access,
   competing revocation, replay, restart, return with fresh keys and a lost reply. Keep the existing gateway cache checks
   in `packages/remote-access/test/public-gate.test.ts`. About 250 code and 180 test lines.
   Lane I pins B's keys in `handover-acceptance.ts` and `handover-source-api.ts`. In `peer-status-api.ts`, A checks the
   exact controlled restriction and writes the 20 s monotonic hold before signing. Same-boot restart keeps the deadline,
   reboot starts a full hold, and unreadable uptime requires a fresh full hold. Lane I gates `reset-order-duty.ts`,
   `rejoin-command.ts` and `restore-command.ts` and checks restart and restore in `handover-controlled.e2e.test.ts` and
   `restore-command.test.ts`. Those files are under `apps/server/src/`. About 250 code and 160 test lines.
3. **Lane I sender, then paired check.** After both changes, `cloud-worker.ts` and `cloud-client.ts` recheck the chart and
   A's restriction on send and retry, and match the reply before adopting credentials. Cover stale operations and lost replies
   in `cloud-worker.test.ts` and `cloud-tunnel-provision.test.ts`. About 120 code and 90 test lines.

**Paired checks.** Lane G owns Cloud and HTTPS observations, Lane I drives the real box paths. On one harness monotonic
clock, record local handover commit, nonce issue, hold and signature, database commit send and durable readback, restart,
wipe, rejoin and first actual return to serving. Probe A directly with uncached menu and staff requests before and after
restart. Attempt early reset, terminal rejoin and restore of a pre-handover backup, then take the fastest supported wipe,
rejoin and activation path without operator delays. Any serving before wipe and rejoin fails. From the same handover
milestone, the earliest return's lower bound must exceed the latest durable commit readback, including an admitted
request that uses nearly the full transaction budget. Count probe and polling uncertainty in the bounds.
Submit B's held proof after A returns. Cloud must refuse it and preserve A's route and credentials. In the automatic
control, B serves trusted HTTPS on the original menu, dish, photo, bundle, font and staff URLs. Keep the switch off
outside the isolated rehearsal until both controls and the margin pass. Record the measurements in `docs/backlog.md`.
