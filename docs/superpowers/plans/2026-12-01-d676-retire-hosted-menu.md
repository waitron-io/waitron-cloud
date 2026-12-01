# D676 PR 1 — Retire the hosted menu

Old `/m/<venue>` links stop serving saved prices and allergens. Cloud removes the stored copies. In test Cloud, owners and operators can still block or re-enable live sharing.

The 1 December 12:44 CET watcher dispatch puts takedown first. The paired-box phone check from [D643](2026-11-25-d643-public-customer-menu.md#pr-2-retire-the-hosted-copy) stays open. Waitron #4266 stopped the sender. Cloud removes its consumers before Lane A deletes the shared actions in A1751. [Approved Waitron design §7](https://github.com/clintongormley/waitron/blob/58fb5ef59063d26c0b6137f098ffa9f7824d9c55/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan)

- Remove `guest-menu-publish`, `guest-menu-status` and `guest-menu-withdraw` in account-http `app.ts`, `server.ts`, `guest-menu.ts` and remote-access `guest-menu.ts`. Keep the live authority, eligibility query and block rows, including the operator command in `deploy/test-cloud/service-controls.mjs`. Add a migration after `097` once reserved. Reset `current` rows to `off` and null the payload in one update. Drop copy columns, restrict state to `off` and `blocked`, and preserve existing revisions and blocks. Keep applied SQL. Recovering the old release uses its pre-upgrade backup.
- Remove both guest HTTPS listeners and wiring in account-http `server-cli.ts` and `guest-menu-server.ts`, `.env.example`, `compose.yaml`, `deploy/local-stack/{runtime.mjs,guest-menu.compose.yaml}` and `deploy/test-cloud/{account-worker.mjs,proxy.amazon.cfg,compose.amazon.yaml,bootstrap.mjs,runtime.mjs}`. Keep the 3445 authority, live test switches and `http-challenges.mjs` renewal answer for the old name until the shared account certificate is checked. Certificate, DNS and host environment changes go through the watcher as an `OWNER STEP`.
- Keep live block controls and trial guidance in account-http `remote-access.ts` and portal `remote-{types,controller,screen}.ts`. Remove copy URL, publication fields and hosted language helpers. In both `installations.ts` files, replace the copy takedown callback with an explicit Remove option, keeping the venue lock, supersession checks, revocation, hiding and paid-mail consent. Remove copy-only display and errors from the portal installation files, `api.ts` and `locale.ts`.

**Tests first.** Upgrade real PostgreSQL in `registration/test/schema-compatibility.test.ts` with current, off and blocked rows. Assert transition, block preservation and removed payload columns. Update migration pins. In account-http `guest-menu.test.ts`, preserve the owner, Origin, CSRF, recovered-scope and test-only checks. Keep authority, operator and live forwarding checks. Use existing browser checks for block controls and the absent copy UI in both languages and themes at 390 and 1280. Reuse the TLS refusal check in `proxy-proof.test.mjs` and update `deployment.test.mjs` to keep live wiring while stale hosted settings have no effect.

The watcher cleared this plan with the corrected test inventory at 13:07 CET on 1 December. Retire only the hosted publishing, storage, read, language, listener and copy UI checks in:

- `remote-access/test/guest-menu.test.ts` (delivery and publication, keeping allow/block, authority and locking), `guest-menu-{match,language}.test.ts` and the copy fixture.
- `account-http/test/guest-menu-{server,runtime,preferences}.test.ts`, the expired copy actions in `guest-menu.test.ts` and the copy half of `installations.test.ts` (keep removal time and one revocation audit event on an already-stopped connection).
- `apps/portal/test/guest-menu-controller.test.ts` and copy-only controller, browser and response assertions. Keep the live block workflow and all other Remove checks.
- `deploy/test-cloud`'s hosted listener cases in `relay-runtime`, `proxy-proof`, `runtime` and `bootstrap`. Keep certificate challenges, private authority and the operator block check. Seed block state directly in `service-controls.test.mjs`.

Update current test guides, integration contract, account-http README, the retirement order in `docs/backlog.md:426` and `docs/backlog/guest-menu.md:7`. Caching, traffic rules, preview HEAD, paired checks and production switch-on stay open. Carry the live block into production at switch-on.

Estimated production +60/−430 lines and tests +120/−900 lines.
