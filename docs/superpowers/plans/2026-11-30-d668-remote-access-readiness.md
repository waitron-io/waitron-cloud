# D668 remote access readiness

The D643 phone trial reached Waitron over HTTPS while Cloud and the paired box showed
`provisioning`. Use Cloud’s existing checks to set and clear `ready` so the paired box can
offer **Copy link** and the QR code. The later phone check qualifies both controls.

## Build

- Reuse the existing monitor in `packages/registration/src/monitoring.ts:28–64`. The
  public probe verifies TLS and completes an availability request through the published
  route over WireGuard. The staff probe verifies the certificate served by Waitron through
  the tunnel. Require both because the same service state describes both names. Reuse the
  moved-record warning to exclude a custom name that Cloud knows points elsewhere.
  See `packages/remote-access/src/probe.ts:73–92,176–201` and `public-gate.ts:252–273`.
- Under the current test installation’s existing lock, use its placement and the observations
  matching its installation, revision and active names. Require two healthy, fresh observations
  (five minutes by default) and currently valid certificates. Move `provisioning` to `ready`
  when all pass and `ready` back to `provisioning` on the next pass if evidence fails or is
  missing, stale or expired. Change only that state. Transitions apply to active, current
  installations in those two states. The probes establish reachability for the active names.
  During a same-name move or replacement, a fresh probe can follow the predecessor’s route
  until the gateway updates. Treat readiness as a display signal about reachability. The
  existing move and replacement checks remain the authority for identifying the new peer.
- Waitron at `594a95e9c4` accepts an equal revision and saves the returned view on refresh
  (`apps/server/src/cloud-installation.ts:68–82,337–358,383–397`). The menu status endpoint
  reads this saved state (`apps/server/src/cloud-api.ts:180–188` and
  `cloud-customer-menu.ts:18–29`). The staff display also reads its existing box health report
  (`apps/portal/src/remote-types.ts:68`). Keep the change in the current Test Cloud service,
  monitor and read paths. Test Cloud already runs the probe and monitor
  (`deploy/test-cloud/compose.yaml:94–123`).

## Prove it

1. Extend `packages/registration/test/monitoring.test.ts`. In PostgreSQL, check promotion
   and recovery, demotion on either failure and on stale or expired evidence, and the custom
   DNS guard. Check that old names, revisions and predecessors cannot promote the current
   installation. Check the excluded states and unchanged configuration and revision. Run
   before the change and observe the missing transitions, then rerun after the fix.
2. In `scripts/test-local-remote.mjs:255–292`, replace the manual state write with existing
   probe recording and the first monitor pass. Use the existing authenticated refresh, then read
   `GET /management-api/cloud/customer-menu` on the fixture box for `ready` and its HTTPS
   origin. Verify Cloud state during the peer and gateway outages, stale phase and recoveries,
   including the other venue’s isolation. Keep existing assertions. The fixture’s existing
   synthetic box health report exercises staff status separately. Update
   `docs/local-monitoring.md` and the D643 backlog entry.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/monitoring.test.ts
WAITRON_CHECKOUT=/absolute/path/to/waitron node scripts/test-postgres.mjs exec node scripts/test-local-remote.mjs
```

Use the [proof build steps](../../local-remote-access.md#run-the-proof). Estimate 20–35
product lines, 65–100 test lines and 20–35 lines in the existing rehearsal.

After landing, check the paired installation has two fresh healthy probe observations before
booking the phone. The worker uses normal TLS trust, and the Amazon layout defaults to staging
certificates (`packages/remote-access/src/probe-cli.ts:18`, `deploy/test-cloud/compose.amazon.yaml:56`).
If a probe fails, record its cause before booking. Add a test dish with a photo. Verify the
refreshed box shows `ready` and that Copy link and the scanned QR open the same HTTPS menu
with the photo on mobile data. Remove the test dish and verify removal.
