# D801 · Pass menu and ordering links to Waitron

## Reuse search

Under `packages/remote-access` I traced `menuPagePath`, `location` and `matchOrderPath`.
Extend the page check in `src/public-gate.ts:87–114` once for forwarding, report
links, retries and clean local redirects there and in `src/probe.ts:221–223`.
Keep `src/order-paths.ts` for `/_order/`, including submissions.

## One rule for A2523, parts 4 and 5

Keep today’s links. Accept a language alone, then optionally a fixed word,
then optionally a name. Only a named page in the new three-part form adds `/dish/<id>` checked by `isUuid`.
Use two or three lowercase language letters with optional hyphenated groups of
2–8 letters (either case) or digits. Use 4–63 plain lowercase letters for the
word and the first menu segment’s 1–63 lowercase letters, digits and internal
hyphens for the name. Reserve production system and staff prefixes first and
immediately after a language, including on two-part paths. Pass GET and HEAD
unchanged to guest port 8443. Waitron interprets the words and `/carta/en`.

## One pull request

- [ ] In `test/public-gate.test.ts` exercise the production matcher. Check `/carta`, `/carta/comida`, `/pedir/deli`, `/en/order/deli`, `/fil/menu/deli`, an unfamiliar word and `pt-BR` from front page through dish. Check Catalan and Valencian `carta` and `demanar`, Galician `carta` and `pedir` (watcher, 27 Dec 21:43). Expect no box calls for `/pos/menu/x`, `/en/pos`, `/en/pos/x`, extra parts, encoded slashes, bad IDs or page POSTs.
- [ ] Preserve the box’s Content-Security-Policy on guest pages when supplied. Check an ordering reply blocks framing and a read-only menu without that header stays frameable (replace the injected-header expectation at line 1509). Keep existing order defaults.
- [ ] Test raw queries and clean local redirects only, including `/` to `/en/menu/comida` in `test/probe.test.ts`. Only `/` may redirect to `/_order/collect`. In `test/menu-address.test.ts` strip only the dish suffix. Accept `/bar/lunch/more` (Node recognises Bavarian), refuse `/bars/lunch/more`.
- [ ] See missing behaviour fail first, then extend the checks and rerun those files and `packages/account-http/test/contact-forms.test.ts`. Record local results in the backlog and release order in the contract (lines 4684 and 4739). Upgrade the gateway before boxes use these links. Before A2523 moves ordering, settle how Cloud keeps the offline Call button and collection number when `/` stops redirecting. No deployment or screen changes here.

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
