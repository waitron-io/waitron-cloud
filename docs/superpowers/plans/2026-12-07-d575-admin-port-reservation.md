# D575 — Let the loopback test start with an occupied SeaweedFS admin HTTP port

The loopback gRPC test should start a working SeaweedFS 4.48 store when its first admin HTTP candidate is occupied, then verify that gRPC accepts loopback connections and refuses connections from the host’s non-loopback address. Claude’s plan review proposed using saved options. The watcher cleared that route on 7 December 2026 at 01:41 CET. Budget one hour to open the PR.

**What the failures establish.** Lane G recorded explicit admin HTTP refusals on ports 16352 in D703 and 15465 in D656. The test passes a random port from 14000–18999 directly to SeaweedFS. This range excludes the fixture’s service reservations and the 4.48 default admin HTTP port, 23646. The ranges used by `storage-admin-ports.test.mjs`, `storage-admin-exhaustion.test.mjs` and `scripts/ci-storage-admin-handoff.test.mjs` overlap the test’s range. Each is a possible competitor. The historical listener is unknown. [D703 job](https://github.com/waitron-io/waitron-cloud/actions/runs/47720611037/job/146307262909) · [D656 job](https://github.com/waitron-io/waitron-cloud/actions/runs/46190257102/job/141119262133)

1. **Reproduce before editing the fixture.** Temporarily instrument the existing loopback case with a disposable Node preload. Use `createAdminPortOwner` to bind a candidate on `127.0.0.1`. Record its marker and listener PID with `lsof`. Force odd port 16353 on the first `randomInt(14000, 19000)` call through the `crypto.randomInt` and `syncBuiltinESMExports` seam used in `scripts/ci-backup-storage-claim-before-bind.test.mjs`. Delegate all other draws. Run on a host with a non-loopback IPv4 address:

   `node --import "$probe" --test --test-isolation=none --test-name-pattern='^native admin gRPC accepts only loopback connections$' deploy/test-cloud/storage-admin-ports.test.mjs`

   Expect one real child to refuse `-admin.port` on the recorded port before the gRPC checks. Confirm the named listener survives cleanup. The 7 December local run forced 16353 and reproduced that refusal. `lsof` identified the controlled listener and it still returned its marker after the failure.

2. **Use saved settings for the loopback check.** Write `admin.port` to `data/mini.options` in the existing spawn hook of `deploy/test-cloud/storage-admin-ports.test.mjs`, and keep `-v=1` for the gRPC port log. The occupied-HTTP case already uses these settings. SeaweedFS can choose a different HTTP port on its first start and derive the implicit gRPC port. Keep the existing gRPC assertions and the separate explicit-refusal case.

3. **Repeat the diagnostic and run the existing checks.** With the first candidate still occupied, expect one native spawn on a different HTTP port, a successful readiness bucket creation, the original owner marker after cleanup, and both existing gRPC assertions to run and pass. Remove the disposable instrumentation under the 30 November rule.

   `node --test deploy/test-cloud/storage-admin-ports.test.mjs deploy/test-cloud/storage-admin-exhaustion.test.mjs deploy/test-cloud/storage-startup.test.mjs scripts/ci-backup-storage-claim-before-bind.test.mjs scripts/ci-storage-admin-handoff.test.mjs`

   Check the test counts and confirm that the explicit refusal, fallback, claim handoff and bounded retry cases ran.

4. **Update both backlog entries in the PR.** In `docs/backlog.md` and `docs/backlog/storage-cache-fixture.md`, update D575 and “Parallel storage-cache fixture failure on main.” Record the before-and-after result and remove the completed loopback startup work. Say explicitly that the holders of CI ports 16352 and 15465 remain unknown. Keep the original cache rejection, default-listener failures and unrelated timeouts open.

**Expected diff.** Existing test about five lines added and three removed, plus backlog updates. Scope is the local fixture and its backlog entries. Production changes, new suites and broader platform diagnosis are out of scope.
