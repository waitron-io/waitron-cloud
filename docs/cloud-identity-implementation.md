# Cloud identity and session-backed approval

This slice gives Cloud registration a real account session. Reuse the password and
management-session behaviours from Waitron tag `pre-sqlite-migration`, commit
`c9d80c59a30ab1ae7a4acc0a6999e6a342de924e`, adapting the SQL and permissions for Cloud.

## Boundary

The identity package verifies passwords, issues opaque session tokens, checks expiry
and suspension, ends sessions and checks explicit platform permissions. Organisation
registration permission stays in the existing membership table. Neither permission
set implies the other. The original slice uses trusted test/setup credentials.
The subsequent [signup backend](cloud-signup-implementation.md) creates customer
credentials after email proof. The [recovery backend](password-recovery-implementation.md)
now resets passwords and revokes existing sessions. The [account HTTP API](../packages/account-http/README.md)
provides the account routes and serves the [bilingual portal](../README.md#run-the-account-portal).
Optional passkeys are implemented,
with fresh identity verification for enrolment and removal, account-scoped credentials
and Chromium sign-in checks. When you choose **Add a passkey**, the portal continues
after you verify your identity. If the browser declines the continued prompt,
choose **Add a passkey** again. On the portal, select **Use passkeys first next time** before signing in with a passkey
if you want saved passkeys offered first next time. The preference is saved only after
verified sign-in and contains no account or credential identifier. Uncheck it to clear it.
Browsers with passkey autofill can offer their saved keys; the explicit passkey button
and password form remain available. Refusing browser storage does not prevent sign-in.
`node --test apps/portal/test/passkey-controller.test.ts apps/portal/test/passkey-preference-browser.test.ts`
checks this flow with a virtual authenticator in Chromium; other browsers' prompts
are not qualified by that run. Password fallback with an enrolled passkey now requires
a six-digit email code before a session; see the [HTTP flow and focused test commands](../packages/account-http/README.md).
Email recovery remains available. Optional [authenticator-app protection](authenticator-app.md) now adds a second step to
password sign-in. Email reset keeps the factor and saved codes; successful factor changes
end every session, except that a first app that connects a box keeps the session that added it. Live delivery and setting Spain's chosen sign-in policy on the live service remain deployment work.

Store only hashes of session and CSRF tokens. Keep Waitron's 30-minute sliding idle
limit and passive-polling distinction. Add a 12-hour absolute limit for this internal
implementation. Confirm deployment policy before exposing login. Background reads
never extend either deadline. Database wall time governs expiry after lock waits.

Use asynchronous scrypt with the source's hash format and parameters, preserving its
behavioural tests and adding strict malformed-hash validation. Record copied sources
and adaptations so later security fixes can be checked in both repositories.

Session-backed Cloud approval must resolve the authenticated account, validate the
session's CSRF token and recheck its organisation permission in the same transaction
that records approval. No caller-supplied account ID can override that identity.
The account HTTP layer enforces its allowed Origin, secure cookies and shared request
limits. This identity package does not expose HTTP endpoints itself; the pairing HTTP
exchange now lives in account-http, using the same sessions.

The owner approved matching-code confirmation for first pairing: show a short code
inside signed-in local Waitron and confirm the same code in Cloud. The code must be
bound to the installation, venue and selected organisation, with expiry and attempt
limits. It is not a machine credential. The [pairing contract](superpowers/specs/2026-09-23-venue-pairing-design.md)
now specifies the proof/code formats and its Cloud half is implemented. The local
adapter and browser journey follow next.

Local approval still requires the real Waitron administrator flow and that
first-contact exchange. A signed installation challenge proves possession
of a key; it does not by itself prove local administrator authority. Do not enable
public connection endpoints until the local adapter and complete pairing flow are
implemented and tested together.

## Checks

1. Copy/adapt the source password tests, then implement compatible password hashing.
2. Add PostgreSQL tests for login, generic credential failure, token hashing, logout,
   idle/absolute expiry, passive reads, suspension and separate platform permissions.
3. Add session-backed approval tests for missing/expired sessions, wrong CSRF tokens,
   wrong organisations and permission loss. Keep the existing registration tests.
4. Review the complete branch and run CI before landing. Prove real local approval
   and the browser journey in the following integration slice.
