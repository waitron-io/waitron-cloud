# D575 — Reserve the loopback test’s SeaweedFS admin HTTP port

The loopback gRPC test should start a working SeaweedFS 4.48 store when its first admin HTTP candidate is occupied, then verify that gRPC accepts loopback connections and refuses connections from the host’s non-loopback address. Build after Claude reviews the plan and the watcher clears it. Budget one hour to open the PR.

**What the failures establish.** Lane G recorded explicit admin HTTP refusals on ports 16352 in D703 and 15465 in D656. The test passes a random port from 14000–18999 directly to SeaweedFS. This range excludes the fixture’s service reservations and the 4.48 default admin HTTP port, 23646. The ranges used by `storage-admin-ports.test.mjs`, `storage-admin-exhaustion.test.mjs` and `scripts/ci-storage-admin-handoff.test.mjs` overlap the test’s range. Each is a possible competitor. The historical listener is unknown. [D703 job](https://github.com/waitron-io/waitron-cloud/actions/runs/47720611037/job/146307262909) · [D656 job](https://github.com/waitron-io/waitron-cloud/actions/runs/46190257102/job/141119262133)

1. **Reproduce before editing the fixture.** Temporarily instrument the existing loopback case with a disposable Node preload. Use `createAdminPortOwner` to bind a candidate on `127.0.0.1`. Record its marker and listener PID with `lsof`. Force that candidate once through the `crypto.randomInt` and `syncBuiltinESMExports` seam used in `scripts/ci-backup-storage-claim-before-bind.test.mjs`. Delegate all other draws. Run on a host with a non-loopback IPv4 address:

   `node --import "$probe" --test --test-isolation=none --test-name-pattern='^native admin gRPC accepts only loopback connections$' deploy/test-cloud/storage-admin-ports.test.mjs`

   Expect one real child to refuse `-admin.port` on the recorded port before the gRPC checks. Confirm the named listener survives cleanup. The 7 December local run forced 16353 and reproduced that refusal. `lsof` identified the controlled listener and it still returned its marker after the failure.

2. **Reserve only the port this case chooses.** In `scripts/backup-storage-fixture.mjs`, add an opt-in `reserveAdminHttp` option. Use the existing bounded allocation loop to claim and bind an optional ninth port in the original low range. Skip existing claims and `EADDRINUSE`, release the reservation socket just before spawn, and keep the claim until child cleanup. Pass `-admin.port` from that allocation and leave gRPC implicit. In `deploy/test-cloud/storage-admin-ports.test.mjs`, opt in only from the loopback case and remove its random flag injection. Keep the existing retry classifier. A recognized native bind refusal for an allocated port can retry once after cleanup when enabled. An unreserved explicit port, an unknown port or any unrelated exit still fails on the first attempt. Default and saved-option fallback cases keep their current behavior.

3. **Repeat the diagnostic and run the existing checks.** With the first candidate still occupied, expect one native spawn on a different HTTP port, a successful readiness bucket creation, the original owner marker after cleanup, and both existing gRPC assertions to run and pass. Remove the disposable instrumentation under the 30 November rule.

   `node --test deploy/test-cloud/storage-admin-ports.test.mjs deploy/test-cloud/storage-admin-exhaustion.test.mjs deploy/test-cloud/storage-startup.test.mjs scripts/ci-backup-storage-claim-before-bind.test.mjs scripts/ci-storage-admin-handoff.test.mjs`

   Check the test counts and confirm that the explicit refusal, fallback, claim handoff and bounded retry cases ran.

4. **Update both backlog entries in the PR.** In `docs/backlog.md` and `docs/backlog/storage-cache-fixture.md`, update D575 and “Parallel storage-cache fixture failure on main.” Record the before-and-after result and delete the completed explicit HTTP reservation work. Keep historical attribution, the original cache rejection, default-listener failures and unrelated timeouts open.

**Expected diff.** Fixture about 15–20 lines added and 5–8 removed. Existing test about 2 added and 3 removed. Scope is the local fixture and its backlog entries. Production changes, new suites and broader platform diagnosis are out of scope.
