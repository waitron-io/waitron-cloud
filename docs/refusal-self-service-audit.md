# Find a way forward after a refusal

> 30 December 2026 · The tax form and its draft behaviour below describe the
> earlier page. [Billing](superpowers/plans/2026-12-30-d825-billing.md) now hides
> the form. The browser check below covers that change.
>
> 29 December 2026 · D812 part 4 supersedes the diagnostic wording in the read failure row below and the reload instructions for request verification in R5. The [English and Spanish messages](../apps/portal/src/locale.ts) now say only that the diagnostic report is temporarily unavailable or that the request could not be verified.
>
> The request and Remote access sections below also describe earlier wording.
> If an authenticator change, session revocation, session sign-out, alert save or Remote access request is interrupted, you see the cause alone.
> For size and format errors, only installation and translation consent messages in [the shared list](../apps/portal/src/locale.ts#L11) still name a refresh action.
> Billing keeps your draft and says when it could not read the request.
> Remote access tells you when the DNS record does not point to the target, the name is reserved or taken, or the setup changed while you were editing.

> 29 December 2026 · D812 part 3 supersedes the R1 and R2 instructions below to verify security and start again. On Account, setup and passkey registration now ask for the check inside the action. An already registered passkey now has its own message, which supersedes the general guidance for InvalidStateError below. See [the authenticator guide](authenticator-app.md).

If waiting cannot change the reason for a refusal, you need a different action.
Reloading cannot grant a permission, renew an expired setup or make an already-used
replacement server fresh. This audit records those gaps before changing product
messages. Each fix needs its own small, test-first change.

The audit uses Cloud main `364630d72fee6bd5538db3396a19a2ea42d311ee` on
25 October 2026. It covers the portal's English and Spanish messages, public
gateway pages, account emails and the server refusals mapped to those messages.
It changes no product behavior, authority, fiscal record or recovery rule.

## What the checks establish

The case-insensitive search for contact-support wording found no such customer
message in `apps/portal/src/locale.ts`, `packages/remote-access/src` or
`packages/registration/src/account-mail.ts`. References to browser support,
operator tooling and an outside fiscal custodian are different subjects.

A local probe ran the real portal controllers with 50 synthetic API refusals and
rendered 34 English/Spanish account emails and HTTP error pages. It confirmed the
message mappings below. Those inputs prove how the client presents a response;
they do not prove that every synthetic status/code pair is emitted by a server.
The source references identify reachable server causes separately. Database
outcomes remain unverified locally because Docker is unavailable.

You can repeat the message probes by constructing the controllers with their
existing request argument and returning `{ok:false,status:400,code:'invalid_input',
retryAfterMs:0}`. Call authenticator `begin()` with an account and password:
its error becomes `factorUnavailable`. The same response during passkey `load()`
becomes `passkeyUnavailable`. These are presentation checks, not a claim that a
passkey-list request normally emits that response.

No refusal is classified as possible only through a product bug. The common error
codes include ordinary invalid input, expired state, missing permissions and
service configuration. A future support-only message needs a narrower code and a
demonstrated invariant at its source.

## Fixes to make one screen at a time

Each row gives the current English/Spanish wording, the cause and the action to
implement or clarify. R1, R4, R8 and R10 are implemented. R11's guidance and owner-check
documentation are implemented; its repair controls remain open. R2's shared-400,
browser-duplicate, generic-failure and 408/413/415 passkey guidance are implemented.
Billing request-body feedback is implemented, including malformed JSON on Billing routes.

| ID and screen | Response and current wording, English / Spanish | Cause and evidence | Way forward and next change |
| --- | --- | --- | --- |
| R1: authenticator setup and management | Delivered: management `400 invalid_input` asks you to check current settings and verify security and start again, in English and Spanish. | The shared code covers malformed input, unavailable setup state and absent factors. The inventory below traces every producer. It cannot identify one precise cause. | Check authenticator settings discards the local setup and inputs, reads status and exposes the existing setup/replacement actions. It sends no change or cancellation. The refreshed controls use the shared ten-minute security-proof window. Credentials, rate limits and uncertain writes retain their handling; sign-in errors retain their separate feedback. |
| R2: passkeys | Delivered: management `400 invalid_input` offers Check passkeys and explains a fresh password/prompt or removal, in English and Spanish. For POST `invalid_input` with 408/413/415, cause-specific guidance points to password sign-in or Check passkeys. | The shared 400 code includes malformed input, unusable registration state, duplicate credentials and failed verification. The inventory below traces each producer; the response cannot identify one cause. | The read-only check clears the old password and refreshes your account's list. Start another prompt with a fresh password, or choose another key if already registered. Removal guidance is separate. Password sign-in, credential errors, limits and uncertain-write reconciliation retain their handling. No other account's keys or existence is disclosed. |
| R3: recovery approval and replacement | Before approval, you can see which source your request accepts. For a snapshot request, Cloud checks whether the selected venue has a checked snapshot that your replacement box can restore. English and Spanish refusals also distinguish confirmation, reused targets, another recovery, changed bindings, missing approval and invalid input. | [Recovery HTTP](../packages/account-http/src/recovery.ts) and [request inspection](../packages/backups/src/recovery-request.ts) share the request-code attempt limit and return the source information when the portal asks for it. The [snapshot check](../packages/backups/src/recovery.ts) compares the box's stored target with the current checker's after checking ownership and whether the restaurant is eligible in the current mode. [HTTP checks](../packages/account-http/test/recovery-v2.test.ts) exercise scope and compatibility. [Browser checks](../apps/portal/test/recovery-snapshot-approval-browser.test.ts) preserve approval with both confirmations and leave copy selection on the box. | Use **Refresh** to check again. After snapshot approval, choose the copy on the replacement box. If another recovery blocks approval, wait until the displayed deadline and start a new request, or use its original link to close it sooner. The [one-hour default](../packages/registration/migrations/011_managed_backups.sql#L46) applies when [approval creates the operation](../packages/backups/src/recovery.ts#L311). A reused target needs its existing request or fresh replacement setup. Check request status before retrying an uncertain approval or replacement. On a disconnected primary box, **Get a fresh reconnection request** sets aside the unreadable file. It needs the recovery key and an open recovery within the original hour. It cannot replace lost keys after completion. See the [local checks and limits](superpowers/plans/2026-12-30-d832-reconnect.md). |
| R4: recovery outside the local test scope | In a trial, choosing a Live venue shows the test-only restriction in English or Spanish. Checking the code again clears the refused choice. | [Snapshot check](../packages/backups/src/recovery.ts#L515) and [replacement](../packages/backups/src/replacement.ts#L29) enforce the server mode. | [Local browser checks](../apps/portal/test/recovery-scope-server-browser.test.ts) cover the refusal and the customer snapshot path. |
| R5: Account permission refusals | Venue panels distinguish `403 permission_denied` from request-verification `403 forbidden`. The English and Spanish messages say the account cannot perform the action, with **Account** and **Sign out** beside the refusal. | [Common mapping](../packages/account-http/src/app.ts#L53), backup/diagnostic/remote owner lookups, the final diagnostic ownership recheck and translation consent retain their checks while identifying denied permission. Native HTTP checks cover response classification; original and new controller checks protect clearing private data. Two-venue browser checks exercise the venue panels, navigation without a reload, heading focus and sign-out retry. Real database authority and locking checks run in CI. | Installations, snapshots, diagnostics, remote setup and translation consent have reachable permission denials. Alerts, sessions, passkeys and authenticator settings keep their existing endpoint-specific handling. The shared backup/installation read surfaces on recovery pages inherit this wording; request-specific recovery guidance stays in R3. Pairing retains its account/business guidance. Remote setup distinguishes a missing paid trial plan, missing gateway setup, a venue outside the test-only trial and stopped installation access. Both languages name the operator-only limits, link to **Account** and offer a read-only installation refresh after revocation. Shared callers retain `permission_denied`; only known Account remote 403 causes receive specific codes. Native SQL-boundary, API/controller and browser checks cover this; real database and late-DNS rechecks run in CI. Customer plan/setup/restart controls remain unavailable. Request verification keeps reload guidance; no account or membership change is added. |
| R6: fiscal authority, entitlement and exhausted identities | Retired with the registry journey and account routes. | [Historical contract](fiscal-allocation-registry.md) and [removal design](superpowers/specs/2026-10-29-remove-fiscal-registry-design.md). Migration 038 and stored rows remain. | No current portal refusal or missing custodian flow remains to build. |
| R7: fiscal continuity and uncertain history | Retired with the registry journey and machine report. | [Historical continuity contract](fiscal-allocation-registry.md#reconcile-the-outside-history-before-writing). | Existing callers receive ordinary missing-route responses; ordinary recovery authority remains. |
| R8: Connect a venue with no eligible business | The no-business message says that the account has no businesses you can connect venues to, in English and Spanish. **Sign out** is on the same screen. After reloading the connection or sign-in page, enter the code from the box to continue. | [The pairing store (pairing.ts:64)](../packages/registration/src/pairing.ts#L64) lists only businesses permitted for your account. [The screen (pairing-screen.ts:11)](../apps/portal/src/pairing-screen.ts#L11) provides the sign-out control. | Browser checks cover changing accounts, recovering from failed sign-out, and continuing the same request after reload with manual code entry. Same-account membership and business creation during connection remain open. |
| R9: public availability failure | Visitors receive neutral English and Spanish unavailable guidance and the existing retry link. When Remote access says it is not working, the last recorded forwarding attempt gives the reason: the box did not answer, or it answered with an error. | [The gate](../packages/remote-access/src/public-gate.ts) keeps upstream bodies, addresses and credentials private. [Owner status](../packages/account-http/src/remote-access.ts) reads only observations bound to current authority, placement, revision and expiry. | Check the venue application and its connection, then use the round refresh button beside the title. Refresh reads stored evidence; it does not probe or repair. The panel clears evidence on refresh, expiry, navigation and permission loss. The [D291 plan](superpowers/plans/2026-10-26-private-forwarding-causes.md) is implemented; deployments still leave reporting disabled pending mount, primary-read and P1/P3 backup qualification. |
| R10: public gate rejections and browser checking | Delivered: direct navigation receives short guidance in both English and Spanish for `413`, `405`, `400` and failed-proof `403`. A `421` says what failed on a card in one language, chosen by the browser. So does every `404` on a production gateway, apart from the order API's JSON below, and, with guest menus on, a `404` or `429` at a menu, ordering or booking address; the `429` card has **Try again**. Any other `404` or `429` from the gate keeps the guidance in both languages. Background rejection bodies stay empty, with three exceptions. With guest menus on, known `/_order/api/` addresses get a JSON error, even opened as a page. `/public/availability` gets its browser-check page with a 403, and a page or JSON with a 503. A 503 on an ordering page, and on `/` for a venue that takes collection orders, always carries a page in English or Spanish, with the venue's name and a **Call** link when Cloud knows them. Once a box has left a request unanswered, or an ordering reply unfinished, a page that finds no free place gets a 503 instead of the 429, until that box answers. Above 250 open requests from one address (or IPv6 /64 network), HAProxy itself answers `429` with `Retry-After: 1`: the JSON `limit.reached` under `/_order/api/`, and a plain English "Too Many Requests" elsewhere, also to background requests. | [The gate](../packages/remote-access/src/public-gate.ts) retains every host, limit, proof and forwarding decision. Native HTTP/script probes reproduced empty navigation, stalled challenge/worker/solve requests and worker exhaustion before the fixes. The worker now reports exhaustion at 20 seconds; a 30-second page timer stops stalled attempts and ignores late results. | Press **Try again** on the `429` card, wait a minute after the `429` in both languages, or wait the second HAProxy's `429` asks for; open the public page after other request/proof refusals, except on guest menus. Unknown hosts receive no retry link. Unsupported/blocked workers and timeouts offer another-browser, update and JavaScript guidance; disabled JavaScript has static guidance. Fetch/proof refusals retain retry wording. Actual visitor browser support and production timing remain unqualified. |
| R11: stale monitoring and certificate alerts | Delivered: Venue details gives each address one state, Working, Not working or Not known, or says its record moved; the email says the same in one sentence. In English and Spanish. | Not bug-only. [Email rendering](../packages/registration/src/account-mail.ts#L20) retains the Account link, venue and bounded check/expiry dates. [Venue details rendering](../apps/portal/src/alert-screen.ts#L16) still distinguishes failed, unknown and healthy checks independently from expiry warnings. [Native mail checks](../packages/registration/test/monitoring-action-mail.test.ts) and [browser checks](../apps/portal/test/monitoring-action-guidance-browser.test.ts) exercise both languages, read-only setup/refresh and later healthy results with synthetic replies. | [Owner checks and limits](local-monitoring.md#check-a-remote-access-alert) explain what you can inspect without claiming a cure. The local proof stack uses operator tools for gateway assignment and certificate administration. Eligible boxes on the Amazon test Cloud can get assignments through their signed tunnel request. Owner-facing repairs, appliance certificate delivery and live provider activation remain unfinished capabilities, not paid support. No monitoring, certificate or gateway rule changes. Database and local gateway proof remain separate qualification. |

R6 and R7 describe the withdrawn registry. Their old labels remain in the
historical reference, rather than the current portal or its refusal inventory.

## Authenticator refusal inventory and refresh boundary (R1)

An old setup can no longer be usable while your account session still works.
Waiting does not repair it. Choose Check authenticator settings to discard the
local setup and read whether your authenticator is on or off. Start setup or
replacement again after verifying security if its window has expired. A new setup
supersedes prior pending setups; the refresh itself only reads status.

The server keeps its shared `invalid_input` response. This avoids guessing
whether a token exists or belongs to another account. These are source receipts,
not local database execution; PostgreSQL qualification runs in CI while local
Docker is unavailable.

The pages that give an account its first passkey or app for a waiting box differ.
They have no settings or list to check. After an uncertain app save the page reads
the status at once and says if the app is on. Otherwise an uncertain save says
“Request unsuccessful, please try again.”, and the next press reads the account's
methods before it starts another. A setup that expired or ran out of tries is replaced at once, and
the page says so. “Passkeys are unavailable.” appears there only when the device
itself refuses.

| Producer | Causes and boundary | Portal handling |
| --- | --- | --- |
| [HTTP parser](../packages/account-http/src/authenticator-factor.ts#L16) | Wrong/extra fields, obsolete password/proof fields, malformed token or confirmation. | General guidance and a status check. No server 400 becomes a code-field error. |
| [Activation before proof](../packages/registration/src/authenticator-factor.ts#L103) | Malformed/missing token; account, session, password fingerprint or factor version mismatch; consumed, expired or attempt-exhausted setup. A new begin consumes older pending setups. | Same guidance for every cause; no token-existence or other-account detail. Discard the old local secret before reading current status. |
| [Regenerate/remove](../packages/registration/src/authenticator-factor.ts#L180) | No active factor after current session and shared-window authority was checked. | Read current status before choosing a new setup or replacement. No automatic repeat of the refused change. |
| [Cancel](../packages/registration/src/authenticator-factor.ts#L201) | Malformed/missing, differently bound, consumed or expired setup, including expiry during cancellation. | Same general guidance and read-only status check, without automatically repeating cancellation. |
| [Credential and outage mapping](../packages/account-http/src/authenticator-factor.ts#L75) | Wrong authority/proof remains `403 credentials_invalid`; configuration failure remains 503, and request limits remain 429. | Keep credential feedback, session reconciliation for uncertain changes, and the server's retry delay. The new action does not reinterpret these responses. |

Native controller tests inject the shared response and verify refresh clears
local authority, respects pending work/rate waits, ignores a reply after an
account switch, and requires fresh proof according to the new status. Stubbed
browser checks exercise first setup, replacement, a newly active factor and an
absent factor in both languages, themes and widths. They qualify the portal path,
not database expiry, attempt accounting or cross-account security by themselves.
The existing database and HTTP tests remain unchanged and run in CI.

## Passkey refusal inventory and refresh boundary (R2)

In [local checks](superpowers/plans/2026-12-30-d832-reconnect.md), two simultaneous
`GET /passkeys` requests in one session both returned 200 and the same enrolled key.
With simulated replies in either order, only the second request could update the
portal list. When that request returned 503, the previous list stayed visible.

The portal recognizes `400 invalid_input` only for registration options,
registration verification and removal. A list or sign-in failure keeps its own
feedback. The registration message cannot establish that your prompt expired or
that a key belongs to any account, so it gives conditional guidance instead.

| Producer | Causes of the shared response | Portal boundary |
| --- | --- | --- |
| [HTTP parser](../packages/account-http/src/passkeys.ts#L80) | Missing/extra fields, invalid IDs or credential structures, malformed JSON and oversized field values. | General registration/removal feedback; no field is blamed without evidence. |
| [Registration options](../packages/registration/src/passkeys.ts#L92) | The adapter returns an invalid challenge. | Read the list before a fresh prompt; do not promise waiting repairs configuration. |
| [Registration state](../packages/registration/src/passkeys.ts#L205) | Malformed/missing, differently bound, consumed or expired registration setup. | Verify security and start a new prompt; do not reuse the old setup. |
| [Registration verification](../packages/registration/src/passkeys.ts#L108) | Verification throws or fails, user verification is absent, returned credential/counter is invalid, the account binding differs, or a credential already exists. | General feedback without identifying the key's owner. Check your own list and choose another key if already registered. |
| [Removal](../packages/account-http/src/passkeys.ts#L51) | Malformed request or ID; deleting a missing or differently owned ID still returns 204. | Refresh your own list before choosing a remaining key. Removal requires the shared security-proof window. |
| [Authority and rate admission](../packages/account-http/src/passkeys.ts#L57), [credential handling](../packages/account-http/src/passkeys.ts#L72) and [common errors](../packages/account-http/src/app.ts#L53) | Credentials, session, request-token, rate-limit and service failures retain their existing responses. | Keep their messages and retry delays. An uncertain change still reads the list before suggesting another change. |

Native checks exercise mapping boundaries, fresh security proof, read failure, pending
work, delays and account switches. Browser checks use the real portal and browser
passkey prompt with synthetic HTTP responses; they qualify the displayed action
and a new server-issued prompt, not database expiry or cryptographic verification.
The browser's already-registered (`InvalidStateError`) refusal uses the same
general registration guidance, without sending a verification request.
Cancellations keep their existing feedback.
Existing PostgreSQL store and HTTP tests run in CI.
For passkey POST requests, `invalid_input` with status 413 names an unaccepted
size, 415 names an unsupported format and 408 names an interruption. Sign-in
points you to your password; management offers Check passkeys before another
change. The list is a read and retains its existing Retry path. A refreshed list
that confirms the change still reports success. The server and its disclosure
policy are unchanged (`passkey-controller.ts`, `passkey-screen.ts`). Run
`pnpm --dir apps/portal exec node --test test/passkey-refusal.test.ts` for the
status/code boundaries; the two passkey guidance browser files exercise the
English/Spanish actions with synthetic responses.

Generic passkey failures say “Passkeys are unavailable.” / “Las llaves de acceso no
están disponibles.” The shared
message covers failed list/options requests, other refused sign-in or management
requests, and browser prompt errors; it cannot establish a temporary cause. Password sign-in remains on the sign-in screen. On Account, a failed list
read retains Retry and does not claim that your list is empty. Browser checks use
synthetic HTTP responses to follow both paths, including a second refused
passkey attempt and an incorrect password before a successful sign-in. The fixture explicitly provides a simulated passkey
device, while a native check records whether the machine could begin the
passkey journey without one. These checks do not qualify real credential
verification or repair a browser or service restriction.

## Request-body refusals in visible portal actions

An interrupted request (408), unaccepted size (413) or unsupported format (415)
gets a shared English or Spanish cause. Interruption names the existing action visible in that state.
The [classifier](../apps/portal/src/body-refusal.ts#L3) requires `invalid_input`;
[message composition](../apps/portal/src/locale.ts#L11) owns the three causes.
Account signup/reset, password and factor sign-in, sign-out, session revocation,
authenticator changes, alerts, backups, diagnostics, installation revocation,
recovery, pairing inspection and approval, remote access and consent use these messages for their JSON requests.
Size and format guidance say that sending the same request again will not help.
Only the distinct settings/list/status GET checks keep an action after those causes;
JSON resubmissions do not. Consent shows its existing status refresh only at the
venue whose choice was refused. Neither cause blames your fields.

The focused controller and session tests exercise the refused actions, retained
state and completed pending state (`node --test test/body-refusal.test.ts
test/locale.test.ts` and the affected controller/session files from `apps/portal`).
Existing browser files exercise each account form’s label, code verification,
authenticator refresh, snapshots, the first recovery check, current-session sign-out,
consent status refresh, pairing inspection and approval, and sign-out focus using synthetic HTTP replies. These checks do not qualify a real server fault.

> 30 December 2026 · The tax form checks in the next paragraph apply to the
> earlier page. The [current test](../apps/portal/test/billing-tax-details-browser.test.ts)
> checks that the form stays hidden even when Cloud returns tax details.

Billing distinguishes malformed JSON (400) from an interrupted, oversized or
unsupported request. The tax form names the character limit beside an invalid
field when you try to save. When Billing cannot read the submitted request, it
asks you to try again and keeps your draft. The
[Billing route test](../packages/account-http/test/billing-account.test.ts) checks the
response. The [portal browser test](../apps/portal/test/billing-tax-details-browser.test.ts)
checks the field's accessible error, submits a malformed request to the real route
and saves the retained draft on retry in both languages.

The portal [serializes submitted bodies with `JSON.stringify`](../apps/portal/src/api.ts#L153),
so ordinary submissions send valid JSON. Outside Billing, malformed JSON stays an
API-level refusal. GET reads and background session activity keep their existing handling.

## Existing actions to preserve

These messages already point at an action or a real wait. They still need their
existing behavioral coverage when an adjacent screen changes.

| Surface and response | English / Spanish guidance and actual action | Evidence and limits |
| --- | --- | --- |
| Sign-up/reset `link_unavailable` | This link is unavailable. It may have expired or already been used. / Este enlace no está disponible. Puede haber caducado o haberse usado. | [Form screens (screens.ts:35)](../apps/portal/src/screens.ts#L35) provide both navigation routes. [HTTP mapping](../packages/account-http/src/app.ts#L53) includes expired/unavailable verification/reset requests. These are not bug-only. |
| Password/credential refusal | This password has appeared in a data leak. / Esta contraseña ha aparecido en una filtración de datos. The field stays open for another. For a refused sign-in, correct email/password / corrige tus datos; after an emailed code, This password was not accepted. / No se ha aceptado esta contraseña. | Local field checks and `password_compromised` remain distinct from unavailable password screening. Authenticator proof failure is not permission to remove the factor. |
| Session ended, `401` | Your session has ended. / Tu sesión ha terminado. | Pairing/recovery/session reconciliation and sign-in navigation exist. Account security changes can deliberately end every session; do not weaken that rule. |
| `429 rate_limited` and resend wait | Too many requests. / Demasiadas solicitudes. The countdown gives the wait. | [API parsing](../apps/portal/src/api.ts#L68) retains Retry-After. Controllers disable attempts until that time. Email resend waits are per normalized address and operation; server limits still cover every address. A real rate wait is not a missing self-service route. |
| Remote `dns_not_verified`, `hostname_conflict`, revision conflict | Check the DNS record, choose another name, or refresh/review / Comprueba el registro DNS, elige otro nombre o actualiza/revisa. | [Remote screen (remote-screen.ts:16)](../apps/portal/src/remote-screen.ts#L16) exposes the record, assigned-name switch and refresh. [Remote handler (remote-access.ts:58)](../packages/account-http/src/remote-access.ts#L58) distinguishes those outcomes. Gateway assignment and certificate installation remain operator tooling, as its trial notice says. |
| Recovery `410`, missing code/link and unconfirmed result | Start a fresh request on the replacement, reopen its link, or inspect status / Inicia otra solicitud en el servidor de sustitución, abre su enlace o comprueba el estado. | [Recovery screen (recovery-screen.ts:11)](../apps/portal/src/recovery-screen.ts#L11) and [controller](../apps/portal/src/recovery-controller.ts#L40). An expired request cannot be revived by waiting. Existing guidance already says so. |
| Unknown write result | Inspect/reconcile before retrying / Comprueba el resultado antes de reintentar. | Fiscal, recovery, remote, passkey, authenticator, translation and alert controllers retain explicit uncertain-result handling. Keep their action-specific distinctions; do not replace them with a generic “try again”. |
| Read failure: sessions, snapshots, diagnostics, venue list | Refresh/retry; diagnostics also says “Retry or refresh the status” / Reintenta o actualiza el estado. | These controls exist. Temporary transport or backend failure can clear. Permission/configuration outcomes need R5 instead; a generic 503 does not establish a transient cause. |
| Portal HTML `400`, `404`, `405`, `503` | Check the address or return to Waitron Cloud / Comprueba el enlace o vuelve a Waitron Cloud. | [Error renderer (portal.ts:48)](../packages/account-http/src/portal.ts#L48) always links to `/`; 503 adds Retry-After. All eight language/status responses were rendered natively. |
| Verification/reset/password-changed emails | Open the single-use link, ignore an unrequested email, or request a fresh reset / Abre el enlace de un solo uso, ignora el correo no solicitado o solicita otro restablecimiento. | [Mail renderer](../packages/registration/src/account-mail.ts#L20) includes expiry and the password-change reset-request link. Rendering was exercised in both languages; delivery and provider behavior were not exercised. |

## Delivery boundaries

Cloud owns these follow-ups. R1, R2, R3, R4, R5 and any fiscal change need the full
authentication/recovery/authority review path. A wording-only public-page change may use focused review;
changing bot checks or permissions may not.

R1's inventory and status-refresh path are delivered. Later server-code changes
need their own cause-specific database and HTTP checks. Reserve each file against both Cloud
lanes before starting. This document records missing actions; it neither approves
a new membership flow nor enables production services.
