# D764 · Keep the printed menu address working during replacement

## Reuse search

In `packages/remote-access/src` I ran both searches below.

- `rg -n 'revoked_at IS NULL|backend denied|reply\(421' placement.ts config.ts public-gate.ts` found two refusals. Keep revocation and address both refusals.
- `rg -n 'guestOnly|uuidPattern|menuPagePath|strict-sni|Try again shortly' manifest.ts public-gate.ts config.ts` found the identifier pattern, certificate check and menu reply. Reuse them.

From the root, `rg -n 'noteOtherBusiness|pairPermission|business-choice' packages/registration/src/pairing.ts apps/portal/src/{pairing-controller,pairing-screen,locale}.ts` found the existing choice and refusal. Reuse the owner check for this approval (`pairing.ts:69–74,217–220`).

## Likely cause of the browser error

After revocation at 18:53:59 UTC, D757 step 7 saw four `ERR_CONNECTION_CLOSED` samples at 18:54:11–56, then 503 at 18:55:11 (`~/waitron-campaign/receipts/d757/rehearsal.md:39`, local time). No route list was captured then. Later, on the same gateway with `curl --resolve` and the guest trust certificate, the unlisted name still had a certificate but gave exit 35, HTTP 000. The listed name gave 503 (`~/waitron-campaign-e/receipts/d764/control.txt:12–16`).

`placement.ts:388` drops the revoked box. Without its route, HAProxy closes the connection before HTTPS (`config.ts:57–58,91–100`). If reached, the gate would refuse the missing route with 421 (`public-gate.ts:381–382`).

The gateway logged DNS work at 18:55:05 UTC (`docker logs` on the rehearsal gateway). I infer the replacement took over the address (`placement.ts:132–137`) and its route was published by the first 503. The timing of that publication is unverified.

## Current design

- Keep the guest retry page and portal approval form on main. No separate approved drawing found in Waitron’s `DESIGN.md`.

## Pieces used

- Guest cards and language selection in `public-unavailable.ts` (watcher, 21:43).
- Business list, buttons and `wt-form-actions` refusal in `pairing-screen.ts:46–53`.

## Changes and checks

- [ ] **Guest.** The watcher cleared this narrower scope on 23 December at 21:22. Keep only the exact withdrawn printed hostname and the expiry of its last signed route in gateway memory. In production with menus enabled, allow those names through the existing certificate check. Keep the host check and serve a localised 503 card with a retry button on menu GET and HEAD, the existing ordering card on order pages and JSON `venue.unavailable` on order API requests. Never forward or serve cached data on a missing route. A restart loses the names and expiry ends the reply. A listed box that does not answer uses the same menu card (watcher, 22:01), including its exact style policy.
- [ ] **Portal.** Use the result of this approval’s owner-scoped update in `noteOtherBusiness` (RETURNING), never a saved flag from another attempt. Keep the box note and permission denial. Only for that confirmed mismatch expose `venue_in_other_business` on the approval 403. Show “This venue belongs to a different business.” or “Este local pertenece a otro negocio.” Use the existing business-error beside the list, clear on change, and keep approval on the same request. With no selector use the form error. Leave generic denials unchanged. Accept the new code only on approval 403 in api.ts. Update the integration contract and the box-only test title, retaining permission and privacy checks. No business identity disclosed. Test both outcomes in registration and HTTP, including a non-owner and the same request corrected.
- [ ] **See each check fail first, then pass.** Extend the real proxy fixture through `one-address.test.ts` for trusted HTTPS without a route and rejection of staff and unknown names. In `public-gate.test.ts` check both languages, headers, no old menu or box calls, mismatched hosts, blocked orders and recovery on the replacement. In `pairing-choice-browser.test.ts` check the words beside the list and clearing on choice. Lane P reads both screens in English and Spanish, light and dark, at 390 and 1280 pixels.

Record local results in `docs/backlog.md`. No new route, certificate, Waitron change or deployment. Expect about 65 product and 120 test lines added.

Land-check:
product: 25-110
tests: 65-200
files:
- packages/remote-access/src/authority.ts
- packages/remote-access/test/forward-authority.test.ts
- packages/remote-access/test/venue-contacts.test.ts
- scripts/ci-package-readers.mjs
- packages/registration/src/index.ts
- apps/portal/src/screens.ts
- packages/remote-access/src/gateway-cli.ts
- packages/remote-access/src/config.ts
- packages/remote-access/src/public-gate.ts
- packages/remote-access/src/public-unavailable.ts
- packages/remote-access/test/fixtures/one-address-haproxy.ts
- packages/remote-access/test/one-address.test.ts
- packages/remote-access/test/public-gate.test.ts
- packages/registration/src/pairing*.ts
- packages/registration/test/pairing.test.ts
- packages/account-http/src/pairing.ts
- packages/account-http/test/pairing*.ts
- apps/portal/src/api.ts
- apps/portal/src/pairing-screen.ts
- docs/waitron-integration-contract.md
- apps/portal/src/pairing-controller.ts
- apps/portal/src/locale.ts
- apps/portal/test/pairing-choice-browser.test.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d764-guest-address.md
