# D764 · Keep the printed menu address working during replacement

## Reuse search

In `packages/remote-access/src` I ran both searches below.

- `rg -n 'revoked_at IS NULL|backend denied|reply\(421' placement.ts config.ts public-gate.ts` found two refusals. Keep revocation and address both refusals.
- `rg -n 'guestOnly|uuidPattern|menuPagePath|strict-sni|Try again shortly' manifest.ts public-gate.ts config.ts` found the identifier pattern, certificate check and menu reply. Reuse them.

From the root, `rg -n 'noteOtherBusiness|pairPermission|business-choice' packages/registration/src/pairing.ts apps/portal/src/{pairing-controller,pairing-screen,locale}.ts` found the existing choice and refusal. Reuse the owner check for this approval (`pairing.ts:69–74,217–220`).

## Why guests saw a browser error

After revocation at 18:53:59 UTC, D757 step 7 saw four `ERR_CONNECTION_CLOSED` samples at 18:54:11–56, then 503 at 18:55:11 (`~/waitron-campaign/receipts/d757/rehearsal.md:39`, local time). No route list was captured then. Later, on the same gateway with `curl --resolve` and the guest trust certificate, the unlisted name still had a certificate but gave exit 35, HTTP 000. The listed name gave 503 (`~/waitron-campaign-e/receipts/d764/control.txt:12–16`).

`placement.ts:388` drops the revoked box. Without its route, HAProxy closes the connection before HTTPS (`config.ts:57–58,91–100`). The gate would then refuse the missing route with 421 (`public-gate.ts:381–382`).

## Current design

- Keep the guest retry page and portal approval form on main. No separate approved drawing found in Waitron’s `DESIGN.md`.

## Pieces used

- Guest heading and bilingual “Try again shortly” in `public-gate.ts:62–65,366–377`.
- Business list, buttons and `wt-form-actions` refusal in `pairing-screen.ts:46–53`.

## Changes and checks

- [ ] **Guest.** Only with production menus enabled (`gateway-cli.ts`), let unmatched printed names (`v-<venue ID>.<zone>`, `placement.ts:147–148`) reach `public_tls` after exact routes in `config.ts`. Require a matching certificate. In `public-gate.ts`, check the request host matches the secure connection. For a missing route on those names, return the existing 503 with `Retry-After: 1` and `no-store` for GET or HEAD menu pages only, before cache or forwarding. Keep other refusals and require a current signed route and sharing permission to resume.
- [ ] **Portal.** Use the result of this approval’s owner-scoped update in `noteOtherBusiness` (RETURNING), never a saved flag from another attempt. Keep the box note and permission denial. Only for that confirmed mismatch expose `venue_in_other_business` on the approval 403. Show “This venue belongs to a different business.” or “Este local pertenece a otro negocio.” Keep the list and approval button usable for the same request. For other denials keep only the first sentence of `pairPermission`. No business identity disclosed. Test both outcomes in registration and HTTP, including a non-owner and the same request corrected.
- [ ] **See each check fail first, then pass.** Extend the real proxy fixture through `one-address.test.ts` for trusted HTTPS without a route and rejection of staff and unknown names. In `public-gate.test.ts` check both languages, headers, no old menu or box calls, mismatched hosts, blocked orders and recovery on the replacement. In `pairing-choice-browser.test.ts` check the actual words and approve the same request after switching business. Lane P reads both screens in English and Spanish, light and dark, at 390 and 1280 pixels.

Record local results in `docs/backlog.md`. No new route, certificate, Waitron change or deployment. Expect about 55 product and 120 test lines added.

Land-check:
product: 25-80
tests: 65-170
files:
- packages/remote-access/src/gateway-cli.ts
- packages/remote-access/src/config.ts
- packages/remote-access/src/public-gate.ts
- packages/remote-access/test/fixtures/one-address-haproxy.ts
- packages/remote-access/test/one-address.test.ts
- packages/remote-access/test/public-gate.test.ts
- packages/registration/src/pairing*.ts
- packages/registration/test/pairing.test.ts
- packages/account-http/src/pairing.ts
- packages/account-http/test/pairing*.ts
- apps/portal/src/pairing-controller.ts
- apps/portal/src/locale.ts
- apps/portal/test/pairing-choice-browser.test.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-23-d764-guest-address.md
