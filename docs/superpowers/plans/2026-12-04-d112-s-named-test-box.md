# D112-S · One named test box for Spain’s guest menu

The owner chose one temporary test box on 4 December at 20:13. This branch qualifies the exception locally. Guests can use it after the separately booked Madrid setup.

## Code and local checks

1. In `packages/remote-access/test/guest-menu.test.ts`, add `named test box reader requires the exact current placement`. First observe the valid pinned request fail with 404. In `packages/remote-access/src/guest-menu.ts`, match the signed route to the configured venue, installation and exact ES test cell. Require a current placement, an unrevoked installation and unblocked sharing. Assert 404 with the pin off, other IDs, missing placement, wrong cell (including another ES test cell), blocking, revocation and replacement. Preserve ordinary production and test checks.
2. In `packages/account-http/src/server-cli.ts`, add default-off `CLOUD_NAMED_TEST_BOX_INSTALLATION_ID`. Use it with `CLOUD_PRODUCTION_GUEST_MENU_VENUE_ID` and `CLOUD_PRODUCTION_TUNNEL_CELL_ID` to select existing pinned tunnel mode. Require three lowercase UUIDs, production, existing plans and `CLOUD_INSTALLATION_ISSUER_KEY` before listening. In `packages/account-http/src/server.ts`, pass that installation and cell pin to the private reader. Extend `production tunnel CLI` and `production account starts` in `packages/account-http/test/server.test.ts` for default off, invalid or conflicting settings and successful pin wiring. Keep tunnel provisioning, publisher, gateway and certificate exchange intact. Record results and remaining work in `docs/backlog.md`. Estimate 30–60 product lines and 80–150 test lines.

After approval, run from the root. See new checks fail first, then pass alongside the existing cases.

```sh
node scripts/test-postgres.mjs --dir packages/remote-access exec node --test --test-concurrency=1 test/guest-menu.test.ts
node scripts/test-postgres.mjs --dir packages/account-http exec node --test --test-concurrency=1 --test-name-pattern='production tunnel CLI|production account starts|the configured box allocates|only the signed production pilot' test/server.test.ts test/tunnel-provision.test.ts
pnpm --dir packages/remote-access exec node --test --test-name-pattern='warm menu replies|production gate|verified box TLS|production gateway requires its private reader' test/public-gate.test.ts
```

## Madrid prerequisite and withdrawal

Reuse [Test Cloud’s hostname split](../../../deploy/test-cloud/proxy.amazon.cfg) for the account and gateway on one public port. Point the guest-only gateway and publisher at a dedicated ES test cell with one placement and matching signing keys. Confirm headroom and an existing Spain delegation with record-only permissions. Use the existing certificate exchange for the assigned box name and the publisher for the public name. Forward only the box menu socket (8443). Keep backups, monitoring and mail effects off for the synthetic venue.

**Cost, 3 December.** Madrid t3.small, 20 GB gp3 and IPv4 cost $21.78 per 720 hours ($0.73/day equivalent) before tax, egress and CPU credits. Co-locate the publisher if headroom allows. Existing delegation adds no zone fee (metered DNS usage may apply). Let’s Encrypt charges no issuance fee. [Madrid EC2 and gp3](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/eu-south-2/index.json), [IPv4](https://aws.amazon.com/vpc/pricing/), [Let’s Encrypt](https://letsencrypt.org/about/).

Scan the QR over mobile data. Require the synthetic menu and photos, verified HTTPS from browser to gateway and gateway to box, and staff refusal. Keep test identity and zero sales, fiscal records, tax submissions or releases. [Guest check](../../test-cloud-service-controls.md#check-the-public-menu-as-a-guest)

Revoke the box after either result. Verify an empty signed manifest, peer withdrawal and refusal of cached replies. Check the last manifest’s 10-minute expiry. Delete trial records with the DNS operator’s record tool. Stop trial certificate jobs and remove certificate copies, hostnames, placement, cell and any trial-only zone row. Then drop the key mapping and restore gateway and settings. Certificates remain valid until expiry unless revoked. Synthetic pairing history, public certificate logs and browser-cached photos can remain. Remove the exception in a separate PR and rerun the normal refusal checks.
