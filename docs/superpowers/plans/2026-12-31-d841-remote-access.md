# D841 · Remote access and Venue email · Part 1

## Reuse search

Searching for `venueEmailScreen`, `remote-access` and `saveRemote` found the form, routes and verification below. Move the existing email form (`apps/portal/src/remote-screen.ts:208`). Both windows can reuse D812 verification (`app.ts:980–995`). Waitron’s shared tabs belong to part 2.

## Current design

Lane G’s `queue.md`, D841, points to [round seven, Remote access](../specs/2026-12-28-portal-layout-design.md#remote-access). The owner approved the design in chat on 28 December 2026 at 18:06 (“y”). Use [Lane P’s d812-verify drawing](../specs/2026-12-28-portal-layout-design.md#asking-for-the-code) with the owner’s 29 December correction at 15:44 (“passkey opens at once”).

## Usable result

Show one status line with the reason and available controls if access fails. Drop attempt times. Give each address a link and Copy. Show Guests when an address is available and Staff only on test venues where staff changes are allowed. Keep their domain choice and folded local network help. Fold Older addresses once a name or domain is in use. Keep Waitron’s full block notice. Remove Stop sharing. Offer Share again only for menus stopped through Cloud.

**Choose name** checks availability and warns that the name is permanent. **Use your own domain** shows each domain record with Copy. Show a moved record on the page with Check again. Confirm Stop using [domain] before restoring the Waitron address. Keep verification inside the active window.

## Pieces used by file

Portal files are under `apps/portal/src/`.

- Add `/account/venues/<venue>/email` to `links.ts:73` and `packages/account-http/src/portal.ts:57`. Keep the venue ID rule. In `installation-types.ts:53` and `installation-screen.ts`, add Venue email after Venue details in More under `canRevoke`, with its own title, Back and Refresh.
- Extend `app.ts:606–614` to open `remote-controller.ts` for email after checking venue access. Reuse its reads and saves. Show `venue-email-screen.ts` only when settings exist and neither `revoked` nor `connectedRequired` applies.
- Use `remote-screen.ts`, `locale.ts` and `styles.css` for both languages. Keep `action-window.ts` and `saveRemote`’s enrolled verification for name claims and domain changes, including removal. Recheck venue and choice before saving. Preserve ownership and session checks (`packages/account-http/src/remote-access.ts:40–45`). Add no code prompt to email or previews.

Leave account settings, Business, the future staff address and server policy alone. Update D814 in `docs/backlog.md` with what the checks prove.

## Focused tests by layer

Start each change with a failing check. Build the portal before browser checks. Names below omit `.test.ts`.

- **Routes** — In account-http’s `portal` move email from refused to served and reject extra segments. In `links` and `return-after-sign-in-browser` check email signed in and out. Keep `/account/remote-access/<venue>#public-address` focused on Guests. The bare old route and unknown sign-in returns go to `/account`.
- **Controller and verification** — `remote-account-fencing`, `remote-save-reconciliation` and `remote-action-proof-browser` cover stale replies, rereading after a lost reply, recent verification, immediate passkey, retry or app/recovery code, wrong code inline, success and closing halfway. Clear the code and restore focus.
- **Screens** — `remote-page-browser`, `remote-real-venue-browser`, `remote-address-browser`, `remote-browser` and `venue-email-browser` cover the two windows, staff limits, menu, links, Copy and email saves from More. Check ordinary Remote access fits 390 × 844. Lane P compares English and Spanish pictures in light and dark at 390 and 1280 wide. Show new screens to the owner before landing. List changed checks under “Changed test checks” and retain every security assertion.

## Estimates

Estimated additions by area

```text
Land-check:
product: 240-420
tests: 180-340
files:
- apps/portal/src/app.ts
- apps/portal/src/installation-screen.ts
- apps/portal/src/installation-types.ts
- apps/portal/src/links.ts
- apps/portal/src/locale.ts
- apps/portal/src/remote-screen.ts
- apps/portal/src/styles.css
- apps/portal/src/venue-email-screen.ts
- packages/account-http/src/portal.ts
- packages/account-http/test/portal.test.ts
- apps/portal/test/links.test.ts
- apps/portal/test/remote-action-proof-browser.test.ts
- apps/portal/test/remote-address-browser.test.ts
- apps/portal/test/remote-browser.test.ts
- apps/portal/test/remote-page-browser.test.ts
- apps/portal/test/remote-real-venue-browser.test.ts
- apps/portal/test/return-after-sign-in-browser.test.ts
- apps/portal/test/venue-email-browser.test.ts
- docs/backlog.md
- docs/superpowers/plans/2026-12-31-d841-remote-access.md
```
