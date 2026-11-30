# D668 remote access readiness

The D643 phone trial reached Waitron over HTTPS while Cloud and the paired box showed
`provisioning`. Use Cloud’s existing checks to set and clear `ready` so the paired box can
offer **Copy link** and the QR code. The later phone check qualifies both controls.

## Build

- Reuse the existing monitor in `packages/registration/src/monitoring.ts:28–64`. The
  public probe verifies TLS and completes an availability request through the published
  route over WireGuard. The staff probe verifies the certificate served by Waitron through
  the tunnel. One state covers both names, so a staff-only failure also hides the menu link
  and QR after refresh. Reuse the moved-record warning to exclude a custom name that
  Cloud knows points elsewhere.
  See `packages/remote-access/src/probe.ts:73–92,176–201` and `public-gate.ts:252–273`.
- Under the current test installation’s existing lock, use its placement and the observations
  matching its installation, revision and active names. Require healthy public and staff
  observations within the existing freshness window (five minutes by default) and valid
  certificates. Move `provisioning` to `ready` when all pass. Return to `provisioning`
  on the next pass if evidence fails or is missing, stale or expired. Change only the state. A new revision would invalidate the
  probe observations that support it. Transitions apply to active, current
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
   DNS guard. Check that rows for old names, revisions or predecessors cannot promote
   the current installation. Check the excluded states and unchanged configuration and
   revision. Run before the change and observe the missing transitions. Rerun after the fix.
2. In `scripts/test-local-remote.mjs:255–292`, remove the manual state write. Keep the
   first authenticated refresh and synthetic staff health report. Record both real probes,
   schedule and run the monitor, then refresh again and check `GET /management-api/cloud/customer-menu`
   for `ready` and its HTTPS origin. In the stale phase, refresh to check the box reports
   `waiting`, then re-probe, run the monitor and refresh to check `ready` again. Verify Cloud
   state through the existing peer and gateway outages and recoveries, including the other
   venue’s isolation. Keep existing assertions. Update `docs/local-monitoring.md` and
   the D643 backlog entry.

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/monitoring.test.ts
WAITRON_CHECKOUT=/absolute/path/to/waitron node scripts/test-postgres.mjs exec node scripts/test-local-remote.mjs
```

Use the [proof build steps](../../local-remote-access.md#run-the-proof). Estimate 20–35
product lines, 65–100 test lines and 20–35 lines in the existing rehearsal.

Before booking the phone, require fresh healthy public and staff probe rows for the paired
installation. If either fails, defer the booking and record the cause. The probe uses normal
TLS trust and the Amazon layout defaults to staging certificates (`probe-cli.ts:18`,
`deploy/test-cloud/compose.amazon.yaml:56`). In the booked window verify both D643 menu
switches, add one test dish with a photo yourself, and use **Refresh status** on the box.
Pass when Cloud and the box report `ready` and Copy link and the scanned QR open the same
HTTPS menu with the photo on mobile data. Remove the dish and verify removal.
