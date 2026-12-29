# Customer security audit history

Waitron Cloud records customer decisions about connection and recovery authority,
and staff access to their venues and reports. A successful protected change and
its event share a PostgreSQL transaction, so they commit together.

This operational trail covers the events below. Assess compliance and retention
requirements separately.

## Recorded events

- Cloud and local-authority pairing approvals
- installation credential renewals
- owner and installation revocations
- [owner backup downloads](../packages/account-http/test/backups.test.ts) (`backup.downloaded`), recorded before the file transfer starts
- [owner backup deletions](../packages/account-http/test/backup-deletion.test.ts) (`backup.deleted`), one event for each backup, with subject kind `backup`. They are recorded with the order, before any file is destroyed. A deletion that Waitron repeats by hand after a [database restore](database-recovery.md#check-the-venues-stored-backups) leaves no event
- customer recovery approvals
- customer replacement approvals
- temporary support grant approvals and early revocations
- successful database actions protected by a temporary support grant
- venue views, address suggestion changes and moderation in the LAN action demo
- the end of a restaurant's email pause, by its box, the test console or the operator's command
- verified owner email displays and staff report listings in the LAN action demo
- staff report and diagnostic reads through the report command
- refusals for venue views and the protected changes listed below

Each event contains a stable event UUID, timestamp, organisation, optional venue, fixed event type, actor kind and UUID, and subject kind and UUID. A local approval's actor is labelled `local_authority`; its UUID is the existing verified receipt reference, not a claim that Cloud knows the local person's identity.

A support action uses actor kind `platform_account` and subject kind `support_grant`.
Its subject UUID identifies the approved grant. The export deliberately omits the
customer's reason, configured action, request parameters and callback result. No
production support action is configured yet.

In the LAN action demo, venue views and address suggestion changes use actor
kind `platform_account` and subject kind `venue`. Each venue disclosed by the
operator search or a direct
read gets a `venue.viewed` event before Cloud returns it. The stored event omits the name and search
text. Activity history looks up the current name when you open it. `venue.address_lookup_stopped` and
`venue.address_lookup_allowed` record changes. Setting a venue to its current
state records a view for the venue name in the reply.

If the session expires after the operator search or direct read has selected
venues, Cloud records `venue.view_refused` for each selected venue before it
returns the refusal. On a history write failure, Cloud returns a temporary
error and rolls back the batch. Both replies omit venue data.

In the signed-in country demo, open **Cloud actions** and choose **Find a venue**.
Search by name, then open a match to see its current owner’s account ID and
recent Sent reports. **Show email** requests the verified address separately
with the venue and owner account IDs.
Cloud records `account.email_displayed` with the venue and account IDs before
returning the address. It refuses a stale owner ID or an unverified address.

Opening the venue lists up to ten staff report summaries for that test venue,
newest received first. Each summary contains the sending box
and report IDs, the reported time and the software version. Cloud records
`installation.staff_reports_listed` once for each box in the result. If
history fails to commit, Cloud returns a temporary error without an address
or report summaries. The two event types carry the operator and venue scope
and omit email addresses and report contents.

`venue.paid_mail_resumed` records that a box or the operator ended a restaurant's
email pause, live or practice, with subject kind `venue`. The actor is an `installation` for a signed box request or a
`platform_account` for the operator, from the test console or the
[command](../deploy/one-host/README.md#end-a-restaurants-pause). The source identity is the pause
ID, which stays in the internal ledger.

`feature_request.hidden` records the first hide in the test country feature
list. The actor is the `platform_account` operator and the `feature_request`
subject UUID is the public request ID. The event belongs to the source venue's
organisation and carries no suggestion text.

`feature_request_comment.hidden` records the first hide of a test comment.
The actor is the `platform_account` operator and the `feature_request_comment`
subject UUID is the public comment ID. The event appears in the source venue’s
organisation export and carries no comment text. Cloud clears the shared text
in the same database transaction.

The country route used by the [staff report command](local-monitoring.md#inspect-staff-problem-reports)
records `installation.staff_reports_read` for each box shown. The actor is the
signed-in `platform_account` operator and the subject is the box. Cloud returns
the reports only after all of those events commit.

The [bug status command](local-monitoring.md#set-bug-status-on-a-test-report)
records `installation.bug_status_changed` in the same transaction that saves
a changed status. The event names the venue, the signed-in country operator
and the sending box. It also saves the report's software version and the new
status, with the fix version when applicable. For changes during your current
ownership, **Activity history** shows the new status and any fix version.
For earlier changes, you see that the status changed. Later status
changes leave the saved entries intact. If proof expires after Cloud matches
the report, Cloud records
`installation.bug_status_change_refused` with the venue, operator and box.
Both events keep report contents and GitHub details private.

The following actions record refusals if the session expires after Cloud
identifies a venue, if proof or the session expires during a protected change,
or if a paid email pause is already out of date. The export names the
attempted action.

- `venue.view_refused`
- `venue.address_lookup_refused`
- `venue.paid_mail_resume_refused`
- `feature_request.hide_refused`
- `feature_request_comment.hide_refused`

Cloud undoes any change before recording the refusal. If it cannot record the
refusal, the change stays undone and the request returns a temporary error.
An initial proof prompt, an unresolved target, or a sign-out or password change
before the request leaves no customer entry.

The schema has no arbitrary details or payload field. Matching codes, session
tokens, public keys, leases, storage credentials, recovery keys and raw errors
therefore have nowhere to be copied. PostgreSQL rejects row updates and row
deletes. Repeating an action with the same source identity and event fields
returns the original event. If the fields differ, Cloud refuses it. Venue views,
report reads and listings, email displays, address suggestion changes and refusals
each get a fresh source identity.
Credential-renewal sources combine the
installation and its installation-scoped operation ID, so another installation
may use the same operation UUID safely.

## Read or export a page

Open **Activity history** in your Cloud account. If you own several
organisations, choose one above the list. Each entry names the restaurant
as it is called today, or the organisation when the action covers the group.
Underneath you see when it happened and who acted — you, a previous owner,
Waitron or the box. You can see when someone viewed the owner’s email address
or read a problem report. The address and report contents stay private.

You see the newest actions first. **Show more** takes you to the first
entry it adds. **Refresh** beside the title returns you to the latest actions
for the selected organisation. If a refresh fails, the list stays visible
unless Cloud refuses access. [Browser checks](../apps/portal/test/account-pages-browser.test.ts).

Activity history asks Cloud to skip automatic box credential renewals before
filling each page. The [default export includes those renewals](../packages/account-http/test/security-audit.test.ts).

Send `POST /api/account/security-audit/read` from the configured portal origin with the live session cookie and its `X-CSRF-Token`:

```json
{
  "organisationId": "00000000-0000-4000-8000-000000000001",
  "limit": 50
}
```

Only a current owner of that organisation can read the page. The read is passive and does not extend session activity. `limit` is optional and must be from 1 through 100. The response is newest first:

```json
{
  "version": 1,
  "events": [
    {
      "id": "00000000-0000-4000-8000-000000000002",
      "occurredAt": "2026-09-26T04:00:00.000Z",
      "organisationId": "00000000-0000-4000-8000-000000000001",
      "venueId": "00000000-0000-4000-8000-000000000003",
      "venueName": "Harbour",
      "isYou": true,
      "type": "installation.revoked",
      "actorKind": "account",
      "actorId": "00000000-0000-4000-8000-000000000004",
      "subjectKind": "installation",
      "subjectId": "00000000-0000-4000-8000-000000000005"
    }
  ],
  "nextCursor": null
}
```

The export keeps the identifiers. Cloud adds two values when you read it.
`isYou` is true when your account performed the action. `venueName` is the
current name in that organisation, an empty string for an unnamed venue or
`null` if there is no matching venue.

For changes during your current ownership, an `installation.bug_status_changed`
event also has `bugStatusChange` with `reportVersion`, `status` and
`fixedVersion`. The fix version is `null` for `open` and `in_progress`.

When `nextCursor` is not null, send it unchanged in the next request with the same organisation, limit and filter. Leave out `omitRenewals` for the full export. Activity history sends `omitRenewals: true`. The cursor is an opaque position, not authority. Current ownership is checked on every page.

The JSON response is the export. Cloud does not create a server-side file or email it. Save it only in a location appropriate for customer security records.

## Retention boundary

The transient [history cleanup command](history-cleanup.md) never removes security audit events. Existing audit rows also prevent deletion of their referenced organisation or venue. No audit retention period or account-deletion rule is enabled. Choose those policies before production use, then implement them as a separate explicit lifecycle rather than adding audit rows to transient cleanup.

## Verify locally

Run the PostgreSQL-backed writer and HTTP tests:

```sh
node scripts/test-postgres.mjs exec pnpm --dir packages/registration exec node --test test/security-audit.test.ts test/pairing.test.ts test/installations.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/backups exec node --test test/recovery-request.test.ts test/replacement.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/security-audit.test.ts
node scripts/test-postgres.mjs exec pnpm --dir packages/account-http exec node --test test/operator-venues.test.ts
```
