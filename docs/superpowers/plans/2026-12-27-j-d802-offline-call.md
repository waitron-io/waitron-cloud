# D802 · Keep Call available when the box goes offline

## Reuse search

Traced `takesCollection`, `orderLivePath` and `menuCache` in `packages/remote-access/src`.
Extend `public-gate.ts:362–404,469` and `VenueContacts` (`venue-contacts.ts:14–43`).
Keep phone validation, venue removal and `contacts.json` (`gateway-cli.ts:119–120,176–178`).

- **Current design** — Waitron online ordering §8 (owner, 22 Dec 2026). No separate Cloud
  drawing in DESIGN.md. A2523 point 20 (owner, 27 Dec) replaces the redirect with both lists.
- **Pieces used** — Keep `public-unavailable.ts:27–44` unchanged. `venueUnreachable`
  draws the name, message and Call link. `menuUnreachable` draws Try again.

## One Cloud pull request

- [ ] **Front page.** On GET or HEAD at `/` or a language root, A2523 sends
  `X-Waitron-Collection: 1` if any department enables collection with a valid counter,
  even paused or closed, or `0` if none do. After sharing and route checks, trust a
  complete 200, accepted 302 or box 404 before Cloud replaces it. Ignore malformed
  values. Omit and ignore the header on 429 and 503. Headerless boxes keep today’s
  redirect rule on `/` alone.
- [ ] **Direct visits.** For A2523 parts 4–5 propose the same header on collection
  pages and their existing GET `/_order/api/live/collect` 200. Its `venue.phone` supplies the number
  without visiting `/`. Read only box replies over 8443 (Waitron `deploy/tunnel/peer.sh:141`).
  Never forward or replay the header (`public-gate.ts:170–183,323–330`).
- [ ] **Outage.** With the signal, save the latest collection `live` name and phone
  separately from table contacts per venue. Zero clears them even if accompanied by
  a number. On a 503 with a current route, offer Call only when enabled with a valid
  collection number at either root, `/_order/collect` and `order`, `pedir` or `demanar`
  links with optional language and department. Keep menu retries and table pages.
- [ ] **Saved copies.** A front page or redirect may still advertise collection for up to
  60 seconds after switch-off, a live reply for five. Neither changes what Cloud remembers.
  Only a fresh box reply does (`public-gate.ts:278–288,372,488`).

## See each new check fail, then pass

Run `pnpm --dir packages/remote-access exec node --test --test-concurrency=1 test/public-gate.test.ts test/venue-contacts.test.ts` before and after each fix.

- **Both lists then table then outage** and **Direct visit without the front page**
  assert the collection `tel:` link. **Fresh off beats saved on** checks it disappears
  through HEAD, 302, 404, replay and expiry. Check forged headers, leaks, interrupted
  replies and the existing headerless cases.
- **Restart keeps numbers apart** checks old files, table-only visits and off then on
  without a fresh number.

Update `docs/waitron-integration-contract.md:4684–4710,4739` and record local results
in `docs/backlog.md:207–208`. Land and deploy Cloud D801 and D802 before A2523 part 4
moves box addresses. No deployment here.

Land-check:
product: 35-70
tests: 60-110
files:
- packages/remote-access/src/public-gate.ts
- packages/remote-access/src/venue-contacts.ts
- packages/remote-access/test/public-gate.test.ts
- packages/remote-access/test/venue-contacts.test.ts
- docs/backlog.md
- docs/waitron-integration-contract.md
- docs/superpowers/plans/2026-12-27-j-d802-offline-call.md
