# D802 · Keep Call available when the box goes offline

## Reuse search

Traced `takesCollection`, `orderLivePath` and `menuCache` in `packages/remote-access/src`.
Extend `public-gate.ts:362–404,469` and `VenueContacts` (`venue-contacts.ts:14–43`).
Keep phone validation, venue removal and `contacts.json` (`gateway-cli.ts:119–120,176–178`).
- **Current design** — Waitron `docs/superpowers/specs/2026-12-22-online-ordering-design.md`
  §8 (owner, 22 Dec, “all good”). Both lists at / follow point 20 of the 27 Dec department
  design (“both fine”, shared mockups/2026-12-27-department-page/design.md).
- **Pieces used** — Keep the existing Cloud pages in `public-unavailable.ts:27–44`.
  `venueUnreachable` draws Call and `menuUnreachable` draws Try again.

## One Cloud pull request · Proposed agreement with A2523 parts 4–5

- [ ] On GET and HEAD for the front page, language roots and direct collection pages,
  the box sends `X-Waitron-Collection: 1` when any department has collection enabled
  with a valid counter, even paused or closed. Include `X-Waitron-Collection-Phone`
  with its public number. Propose one venue number from the first enabled department
  with a valid number in list order. With none enabled send `0` and clear collection.
- [ ] After route and sharing checks, read these private headers only from fresh guest
  page responses (complete 200, accepted 302 or box 404). Ignore malformed flags,
  429, 503 and interrupted responses. Never forward the headers. A saved page can show
  the previous choice for up to 60 seconds, live data for five. Neither replay updates
  contacts. Ignore an older page request finishing after a newer answer for that venue.
- [ ] In `VenueContacts` retain the old fields and headerless behaviour. A good headerless
  / returns to redirect detection. Elsewhere no flag leaves availability alone. Keep an
  optional separate collection contact across restart, including old `fromCollection`
  entries. Use `phoneFrom`. An explicit on answer without a valid phone removes the old
  number. Keep learning from collection live replies for legacy boxes. Never replace
  a signalled number with a table or live reply.
- [ ] For an outage with a current route and signal, show Call only with a valid enabled
  collection number on /, language roots and collection links. Under `/_order/`, use it
  for collect, o/ and back/, and keep the table contact for t/. Never substitute a table
  number for collection. Recognise order, pedir and demanar only in the ordering position
  with optional D801 language and department. Unknown words still pass through online
  and get menu retry offline until added. Treat /bar as a possible language root.

## See each new check fail, then pass

Run `pnpm --dir packages/remote-access exec node --test --test-concurrency=1 test/public-gate.test.ts test/venue-contacts.test.ts`.

- Gate tests check the exact tel link after / then table with no collection live call,
  direct /fil/order/deli and /ca-valencia/demanar/deli, each old order page, unknown words,
  HEAD, redirect and 404 off, cached and slow on after off, broken replies and header leaks.
- Contact tests cover restart, old files, switching back to a headerless box and clearing.

Update `docs/waitron-integration-contract.md:4684–4707,4720–4724,4757–4759` and
`docs/backlog.md:207–208`. Cloud goes first. No deployment here.

Land-check:
product: 55-95
tests: 80-140
files:
- packages/remote-access/src/public-gate.ts
- packages/remote-access/src/venue-contacts.ts
- packages/remote-access/test/public-gate.test.ts
- packages/remote-access/test/venue-contacts.test.ts
- docs/backlog.md
- docs/waitron-integration-contract.md
- docs/superpowers/plans/2026-12-27-j-d802-offline-call.md
