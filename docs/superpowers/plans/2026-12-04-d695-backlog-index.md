# D695 Cloud backlog index pruning

Maintainers can scan the open work in `docs/backlog.md` under 99,000 bytes and
follow each shortened entry to its existing topic file. Make one pass, as
queued by the watcher at 22:48 CET on 4 December 2026.

1. Keep the existing headings and the full Decisions and deliberate limits
   section. Shorten the public customer menu, paid venue email, free services
   and D613 CI entries. Keep the next checks visible and move the longer notes
   to `docs/backlog/guest-menu.md`, `docs/backlog/venue-email.md`,
   `docs/backlog/free-services.md` and `docs/backlog/package-ci-runtime.md`.
   Rebase relative paths in moved links and preserve the original wording of
   decisions and open requirements. Keep the Spain guest and Madrid setup,
   emergency handover, live mail, shared signing and production gates explicit.
2. Remove the completed Waitron opt-in from the monitoring entry after checking
   Waitron #4025 and the current support entry. Keep the switch-on example and
   production report gates. Drop repeated build history where the delivery or
   the existing area file already records it. Use the five Markdown paths above
   for the pruning itself. Make no changes to product behaviour or checks.
3. Run `wc -c docs/backlog.md`, compare the index headings and decisions with
   the base, and check the moved and inbound links. Run `git diff --check` and
   the saved-document checker on the committed Markdown. Verify the docs-only
   PR and exact merge CI and record the size in lane J's progress log.

Expect about 170 Markdown lines removed and 170 added, mostly moved text.
Product and test code each change by zero lines.
