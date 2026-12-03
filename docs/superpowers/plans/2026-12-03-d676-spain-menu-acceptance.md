# D676 Spain menu acceptance plan

A Cloud operator can repeat the guest menu check in an existing paired Test Cloud
window and record whether a synthetic venue serves the expected menu, dish and photo.
The watcher assigned the check on 3 December at 13:56 CET and put release-request
preparation on hold at 14:03 in Lane J `questions.md`. Lane G owns the production
layout and wiring. Use an existing synthetic venue and resources in the agreed window.

1. Add the check to `docs/test-cloud-service-controls.md` and link to it from **Public
   customer menus (D643)** in `docs/backlog.md`. Replace the pending phone sentence
   with the 3 December paired Test Cloud result. The owner confirmed the QR opened on
   mobile data. The matching WhatsApp photo appeared on the second paste. Production
   qualification remains open.
2. Before requesting the menu, have the operator record the serving Cloud account,
   gateway and Waitron revisions and save the box publication, venue block and two
   live switch settings. Use the existing account, gateway and venue controls, keep
   the pairing, and publish a fresh synthetic dish with a known photo. Take the menu
   QR from **Copy link** and get the clean dish URL from the menu.
3. Give `curl` commands for trusted public HTTPS without sign-in. Require menu GET
   200 after any expected same-origin language redirect, with the expected menu.
   Require dish HEAD and GET 200 and check title, venue, description and canonical
   URL in the dish HTML. Fetch its exact same-origin `og:image` on the v1 preview
   WebP route. Require 200, `image/webp` and at most 2 MiB
   (`packages/remote-access/src/public-gate.ts:94`). Record the image dimensions.
   Require the QR to open the menu with photos over mobile data. Require WhatsApp
   **Message yourself** to show the matching fresh dish and photo. Allow one repeat
   paste if the first shows only text. Record the QR and preview separately.
4. Restore and read back publication, block and switch settings after the check,
   including failures. Leave the pairing in place. Require trusted 200 on the
   account’s `/api/health/ready` and compare the public and staff routes with their
   baseline. Check the commands and pass rules against the paired receipt and run
   the repository Markdown check. Use a future agreed paired window for a live
   repeat. Report the 3 December result separately from any future run.

Expected change is 0 production lines, 0 test lines and about 45 guide lines plus a
short backlog edit.
