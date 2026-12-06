# D112-S · One named test box for Spain’s guest menu

This plan records the retired exception for the December Madrid Staging rehearsal.
Use the production settings for the next Spain pilot. [Production settings](../../waitron-integration-contract.md#live-guest-menu-controls)

The owner chose “Let one named test box on for the guest-menu check, and take the exception out afterwards” (picker relayed in Lane G `questions.md`, 4 December at 20:13). D115’s phone check takes priority. Madrid setup precedes public use.

## Code and local checks

1. Add `named test box reader requires the exact current placement` in `packages/remote-access/test/guest-menu.test.ts`. See the valid request fail with 404. In `packages/remote-access/src/guest-menu.ts`, require the configured venue, installation and exact ES test cell, with current placement, no revocation and sharing unblocked. Check 404 with pin off, wrong IDs or cell, no placement, blocking, revocation or replacement.
2. In `packages/account-http/src/server-cli.ts`, add `CLOUD_NAMED_TEST_BOX_INSTALLATION_ID`. Use it with `CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID` and `CLOUD_PRODUCTION_TUNNEL_CELL_ID` to select existing pinned tunnel mode. Require all three lowercase UUIDs, production, existing plans and `CLOUD_INSTALLATION_ISSUER_KEY` when enabled. In `packages/account-http/src/server.ts`, pass that installation and cell pin to the private reader. Extend `production tunnel CLI` and `production account starts` in `packages/account-http/test/server.test.ts` for default off, refusal and pin wiring. Update `docs/backlog.md`. Estimate 30–60 product lines and 80–150 test lines.

From the root after clearance, see new checks fail, then pass alongside existing cases.

```sh
node scripts/test-postgres.mjs --dir packages/remote-access exec node --test --test-concurrency=1 test/guest-menu.test.ts
node scripts/test-postgres.mjs --dir packages/account-http exec node --test --test-concurrency=1 --test-name-pattern='production tunnel CLI|production account starts|the configured box allocates|only the signed production pilot' test/server.test.ts test/tunnel-provision.test.ts
pnpm --dir packages/remote-access exec node --test --test-name-pattern='warm menu replies|production gate|verified box TLS|production gateway requires its private reader' test/public-gate.test.ts
```

## Madrid prerequisite and withdrawal

1. **Tunnel.** Pair the preproduction box with the exception off, then restart the account with the three settings for that venue, its installation and its cell. Existing pinned provisioning admits only that signed installation.
2. **Publication.** Madrid needs the gateway, publisher, WireGuard UDP 51820 and DNS permissions for the two assigned names. Place only this test box in Madrid, in one ES test cell. Reuse [Test Cloud’s proxy split](../../../deploy/test-cloud/proxy.amazon.cfg) for one public 443 listener. Remove the cell and restore gateway settings after withdrawal.
3. **Certificates.** With one test placement and no custom names, the existing exchange accepts its assigned box name. The publisher handles both certificates. Leave `GATEWAY_UPSTREAM_CA` unset and keep Waitron’s staff socket private for renewal.
4. **Menu.** Forward only 8443 from the production guest-only gateway to the menu socket. Repeat the paired local run with a test-stamped box and all three settings. In Madrid, scan over mobile data. Require synthetic menu and photos, both HTTPS legs verified and staff refusal. Disable other worker effects. Keep test identity and zero sales, fiscal records, tax submissions or releases. [Guest check](../../test-cloud-service-controls.md#check-the-public-menu-as-a-guest)

**Cost, 3 December.** One Madrid t3.small, 20 GB gp3 and IPv4 cost $21.78 per 720 hours before tax, egress and CPU credits. Stop if the stack exceeds that machine’s capacity. Reuse Spain’s DNS delegation and free Let’s Encrypt issuance. Metered DNS and setup labour are additional. [Madrid EC2 and gp3](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json) · [IPv4](https://aws.amazon.com/vpc/pricing/) · [Let’s Encrypt](https://letsencrypt.org/about/)

**Withdraw on either result.** Revoke the installation to stop the menu. The owner portal switch controls production venues. Verify cached-menu refusal, signed empty manifest and peer withdrawal. Check the 10-minute expiry. Remove `CLOUD_NAMED_TEST_BOX_INSTALLATION_ID` from the account environment and restore the previous venue and cell settings. Drain trial jobs and delete both DNS records and certificate copies. Rehearse SQL cleanup locally for trial jobs and certificate exchange, then hostnames, placement, cell and trial-only zone row. Drop the signing-key mapping last. Certificates expire separately. Synthetic pairing history, certificate logs and browser photos can remain. Remove the exception in a separate PR and rerun ordinary refusals.
