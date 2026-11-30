# D668 remote access readiness implementation plan

Lane G draft for Claude review. In the 30 November D643 trial HTTPS worked while Cloud and the box showed `provisioning`. Set `ready` from existing checks, return to `provisioning` when they fail, and prove both locally.

## Use the existing monitor

- Placement sets `provisioning` (`packages/remote-access/src/placement.ts:125`). Test Cloud's manifest worker publishes signed routes and coordinates certificate issuance (`deploy/test-cloud/remote-runtime.mjs:105–145`). `packages/remote-access/src/gateway-cli.ts:60–90` applies routes and WireGuard peers.
- Test Cloud runs the probe and monitor (`deploy/test-cloud/compose.yaml:94–123`, `deploy/test-cloud/runtime.mjs:10`). `packages/remote-access/src/probe.ts:73–92,176–201` verifies staff TLS through the tunnel and public TLS through the gateway. After the public challenge, the 200 availability response comes from Waitron over WireGuard (`public-gate.ts:252–273`). `probe-observations.ts:45–60` checks installation, revision and both active names before recording results.
- In `packages/registration/src/monitoring.ts:28–64`, use the current test installation lock and match observations to its placement, revision and active names. Require both healthy checks within the existing freshness window (five minutes by default), both certificate validity windows to include now, and no moved-record warning on an active custom name. Update only the changed state. Demote `ready` on the next monitor pass if the placement or evidence is missing, failed, stale or expired. Keep disabled, revoked and superseded rows out of transitions. A replacement needs its own evidence even with the same names.
- The signed configuration read returns this state (`packages/registration/src/installations.ts:54–73,155–163`). The staff display also needs fresh box-reported health (`apps/portal/src/remote-types.ts:68`). Per D643, Waitron's `apps/server/src/cloud-customer-menu.ts` gates Copy link and QR on `ready`. Sharing, Cloud's block and menu port 8443 remain separate (`public-gate.ts:76–86,140–155`).

## Prove the change locally

1. Extend the PostgreSQL product tests in `packages/registration/test/monitoring.test.ts`. Check promotion and recovery, demotion for either failed check, stale or expired evidence or a moved custom name, and refusal to promote from old names, revisions or predecessor results. Check disabled and revoked rows, unchanged configuration and revision, and `installationView`. Run the first command before the change to see promotion stuck at `provisioning` and demotion stuck at `ready`, then rerun after the fix.
2. In `scripts/test-local-remote.mjs:255–292`, replace the manual `ready` write with real gateway probes, the observation store and a monitor pass. Check Cloud and the paired box after normal refresh. Reuse the peer stop and restart to check demotion and recovery while the second venue stays ready. Keep existing assertions. Update `docs/local-monitoring.md` and `docs/backlog.md` with the result.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/monitoring.test.ts
WAITRON_CHECKOUT=/absolute/path/to/waitron node scripts/test-postgres.mjs exec node scripts/test-local-remote.mjs
```

Use the existing [proof build steps](../../local-remote-access.md#run-the-proof). Estimate 20–35 product lines, 65–100 test lines and 15–25 proof lines. Scope is test service and disposable checks. No worker, migration, contract, endpoint or proof tooling additions.

**Review gaps.** The probe labels results with the database assignment. TLS carries no peer or cell identity, so the driver must settle whether same-name handover needs stronger evidence. Confirm both active names are reachable and trusted from the Test Cloud probe container. The Amazon layout defaults to staging certificates, and the probe uses standard trust (`deploy/test-cloud/compose.amazon.yaml:56`, `deploy/test-cloud/runtime.mjs:26`).

**After landing and separate booking.** Add one test dish with a photo to the paired box's test menu. Pass only when Cloud and the refreshed box show `ready` and both Copy link and the scanned QR open the same active HTTPS menu with that dish and photo in fresh phone windows over mobile data. Remove the test dish after the attempt and verify its removal. Record unavailable names as unproved.
