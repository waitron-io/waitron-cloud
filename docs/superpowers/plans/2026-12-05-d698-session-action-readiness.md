# D698 · Session action readiness

**PLAN FOR APPROVAL** · Claude reviews the signed plan commit, then the watcher clears the build. Budget one hour to an open PR, about 100–300 changed lines.

Keep Sign out and Revoke session visibly disabled while the check for the page you just opened is running and during their existing startup waits. Once ready, one click sends one write. Follow the [changed-email fix](../../backlog/portal-panel-waits.md#changed-email-sign-in-wait) (`7e8f91eeb`) for the lost-click window reproduced against `3b468e10e`.

## Failing test first

Extend the synthetic fixture in `apps/portal/test/current-session-signout-browser.test.ts` with two `route-entry readiness` cases, one per action in a fresh English light-mode page at 390 pixels. Load both session rows on Account, use the in-app links to visit Venues, let its check finish, then return to Account. Hold the returning `GET /api/account/session` and its ensuing `GET /api/account/sessions`. Wait for each request handler to signal with a timeout and release both holds in cleanup.

While the session check is held, assert `isDisabled() === true` for the case’s button, either the footer Sign out or the other row’s Revoke session. Each case must fail here before the fix with actual `false`. Press with the mouse while held, release the session check, wait for the list handler, assert the button is still disabled, then release the mouse. Release the list, wait for the control to enable and assert zero writes. Then click once. Assert exactly one `POST /api/account/logout` with `{}` and the sign-in heading, or exactly one `POST /api/account/sessions/revoke` with `{id: other.id}` and the other row removed. Reuse the fixture’s write log, which excludes session activity.

## Smallest change

- `apps/portal/src/app.ts` sets a guard before drawing the destination for the existing `navigate()` check on a session page. The guard applies only to its route and session instance. When that check settles, clear the guard and redraw only if both still match. Share it between `logoutDisabled` and the revoke admission used by `revokeSession(id)`.
- `apps/portal/src/account-security-screen.ts` adds the route check to the existing session-row `wt-button` `.disabled` expression, following changed-email confirmation. The footer already uses `logoutDisabled`. Keep the existing startup and list guards.
- Update the open line in `docs/backlog.md` and `docs/backlog/portal-panel-waits.md` with what the test proves. Leave historical CI timeouts unattributed. Outside scope are `PortalSession` request ordering, background checks, backend, authentication, permissions, refresh behavior, copy and CSS.

## Verify

Build with `pnpm --dir apps/portal build` before each test run. Expect two failures at the first disabled assertion before the change, then two passes.

```sh
pnpm --dir apps/portal exec node --test --test-name-pattern='route-entry readiness' \
  test/current-session-signout-browser.test.ts
```

Run the existing normal logout and `pending-session-signout-browser.test.ts` cases unchanged, including revocation while a later background check is unresolved. Use `SIGNOUT_RECEIPT_DIR` to opt into capturing and inspecting both controls while held and ready in English and Spanish, light and dark, at 390 and 1280 pixels. Keep screenshots outside the PR. Run `pnpm typecheck`.

Expected code **+18–30 / −2–5** lines and tests **+75–115 / −3–8** lines, plus the two backlog edits.
