# Protect password sign-in with an authenticator app

For a password-only account, a new browser needs an emailed code. If you choose
**Remember this browser (30 days)**, that browser can then use your password alone.
Keep the choice off on a shared browser. Password reset forgets every recognised browser. You can add an optional
authenticator app from **Account settings** → **Sign-in**, then use its six-digit code or a saved recovery
code when signing in with your password. Passkey sign-in remains available separately. If you have a passkey and no codes left, choose **Add** beside **Recovery codes** in **Sign-in**. After entering your email and password, choose **Recovery code** to use one instead of the emailed code. You do not need an authenticator app for this. While you connect a Waitron box, a recovery code does not replace the emailed code: if you have unused codes and no app, Cloud asks for one after it.

If your country service requires sign-in protection, you see **Set up sign-in
protection** after signing in. Add a passkey or activate an authenticator app before
opening your account. Starting or cancelling setup leaves access restricted. App
activation still signs you out and shows new recovery codes once; save them and
sign in again. A verified passkey opens your account immediately. If you came from a
Waitron box, your first passkey or app connects the box and you stay signed in.

You can paste codes with spaces, such as `123 456`. The portal removes whitespace
from authenticator and recovery codes, keeping recovery-code hyphens. Blank codes
show “Enter your code.” without sending a request, so they do not spend a server
attempt. The missing field is marked
with the message under it. When you sign in, that is the only place it shows; in
**Account settings** the alert above the settings shows it too.
Your other entries stay in the form so you can correct the missing value and try again.

You can use any authenticator app. The setup window links to Google Authenticator in both app stores.
Scan the QR code or enter the setup secret in your authenticator, then confirm with
its current code within 15 minutes. The portal renders the QR locally. Save the ten recovery codes
when they appear: each works once, and Cloud stores only their hashes. Setup secrets
and recovery codes stay in the current tab; leaving or reloading clears them. Adding or replacing a method keeps your unused codes. If none remain when you activate an app, save the ten new codes shown. To replace your remaining codes, choose **Replace** beside **Recovery codes**. Removing your app keeps codes while a passkey remains. Removing your last method retires them.

App activation, replacement, removal and code regeneration end every Cloud session,
except that a first app that connects a box keeps the session that added it.
Sign in again afterwards.

In **Sign-in**, choose **Change** beside **Authenticator app** to replace or remove your app.
You confirm before you remove a passkey or an authenticator app or
request new recovery codes. When you add a passkey, set up an app or save a
password or email, you start the change from **Sign-in**.

If Cloud needs to check who you are, **Verify it’s you** opens next. Once you
verify, Cloud continues the change automatically. If you have a passkey,
the prompt opens automatically. Close it to try again or choose **Use a code**
if you have an authenticator or saved recovery codes. With no enrolled method,
choose **Email a code**. The window shows which address Cloud sent it to.
If it doesn’t arrive, you can choose **Send a new code** after 60 seconds.

The proof covers security changes for ten minutes in that
signed-in session; ordinary sign-in does not count, except that its emailed code covers a first passkey or app that connects a box. A passkey change keeps this session’s original window and invalidates other
windows and all pending proof requests. App activation, removal and code
regeneration still sign you out, unless a first app connects a box. Starting any other app or passkey setup requires freshness;
finishing the authorised setup rechecks your session and security changes, without
requiring the ten-minute window to remain fresh.
Starting replacement leaves the old factor active until you confirm the new one.

Resetting your password keeps your authenticator, unused recovery codes and
passkeys. If you lose them all, choose **Lost your sign-in method?** from your
reset link and follow account recovery. You must enroll a new method after
recovering, even if you sign in again before enrolling.
[Recover after losing every sign-in method](cloud-signup-implementation.md#recover-after-losing-every-sign-in-method)

You can use an existing passkey to sign in and verify security changes. To
manage an authenticator app, the account service needs its app configuration.

If the reply to a password change is lost, Cloud checks whether you’re still
signed in. If the reply to adding a passkey is lost, Cloud checks the passkey list.
While you connect a Waitron box, the portal first asks Cloud
whether that sign-in was tied to the box, and goes on to the box if it was. If not, the
app-code and recovery-code pages stay open for another try. The portal does not automatically resend a consumed code or
retrieve previously issued recovery codes. Regenerate codes with fresh authority
if you need another set.

## Change your password or email

Open **Account settings** from the person button and select **Sign-in**.

- Beside **Password**, choose **Change**. Enter at least 15 characters and choose
  **Save new password**. If you need a reset link, choose **Forgot your password?**.
- Beside **Email**, choose **Change**. Enter your new address and choose
  **Send verification link**.

If Cloud asks you to verify your identity, complete the check in the window that opens.

A password change ends every session and forgets recognised browsers, so
your next password-only sign-in needs its normal email check. Your enrolled methods
and unused recovery codes stay.

For an email change, open the verification link at your new address in the same
browser within 30 minutes, then choose **Confirm new email**. Your current address
stays in use until that confirmation. You receive a notice at both addresses after
replacement, and sign in again with the new one. Requests to the same new address
share a one-minute wait. Wait a minute before requesting another link to the same
address, including after a link becomes unusable. Request a new link if you signed
out or changed security settings meanwhile. An unavailable address gets the same
accepted answer without replacing it. If the reply is lost, check your new inbox for the link.

The focused real-database checks are `node scripts/test-postgres.mjs exec pnpm --dir
packages/registration exec node --test test/account-security.test.ts` and the account
HTTP file with the same name. The portal journey is
`apps/portal/test/account-security-browser.test.ts`; build the portal first so it
exercises your current source.

## Configure a local account worker

To require an app or passkey for everyone using one country service, set
`CLOUD_REQUIRE_ENROLLMENT=true` on every account worker. Leave it unset or use
`false` to keep enrollment optional. Other values refuse startup so a spelling
mistake cannot silently switch protection off. The current setting applies to
existing sessions on their next request. Turning it off lifts the restriction;
it does not remove enrolled methods. A passkey remains usable when app keys are
unavailable.

New factor operations require three explicit settings. Supply a separate encryption
key from your secret store; never reuse email, backup, pairing, recovery or request-limit
keys. Keep the same key ring and policy on every account worker.

```dotenv
CLOUD_FACTOR_ACTIVE_KEY_ID=factor-v1
CLOUD_FACTOR_KEYS={"factor-v1":"<separately generated 64 hexadecimal characters>"}
CLOUD_FACTOR_POLICY={"loginLifetimeMs":300000,"pendingLifetimeMs":900000,"challengeAttempts":10,"enrolmentAttempts":10,"loginAccount":{"limit":30,"windowSeconds":900},"completeIp":{"limit":30,"windowSeconds":60},"completeAccount":{"limit":30,"windowSeconds":900},"completeChallenge":{"limit":10,"windowSeconds":300},"manageIp":{"limit":30,"windowSeconds":60},"manageAccount":{"limit":30,"windowSeconds":900}}
```

Generate a fresh key with `openssl rand -hex 32` and store it in private external
configuration. Use the example policy for local tests. For production, use the
limits approved for your country, such as the [Spain sign-in policy](superpowers/plans/2026-11-30-d667-spain-layout-build.md#spain-sign-in-policy).
The time to finish a sign-in cannot exceed five minutes, and the time to set up an app cannot
exceed 15. Attempt counts must be positive integers; request limits must be 1–1,000,000 and
their windows 1–86,400 seconds. Every named field is required.

Update every account worker before you raise `pendingLifetimeMs` above 300000: an older one
starts, but answers 503 to a password sign-in from a new browser. To go back to an older version,
lower the setting first.

Fresh packaged local stacks persist independent factor keys in their private runtime
configuration. Set `CLOUD_FACTOR_POLICY` before starting the account service to enable
the local example. Older runtime configuration stays intact without invented replacement
keys. Add an explicit `factor` object with `activeKeyId` and `keys` to that private
runtime configuration before enablement; preserve any keys needed by existing data.

Missing policy or unreadable secrets refuse factor operations. Password-only sign-in from an already recognised browser, passkeys and existing live sessions remain available, subject to the country enrollment requirement.
Password fallback for a passkey account needs the configured challenge-attempt limit
and the email outbox keys, even without an app. You can use the emailed code or a saved recovery code, except that
[connecting a box](waitron-integration-contract.md#connecting-a-box-without-the-passkey) needs the emailed code
first; an active app always takes priority. An enrolled
factor is never silently treated as absent. Cancellation of pending setup remains
available with its exact live session and CSRF proof during a configuration outage.

## Call the API

Use the [account API's existing Origin, cookie and body protections](../packages/account-http/README.md).
All paths below start with `/api/account`. A proof is either
`{"kind":"totp","code":"123456"}` or `{"kind":"recovery","code":"<32 hexadecimal characters>"}`.
Recovery codes may also use four groups of eight characters separated by hyphens.

| Request | Body and authority | Successful reply |
| --- | --- | --- |
| POST `/login` | Email and password | 200 with account ID and cookies, or 202 with `factorRequired:true` (app) or `emailRequired:true` (a new password-only browser or passkey password fallback), `challengeToken`, `expiresAt` and no cookies |
| POST `/login/recovery` | Email-step `challengeToken`, saved recovery `code`, exact Origin; [to connect a box](waitron-integration-contract.md#connecting-a-box-without-the-passkey), the token from the reply to the emailed code, or to the password when the code came first | 200 with account ID and session cookies; no browser-recognition cookie |
| POST `/login/factor` | `challengeToken`, `proof`, exact Origin | 200 with account ID and cookies |
| GET `/action-proof` | Live session | Available methods and `freshUntil`, or null when verification is needed |
| POST `/action-proof/email` | Exact Origin, live session and CSRF; no enrolled method | Five-minute emailed challenge and the recipient’s address on success; no session cookie |
| POST `/action-proof/email/verify` | Same session and CSRF, `challengeToken` and six-digit `code` | 204; opens the ten-minute window |
| POST `/action-proof/factor` | Same session and CSRF, `kind` (`totp` or `recovery`) and `code` | 204; opens the window without repeating your password |
| POST `/action-proof/passkey/options` | Same session, CSRF and exact Origin | Browser authentication options bound to that session |
| POST `/action-proof/passkey/verify` | Same session and CSRF, `ceremonyId` and authenticator `response` | 204; opens the window without another session |
| GET `/authenticator` | Live session | `active`, `version`, `recoveryCodesRemaining`, `available` |
| POST `/authenticator/begin` | Fresh proof window, or, for a first method, this session's emailed code while a box request lives; live session and CSRF | Pending token, setup secret, URI and expiry |
| POST `/authenticator/activate` | Pending token, new six-digit `code`, original live session and CSRF; unchanged security authority | Changed active status; ten codes only when none remain unused; clears cookies unless it [connects a box](waitron-integration-contract.md#connecting-a-box-with-a-first-passkey-or-app) |
| POST `/authenticator/regenerate` | Fresh proof window, live session and CSRF | Changed app status and ten new account codes; clears cookies |
| POST `/authenticator/remove` | Fresh proof window, live session and CSRF | Changed inactive status; clears cookies |
| POST `/authenticator/cancel` | Pending token, exact live session and CSRF | 204 |

Challenges are not session credentials and expire after the supplied lifetime. Invalid
login proof returns 401 `credentials_invalid`; invalid management authority returns
403 with the same code. A missing or expired action window returns 403
`proof_required`; verify again before starting a new change. Action proof cannot
be completed through a sign-in endpoint or moved to another session. Requests
are limited to ten per IP per minute and twenty per account per five minutes;
email guesses use the configured `challengeAttempts` limit. If setup has expired, been cancelled or been replaced,
you receive 400 `setup_unavailable`: verify again if needed, then start setup again. On the pages that add your first passkey or app to connect a Waitron box, the page starts it again for you and shows a new key. A removal request for an inactive app, or code regeneration with no enrolled app or passkey, returns
400 `factor_not_active`; use **Check authenticator settings** to refresh the status.
Management requests refuse the obsolete `password` and `proof` fields with
400 `invalid_input`; send the documented fields only. For example,
`POST /authenticator/activate` for a setup already expired when checked returns
`{"error":"setup_unavailable"}` without ending your session or spending an attempt.
If setup expires after confirmation starts, including while the new-app code is
checked, you receive the same refusal. The attempt is retained while
the factor change and proof use roll back.

Unknown pending tokens, tokens belonging to another session or account, malformed
input and exhausted confirmation attempts still return 400 `invalid_input`.
Unavailable factor configuration returns 503 `temporarily_unavailable`. Responses
disable caching.

## Rotate and recover encryption keys

Add the new key to the external ring, retain the old entries, and switch every account
writer to the new active key. Then run from a fully migrated checkout:

```sh
node --env-file=.env packages/registration/src/authenticator-keys-cli.ts --reencrypt
```

The command rechecks each account under its account lock and rewrites active and
retained pending ciphertext with the current key. It preserves factor versions,
sessions, challenges, recovery hashes and replay state. Its output contains only
the active key ID and rewritten counts, for example
`{"activeKeyId":"factor-v2","active":2,"pending":2}`.

Each account commits separately. If the command stops, retry with the same complete
ring: completed accounts are verified and left untouched, while the interrupted
account rolls back. The command does not choose key-retention periods or delete history.
Repeat after all writers use the new key; a writer still configured with the old active
key can create old-key ciphertext after an earlier account was processed.

Retain old keys until live and retained pending rows **and every retained database backup**
are accounted for. Re-encrypting the current database cannot rewrite an older backup.
Restore the database and its matching external keys together, then prove password-factor
sign-in before treating it as recovered. The [populated upgrade and restore rehearsal](database-recovery.md#rehearse-the-authenticator-upgrade)
tests matching, missing and wrong keys, account binding and one-use recovery proof.

Production custody, allowances, history retention, email delivery and provider recovery
remain deployment work. The local tests do not establish a public availability promise.
