# D643 public customer menu implementation plan

A phone on mobile data can open a read-only menu at its test venue’s assigned or custom HTTPS name. After switch-off, a fresh request gets 404 within one minute. Connected and Hosted qualify, including trials. The watcher assigned Cloud’s work on 25 November. [Customer-menu design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-24-customer-menu-design.md) · [Joint design](https://github.com/clintongormley/waitron/blob/bd5d2dbf1976ede08efc2ebaf0e01b9063aaf884/docs/superpowers/specs/2026-11-25-customer-menu-public-access.md)

**Test cut, 25 November 17:20.** Cloud forwards the box’s cache headers. Pages and data have at most 60 seconds of total freshness, including upstream age. Keep the content-named asset lifetime. Cloud caching, including photos, is due before production. During takeover the withdrawn route can briefly refuse TLS or return 421. An explicit venue block stays until lifted.

## PR 1a. Venue block and private authority

Build now. Reuse `readGuestMenuRelease` in the private account worker, with opt-in `test-venue-levels` and both test Compose files. Admit eligible non-blocked venues. Bound authority reads to four in flight with a short wait inside one second. Make the owner block and test switch work without `GUEST_ORIGIN` or a saved menu. Change the account app and server, `account-http/src/{guest-menu,remote-access}.ts`, and portal `remote-{types,controller,screen}.ts` and `locale.ts`. The reader tests eligibility, trials and blocks. `account-http/test/guest-menu.test.ts` tests the owner check. `apps/portal/test/guest-menu-browser.test.ts` tests the control. Estimate 120 code and 80 test lines.

## PR 1b. Disabled gateway

Build now with a synthetic TLS box and an injected path matcher. Change `public-gate.ts`, `gateway-cli.ts`, `config.ts` and `public-gate.test.ts`. Leave routed menu paths at 404 by default. Refuse enablement with signed metering before network startup. Count menu traffic separately from availability and keep the browser challenge off menu paths. Serve readable 404, 429 and 503 pages.

Match Host and TLS name to the signed route. Allow only GET and HEAD, verified with the staff name upstream. Allow framing on menu pages. Forward approved headers and stream bytes without cookies. Recheck the block and signed route when upstream headers arrive. Start with four forwards per venue, 16 globally, five seconds of upstream inactivity and 2 MiB per reply. Allow a short wait for a forward slot and hold it until the reply finishes or closes, with a slow-reader deadline. Test admit, refuse and read failure here. Estimate 145 code and 100 test lines.

## Disabled gateway redirect follow-up

A synthetic box can redirect a visitor to the published menu’s default
language. The browser follows the 302 on the public hostname so its address
bar shows the language URL. The 28 November 04:46 watcher note supplies the
route contract. Stock gateways still start with live menus disabled.

In `packages/remote-access/test/public-gate.test.ts`, add the root, menu and
language paths to the loopback fixture’s page matcher and send root requests
to the fake menu responder. First show a valid 302
fails today. Check the relative Location, 60-second cache cap, upstream Age
and Vary, and that a new public request reaches the target page. Check refusal
for a destination with a backslash, the availability page and a menu address
the matcher refuses. Each case exercises one separate rule.
Check that a block at the second authority read suppresses the 302.
Run `pnpm --dir packages/remote-access exec node --test test/public-gate.test.ts`
and observe the valid redirect assertion fail before implementation.

In `packages/remote-access/src/public-gate.ts`, handle a 302 from a page after
rechecking route and authority. Require a Location shaped as `/`, `/<address>`
or `/<address>/<language>`, with only letters, digits and hyphens in segments.
The menu matcher must admit it as a page and it must be outside the availability
paths. Send an empty 302 with Location, the existing page cache policy and
Vary, `nosniff` and `no-referrer`. Use the existing 503 for a 302 outside the
contract. The browser’s new request takes the normal authority path. Run the
gate test file and `pnpm typecheck`. Mention the verified relative redirects
in the D643 backlog entry. Estimate 20 product and 45 test lines.

## PR 1c. Pair and enable

Serve a published, read-only menu with photos at the venue’s active HTTPS name on an opted-in test gateway.
The designated `waitron.local` box is paired to shared Test Cloud at Waitron `076bbc6ec48fee485f4647926ba1b9d26d10845b`.
Local `git merge-base --is-ancestor` confirmed it contains #4568 (`c894f87f4ec4573f567fd3a1db2c6e5538a50c8c`).
Read back the designated installation’s signed route and peer handshake, staff TLS on the tunnel at 8443, and active public hostname with matching trusted HTTPS.
[A1637 box contract](https://github.com/clintongormley/waitron/blob/c894f87f4ec4573f567fd3a1db2c6e5538a50c8c/docs/superpowers/plans/2026-11-28-h-a1637-public-customer-menu.md)

1. In `packages/remote-access/test/public-gate.test.ts`, first add a page-query case expecting the box’s relative 302 and run it to observe the failure.
   Use literal HTTP request targets and check the exact target seen by the TLS box for all three page shapes, including `?` and repeated or escaped query values.
   Check GET and HEAD, a follow-up to the same path with the query removed, and valid assets and photos. Assert no box request for queried
   reserved routes, malformed raw paths and refused asset or photo targets.
   In `packages/remote-access/src/public-gate.ts`, match before the first `?` without decoding or normalising. Keep availability and all challenge paths
   reserved even with queries and retain their existing responses. Admit `/`, `/<address>` and `/<address>/<language>` for GET and HEAD.
   Addresses match `[a-z0-9][a-z0-9-]{0,62}` without a trailing hyphen. Languages match `[A-Za-z0-9-]+`. Forward the original page target intact.
   Under `/_customer-menu/`, allow flat `assets/` filenames made of letters, digits, dots, underscores and hyphens, excluding `.` and `..`, plus
   `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` and `photos/v1/<64-lowercase-hex>.<jpg|png|webp>/<square|display>/<x>-<y>-<zoom>.webp`.
   Use unsigned decimal integers without leading zeroes except `0`. Refuse asset and photo queries. The box checks exact files and recipes.

2. In `packages/remote-access/src/{gateway-cli,config}.ts`, use the signed tunnel address on 8443 with the existing CA verification,
   staff TLS name and staff Host. Reuse the gate’s checks before forwarding and at box response headers. Each sends private GET to
   `http://10.79.0.3:3445/guest-menu/<signed venue ID>` with the request cancellation signal, a one-second deadline and `redirect: 'error'`.
   Map 204 to allow, 404 to deny and all other results, redirects and timeouts to 503. Pin those HTTP outcomes in one gateway adapter test in
   `public-gate.test.ts`, including the signed venue ID and cancellation. Keep eligibility outcomes in `packages/remote-access/test/guest-menu.test.ts`
   and leave the existing late-block fixture intact. Test that gateway startup refuses `GATEWAY_LIVE_GUEST_MENU=1` with production `NODE_ENV`,
   outside `test-venue-levels` or with signed metering, before network startup. Default to off.

3. In `deploy/test-cloud/runtime.mjs`, carry the gateway flag through `testRuntimeEnvironment` into `launchTestRuntime`’s explicit child env.
   Refuse production at the builder too, since it rebuilds the env. Keep `TEST_CLOUD_LIVE_GUEST_MENU` account-only. In
   `deploy/test-cloud/compose.yaml`, pass the account flag and `CLOUD_VENUE_SERVICE_LEVELS` to account, with venue mode also on gateway and manifest worker.
   Put the gateway flag only on gateway. Render `deploy/test-cloud/compose.amazon.yaml` after root and LAN and check its environment map
   preserves the gateway flag while its anchor fixes venue mode to `test` and `CLOUD_TEST_SERVICE_PLANS` to `0`. Port 3445 stays unpublished.
   First fail and then pass `deploy/test-cloud/{runtime,deployment}.test.mjs` on the child env and both rendered layouts, including defaults and role isolation.
   Run `pnpm --dir packages/remote-access exec node --test test/public-gate.test.ts`, then
   `node scripts/test-postgres.mjs exec pnpm --dir packages/remote-access exec node --test test/guest-menu.test.ts`,
   `node --test deploy/test-cloud/runtime.test.mjs deploy/test-cloud/deployment.test.mjs` and `pnpm typecheck`.

4. Gate the code PR on the LAN check. Reuse the worker, private CA, loopback gateway and signed peer setup in `deploy/test-cloud/remote-proof.test.mjs`.
   Its `TEST_CLOUD_REMOTE_PROOF_IMAGE=<local-image> node --test deploy/test-cloud/remote-proof.test.mjs` proves routing with stub peers.
   For a one-time menu check use a disposable test-venue-mode project and a synthetic venue from the exact Waitron pin above. Reuse the paired
   client and native staff certificate setup from `scripts/test-cloud-paid-remote.test.mjs`, whose stock run uses the verifier pin and a staff adapter.
   Exercise the real customer listener and the exact-pin tunnel companion on 8443. Use per-client name mapping and the private CA with TLS verification on.
   For the isolated custom name, reuse local name and certificate setup from the [two-cell proof](../../local-remote-access.md#run-the-proof).
   The [LAN gateway proof](../../test-cloud.md#local-remote-authority) binds HTTPS and WireGuard to loopback, so it can prove the isolated
   menu path only. If the readbacks cannot establish a link on the designated pairing, ask the watcher whether the isolated result satisfies the
   code-PR gate or the PR waits for a separately coordinated designated-route check. Preserve the shared box, its pairing and deployment during the LAN gate.

5. With a synthetic photo menu, open the assigned and custom active HTTPS names in turn if the route carries one public name at a time.
   Check a query redirect, the Cloud owner block and a fresh 404 within one minute of switching sharing off on the box. Record status, elapsed time
   and requests for one photo-menu open against 120 per minute per address. Record any missing name as unproved. Use existing names and trust.
   Repeat on the owner’s phone over mobile data on the shared Amazon Test Cloud, after D621’s first Prepare capture and in a window coordinated
   with Lane J’s email trial on the same pairing. On that venue, open the URL from Copy link, scan the dashboard QR and load its Embed on a separate page.
   Check that all three use the saved menu’s active HTTPS address. Wider enablement waits for upgrade, takeover (including cached assets) and outage checks,
   four phones on shared Wi-Fi, and sale and till image timing. Use the [Amazon layout](../../test-cloud.md#configure-a-separate-https-test-name)
   with existing reachability and certificates. Any new DNS, public issuance or AWS access needs its own authority.

Update `docs/backlog.md` and `docs/test-cloud-service-controls.md`. Estimate 65–95 code and 95–130 test lines.
Dashboard changes stay with A1639. Hosted-copy retirement, gateway caching and production rollout follow separately.

## PR 2. Retire the hosted copy

After paired proof, close old publication, remove `/m/<venue>` and its copy controls, then reserve a migration to clear pages and keep blocked rows in the same table. Update Remove’s automatic takedown and `guestMenuShared` in `installations.ts`. Check `proxy.amazon.cfg`, `bootstrap.mjs`, both runtimes, `server-cli.ts`, `server.ts`, `app.ts`, `guest-menu.compose.yaml`, `.env.example` and the language preference and match modules. Remove signed copy actions jointly after Waitron #4266. Update the test guides, backlog and integration contract. Estimate 160 code and 100 test lines.
