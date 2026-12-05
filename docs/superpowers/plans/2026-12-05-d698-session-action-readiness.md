# D698 · Session action readiness

**Cleared by the watcher, 5 December at 05:07 CET**, after Claude's plan read. Budget one hour to an open PR, about 100–300 changed lines.

Keep Sign out and Revoke session visibly disabled while the check for the Account page you just opened is running and during their existing startup waits. Once ready, one click sends one write. Follow the [changed-email fix](../../backlog/portal-panel-waits.md#changed-email-sign-in-wait) (`7e8f91eeb`) for the lost-click window reproduced against `3b468e10e`.

## Failing test first

Extend the synthetic fixture in `apps/portal/test/current-session-signout-browser.test.ts` with two `route-entry readiness` cases outside its locale and theme matrix, one per action in a fresh page. Load both session rows on Account, use the in-app links to visit Venues, let its check finish, then return to Account. Let the first activity reply settle. Hold the returning `GET /api/account/session` and its ensuing `GET /api/account/sessions`. Let `/session/activity` replies pass normally. Wait for each request handler to signal with a timeout and release both holds in cleanup.

While the session check is held, assert `isDisabled() === true` for the case’s button, either the footer Sign out or the other row’s Revoke session. Each case must fail here before the fix with actual `false`. Press with the mouse while held, release the session check, wait for the list handler, assert the button is still disabled, then release the mouse. Release the list, wait for the control to enable and assert zero writes. Then click once. Assert exactly one `POST /api/account/logout` with `{}` and the sign-in heading, or exactly one `POST /api/account/sessions/revoke` with `{id: other.id}` and the other row removed. Reuse the fixture’s write log, which excludes session activity.

## Smallest change

- `apps/portal/src/app.ts` sets a guard before drawing Account, Billing, Remote access, `/connect`, `/recover` or Venues when its list or usage needs loading, during the existing `navigate()` check. In `.finally()` on `check()`, clear the guard and redraw only if the route and session still match. Share it between `logoutDisabled` and the revoke admission used by `revokeSession(id)`.
- `apps/portal/src/account-security-screen.ts` adds the route check to the existing session-row `wt-button` `.disabled` expression. Use the same disabled button behavior as changed-email confirmation. Both controls share the route guard because a list may finish while the route check is still pending. The footer already uses `logoutDisabled`. Keep the existing startup and list guards.
- Update the open line in `docs/backlog.md` and `docs/backlog/portal-panel-waits.md` with what the test proves. Leave historical CI timeouts unattributed. Outside scope are `PortalSession` request ordering, background checks, backend, authentication, permissions, refresh behavior, copy and CSS.

## Verify

Also cover Sign out on the first visit to Venues by holding the session check and the installations read, or the usage read if the list was already loaded on Remote access. Expect each case to fail at the first disabled assertion before its fix. These cases bundle the source.

```sh
pnpm --dir apps/portal exec node --test --test-name-pattern='route-entry readiness' \
  test/current-session-signout-browser.test.ts
```

Run the existing `current-session-signout-browser.test.ts`, `pending-session-signout-browser.test.ts` and `signout-passkey-startup-browser.test.ts` cases. Add the route check to the passkey startup test's list of sign-out blockers. Build the portal once before the database-backed passkey and changed-email cases in `account-security-browser.test.ts`. Check both controls held and ready in English and Spanish, light and dark, at 390 and 1280 pixels in a one-off visual pass. Run `pnpm typecheck` from the worktree root.

Expected code **+18–30 / −2–5** lines and tests **+75–115 / −3–8** lines, plus the two backlog edits.
