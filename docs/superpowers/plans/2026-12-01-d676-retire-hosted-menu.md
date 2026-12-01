# D676 PR 1 — Retire the hosted menu

Ship one green PR. Retire stale `/m/<venue>` links and saved copies. Owners can still block and re-enable live sharing.

The 1 December 12:44 CET dispatch in `~/waitron-campaign-j/queue.md` records “queue it all” and “the takedown lands first.” The watcher must settle the sequencing. The dispatch puts retirement before the paired-box trial, reversing D643’s order. The phone trial stays open. Waitron #4266 (`5fa7a4691c2e02cc4183e7ae1e0358359bbed3db`) landed on `origin/main`. On Waitron main, only `packages/contract` code and tests still name the actions. A1751 puts Cloud’s consumer removal before Lane A’s contract deletion. No Waitron edits or dependency bumps. [Approved Waitron design §7](https://github.com/clintongormley/waitron/blob/58fb5ef59063d26c0b6137f098ffa9f7824d9c55/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan) · [D643 PR 2](2026-11-25-d643-public-customer-menu.md#pr-2-retire-the-hosted-copy)

- Remove `guest-menu-publish`, `guest-menu-status` and `guest-menu-withdraw` in `packages/account-http/src/{app,server,guest-menu}.ts` and `packages/remote-access/src/guest-menu.ts`. Reuse `writeGuestMenuBlocked`, `readGuestMenuRelease` and `guest_menus`. Reserve a forward migration after `097` at base `4c44b7e9c` and register it in `packages/registration/src/migrate.ts`. Reset current rows to off, preserve blocked/off rows, drop copy columns and leave applied SQL alone.
- Remove guest TLS on worker port 3443 and `menus.*` routing in `deploy/test-cloud/{account-worker.mjs,proxy.amazon.cfg,compose.amazon.yaml,bootstrap.mjs,runtime.mjs}`. Remove the local listener and wiring in `packages/account-http/src/{server-cli,guest-menu-server}.ts`, `compose.yaml`, `.env.example` and `deploy/local-stack/{runtime.mjs,guest-menu.compose.yaml}`. Remove hosted-only `guest-menu-{preferences,match,language}.ts`. Keep the account proxy bind, private authority on 3445 and test-only `TEST_CLOUD_LIVE_GUEST_MENU` / `GATEWAY_LIVE_GUEST_MENU`.
- Trace `guestMenu` through account `remote-access.ts` and `apps/portal/src/remote-{types,controller,screen}.ts`. Drop copy status, timestamps and URL. Keep live controls, trial guidance and the operator command in `deploy/test-cloud/service-controls.mjs`. Trace `guestMenuShared` and the copy-only Remove callback through both `installations.ts` files and portal `installation-{types,controller,screen}.ts`, `api.ts` and `locale.ts`. Keep Remove’s access checks, revocation, hiding and replacement guards.

**Tests first.** See each new check fail, then pass.

- In `packages/registration/test/schema-compatibility.test.ts`, upgrade real PostgreSQL with blocked/current/off fixtures and assert blocked/off rows survive, current becomes off, and payload columns disappear. Update migration pins.
- In `packages/account-http/test/{guest-menu,installations}.test.ts`, prove three 404s and keep owner, Origin, CSRF, recovered organisation and test-only checks.
- Use `apps/portal/test/{guest-menu-browser,installation-stop-browser}.test.ts` for live controls and absent copy UI in EN/ES, light/dark, 390/1280. Keep eligibility, blocks and live forwarding coverage in `packages/remote-access/test/{guest-menu,public-gate}.test.ts`.
- Use `deploy/test-cloud/{proxy-proof,deployment}.test.mjs` for real TLS refusal of the old host while the account works, and absent Compose wiring under stale settings. Keep the 3445 check in `relay-runtime.test.mjs`.

Get watcher clearance to retire obsolete signed-delivery, listener, copy-language and copy-Remove assertions. Update `docs/{local-deployment,test-cloud,waitron-integration-contract,backlog,backlog/guest-menu}.md` and `packages/account-http/README.md`. Caching, traffic rules, link-preview HEAD (A1750), further checks and switch-on follow later. Owner steps go to the watcher as `OWNER STEP`.

Estimated production +60/−430 lines and tests +120/−900 lines.
