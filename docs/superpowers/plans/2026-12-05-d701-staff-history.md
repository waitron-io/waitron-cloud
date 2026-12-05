# D701 Staff history implementation plan

**Finish line.** An owner opens Staff history from the Cloud account site, selects an owned organisation and sees who did what, the recorded outcome, when and where, newest first, in English or Spanish. The page works with no connected box.
Scope comes from Lane J’s D701 queue item, the Cloud backlog’s Support and operator console entry and the approved D609 design. [Backlog](../../backlog.md#launch-platform-work-in-priority-order) · [Design](../specs/2026-11-07-cloud-operator-console-support-design.md#make-staff-access-visible) · [Audit contract](../../security-audit.md#read-or-export-a-page)

## Build inline, tests first

- For each step, run its focused test and see it fail for the intended reason, make the smallest change and rerun it to pass. Test product behaviour only. Budget about 300–450 product lines and 300 test lines.
- **Read.** In `apps/portal/src/api.ts`, extend `accountRequest` for `POST /api/account/security-audit/read` with its existing same-origin cookie, JSON, `X-CSRF-Token`, timeout and elapsed `Retry-After` handling. Send `{organisationId, limit: 50}` and the unchanged cursor on older reads.
- Add `apps/portal/src/staff-history-types.ts` to validate the 200 response, version-1 page, organisation, at most 50 events and bounded opaque cursor. Project the seven supported kinds to rows with validated UUIDs, timestamps, nullable venue IDs and fixed actor/subject codes. Skip other kinds and reject malformed pages or rows from another organisation before rendering.
- Keep the passive server read and its current-owner check on every page exactly as they are. [Handler](../../../packages/account-http/src/security-audit.ts#L11) · [Store](../../../packages/registration/src/security-audit.ts#L78)
- **Scope and route.** Register `/account/staff-history` in the existing account navigation in `apps/portal/src/screens.ts` and the portal document list in `packages/account-http/src/portal.ts`. Use the account page's session and heading handling in `apps/portal/src/app.ts`. The document list serves the same static portal shell on direct entry and reload. [Document serving](../../../packages/account-http/src/portal.ts#L37)
- Reuse `AccountBusinessesController` and its `/businesses` owned-organisation records. Use the existing organisation names in the selector. Pick the first listed organisation, show its name alone for one choice and show a distinct empty state for none.
  `canRegister` governs registration. History needs neither it nor an installation record. [Owned records](../../../packages/registration/src/account-businesses.ts#L59)
- **Page state.** Add `apps/portal/src/staff-history-controller.ts`, following Sent reports’ account and request generation checks. Clear rows, errors and cursor on account or organisation change, sign-out or expiry, enrollment restriction, navigation away and page hide.
  Ignore replies from the old view even after returning to it. Recheck the session and reload owned choices on entry and Back. Keep history and cursor in memory only.
- Refresh starts at the newest page. Older events appends visible rows in server order, including equal timestamps. Use the server cursor even when every row on a page is excluded, and keep Older events available while a cursor exists. Each click requests one page.
  Show final empty history only once no visible rows and no cursor remain.
- Block duplicate reads while pending or in the server's retry delay. A failed older read keeps the same cursor for retry. A 401 or 403 clears visible history and cursor. Route session expiry through the existing account sign-in flow.
- **Display.** Add `apps/portal/src/staff-history-screen.ts` and bilingual copy in `apps/portal/src/locale.ts`. Reuse the account card, `.business-choice`, `wt-button`, `wt-form-actions`, `formatDateTime` and `<time>`.
- In `apps/portal/src/styles.css`, extend the existing Sessions and Passkeys list and row styles to the ordered history list. Keep its list semantics if shared CSS hides markers. Reuse `.security-details`, `.security-label` and `.venue-id` for wrapping references. History rows are read-only.
- Map `pairing.cloud_approved` and `pairing.local_approved` to the Cloud approval and recorded local approval stages. A Cloud approval is organisation-scoped (`venueId: null`) and does not establish a completed pairing or a venue.
- Map `installation.credentials_renewed` and `installation.revoked` to credentials renewed and revoked. Revocation can be by a Cloud account or the box. Show the recorded installation reference.
- Map `venue.viewed`, `venue.address_lookup_stopped` and `venue.address_lookup_allowed` to viewed, address suggestions stopped and address suggestions allowed. An unchanged setting can record a view. Display only these seven recorded outcomes. [Event meanings](../../security-audit.md#recorded-events)
- Show fixed actor labels for Cloud account, box, local approval and Waitron staff account, with their validated references. Label the local approval reference as a receipt and show the pairing reference from the subject field.
  Use the event's venue reference when present and the selected organisation scope otherwise. Exclude inferred identities, report contents, secrets, raw payloads and arbitrary event or error text.
- Use factual status text such as “Loading staff history…”. For `permission_denied` say “Only the organisation owner can view this history.” For rate limits say “Too many requests.” Give the same meaning in Spanish.
  For unknown causes use “Request unsuccessful, please try again.” and its Spanish equivalent. Put remaining choices on controls such as Try again or the existing sign-in flow. Keep next-step sentences out of refusals (Lane rules §4).

## Focused proof

- Extend `apps/portal/test/api-transport.test.ts` with the audit read in the protected request cases and “audit read validates its page and retry delay”. The transport covers method, cookie credentials, CSRF header, body, unchanged cursor, retry delay and malformed success responses.
- `apps/portal/test/staff-history-controller.test.ts` — “older reads cross excluded pages in server order” and “stale or unauthorised replies cannot restore history” cover equal times, refresh, terminal empty, wrong organisation, delayed account/org/navigation replies and 401/403 clearing.
- `apps/portal/test/staff-history-browser.test.ts` — “an owner can read staff history without a box” covers scope selection, null venue, all seven labels, actor and subject references, and exclusion of other events or arbitrary text. “Account navigation restores a fresh history view” covers direct entry, Back, reload, sign-out and no audit read without an owned scope. Exercise pending, retry and refusal copy.
- Run `pnpm --dir apps/portal build`, the three named portal test files, the existing `apps/portal/test/account-pages-browser.test.ts` and workspace typecheck.
  Run `packages/account-http/test/security-audit.test.ts` through `scripts/test-postgres.mjs` unchanged for non-owner, foreign organisation, origin, CSRF, passive read and cursor behaviour. Run named files only.
- Inspect and capture the screen in English and Spanish × light and dark × 390 and 1280 px. Check wrapping, readable dates and scope, and keyboard focus on navigation and paging.

**Boundaries.** Portal view only. New audit events, wider D609 coverage, audit API or permission changes, identity lookup and new export tools are outside this slice.
Privacy and audit retention rules remain prerequisites for production use. Local build and verification can proceed. Update `docs/backlog.md` with what the finished screen proves and the work still open.
