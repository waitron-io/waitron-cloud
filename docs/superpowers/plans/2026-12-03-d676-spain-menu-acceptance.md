# D676 Spain menu acceptance plan

A Cloud operator can publish and read back a synthetic Spain release request locally
and repeat the guest menu check on a paired test venue. The watcher assigned this
slice on 3 December at 13:56 CET in Lane J `questions.md`. Lane G owns the production
switch, account permissions, routes and hostnames. Use sample data and existing test
resources. Production deployment, new accounts, Apps, DNS and spend stay outside this slice.

1. Write `docs/spain-menu-acceptance.md` and link to it from **Public customer menus
   (D643)** in `docs/backlog.md`. Replace the pending phone-check sentence with the
   observed 3 December Test Cloud result and keep production qualification open.
2. Give copyable commands to create a disposable bare Git repository and a `reviewed`
   branch with the synthetic `release.json` and matching `account/` manifests accepted
   by `scripts/country-release.mjs`. Use the fixture in `scripts/country-release.test.mjs`
   as the shape. Sign off the commit. Point the Spain config at the absolute bare path
   and run `node scripts/country-release.mjs publish "$config" "$sha"`. Read
   `refs/heads/deploy-requests/es:$sha.json` and match the release SHA, source SHA and
   image digest. Run this documented sequence against the real publisher locally. For
   a later authorised dispatch, use the actual reviewed release SHA in the worldwide
   console, then read the job and request back by the same binding. Link to the country
   release procedures in `docs/local-deployment.md`.
3. From an existing paired synthetic venue, copy the menu and a fresh photographed
   dish link. Give `curl` commands with verified TLS, using the test CA locally.
   Check the menu GET after any expected same-origin language redirect, then dish
   HEAD and GET. Require 200 and the expected menu content or dish metadata as
   applicable. Read the matching title, venue, description and canonical dish URL.
   Fetch the exact same-origin `og:image` on the v1 preview WebP route. Require 200,
   `image/webp` and at most 2 MiB. Record image dimensions with the other results.
   In a paired phone window, require the QR to open the menu with photos on mobile
   data and WhatsApp **Message yourself** to show the matching fresh dish and photo.
4. Check gateway forwarding locally with the existing `public menu serves dish links`
   and `public menu admits only` cases in `packages/remote-access/test/public-gate.test.ts`.
   Use the existing fixture instructions in `docs/test-cloud-service-controls.md` and
   record the serving Cloud and Waitron revisions and each guest result separately.
   Recheck actual guest content and phone behaviour when a paired fixture is available.
   Restore the saved settings and remove the disposable pairing. Confirm account
   readiness and the expected route state after restoration.

Expected change is 0 production lines, 0 test lines and about 80 guide lines plus a
short backlog edit.
