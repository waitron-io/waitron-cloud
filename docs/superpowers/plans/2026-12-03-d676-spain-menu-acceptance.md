# D676 Spain menu acceptance plan

A Cloud operator can rehearse publishing the Spain account release request locally
and repeat the guest menu check in an existing paired Test Cloud window. The watcher
assigned this slice on 3 December at 13:56 CET in Lane J `questions.md`. Lane G owns
the production switch, account permissions, routes and hostnames. Live dispatch,
production deployment, new accounts, Apps, DNS and spend stay outside this slice.

1. Add a short section to `docs/test-cloud-service-controls.md` and link it from
   **Public customer menus (D643)** in `docs/backlog.md`. Replace the pending phone
   sentence with the observed Test Cloud result. The owner confirmed the QR opened on
   mobile data. The WhatsApp photo appeared on the second paste. Production stays open.
2. Reuse `node --test --test-name-pattern='publishes the reviewed digest on the fixed country branch once' scripts/country-release.test.mjs`.
   Run this case against the real publisher and its scratch Git repository. It publishes
   to `deploy-requests/es` and checks the full release SHA, source SHA and pinned image
   read back. Link the existing release commands in `docs/local-deployment.md` and specify
   the two inputs for a future approved rehearsal (`es` and the full reviewed release SHA
   supplied by Lane G). The publisher binds the account Deployment only
   (`scripts/country-release.mjs:59–80`). The menu gateway runs as a separate Deployment
   (`deploy/kubernetes/remote.yaml:22–33`). Read both serving revisions for acceptance.
   Confirm with the watcher that the account request is the request this slice should prepare.
3. In an already-running, agreed Amazon Test Cloud window, keep the existing synthetic
   pairing. Have its operator save the publication, venue block and two live switch
   settings. Reuse the guide’s account, gateway and venue controls, then publish a fresh
   synthetic dish with a known photo. Take the menu QR from **Copy link**. Use trusted
   `curl` without sign-in for menu GET (allow the expected same-site language redirect),
   dish HEAD and GET, and the exact same-origin v1 preview WebP named in the dish’s
   `og:image`. Require 200, the expected page and dish metadata, `image/webp` and at most
   2 MiB (`packages/remote-access/src/public-gate.ts:94`). Record image dimensions and
   distinguish public HTTPS from local test-CA checks. Scan over mobile data and paste
   the fresh link into WhatsApp **Message yourself**. Allow one repeat paste if the first
   has text only. Record the QR and matching dish photo separately.
4. Capture Cloud account and gateway revisions, the serving Waitron revision and each
   guest result. Restore and read back publication, block and switch settings after the
   check, including failures. Leave the pairing in place. Require trusted 200 on the
   account’s `/api/health/ready` and compare the public and staff routes with their
   baseline. Use the paired 3 December receipt for the observed checks. Record any
   future run separately. No new provider window is part of this slice.

Expected change is 0 production lines, 0 test lines and about 55 guide lines plus a
short backlog edit.
