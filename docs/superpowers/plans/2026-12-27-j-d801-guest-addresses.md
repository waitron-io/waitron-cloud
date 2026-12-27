# D801 · Pass menu and ordering links to Waitron

## Reuse search

Under `packages/remote-access`, I traced `menuPagePath`, `location` and `matchOrderPath`.
Extend `src/public-gate.ts:87–114` once. Its page check already covers `/`, one
and two parts, and feeds the report form’s return link (`src/guest-menu.ts:30–36`)
and retry page (`public-gate.ts:435`). Reuse it for redirects (`public-gate.ts:360–365`) and the one redirect
in `src/probe.ts:221–223`. Leave `src/order-paths.ts:6–28` alone. It handles
`/_order/`, including submissions.

## One rule for A2523, parts 4 and 5

Keep today’s links. Add only `/<language>/<word>/<name>`, optionally followed
by `/dish/<id>` checked with `isUuid`. Use two lowercase letters plus optional
hyphenated groups of 2–8 letters or digits, as in `ca-valencia`. This excludes
three-letter codes like `fil` as well as `bar`. Use 4–63 lowercase letters for
the fixed word and the existing menu rule for the name. Keep staff and system
prefixes reserved, including after the language. Forward GET and HEAD unchanged
to guest port 8443. Waitron decides which words exist and what `/carta/en` means.

## One pull request

- [ ] In `test/public-gate.test.ts`, check `/carta`, `/carta/comida`, `/carta/en`, `/pedir`, `/pedir/deli`, `/en`, `/en/menu`, `/en/menu/comida` and its dish, `/en/order/deli` and an unfamiliar word. Test D’s agreed pairs of words, `carta` and `demanar` for Catalan and Valencian, `carta` and `pedir` for Galician. Check raw queries and clean redirects. Require zero box calls for staff paths, extra parts, encoded slashes, bad IDs and page POSTs.
- [ ] In `test/menu-address.test.ts`, strip only the dish suffix. Move `/bar/lunch/more` to accepted shapes (Node’s `Intl.DisplayNames` recognises `bar` as Bavarian). Refuse `/bars/lunch/more` and test `/fil/menu/deli`. In `test/probe.test.ts`, follow `/` to `/en/menu/comida`. Both redirect checks require local paths without queries. Keep `/_order/collect` reachable by redirect only from `/`.
- [ ] See each missing behaviour fail first. Extend the page check in `src/public-gate.ts`, share it with `src/probe.ts` and rerun all three files to green. Record the rule in `docs/waitron-integration-contract.md` and local results in `docs/backlog.md`. No screens, hostname changes or deployment.

Land-check:
product: 15-35
tests: 35-75
files:
- packages/remote-access/src/public-gate.ts
- packages/remote-access/src/probe.ts
- packages/remote-access/test/public-gate.test.ts
- packages/remote-access/test/menu-address.test.ts
- packages/remote-access/test/probe.test.ts
- docs/waitron-integration-contract.md
- docs/backlog.md
- docs/superpowers/plans/2026-12-27-j-d801-guest-addresses.md
