# D721 Staff history coverage

Owners can see when staff read reports and diagnostics from their boxes and when
the operator is refused a change after Cloud identifies the affected venue.
Email stays out until a console screen first shows a customer address. Grant
access, issue linking and new console screens stay open. The watcher cleared this
scope on 12 December 2026 at 23:30 CET after Claude's plan review.

**Current design.** The owner approved D609’s [Make staff access visible](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible)
at 14:28 CET on 8 November 2026, recorded in Lane G’s archived questions at
lines 205–206. Use the existing D701 screen on main (b1e727a19) as the current
drawing.

**Pieces used.** In `apps/portal/src/staff-history-screen.ts` and `locale.ts`,
reuse the activity row, date and time formatter, venue and account references,
organisation selector, buttons, loading and empty states. Add bilingual activity
labels and describe which actions the page covers.

- **Record.** Add migration 116 and extend the existing security audit writer
  and owner feed with five fixed activity types. Store the actor, venue and
  subject references with the event time. Every report read and refusal gets a
  fresh source ID. Keep old audit rows and migration pins intact.
- **Read.** Keep both environments in the direct report command and keep the
  report connection read-only. On a second connection, check the configured
  `CLOUD_OPERATOR_ACCOUNT_ID` exists and commit one event per displayed box in
  organisation order, then print. If recording fails, print nothing.
- **Refuse.** Record a stale paid email pause or a loss of action authority after
  identifying the venue on address suggestions, paid email resume and suggestion
  or comment hide. Use the source venue for moderation. Early proof prompts and
  unknown or foreign targets leave no customer entry. Reuse the current refusal
  response after undoing the change and recording the refusal. If recording fails,
  keep the change undone and return 503.
- **Prove.** Use real PostgreSQL in the report command, operator route and
  migration tests. Keep the report grouping, limit, read-only and scale checks.
  Prove the rollback-before-history rule and the 503 on the shared refusal path
  through the stop action. Check the refusal and unchanged state on all four
  actions. Run the existing owner portal browser test with the new event labels
  in English and Spanish, in light and dark at 390 and 1280 pixels.

Update the audit and report guides and narrow the D609 backlog sentence.
One pull request. Estimate 150–200 product lines and 200–250 test lines.
