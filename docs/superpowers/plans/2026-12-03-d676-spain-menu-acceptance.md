# D676 Spain menu acceptance plan

A Cloud operator can check any serving Cloud venue from its public menu address
and record whether it serves the expected menu, dish and photo.
The watcher assigned the check on 3 December at 13:56 CET and put release-request
preparation on hold at 14:03 in Lane J `questions.md`. Claude read the plan and
its fixes. At 14:11 the watcher cleared the docs-only check with the changes
below. D112-S in Lane G owns the production layout, wiring and run of this check.

1. Add the check to `docs/test-cloud-service-controls.md`. Link it from the
   synthetic menu rehearsal in `docs/test-cloud.md` and **Public customer menus
   (D643)** in `docs/backlog.md`. Replace the pending phone sentence with the
   3 December paired Test Cloud result. Production qualification remains open.
2. In Test Cloud, link to the existing switches. Save, restore and read back the
   publication, venue block and switch settings. Keep the existing pairing.
3. Start with the public menu address and require trusted HTTPS without sign-in.
   The menu GET must return 200 after any same-origin language redirect. Check
   the dish's HEAD and GET for 200 and check the title, venue, description and
   public URL in the HTML. Fetch its exact same-origin `og:image` using a preview
   route the gateway accepts. Require 200, `image/webp` and at most 2 MiB, and
   record the image dimensions. Require the phone QR scan to open the expected
   menu with photos over mobile data. Have the venue’s menu publisher publish a
   fresh test dish so WhatsApp cannot show a saved preview. Require the expected
   title and photo in **Message yourself** and allow one repeat paste if needed.
   Record the QR and WhatsApp results separately.
4. Check the commands and pass rules against the paired receipt and run the
   repository Markdown check. The watcher’s 14:11 clearance calls for no new
   Test Cloud switch-on for this docs change.

Expected change is 0 production lines, 0 test lines and about 45 guide lines plus a
short backlog edit.
