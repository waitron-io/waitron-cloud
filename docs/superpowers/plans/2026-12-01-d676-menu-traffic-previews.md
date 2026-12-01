# D676 link previews and trial usage

An opted-in Test Cloud gateway can pass dish links and preview requests to the serving box. Menu visits never add a day of trial use, even when signed traffic metering is enabled. Lane E’s A1750 provides the dish pages and metadata. The paired rollout, four-phone exercise and production switch-on stay open. [Waitron design §7](https://github.com/clintongormley/waitron/blob/f70130ef31e6ea8126098fca4250cae3001ec2f5/docs/superpowers/specs/2026-11-24-customer-menu-design.md#7-cloud-in-waitron-cloud-its-own-plan) · [Reserved dish route](https://github.com/clintongormley/waitron/blob/244ea4df0496c751be2a8b6832c11ac19095a3e6/docs/superpowers/specs/2026-11-25-customer-menu-public-access.md#decisions-for-both-plans)

## Dish links

In `packages/remote-access/test/public-gate.test.ts`, first show that an eligible synthetic dish link fails today. Require GET to return the box’s HTML and HEAD to return its headers with an empty body. Check malformed IDs, extra segments and encoded separators. Keep the existing language-page HEAD check.

In `packages/remote-access/src/public-gate.ts`, admit `/<address>/<language>/dish/<id>` using the existing address and language rules and one lowercase UUID-shaped ID, consistent with Waitron’s generated product IDs. Require a query-free dish URL as in the shared proposal. Use the existing menu forwarding path for the signed route, verified box TLS, eligibility, request limits and caching. The box decides what to show when a dish is missing. Keep its menu-root and language redirects working. Rerun the gate tests.

## Traffic that counts toward a trial

In `packages/remote-access/test/fixtures/traffic-rendered-haproxy.ts`, start the real rendered gateway with a synthetic box that serves a normal menu. Observe the failure when successful menu requests raise the signed venue counters. Keep the legacy renderer assertions in `test/traffic-config.test.ts`.

In `packages/remote-access/src/config.ts` and `gateway-cli.ts`, when both Test Cloud gateway opt-ins are enabled, keep the shared public TLS connection limit and classify each request after TLS. Share the five exact availability and challenge targets with `public-gate.ts`. Match full request target, TLS server name and trusted connection source. Send availability and challenge requests to the existing per-installation public user or probe backend names. Send other public requests to the same gate through `public_gate`, where the private per-process HTTP counters include menu replies, cache hits and refusals outside the availability paths. Existing gate access checks still decide what the visitor can reach. Meter staff traffic in TCP and retain existing TCP measurement when menus are off. Mixed-mode public counts measure HTTP bytes. The sampler still reports the same staff and public counter identities, so trial coverage and stored usage need no changes. [HAProxy request target matching](https://docs.haproxy.org/3.0/configuration.html#url)

Intentionally replace the `guest_menu_metering_incompatible` startup assertion in `test/public-gate.test.ts` with a combined Test Cloud startup check. Keep invalid-switch, test-only and production refusals.

Run `pnpm --dir packages/remote-access exec node --test test/public-gate.test.ts test/traffic-config.test.ts`. Run `pnpm --dir packages/remote-access exec node --test test/traffic-rendered-gateway.test.ts` through the Lane J test-box helper. Verify successful menu GET and HEAD increase only the separate HTTP totals and yield zero signed venue bytes. Alternate menu and availability on one kept-open TLS connection. Confirm staff and availability each produce signed user bytes, trusted probes only affect their own counters, and the reload and crash assertions still pass.

Update `docs/backlog.md` and `docs/test-cloud-service-controls.md` with the proof and measurement limits. Estimate 50–75 production lines and 90–140 test lines.
