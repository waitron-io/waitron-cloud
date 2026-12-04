# D695 Cloud backlog index pruning

Maintainers can scan the open work in `docs/backlog.md` under 99,000 bytes and
follow each shortened entry to its existing topic file. Make one pass, as
queued by the watcher at 22:48 CET on 4 December 2026.

1. Shorten public menus, paid venue email and free services. Move open detail
   to `docs/backlog/guest-menu.md`, `docs/backlog/venue-email.md` and
   `docs/backlog/free-services.md`. Fix relative links. Keep the paired emergency
   handover check, Spain worker and gateway wiring, certificate trust, public DNS,
   live mail, shared signing and production gates visible. Drop repeated delivery
   history whose detail already has a home. Keep every index heading. Move the
   cited first-venue billing waiver into Decisions and deliberate limits and
   preserve every existing decision there. Check the three entries for any
   other cited decisions before moving text.
2. The three entries take 11,339 bytes at the 108,515-byte base. Budget 480 bytes
   each for menus and mail, 450 for free services and 230 for the waiver, with
   headings and links included. That leaves an index of at most 98,816 bytes
   before removing finished work. If needed, tighten D613 in the index by
   linking to its existing measurement and keeping all of its open checks.
3. Remove open-work wording for Waitron’s delivered opt-in and automatic sender
   (#4025), paired staff diagnostic sender (#4098) and administrator form (#4104).
   Keep the switch-on example and any outstanding staff and release checks.
   Remove the stale open stop-button line from the free-services area file after
   checking Cloud #1413 and keep the deployment boundary. Changes stay in the
   index and its three area files. Product and test code change by zero lines.
4. Run `wc -c docs/backlog.md`, compare the index headings and decisions with
   the base, and check moved and inbound links. Run `git diff --check` and
   `node scripts/ci-docs.mjs` with the saved Markdown path plan in `CI_PLAN`.
   Verify the docs-only pull request and exact merge CI and record the size in
   lane J's progress log.

Expect about 160 Markdown lines removed and up to 160 added, mostly moved text.
